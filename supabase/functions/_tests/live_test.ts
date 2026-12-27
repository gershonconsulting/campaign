import { engineHandler } from '../_shared/campaign-engine.ts';

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) throw new Error(message);
}

// The live worker against a fake database and a fake provider. Every HTTP call
// is intercepted; nothing leaves the process and no real credential exists.
type Provider = (url: URL, body: any) => Response | Promise<Response>;
async function run(
  actions: Record<string, unknown>[],
  provider: Provider,
  enabled = true,
  brake = false,
) {
  const keys = [
    'CAMPAIGN_CRON_SECRET',
    'CAMPAIGN_SENDING_ENABLED',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'UNIPILE_API_KEY',
  ];
  const original = keys.map((key) => Deno.env.get(key));
  const fetchOriginal = globalThis.fetch;
  const secret = 'fake-scheduler-secret-for-isolated-tests-only';
  const rpcs: { name: string; args: any }[] = [];
  const provided: { url: URL; body: any }[] = [];
  const logs: string[] = [];
  const consoleOriginal = { info: console.info, error: console.error };
  console.info = (...a) => void logs.push(JSON.stringify(a));
  console.error = (...a) => void logs.push(JSON.stringify(a));
  const queue = [...actions];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.origin === 'https://api.unipile.com') {
      assert(new Headers(init?.headers).get('X-API-KEY') === 'fake-test-credential');
      provided.push({ url, body });
      return provider(url, body);
    }
    assert(url.origin === 'https://database.example.test', 'Unexpected host');
    const name = url.pathname.split('/').at(-1)!;
    rpcs.push({ name, args: body });
    if (name === 'campaign_engine_config')
      return Response.json({ sending_enabled: enabled, pilot_mode: true });
    if (name === 'campaign_engine_claim') {
      if (!enabled || brake) {
        assert(body.p_live === false, 'Switch off: live work must not be requested');
        return Response.json(null);
      }
      assert(body.p_live === true, 'Live worker must ask for live work');
      return Response.json(queue.shift() ?? null);
    }
    if (name === 'campaign_engine_dispatch_begin')
      return Response.json(
        body.p_action === 'refused-action'
          ? { refused: 'pilot' }
          : {
              intent: `intent-${body.p_action}`,
              type: body.p_action.startsWith('invite') ? 'invite' : 'message',
              account: 'acc_fake123',
              provider_id: 'ACoA_fake',
              chat_id: body.p_action === 'followup-action' ? 'chat_fake' : null,
              text: 'PRIVATE-TEXT for this person',
              ...(body.p_action === 'guarded-action'
                ? { chat_id: 'chat_fake', contact_id: 'contact-1', since: '2026-12-20T10:00:00Z' }
                : {}),
              ...(body.p_action === 'first-guarded-action'
                ? { contact_id: 'contact-1', since: null, invited: '2026-12-20T10:00:00Z' }
                : {}),
            },
      );
    if (name === 'campaign_engine_reserve_provider') {
      assert(
        actions.some((a) => String(a.id).endsWith('guarded-action')),
        'Queue actions must not reserve twice',
      );
      return Response.json(0);
    }
    return Response.json(true);
  };
  try {
    Deno.env.set('CAMPAIGN_CRON_SECRET', secret);
    if (brake) Deno.env.set('CAMPAIGN_SENDING_ENABLED', 'false');
    else Deno.env.delete('CAMPAIGN_SENDING_ENABLED');
    Deno.env.set('SUPABASE_URL', 'https://database.example.test');
    Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'fake-service-key');
    Deno.env.set('UNIPILE_API_KEY', 'fake-test-credential');
    const response = await engineHandler('worker')(
      new Request('https://engine.example.test', {
        method: 'POST',
        headers: { 'x-campaign-cron-secret': secret },
      }),
    );
    const text = await response.text();
    return { status: response.status, text, result: JSON.parse(text), rpcs, provided, logs };
  } finally {
    globalThis.fetch = fetchOriginal;
    Object.assign(console, consoleOriginal);
    keys.forEach((key, i) =>
      original[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, original[i]!),
    );
  }
}
const live = (id: string, type: string) => ({
  id,
  claim_token: `token-${id}`,
  type,
  mode: 'live',
  account: 'acc_fake123',
  public_id: 'fake-person',
});
const names = (r: { rpcs: { name: string }[] }) =>
  r.rpcs
    .map((x) => x.name.replace('campaign_engine_', ''))
    .filter((n) => n !== 'config')
    .join(',');

