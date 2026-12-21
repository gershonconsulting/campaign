import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAuthReturn, isHomeRoute } from '../src/entryRoute.ts';

const url = (path: string) => new URL(path, 'https://campaign.example');

test('the homepage accepts direct section links and marketing query parameters', () => {
  for (const path of ['/', '/?utm_source=radar', '/#campaign-features', '/#campaign-access']) {
    assert.equal(isHomeRoute(url(path)), true, path);
  }
});

test('sign-in and existing workspace deep links reach the workspace entry point', () => {
  for (const path of ['/sign-in', '/#overview', '/#campaigns/draft-id', '/#senders']) {
    assert.equal(isHomeRoute(url(path)), false, path);
    assert.equal(isAuthReturn(url(path)), false, path);
  }
});

test('authentication redirects reach the workspace despite returning to the root URL', () => {
  for (const path of [
    '/?code=example',
    '/?error_description=example',
    '/#access_token=example&refresh_token=example',
    '/#error_code=otp_expired',
  ]) {
    assert.equal(isAuthReturn(url(path)), true, path);
    assert.equal(isHomeRoute(url(path)), false, path);
  }
});
