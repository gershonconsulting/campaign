import { lines, readConversation } from '../_shared/conversation.ts';
const equal = (a: unknown, b: unknown) => {
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw new Error(`${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
};
const message = (n: number, more = {}) => ({
  id: `m${n}`,
  is_sender: false,
  text: `text ${n}`,
  timestamp: `2026-12-2${n}T10:00:00Z`,
  sender: { secret: true },
  ...more,
});

Deno.test('messages are oldest first and carry nothing extra', () => {
  equal(
    lines([
      message(3, { is_sender: true, attachments: [{ url: 'private' }] }),
      message(2, { is_event: true }),
      message(1),
      message(4, { is_deleted: true }),
    ]),
    [
      { mine: false, at: '2026-12-21T10:00:00Z', text: 'text 1', files: 0 },
      { mine: true, at: '2026-12-23T10:00:00Z', text: 'text 3', files: 1 },
    ],
  );
});

Deno.test('a conversation is found by person, read once, and nothing is written', async () => {
  const original = globalThis.fetch;
  const set = {
    SUPABASE_URL: 'https://database.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'fake',
    UNIPILE_API_KEY: 'fake-test-credential',
  };
  const before = Object.keys(set).map((k) => [k, Deno.env.get(k)] as const);
  for (const [k, value] of Object.entries(set)) Deno.env.set(k, value);
  const paths: string[] = [];
  globalThis.fetch = (input, init) => {
    const url = new URL(String(input));
    if (url.origin === set.SUPABASE_URL) return Promise.resolve(Response.json(0));
    if (init?.method && init.method !== 'GET') throw new Error('Must only read');
    const path = url.pathname.replace('/v2/acc_fake/', '');
    paths.push(path);
    return Promise.resolve(
      path === 'users/gone'
        ? Response.json({}, { status: 404 })
        : path === 'users/fake'
          ? Response.json({ id: 'P1' })
          : path === 'users/P1/chat'
            ? Response.json({
                object: 'ChatLookup',
                data: [
                  { chat_id: 'empty', inbox_id: 'OTHER', has_history: false },
                  { chat_id: 'chat1', inbox_id: 'CLASSIC_PRIMARY', has_history: true },
                ],
              })
            : Response.json({ data: [message(1)] }),
    );
  };
  try {
    const target = { account: 'acc_fake', chat: null, slug: 'fake' };
    const found: string[] = [];
    const save = (chat: string) => Promise.resolve(found.push(`${chat} after ${paths.length}`));
    equal((await readConversation(target, save)).chat, 'chat1');
    equal(found, ['chat1 after 2']); // known before the messages are asked for
    equal(paths.splice(0), ['users/fake', 'users/P1/chat', 'chats/chat1/messages']);
    equal((await readConversation({ ...target, chat: 'chat9' })).messages.length, 1);
    equal(paths.splice(0), ['chats/chat9/messages']);
    equal(await readConversation({ ...target, slug: 'gone' }), { chat: null, messages: [] });
  } finally {
    globalThis.fetch = original;
    for (const [k, value] of before)
      value === undefined ? Deno.env.delete(k) : Deno.env.set(k, value);
  }
});