Deno.test('live lookup, invitation, first message and follow-up use the right routes', async () => {
  const r = await run(
    [
      live('lookup-action', 'lookup'),
      live('invite-action', 'invite'),
      live('message-action', 'message'),
      live('followup-action', 'message'),
    ],
    (url) => {
      if (url.pathname.endsWith('/users/fake-person'))
        return Response.json({
          id: 'ACoA_fake',
          specifics: { network_distance: 'SECOND_DEGREE', shared_relations_count: 12 },
        });
      if (url.pathname.endsWith('/relation-requests'))
        return Response.json({ object: 'RelationRequest', id: 'SENT_fake' }, { status: 201 });
      if (url.pathname.endsWith('/chats/send'))
        return Response.json({ chat_id: 'chat_new', message_id: 'msg_1' });
      return Response.json({ message_id: 'msg_2' });
    },
  );
  assert(r.status === 200 && r.result.mode === 'live');
  assert(r.result.actions.map((a: any) => a.outcome).join(',') === 'done,sent,sent,sent');
  // The intent is always written before the provider write, and confirmed after.
  assert(
    names(r) ===
      'claim,complete,claim,dispatch_begin,dispatch_confirm,claim,dispatch_begin,dispatch_confirm,claim,dispatch_begin,dispatch_confirm,claim',
    names(r),
  );
  const lookup = r.rpcs[2].args;
  assert(lookup.p_result.provider_id === 'ACoA_fake');
  assert(lookup.p_result.network_distance === 'SECOND_DEGREE');
  assert(lookup.p_result.shared_connections === 12);
  assert(r.provided[1].body.user_id === 'ACoA_fake' && r.provided[1].body.message);
  assert(Array.isArray(r.provided[2].body.users_ids), 'users_ids must be an array');
  assert(r.provided[3].url.pathname.endsWith('/chats/chat_fake/messages/send'));
  const confirms = r.rpcs.filter((x) => x.name.endsWith('dispatch_confirm')).map((x) => x.args);
  assert(confirms[0].p_result.invite_id === 'SENT_fake');
  assert(confirms[1].p_result.chat_id === 'chat_new');
  assert(confirms[2].p_result.chat_id === 'chat_fake');
  // Message text reaches the provider only: never the response, logs or database calls.
  const leak = r.text + r.logs.join('') + JSON.stringify(r.rpcs);
  assert(!leak.includes('PRIVATE-TEXT') && !leak.includes('fake-test-credential'));
});

Deno.test('a refused intent sends nothing', async () => {
  const r = await run([live('refused-action', 'invite')], () => {
    throw new Error('The provider must not be called');
  });
  assert(r.result.actions[0].outcome === 'refused:pilot');
  assert(r.provided.length === 0);
  assert(names(r) === 'claim,dispatch_begin,claim');
});

Deno.test('a definite provider refusal releases the intent and uses the retry rules', async () => {
  const limited = await run([live('invite-action', 'invite')], () =>
    Response.json(
      { type: 'api/rate_limit', message: 'We only allow 10 requests. Retry in 12 seconds.' },
      { status: 429 },
    ),
  );
  assert(limited.result.actions[0].outcome === 'not_sent');
  assert(names(limited) === 'claim,dispatch_begin,dispatch_refused,retry,claim', names(limited));
  // The provider's reason is stored with the intent, and never written to logs.
  const refused = limited.rpcs[3].args;
  assert(refused.p_status === 429 && refused.p_code === 'api/rate_limit');
  assert(refused.p_detail === 'We only allow 10 requests. Retry in 12 seconds.');
  assert(!limited.logs.join('').includes('We only allow') && !limited.text.includes('We only'));
  assert(limited.rpcs[4].args.p_status === 429 && limited.rpcs[4].args.p_retry_seconds === 12);
  const restricted = await run([live('message-action', 'message')], () =>
    Response.json({ type: 'provider/access_restricted' }, { status: 403 }),
  );
  assert(restricted.rpcs[4].args.p_code === 'provider/access_restricted');
  assert(limited.provided.length === 1 && restricted.provided.length === 1, 'One attempt only');
});

Deno.test('server errors, network failures and timeouts on a send are never retried', async () => {
  for (const provider of [
    () => Response.json({ message: 'upstream' }, { status: 502 }),
    () => Promise.reject(new TypeError('connection reset')),
    () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
  ] as Provider[]) {
    const r = await run([live('invite-action', 'invite')], provider);
    assert(r.result.actions[0].outcome === 'ambiguous');
    assert(names(r) === 'claim,dispatch_begin,dispatch_ambiguous,claim', names(r));
    assert(r.provided.length === 1, 'Exactly one provider attempt');
  }
});

Deno.test(
  'a failed read is retried through the queue; a profile without identity fails',
  async () => {
    const down = await run([live('lookup-action', 'lookup')], () =>
      Response.json({}, { status: 503 }),
    );
    assert(down.result.actions[0].outcome === 'retry');
    assert(names(down) === 'claim,retry,claim' && down.rpcs[2].args.p_status === 503);
    const empty = await run([live('lookup-action', 'lookup')], () => Response.json({}));
    assert(empty.rpcs[2].args.p_status === 404);
    const offline = await run([live('lookup-action', 'lookup')], () =>
      Promise.reject(new TypeError('offline')),
    );
    assert(offline.rpcs[2].args.p_status === 503);
  },
);

