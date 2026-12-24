import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { linkedInEnabled, noAccess, signInError } from '../src/signin.ts';

test('the LinkedIn button waits for the provider to be switched on', () => {
  assert.equal(linkedInEnabled({ external: { linkedin_oidc: true } }), true);
  assert.equal(linkedInEnabled({ external: { linkedin_oidc: false } }), false);
  assert.equal(linkedInEnabled({ external: { email: true } }), false);
  assert.equal(linkedInEnabled(null), false);
});

test('returned errors read plainly and never echo the address', () => {
  assert.equal(signInError('', '#signin'), '');
  assert.equal(
    signInError('?error=user_cancelled_login&error_description=The+user+cancelled', ''),
    'LinkedIn sign-in was cancelled.',
  );
  assert.equal(
    signInError('', '#error=server_error&error_description=<b>x</b>'),
    'Sign-in did not complete. Please try again.',
  );
  assert.match(noAccess('a@example.com'), /a@example\.com.*administrator/);
});

test('only a verified, listed LinkedIn email opens a workspace, once', async () => {
  const db = new PGlite();
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key);
    create table auth.identities(user_id uuid, provider text, identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.campaign_workspaces(id uuid primary key);
    create table public.campaign_members(user_id uuid primary key, workspace_id uuid, role text, radar_owner text);
    create table public.campaign_audit(workspace_id uuid, actor_id uuid, event text);`);
  await db.exec(await readFile('supabase/migrations/202612240004_linkedin_sign_in.sql', 'utf8'));
  await db.exec(`
    insert into public.campaign_workspaces values ('${id(9)}');
    insert into auth.users select ('00000000-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,6) n;
    insert into auth.identities values
      ('${id(1)}','linkedin_oidc','{"email":"Listed@Example.com","email_verified":true}'),
      ('${id(2)}','linkedin_oidc','{"email":"stranger@example.com","email_verified":true}'),
      ('${id(3)}','linkedin_oidc','{"email":"second@example.com","email_verified":false}'),
      ('${id(4)}','email','{"email":"second@example.com","email_verified":true}'),
      ('${id(5)}','linkedin_oidc','{"email":"listed@example.com","email_verified":true}');
    insert into public.campaign_members values ('${id(6)}','${id(9)}','admin',null);
    insert into public.campaign_login_access(linkedin_email,workspace_id,role,radar_owner)
      values ('listed@example.com','${id(9)}','owner','key1'),('second@example.com','${id(9)}','owner',null);`);
  const claim = async (n: number) => {
    await db.exec(`set test.uid='${id(n)}'; set role authenticated`);
    try {
      const r = await db.query<{ ok: boolean }>('select public.campaign_claim_access() ok');
      return r.rows[0].ok;
    } finally {
      await db.exec('reset role');
    }
  };
  assert.equal(await claim(2), false, 'not listed');
  assert.equal(await claim(3), false, 'not verified by LinkedIn');
  assert.equal(await claim(4), false, 'email sign-up with a listed address');
  assert.equal(await claim(1), true);
  assert.equal(await claim(1), true, 'second sign-in');
  assert.equal(await claim(5), false, 'already claimed by another login');
  assert.equal(await claim(6), true, 'existing member untouched');
  const members = await db.query(
    'select user_id,role,radar_owner from public.campaign_members order by 1',
  );
  assert.deepEqual(members.rows, [
    { user_id: id(1), role: 'owner', radar_owner: 'key1' },
    { user_id: id(6), role: 'admin', radar_owner: null },
  ]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.campaign_login_access'), /permission denied/);
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select public.campaign_claim_access()'), /permission denied/);
});
