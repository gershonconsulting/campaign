import { reconcile } from '../_shared/reconcile.ts';
function assert(c: unknown, m = 'Assertion failed'): asserts c {
  if (!c) throw new Error(m);
}
// Fake provider and database; nothing leaves the process.
async function run(watch: unknown, provider: (path: string) => Response) {
  const original = globalThis.fetch;
  const env = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'UNIPILE_API_KEY'];
  const before = env.map((k) => Deno.env.get(k));
  Deno.env.set('SUPABASE_URL', 'https://database.example.test');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'fake');
  Deno.env.set('UNIPILE_API_KEY', 'fake-test-credential');
  const calls: { name: string; args: any }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'https://database.example.test') return Response.json(0);
    assert(!init?.method || init.method === 'GET', 'Reconcile must only read');
    return provider(url.pathname);
  };
  try {
    const result = await reconcile(async (name, args = {}) => {
      calls.push({ name, args });
      return name === 'campaign_engine_watch' ? watch : true;
    });
    return { result, calls };
  } finally {
    globalThis.fetch = original;
    env.forEach((k, i) =>
      before[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, before[i]!),
    );
  }
}
const watch = {
  sender: 's1',
  account: 'acc_fake123',
  invited: [
    { id: 'c1', provider_id: 'P1' },
    { id: 'c2', provider_id: 'P2' },
  ],
  messaged: [
    { id: 'c3', provider_id: 'P3', chat_id: 'chat3', since: '2026-12-20T10:00:00Z', checked: null },
    { id: 'c4', provider_id: 'P4', chat_id: 'chat4', since: '2026-12-20T10:00:00Z', checked: null },
  ],
};
const ok = (path: string) => {
  if (path.endsWith('/accounts/acc_fake123'))
    return Response.json({ id: 'acc_fake123', status: 'running', is_locked: false });
  if (path.endsWith('/relations')) return Response.json({ data: [{ id: 'P1' }, { id: 'P9' }] });
  if (path.endsWith('/chats'))
    return Response.json({
      data: [{ id: 'chat4', user_id: 'P4', last_message_timestamp: '2026-12-22T10:00:00Z' }],
    });
  return Response.json({
    data: path.includes('chat4')
      ? [{ id: 'r', is_sender: false, timestamp: '2026-12-22T10:00:00Z', text: 'Hello' }]
      : [{ id: 'o', is_sender: true, timestamp: '2026-12-20T10:00:00Z' }],
  });
};
Deno.test('finds acceptances and replies, moved conversations first', async () => {
  const { result, calls } = await run(watch, ok);
  assert(result.accepted === 1 && result.replies === 1 && result.checked === 2);
  const accepted = calls.find((c) => c.name === 'campaign_engine_event')!;
  assert(accepted.args.p_contact === 'c1' && accepted.args.p_type === 'accepted');
  assert(calls.find((c) => c.name === 'campaign_engine_reply')!.args.p_contact === 'c4');
  const checked = calls.filter((c) => c.name === 'campaign_engine_checked');
  assert(checked[0].args.p_contacts[0] === 'c4');
});
Deno.test('a quiet conversation checked this week is not read again', async () => {
  const recent = new Date().toISOString();
  const { result } = await run(
    { ...watch, messaged: watch.messaged.map((m) => ({ ...m, checked: recent })) },
    ok,
  );
  assert(result.checked === 0);
});
Deno.test('a lost LinkedIn connection is recorded and nothing else is read', async () => {
  const { result, calls } = await run(watch, () =>
    Response.json({ id: 'acc_fake123', status: 'errored', is_locked: false }),
  );
  assert(result.healthy === false);
  assert(calls.at(-1)!.args.p_health === 'errored' && calls.length === 2);
});
Deno.test('a full rate window ends the run quietly', async () => {
  const { result } = await run(watch, (p) =>
    p.includes('/accounts/') ? ok(p) : Response.json({}, { status: 429 }),
  );
  assert(result.checked === 0);
});
Deno.test('an answer to an invitation is found without any message from us', async () => {
  const connected = [
    { id: 'c5', provider_id: 'P5', since: '2026-12-20T10:00:00Z', checked: null },
    { id: 'c6', provider_id: 'P6', since: '2026-12-20T10:00:00Z', checked: null },
  ];
  const provider = (path: string) => {
    if (path.endsWith('/chats'))
      return Response.json({
        data: [{ id: 'chat5', user_id: 'P5', last_message_timestamp: '2026-12-22T10:00:00Z' }],
      });
    if (path.endsWith('/users/P6/chat')) return Response.json({}, { status: 404 });
    if (path.includes('chat5'))
      return Response.json({
        data: [{ id: 'r5', is_sender: false, timestamp: '2026-12-22T10:00:00Z' }],
      });
    return ok(path);
  };
  const { result, calls } = await run({ ...watch, messaged: [], connected }, provider);
  assert(result.replies === 1 && result.checked === 2);
  const reply = calls.find((c) => c.name === 'campaign_engine_reply')!;
  assert(reply.args.p_contact === 'c5' && reply.args.p_chat === 'chat5');
  // No conversation yet: checked, nothing recorded.
  assert(calls.at(-1)!.args.p_contacts[0] === 'c6');
});