Deno.test('kill switch: database setting off, or the emergency brake, sends nothing', async () => {
  const never: Provider = () => {
    throw new Error('The provider must not be called');
  };
  for (const [enabled, brake] of [
    [false, false],
    [true, true],
  ] as const) {
    const r = await run([live('invite-action', 'invite')], never, enabled, brake);
    assert(r.status === 200 && r.result.mode === 'dry_run');
    assert(r.result.actions.length === 0 && r.provided.length === 0);
    assert(names(r) === 'claim');
  }
});

const guarded =
  (inbound: boolean, sent: string[]): Provider =>
  (url) => {
    if (url.pathname.endsWith('/messages'))
      return Response.json({
        data: [
          { id: 'm-ours', is_sender: true, timestamp: '2026-12-20T10:00:00Z', text: 'ours' },
          { id: 'm-old', is_sender: false, timestamp: '2026-12-01T10:00:00Z', text: 'old chat' },
          ...(inbound
            ? [{ id: 'm-reply', is_sender: false, timestamp: '2026-12-21T09:00:00Z', text: 'Yes' }]
            : []),
        ],
      });
    sent.push(url.pathname);
    return Response.json({ message_id: 'msg_9' });
  };
Deno.test('a follow-up is never sent to someone who already replied', async () => {
  const sent: string[] = [];
  const r = await run([live('guarded-action', 'message')], guarded(true, sent));
  assert(r.result.actions[0].outcome === 'replied' && sent.length === 0);
  assert(
    names(r) === 'claim,dispatch_begin,reserve_provider,dispatch_release,reply,claim',
    names(r),
  );
  assert(r.rpcs.find((x) => x.name.endsWith('_reply'))!.args.p_message === 'm-reply');
});
Deno.test('a follow-up goes out when only older messages exist', async () => {
  const sent: string[] = [];
  const r = await run([live('guarded-action', 'message')], guarded(false, sent));
  assert(r.result.actions[0].outcome === 'sent' && sent.length === 1);
});
Deno.test('a follow-up is released, not sent, when the conversation cannot be read', async () => {
  const r = await run([live('guarded-action', 'message')], () =>
    Response.json({}, { status: 503 }),
  );
  assert(r.result.actions[0].outcome === 'retry' && r.provided.length === 1);
  assert(names(r).includes('dispatch_release,retry'));
});

/** A new connection: `chat` says whether a conversation exists already. */
const first =
  (chat: boolean, inbound: boolean, sent: string[], read: string[]): Provider =>
  (url, body) => {
    if (url.pathname.endsWith('/users/ACoA_fake/chat'))
      return Response.json({ data: chat ? [{ chat_id: 'chat_theirs', has_history: true }] : [] });
    if (url.pathname.endsWith('/messages')) read.push(url.pathname);
    return guarded(inbound, sent)(url, body);
  };
Deno.test('message 1 is held when the person wrote after accepting', async () => {
  const sent: string[] = [];
  const r = await run([live('first-guarded-action', 'message')], first(true, true, sent, []));
  assert(r.result.actions[0].outcome === 'replied' && sent.length === 0);
  assert(names(r).includes('dispatch_release,reply'), names(r));
  const reply = r.rpcs.find((x) => x.name.endsWith('_reply'))!.args;
  assert(reply.p_chat === 'chat_theirs' && reply.p_message === 'm-reply');
});
Deno.test('message 1 goes out without reading messages when there is no conversation', async () => {
  const sent: string[] = [],
    read: string[] = [];
  const r = await run([live('first-guarded-action', 'message')], first(false, false, sent, read));
  assert(r.result.actions[0].outcome === 'sent' && read.length === 0);
  assert(sent.length === 1 && sent[0].endsWith('/chats/send'));
});
Deno.test('message 1 goes out when they only wrote before our invitation', async () => {
  const sent: string[] = [];
  const r = await run([live('first-guarded-action', 'message')], first(true, false, sent, []));
  assert(r.result.actions[0].outcome === 'sent' && sent.length === 1);
});
Deno.test('message 1 waits, unsent, when the conversation cannot be looked up', async () => {
  const r = await run([live('first-guarded-action', 'message')], () =>
    Response.json({ message: 'We only allow 100 requests. Retry in 60 seconds.' }, { status: 429 }),
  );
  assert(r.result.actions[0].outcome === 'retry' && r.provided.length === 1);
  assert(names(r).includes('dispatch_release,retry') && !names(r).includes('refused'));
});
