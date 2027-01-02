import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAuthLink,
  getAccount,
  getUser,
  sharedConnections,
  sendInvitation,
  startChat,
  sendInChat,
  listChats,
  checkAccount,
  UnipileError,
} from '../supabase/functions/_shared/unipile-v2.ts';

// In-process fake HTTP server: every fetch is intercepted; no provider calls.
test('v2 provider contract with a fake server', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalDeno = (globalThis as any).Deno;
  const requests: { url: URL; init: RequestInit; body: any }[] = [];
  let response: unknown = {};
  let status = 200;
  let headers: Record<string, string> = {};
  const env: Record<string, string> = {
    UNIPILE_API_KEY: 'fake-test-credential',
    SUPABASE_URL: 'https://database.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'fake-service-key',
  };
  (globalThis as any).Deno = { env: { get: (key: string) => env[key] } };
  // The shared database limiter: seconds to wait, 0 when a request may go now.
  let limiterWait: unknown = 0;
  let reservations = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.origin === 'https://database.example.test') {
      assert.equal(url.pathname, '/rest/v1/rpc/campaign_engine_reserve_provider');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fake-service-key');
      reservations++;
      return Response.json(limiterWait);
    }
    assert.equal(url.origin, 'https://api.unipile.com');
    assert.equal(new Headers(init.headers).get('X-API-KEY'), 'fake-test-credential');
    requests.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(response, { status, headers });
  };
  const account = 'acc_fake123';
  const last = () => requests.at(-1)!;
  try {
    await t.test('hosted auth uses the platform route and v2 field names', async () => {
      response = { link: 'https://auth.unipile.com/session/fake' };
      const redirect = 'https://example.test/callback?request=fake-request';
      assert.equal(await createAuthLink('2030-01-01T00:00:00Z', redirect), (response as any).link);
      assert.equal(last().url.pathname, '/v2/auth/link');
      assert.equal(last().init.method, 'POST');
      assert.deepEqual(last().body, {
        providers: ['linkedin'],
        expires_on: '2030-01-01T00:00:00Z',
        redirect_uri: redirect,
        domain: 'auth.gershon.ai',
      });
    });
    await t.test('reconnecting names the account; our own address is used when set', async () => {
      response = { link: 'https://auth.example.test/session/fake' };
      env.UNIPILE_AUTH_DOMAIN = 'auth.example.test';
      await createAuthLink('2030-01-01T00:00:00Z', 'https://example.test/callback', account);
      delete env.UNIPILE_AUTH_DOMAIN;
      assert.deepEqual(last().body, {
        account_id: account,
        expires_on: '2030-01-01T00:00:00Z',
        redirect_uri: 'https://example.test/callback',
        domain: 'auth.example.test',
      });
    });
    await t.test('account verification is not account-prefixed', async () => {
      response = { id: account, provider: 'linkedin', status: 'running', is_locked: false };
      assert.deepEqual(await getAccount(account), response);
      assert.equal(last().url.pathname, `/v2/accounts/${account}`);
    });
    await t.test('rejects malformed account IDs before fetching', async () => {
      const count = requests.length;
      assert.throws(() => getAccount('../other'), /account id/);
      assert.equal(requests.length, count);
    });
    await t.test('non-ASCII public identifiers are URL encoded', async () => {
      response = { id: 'ACoA_fake', specifics: { network_distance: 'FIRST_DEGREE' } };
      assert.deepEqual(await getUser(account, 'élise'), response);
      assert.equal(last().url.pathname, `/v2/${account}/users/%C3%A9lise`);
      assert.equal(last().url.searchParams.get('variant'), 'linkedin_classic');
    });
    await t.test('people in common are read wherever they are, and unknown is never zero', () => {
      const read = (more: object) => sharedConnections({ id: 'ACoA_fake', ...more } as any);
      assert.equal(read({ specifics: { shared_relations_count: 12 } }), 12);
      assert.equal(read({ shared_relations_count: 0 }), 0);
      assert.equal(read({ specifics: {}, shared_connections_count: 3 }), 3);
      for (const bad of [undefined, null, '7', -1, 1.5, 1e9])
        assert.equal(read({ specifics: { shared_relations_count: bad } }), null);
      assert.equal(read({}), null);
    });
    await t.test('invites enforce 300 characters and preserve line breaks', async () => {
      assert.throws(() => sendInvitation(account, 'ACoA_fake', 'x'.repeat(301)), /300/);
      response = { id: 'SENT_fake' };
      await sendInvitation(account, 'ACoA_fake', 'Hello\nthere');
      assert.equal(last().url.pathname, `/v2/${account}/users/me/relation-requests`);
      assert.deepEqual(last().body, { user_id: 'ACoA_fake', message: 'Hello\nthere' });
    });
    await t.test('first messages use users_ids array; replies use chat route', async () => {
      response = { chat_id: 'chat_fake', message_id: 'msg_fake' };
      assert.deepEqual(await startChat(account, 'ACoA_fake', 'Hello'), response);
      assert.deepEqual(last().body, { text: 'Hello', users_ids: ['ACoA_fake'] });
      assert.equal(last().url.pathname, `/v2/${account}/inboxes/CLASSIC_PRIMARY/chats/send`);
      await sendInChat(account, 'chat_fake', 'Reply');
      assert.equal(last().url.pathname, `/v2/${account}/chats/chat_fake/messages/send`);
      assert.deepEqual(last().body, { text: 'Reply' });
    });
    await t.test('chat pagination uses data, next_cursor and a maximum of 25', async () => {
      response = { data: [{ id: 'chat_fake' }], next_cursor: 'next+page' };
      assert.deepEqual(await listChats(account, 'previous+page'), response);
      assert.equal(last().url.searchParams.get('limit'), '25');
      assert.equal(last().url.searchParams.get('cursor'), 'previous+page');
      assert.deepEqual(await checkAccount(account), { connected: true, sampleChats: 1 });
    });
    await t.test('429 exposes retry delay and retryable classification', async () => {
      status = 429;
      headers = { 'retry-after': '12' };
      response = {
        type: 'api/rate_limit',
        message: 'We only allow 10 requests. Retry in 12 seconds.',
      };
      await assert.rejects(
        listChats(account),
        (e: unknown) => e instanceof UnipileError && e.retryable && e.retryAfterSeconds === 12,
      );
    });
    await t.test('429 reads provider retry text without a Retry-After header', async () => {
      headers = {};
      await assert.rejects(
        listChats(account),
        (e: unknown) => e instanceof UnipileError && e.retryAfterSeconds === 12,
      );
    });
    await t.test(
      '403 access restriction is permanent; 5xx is retryable; errors redact provider text',
      async () => {
        headers = {};
        response = {
          type: 'provider/access_restricted',
          detail: 'private-message-text fake-test-credential',
        };
        status = 403;
        await assert.rejects(
          startChat(account, 'ACoA_fake', 'private-message-text'),
          (e: unknown) =>
            e instanceof UnipileError &&
            !e.retryable &&
            e.code === 'provider/access_restricted' &&
            !e.message.includes('private-message') &&
            !e.message.includes('fake-test-credential'),
        );
        status = 503;
        await assert.rejects(
          listChats(account),
          (e: unknown) => e instanceof UnipileError && e.retryable,
        );
      },
    );
    await t.test('every provider request reserves from the database limiter first', async () => {
      status = 200;
      response = { data: [] };
      const sent = requests.length,
        reserved = reservations;
      await listChats(account);
      await getAccount(account);
      assert.equal(reservations, reserved + 2);
      // Queue actions already hold a token from their claim: no second reservation.
      await getUser(account, 'fake-person', { reserved: true });
      await sendInvitation(account, 'ACoA_fake', 'Hello', { reserved: true });
      await startChat(account, 'ACoA_fake', 'Hello', { reserved: true });
      await sendInChat(account, 'chat_fake', 'Hello', { reserved: true });
      assert.equal(reservations, reserved + 2);
      assert.equal(requests.length, sent + 6);
      // A full window refuses locally, as a retryable 429, without reaching the provider.
      limiterWait = 17;
      await assert.rejects(
        checkAccount(account),
        (e: unknown) => e instanceof UnipileError && e.status === 429 && e.retryAfterSeconds === 17,
      );
      assert.equal(requests.length, sent + 6);
      // An unavailable or unconfigured limiter fails closed.
      limiterWait = { message: 'error' };
      await assert.rejects(getAccount(account), /limiter is unavailable/);
      delete env.SUPABASE_URL;
      await assert.rejects(getAccount(account), /limiter is not configured/);
      assert.equal(requests.length, sent + 6);
      env.SUPABASE_URL = 'https://database.example.test';
      limiterWait = 0;
    });
    await t.test('a refusal keeps the provider reason, capped, for diagnosis', async () => {
      status = 429;
      response = {
        type: 'errors/limit',
        detail: 'Weekly invitation limit reached. ' + 'x'.repeat(400),
      };
      await assert.rejects(
        sendInvitation(account, 'ACoA_fake', 'Hello', { reserved: true }),
        (e: unknown) =>
          e instanceof UnipileError &&
          e.code === 'errors/limit' &&
          e.detail!.startsWith('Weekly invitation limit reached.') &&
          e.detail!.length === 300 &&
          !e.message.includes('Weekly'),
      );
      status = 200;
    });
    await t.test('hosted auth rejects non-HTTPS links', async () => {
      status = 200;
      response = { link: 'javascript:alert(1)' };
      await assert.rejects(createAuthLink('2030-01-01', 'https://example.test'), /Invalid hosted/);
    });
  } finally {
    globalThis.fetch = originalFetch;
    (globalThis as any).Deno = originalDeno;
  }
});
