import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSupabaseOtp, OtpProviderError } from '../src/supabase-otp.js';

const options = { url: 'https://example.com', key: 'test-key' };

test('the SMS provider sends only the phone and discards the provider session after verification', async () => {
  const requests = [];
  const otp = createSupabaseOtp({ ...options, fetcher: async (url, init) => {
    requests.push({ path: url.pathname, body: JSON.parse(init.body), key: init.headers.apikey });
    return Response.json({ access_token: 'provider-session' });
  } });
  const phone = '+919876543210';
  assert.equal(await otp.send(phone), true);
  assert.equal(await otp.verify(phone, '012345'), true);
  assert.deepEqual(requests, [
    { path: '/auth/v1/otp', body: { phone, channel: 'sms', create_user: true }, key: 'test-key' },
    { path: '/auth/v1/verify', body: { phone, token: '012345', type: 'sms' }, key: 'test-key' },
  ]);
});

test('only an invalid OTP response counts as an incorrect code', async () => {
  const invalid = createSupabaseOtp({ ...options, fetcher: async () =>
    Response.json({ error_code: 'otp_expired' }, { status: 403 }) });
  assert.equal(await invalid.verify('+919876543210', '123456'), false);
  const unavailable = createSupabaseOtp({ ...options, fetcher: async () =>
    Response.json({ error_code: 'over_request_rate_limit' }, { status: 429 }) });
  await assert.rejects(unavailable.verify('+919876543210', '123456'), { name: 'Error', status: 429 });
  await assert.rejects(createSupabaseOtp({}).send('+919876543210'), OtpProviderError);
});
