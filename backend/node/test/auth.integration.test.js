import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { createAccounts } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createSignupDraft } from '../src/database.js';
import { createSignupFlow } from '../src/signup-flow.js';
import { createKyc } from '../src/kyc.js';
import { createAdminKyc } from '../src/admin-kyc.js';
import { createWallet } from '../src/wallet.js';
import { validSignature } from '../src/razorpay.js';
import { createPlatform } from '../src/platform.js';
import { createCalls } from '../src/calls.js';
import { createSafety } from '../src/safety.js';
import { createWithdrawals } from '../src/withdrawals.js';
import { purgeExpiredRecordings } from '../src/recordings.js';
import { purgeExpiredTracks } from '../src/call-audio.js';

const connectionString = process.env.SUKOON_AUTH_TEST_DATABASE_URL;
const profile = {
  fullName: 'Sukoon Tester', email: 'signup@example.com', phone: '+919876543248',
  dateOfBirth: '1995-01-01', gender: 'other',
};
const password = { password: 'test-signup-123', confirmPassword: 'test-signup-123' };
const listenerProfile = {
  languages: ['Hindi', 'English'], about: 'I am here to make time for calm, respectful conversations.',
  topics: ['Friendship'], pricePerMinute: 10,
};
const photo = { contentType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XQAAAAASUVORK5CYII=' };

test('signup, listener verification, and wallet settlement against PostgreSQL', { skip: !connectionString }, async (t) => {
  const pool = new pg.Pool({ connectionString });
  t.after(() => pool.end());
  execFileSync(process.execPath, ['src/migrate.js'], { env: { ...process.env, DATABASE_URL: connectionString } });
  execFileSync(process.execPath, ['src/migrate.js'], { env: { ...process.env, DATABASE_URL: connectionString } });
  const adminCredentials = { email: 'kyc-admin@example.com', password: 'admin-test-fixture-password' };
  execFileSync(process.execPath, ['src/admin-bootstrap.js'], { env: { ...process.env, DATABASE_URL: connectionString,
    SUKOON_ADMIN_EMAIL: adminCredentials.email, SUKOON_ADMIN_PASSWORD: adminCredentials.password } });

  let now = Date.now();
  let sent = 0;
  const objects = new Map();
  const removed = [];
  const recordingStorage = {
    stream: async (path) => new Blob([objects.get(path) ?? 'fictional audio fixture']).stream(),
    write: async (path, bytes) => objects.set(path, bytes),
    remove: async (path) => { objects.delete(path); removed.push(path); },
  };
  const storage = {
    uploadUrl: async (path) => `https://storage.example.com/upload/${path}`,
    fileInfo: async (path) => objects.get(path) ?? null,
    previewUrl: async (path) => `https://storage.example.com/preview/${path}`,
  };
  const sign = (data) => createHmac('sha256', 'gateway-test-secret').update(data).digest('hex');
  let payment;
  let providerRefund;
  let orders = 0;
  const gateway = {
    keyId: 'rzp_test_fixture',
    order: async (amount, receipt) => ({ id: `order_Test${++orders}`, amount, receipt, currency: 'INR' }),
    payment: async () => payment,
    refund: async () => providerRefund,
    verifyCheckout: (orderId, paymentId, signature) => validSignature('gateway-test-secret', `${orderId}|${paymentId}`, signature),
    verifyWebhook: (body, signature) => validSignature('gateway-test-secret', body, signature),
  };
  const otp = { send: async () => { sent += 1; }, verify: async (_phone, code) => code === '182034' };
  const app = createApp({
    saveDraft: (role, fields) => createSignupDraft(pool, role, fields),
    signupFlow: createSignupFlow({ pool, otp, clock: () => now }), accounts: createAccounts({ pool }),
    kyc: createKyc({ pool, storage, key: Buffer.alloc(32, 33) }),
    admin: createAdminKyc({ pool, storage, key: Buffer.alloc(32, 33), recordingStorage, gateway }),
    adminOrigins: ['https://sukoon-admin.example.com'],
    wallet: createWallet({ pool, gateway }),
    platform: createPlatform(pool),
    calls: createCalls({ pool, recordingStorage }),
    safety: createSafety(pool),
    withdrawals: createWithdrawals(pool),
  });
  const server = await new Promise((resolve, reject) => {
    const httpServer = app.listen(0, '127.0.0.1', () => resolve(httpServer));
    httpServer.once('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const adminOrigin = 'https://sukoon-admin.example.com';
  const preflight = (origin) => fetch(`http://127.0.0.1:${server.address().port}/admin/login`, {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  const allowed = await preflight(adminOrigin);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-origin'), adminOrigin);
  assert.equal(allowed.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
  assert.equal((await preflight('https://unlisted.example.com')).headers.get('access-control-allow-origin'), null);
  const unauthenticated = await fetch(`http://127.0.0.1:${server.address().port}/admin/overview`, { headers: { Origin: adminOrigin } });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get('access-control-allow-origin'), adminOrigin);
  async function call(path, status, body, { token, method = body ? 'POST' : 'GET', headers = {}, target = server } = {}) {
    const root = ['/kyc/', '/admin/', '/wallet', '/platform/', '/calls', '/safety/', '/withdrawals'].some((prefix) => path.startsWith(prefix)) ? '' : '/auth';
    const response = await fetch(`http://127.0.0.1:${target.address().port}${root}${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(result)}`);
    return result;
  }

  const seeker = await call('/signup/user/step1', 201, profile);
  assert.equal(seeker.phoneOtpRequired, true);
  const listener = await call('/signup/listener/step1', 201, { ...profile, photo });
  await call('/signup/user/complete', 409, { draftId: seeker.draftId, ...password });
  await call('/otp/send', 409, { draftId: listener.draftId });
  await call('/signup/listener/step2', 204, { draftId: listener.draftId, ...listenerProfile }, { method: 'PATCH' });

  await call('/otp/send', 200, { draftId: seeker.draftId });
  await call('/otp/send', 200, { draftId: seeker.draftId });
  const cooldown = await call('/otp/resend', 429, { draftId: seeker.draftId });
  assert.equal(cooldown.code, 'OTP_COOLDOWN');
  assert.equal(sent, 1);
  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await call('/otp/verify', 400, { draftId: seeker.draftId, code: '000000' })).code, 'INCORRECT_CODE');
  }
  assert.equal((await call('/otp/verify', 429, { draftId: seeker.draftId, code: '000000' })).code, 'OTP_LOCKED');
  assert.equal((await call('/otp/send', 429, { draftId: listener.draftId })).code, 'OTP_LOCKED');
  now += 901_000;
  await call('/otp/resend', 200, { draftId: seeker.draftId });
  await call('/otp/verify', 200, { draftId: seeker.draftId, code: '182034' });
  const userSession = await call('/signup/user/complete', 201, { draftId: seeker.draftId, ...password });
  assert.equal(userSession.user.role, 'user');
  assert.equal((await pool.query('SELECT balance_paise FROM wallets WHERE account_id = $1', [userSession.user.id])).rows[0].balance_paise, '0');
  await call('/signup/user/step1', 409, profile);

  now += 31_000;
  await call('/otp/send', 200, { draftId: listener.draftId });
  await call('/otp/verify', 200, { draftId: listener.draftId, code: '182034' });
  await call('/signup/listener/password', 204, { draftId: listener.draftId, ...password });
  const commission = await call('/signup/listener/commission', 200);
  await pool.query('INSERT INTO commission_rules (rate_bps) VALUES (2500)');
  assert.equal((await call('/signup/listener/agree-commission', 409, { draftId: listener.draftId, accepted: true, ...commission })).code, 'COMMISSION_CHANGED');
  const agreed = await call('/signup/listener/agree-commission', 201, { draftId: listener.draftId, accepted: true, commissionRateBps: 2500 });
  assert.equal(agreed.user.status, 'inactive');
  assert.equal((await pool.query('SELECT commission_rate_bps FROM listener_profiles WHERE account_id = $1', [agreed.user.id])).rows[0].commission_rate_bps, 2500);

  await call('/kyc/status', 401);
  await call('/kyc/status', 403, undefined, userSession);
  const before = await call('/kyc/status', 200, undefined, agreed);
  assert.deepEqual(before, { documents: { status: 'not_submitted' }, bank: { status: 'not_submitted' }, accountStatus: 'inactive', dateOfBirth: '1995-01-01' });
  const contentType = 'application/pdf';
  const size = 3000;
  const government = await call('/kyc/uploads', 201, { kind: 'government_id', contentType, sizeBytes: size }, agreed);
  const tax = await call('/kyc/uploads', 201, { kind: 'tax_id', contentType, sizeBytes: size }, agreed);
  const documents = { governmentUploadId: government.uploadId, taxUploadId: tax.uploadId, dateOfBirth: '1995-01-01' };
  await call('/kyc/submit', 409, { documents }, agreed);
  for (const upload of [government, tax]) {
    objects.set(new URL(upload.uploadUrl).pathname.slice('/upload/'.length), { size, contentType });
  }
  const submitted = await call('/kyc/submit', 200, { documents }, agreed);
  assert.equal(submitted.documents.status, 'under_review');
  assert.equal(submitted.bank.status, 'not_submitted');
  await call('/kyc/submit', 409, { documents }, agreed);
  await call(`/kyc/uploads/${government.uploadId}/preview`, 200, undefined, agreed);
  const bank = { accountHolder: 'Test Account', accountNumber: '1234567890', ifsc: 'TEST0123456' };
  const bankSubmitted = await call('/kyc/submit', 200, { bank }, agreed);
  assert.deepEqual({ status: bankSubmitted.bank.status, lastFour: bankSubmitted.bank.accountLastFour }, { status: 'under_review', lastFour: '7890' });
  assert.ok(!JSON.stringify(bankSubmitted).includes(bank.accountNumber));
  const encrypted = (await pool.query("SELECT encrypted_bank_details FROM kyc_submissions WHERE group_type = 'bank'")).rows[0].encrypted_bank_details;
  assert.ok(encrypted.startsWith('v1.') && !encrypted.includes(bank.accountNumber));
  assert.equal((await call('/kyc/status', 200, undefined, agreed)).accountStatus, 'inactive');

  const admin = await call('/admin/login', 200, adminCredentials);
  assert.equal((await call('/platform/appearance', 200)).accentColor, '#2D6A63');
  await call('/admin/appearance', 401, { accentColor: '#355892' }, { ...userSession, method: 'PATCH' });
  await call('/admin/appearance', 400, { accentColor: 'invalid' }, { ...admin, method: 'PATCH' });
  assert.equal((await call('/admin/appearance', 200, { accentColor: '#355892' }, { ...admin, method: 'PATCH' })).accentColor, '#355892');
  assert.equal((await call('/platform/appearance', 200)).accentColor, '#355892');
  assert.equal((await pool.query('SELECT count(*) FROM appearance_audit WHERE new_color = $1', ['#355892'])).rows[0].count, '1');
  await call('/admin/kyc', 401, undefined, agreed);
  await call('/me', 401, undefined, admin);
  assert.equal((await call('/admin/kyc', 200, undefined, admin)).records.length, 2);
  const reviewPath = `/admin/kyc/${agreed.user.id}`;
  const review = await call(reviewPath, 200, undefined, admin);
  assert.equal(review.bank.accountHolder, bank.accountHolder);
  assert.ok(!JSON.stringify(review).includes(bank.accountNumber));
  await call(`${reviewPath}/documents/${government.uploadId}/preview`, 200, undefined, admin);
  async function decide(group, status, expectedStatus, expected, reason) {
    return call(reviewPath, expected, { group, status, expectedStatus, reason }, { ...admin, method: 'PATCH' });
  }
  assert.equal((await decide('documents', 'verified', 'under_review', 200)).accountStatus, 'inactive');
  assert.equal((await decide('bank', 'verified', 'under_review', 200)).accountStatus, 'active');
  await decide('bank', 'rejected', 'under_review', 409, 'Details require another check.');
  await pool.query('UPDATE listener_profiles SET online = true WHERE account_id = $1', [agreed.user.id]);
  assert.equal((await decide('bank', 'rejected', 'verified', 200, 'Details require another check.')).accountStatus, 'inactive');
  const rejected = await call('/kyc/status', 200, undefined, agreed);
  assert.equal(rejected.bank.rejectionReason, 'Details require another check.');
  assert.equal((await pool.query('SELECT online FROM listener_profiles WHERE account_id = $1', [agreed.user.id])).rows[0].online, false);
  assert.equal((await call('/kyc/submit', 200, { bank }, agreed)).bank.status, 'under_review');
  assert.equal((await pool.query('SELECT count(*) FROM kyc_audit_log')).rows[0].count, '4');
  await assert.rejects(pool.query('DELETE FROM kyc_audit_log'), /append-only/);

  await call('/wallet', 403, undefined, agreed);
  assert.deepEqual(await call('/wallet', 200, undefined, userSession), { currency: 'INR', balancePaise: '0', transactions: [], page: 1, hasMore: false });
  const topupInput = { requestId: randomUUID(), amountPaise: 5000, method: 'upi' };
  await call('/wallet/topup/initiate', 400, { ...topupInput, amountPaise: 4999 }, userSession);
  const topup = await call('/wallet/topup/initiate', 200, topupInput, userSession);
  assert.deepEqual(await call('/wallet/topup/initiate', 200, topupInput, userSession), topup);
  assert.equal(orders, 1);
  await call('/wallet/topup/initiate', 409, { ...topupInput, amountPaise: 5100 }, userSession);
  assert.equal((await call('/wallet', 200, undefined, userSession)).transactions[0].status, 'pending');
  payment = { id: 'pay_Test', order_id: topup.orderId, amount: 5000, currency: 'INR', status: 'authorized' };
  const confirmation = { topupId: topup.topupId, paymentId: payment.id, signature: sign(`${topup.orderId}|${payment.id}`) };
  await call('/wallet/topup/confirm', 400, { ...confirmation, signature: '0'.repeat(64) }, userSession);
  await call('/wallet/topup/confirm', 409, confirmation, userSession);
  payment.status = 'captured';
  payment.amount = 5100;
  await call('/wallet/topup/confirm', 409, confirmation, userSession);
  payment.amount = 5000;
  const event = { event: 'payment.captured', payload: { payment: { entity: payment } } };
  await call('/wallet/webhooks/razorpay', 400, event, { headers: { 'X-Razorpay-Signature': '0'.repeat(64) } });
  const notify = () => call('/wallet/webhooks/razorpay', 204, event, { headers: { 'X-Razorpay-Signature': sign(JSON.stringify(event)) } });
  await Promise.all([notify(), call('/wallet/topup/confirm', 200, confirmation, userSession), notify()]);
  const wallet = await call('/wallet', 200, undefined, userSession);
  assert.equal(wallet.balancePaise, '5000');
  assert.equal(wallet.transactions.length, 1);
  assert.equal(wallet.transactions[0].status, 'successful');
  const { notifications } = await call('/platform/notifications', 200, undefined, userSession);
  assert.equal(notifications.length, 1);
  await call('/platform/notifications/' + notifications[0].id, 404, {}, { ...agreed, method: 'PATCH' });
  await call('/platform/notifications/' + notifications[0].id, 204, {}, { ...userSession, method: 'PATCH' });
  assert.equal((await call('/platform/notifications', 200, undefined, userSession)).notifications[0].read, true);
  await assert.rejects(pool.query("UPDATE wallet_transactions SET amount_paise = 100"), /append-only/);
  await assert.rejects(pool.query("INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id) VALUES ($1, 'call_charge', -5010, $2)",
    [userSession.user.id, randomUUID()]), { code: '23514' });
  assert.equal((await call('/wallet', 200, undefined, userSession)).balancePaise, '5000');

  assert.equal((await decide('bank', 'verified', 'under_review', 200)).accountStatus, 'active');
  await call('/platform/presence', 200, { online: true }, { ...agreed, method: 'PATCH' });
  const requestCall = { listenerId: agreed.user.id, consent: true, ratePaise: 1000 };
  await call('/calls', 409, { ...requestCall, ratePaise: 500 }, userSession);
  const opened = (await call('/calls', 201, requestCall, userSession)).call;
  assert.equal(opened.status, 'ringing');
  assert.equal(opened.billingIntervalSeconds, 60);
  await call('/platform/listener-price', 403, { pricePerMinute: 11 }, { ...userSession, method: 'PATCH' });
  await call('/platform/listener-price', 409, { pricePerMinute: 11 }, { ...agreed, method: 'PATCH' });
  const adminPatch = { ...admin, method: 'PATCH' };
  const billing = { defaultPriceRupees: 12, minimumBalancePaise: 4100, intervalSeconds: 30, warningSeconds: 45 };
  await call('/admin/call-billing', 401, billing, { ...userSession, method: 'PATCH' });
  await call('/admin/call-billing', 400, { ...billing, intervalSeconds: 45 }, adminPatch);
  await call('/admin/call-billing', 200, billing, adminPatch);
  assert.deepEqual(await call('/platform/call-billing', 200), billing);
  await call('/admin/commission', 401, { rateBps: 2000 }, { ...userSession, method: 'PATCH' });
  await call('/admin/commission', 400, { rateBps: 10001 }, adminPatch);
  await call('/admin/commission', 204, { rateBps: 1800 }, adminPatch);
  const defaultRule = await call('/admin/commission', 200, undefined, admin);
  assert.equal(defaultRule.commissionRateBps, 1800);
  assert.equal(defaultRule.history[0].changedBy, adminCredentials.email);
  await call('/admin/commission', 204, { listenerId: agreed.user.id, rateBps: 3000 }, adminPatch);
  assert.equal((await call('/admin/commission', 200, undefined, admin)).listeners[0].overrideBps, 3000);
  await assert.rejects(pool.query('UPDATE commission_rules SET rate_bps=1'), /append-only/);
  await call('/calls', 409, requestCall, userSession);
  assert.equal((await call('/calls/current', 200, undefined, agreed)).call.id, opened.id);
  const path = '/calls/' + opened.id;
  await call(path + '/control', 404, { action: 'accept' }, userSession);
  await call(path, 401, undefined, admin);
  assert.equal((await call(path + '/control', 200, { action: 'accept' }, agreed)).call.status, 'accepted');
  await call(path + '/control', 200, { action: 'accept' }, agreed);
  const acceptedNotices = (await call('/platform/notifications', 200, undefined, userSession))
    .notifications.filter(({ kind }) => kind === 'call');
  assert.equal(acceptedNotices.length, 1);
  await call('/platform/notifications/' + acceptedNotices[0].id, 404, {}, { ...agreed, method: 'PATCH' });
  await call(path + '/signals', 404, { kind: 'offer', payload: { sdp: 'v=0\r\n' } }, agreed);
  await call(path + '/signals', 204, { kind: 'offer', payload: { sdp: 'v=0\r\n' } }, userSession);
  await call(path + '/signals', 204, { kind: 'answer', payload: { sdp: 'v=0\r\n' } }, agreed);
  assert.equal((await call(path, 200, undefined, agreed)).signals[0].kind, 'offer');
  assert.equal((await call(path + '/control', 200, { action: 'ready' }, agreed)).call.status, 'accepted');
  assert.equal((await call(path + '/control', 200, { action: 'ready' }, userSession)).call.status, 'connected');
  await new Promise((resolve) => setTimeout(resolve, 30));
  const settled = (await Promise.all([call(path + '/control', 200, { action: 'hangup' }, userSession),
    call(path + '/control', 200, { action: 'hangup' }, agreed)]))[0].call;
  assert.equal(settled.status, 'completed');
  assert.equal(settled.grossPaise, '1000');
  assert.equal(settled.billingIntervalSeconds, 60);
  assert.equal(settled.earningPaise, '750');
  await assert.rejects(pool.query('UPDATE voice_calls SET commission_bps=9999 WHERE id=$1', [opened.id]), /fixed when a call starts/);
  await assert.rejects(pool.query('UPDATE voice_calls SET gross_paise=9999 WHERE id=$1', [opened.id]), /settled call billing is immutable/i);
  assert.deepEqual((await call(path, 200, undefined, userSession)).signals, []);
  const listenerHistory = (await call('/calls/history', 200, undefined, agreed)).calls[0];
  assert.equal(listenerHistory.id, opened.id);
  assert.equal(listenerHistory.peerName, 'Sukoon');
  assert.equal((await call('/wallet', 200, undefined, userSession)).balancePaise, '4000');

  await call('/withdrawals', 403, undefined, userSession);
  await call('/admin/withdrawals', 401, undefined, agreed);
  assert.equal((await call('/withdrawals', 200, undefined, agreed)).availablePaise, '750');
  await pool.query(`INSERT INTO voice_calls (seeker_id,listener_id,status,rate_paise,commission_bps,ended_at,gross_paise,commission_paise)
    VALUES ($1,$2,'completed',1000,2500,now(),100000,25000)`, [userSession.user.id, agreed.user.id]);
  const earning = await call('/withdrawals', 200, undefined, agreed);
  assert.equal(earning.availablePaise, '75750');
  assert.equal(earning.todayPaise, '75750');
  const settledEarning = earning.calls.find(({ id }) => id === opened.id);
  assert.equal(settledEarning.seekerName, 'Sukoon T.');
  assert.equal(settledEarning.commissionPaise, '250');
  assert.equal(settledEarning.commissionBps, 2500);
  assert.match(earning.bank.bankLastFour, /^\d{4}$/);
  await call('/admin/withdrawal-policy', 200, { minimumPaise: 50000, feeBps: 250 }, { ...admin, method: 'PATCH' });
  assert.equal((await pool.query('SELECT after_fee_bps FROM withdrawal_policy_audit')).rows[0].after_fee_bps, 250);
  const payout = { requestId: randomUUID(), amountPaise: 50000, feePaise: 1250, bankRevision: earning.bank.bankRevision };
  await call('/withdrawals', 409, { ...payout, feePaise: 0 }, agreed);
  await call('/withdrawals', 409, { ...payout, bankRevision: 'old' }, agreed);
  const first = await call('/withdrawals', 201, payout, agreed);
  const retries = await Promise.all([call('/withdrawals', 200, payout, agreed), call('/withdrawals', 200, payout, agreed)]);
  assert.ok(retries.every((result) => result.id === first.id));
  assert.equal(first.netPaise, '48750');
  await call('/withdrawals', 409, { ...payout, requestId: randomUUID() }, agreed);
  assert.equal((await call('/withdrawals', 200, undefined, agreed)).availablePaise, '25750');
  const queue = await call('/admin/withdrawals?status=pending', 200, undefined, admin);
  assert.equal(queue.withdrawals[0].id, first.id);
  assert.equal((await call('/admin/overview', 200, undefined, admin)).pendingWithdrawals, 1);
  await call('/admin/withdrawals/' + first.id + '/reject', 200, { detail: 'Test bank correction.' }, admin);
  assert.equal((await call('/withdrawals', 200, undefined, agreed)).availablePaise, '75750');
  const second = await call('/withdrawals', 201, { ...payout, requestId: randomUUID() }, agreed);
  const payoutPath = '/admin/withdrawals/' + second.id;
  await call(payoutPath + '/complete', 409, { detail: 'BANK-TEST-123' }, admin);
  await call(payoutPath + '/approve', 200, {}, admin);
  await call(payoutPath + '/complete', 400, { detail: '' }, admin);
  assert.equal((await call(payoutPath + '/complete', 200, { detail: 'BANK-TEST-123' }, admin)).status, 'completed');
  await call(payoutPath + '/complete', 409, { detail: 'BANK-TEST-123' }, admin);
  assert.equal((await call('/withdrawals', 200, undefined, agreed)).availablePaise, '25750');
  assert.equal((await call('/platform/notifications', 200, undefined, agreed)).notifications.filter(({ kind }) => kind === 'withdrawal').length, 3);
  await assert.rejects(pool.query('DELETE FROM withdrawal_audit'), /append-only/);

  const credentials = { identifier: profile.email, password: password.password };
  assert.equal((await call('/login', 409, credentials)).code, 'LOGIN_ROLE_REQUIRED');
  const login = await call('/login', 200, { ...credentials, role: 'listener' });
  assert.equal((await call('/me', 200, undefined, login)).user.id, agreed.user.id);
  await call('/logout', 204, {}, login);
  await call('/me', 401, undefined, login);

  const feedback = `/safety/calls/${opened.id}`;
  const listing = '/safety/listeners/' + agreed.user.id + '/reviews';
  await call(feedback + '/review', 400, { rating: 0 }, userSession);
  await call(feedback + '/review', 409, { rating: 4 }, agreed);
  await call(feedback + '/review', 201, { rating: 5, tags: ['Friendly'], text: 'Demo feedback.' }, userSession);
  await call(feedback + '/review', 409, { rating: 5 }, userSession);
  assert.equal((await call(listing, 200, undefined, userSession)).reviews[0].rating, 5);
  assert.equal((await call('/platform/listeners', 200, undefined, userSession)).listeners[0].reviewCount, 1);
  await call(`/admin/reviews/${opened.id}`, 204, { visible: false, note: 'Testing review visibility.' }, { ...admin, method: 'PATCH' });
  assert.deepEqual((await call(listing, 200, undefined, userSession)).reviews, []);
  assert.equal((await call('/platform/listeners', 200, undefined, userSession)).listeners[0].rating, null);
  await call(`/admin/reviews/${opened.id}`, 204, { visible: true, note: 'Restore test review.' }, { ...admin, method: 'PATCH' });
  assert.equal((await call(listing, 200, undefined, userSession)).reviews.length, 1);
  await call(feedback + '/report', 400, { reason: 'other' }, userSession);
  const report = await call(feedback + '/report', 201, { reason: 'unsafe', description: 'Demo incident.' }, userSession);
  await call(feedback + '/report', 409, { reason: 'fraud' }, userSession);
  const priority = await call(feedback + '/report', 201, { reason: 'abuse', description: 'Demo incident.' }, agreed);
  await pool.query(`INSERT INTO call_recordings (call_id,object_path,content_type)
    VALUES ($1,'fixture-current','audio/wav')`, [opened.id]);
  await call('/admin/recordings', 401, undefined, agreed);
  const recordingList = await call('/admin/recordings?status=available&search=' + opened.id, 200, undefined, admin);
  assert.equal(recordingList.recordings[0].callId, opened.id);
  assert.equal(Object.hasOwn(recordingList.recordings[0], 'objectPath'), false);
  const playbackPath = '/admin/reports/' + priority.id + '/recording';
  await call(playbackPath, 403, undefined, admin);
  await pool.query('UPDATE admin_accounts SET can_play_recordings=true WHERE email=$1', [adminCredentials.email]);
  assert.equal((await call('/admin/reports/' + priority.id, 200, undefined, admin)).report.recordingAvailable, true);
  const playback = await fetch(`http://127.0.0.1:${server.address().port}${playbackPath}`, { headers: { Authorization: 'Bearer ' + admin.token } });
  assert.equal(playback.status, 200);
  assert.equal(await playback.text(), 'fictional audio fixture');
  assert.equal((await pool.query('SELECT count(*) FROM recording_access_log')).rows[0].count, '1');
  await call('/admin/reports/' + priority.id, 204, { action: 'resolve', note: 'Fixture reviewed.' }, adminPatch);
  await call(playbackPath, 404, undefined, admin);
  await pool.query(`UPDATE call_recordings SET created_at=now()-interval '91 days' WHERE call_id=$1`, [opened.id]);
  await purgeExpiredRecordings(pool, recordingStorage);
  assert.deepEqual(removed, ['fixture-current']);
  assert.equal((await call('/admin/recordings?status=deleted', 200, undefined, admin)).recordings.length, 1);
  await call('/admin/reports', 401, undefined, userSession);
  assert.equal((await call('/admin/reports?status=resolved&q=' + priority.id, 200, undefined, admin)).reports[0].id, priority.id);
  assert.deepEqual((await call('/admin/reports?status=priority&q=' + priority.id, 200, undefined, admin)).reports, []);
  await call('/admin/reviews?status=invalid', 400, undefined, admin);
  const searchedReviews = await call('/admin/reviews?status=visible&q=Sukoon', 200, undefined, admin);
  assert.ok(searchedReviews.reviews.some(({ id }) => id === opened.id));
  assert.equal(searchedReviews.hasMore, false);
  assert.deepEqual((await call('/admin/reviews?status=hidden&page=2', 200, undefined, admin)).reviews, []);
  assert.equal((await call('/admin/reports/' + priority.id, 200, undefined, admin)).report.priority, true);
  for (const action of ['investigate', 'warn']) {
    await call('/admin/reports/' + report.id, 204, { action, note: 'Demo moderator note.' }, { ...admin, method: 'PATCH' });
  }
  const halfMinuteCall = { ...requestCall, billingIntervalSeconds: 30 };
  assert.equal((await call('/calls', 409, requestCall, userSession)).code, 'RATE_CHANGED');
  assert.equal((await call('/calls', 409, halfMinuteCall, userSession)).code, 'INSUFFICIENT_BALANCE');
  await call('/admin/call-billing', 200, { ...billing, minimumBalancePaise: 0 }, adminPatch);
  const halfMinute = (await call('/calls', 201, { ...halfMinuteCall, recordingConsent: true }, userSession)).call;
  assert.equal(halfMinute.recordingRequested, true);
  assert.equal(halfMinute.recordingConsented, false);
  const halfPath = '/calls/' + halfMinute.id + '/control';
  assert.equal((await call(halfPath, 200, { action: 'accept', recordingConsent: true }, agreed)).call.recordingConsented, true);
  await call(halfPath, 200, { action: 'ready' }, agreed);
  await call(halfPath, 200, { action: 'ready' }, userSession);
  assert.equal((await call(halfPath, 200, { action: 'stop_recording' }, agreed)).call.recordingStopped, true);
  assert.equal((await call('/calls/' + halfMinute.id, 200, undefined, userSession)).call.recordingStopped, true);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const halfSettled = (await call(halfPath, 200, { action: 'hangup' }, userSession)).call;
  assert.equal(halfSettled.grossPaise, '500');
  assert.equal(halfSettled.billingWarningSeconds, 45);
  const audio = Buffer.from('1a45dfa301020304','hex');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const upload = (id, token) => fetch(origin+'/calls/'+id+'/recording?startOffsetMs=1', {
    method:'PUT', headers:{Authorization:'Bearer '+token,'Content-Type':'audio/webm'},body:audio,
  });
  assert.equal((await upload(opened.id,userSession.token)).status,409);
  assert.equal((await upload(halfMinute.id,admin.token)).status,401);
  assert.equal((await upload(halfMinute.id,userSession.token)).status,204);
  assert.equal((await upload(halfMinute.id,agreed.token)).status,204);
  const superPath = '/admin/recordings/'+halfMinute.id;
  const readTrack = (token, action) => fetch(origin+superPath+'/seeker/'+action,{headers:{Authorization:'Bearer '+token}});
  assert.equal((await readTrack(userSession.token,'play')).status,401);
  assert.equal((await readTrack(admin.token,'play')).status,403);
  await pool.query('UPDATE admin_accounts SET can_manage_recordings=true WHERE email=$1',[adminCredentials.email]);
  assert.deepEqual(Buffer.from(await (await readTrack(admin.token,'play')).arrayBuffer()),audio);
  await pool.query(`INSERT INTO safety_reports(call_id,reporter_id,reported_id,reason,priority,status,resolution_note,resolved_at)
    VALUES($1,$2,$3,'abuse',false,'resolved','Fictional case resolved.',now())`,[halfMinute.id,userSession.user.id,agreed.user.id]);
  const downloadAudio = await readTrack(admin.token,'download');
  assert.equal(downloadAudio.status,200);
  assert.match(downloadAudio.headers.get('content-disposition'),/^attachment/);
  assert.deepEqual(Buffer.from(await downloadAudio.arrayBuffer()),audio);
  assert.deepEqual(Buffer.from(await (await readTrack(admin.token,'play')).arrayBuffer()),audio);
  await pool.query("UPDATE call_recording_tracks SET expires_at=now()-interval '1 second' WHERE call_id=$1 AND speaker='listener'",[halfMinute.id]);
  assert.equal((await fetch(origin+superPath+'/listener/play',{headers:{Authorization:'Bearer '+admin.token}})).status,404);
  await purgeExpiredTracks(pool, recordingStorage);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM call_recording_track_audit WHERE call_id=$1 AND action='expire'",[halfMinute.id])).rows[0].count,1);
  await call(superPath,204,{reason:'Fictional cleanup.'},{...admin,method:'DELETE'});
  await pool.query('DELETE FROM safety_reports WHERE call_id=$1',[halfMinute.id]);
  assert.equal((await readTrack(admin.token,'play')).status,404);
  await assert.rejects(pool.query('DELETE FROM call_recording_track_audit'), /append-only/);
  assert.equal((await call('/wallet', 200, undefined, userSession)).balancePaise, '3500');
  assert.equal((await call('/platform/listener-price', 200, { pricePerMinute: 12 }, { ...agreed, method: 'PATCH' })).pricePaise, 1200);
  assert.equal((await call('/calls', 409, halfMinuteCall, userSession)).code, 'RATE_CHANGED');
  await call('/platform/listener-price', 200, { pricePerMinute: 10 }, { ...agreed, method: 'PATCH' });
  assert.equal((await pool.query('SELECT count(*) FROM call_billing_policy_audit')).rows[0].count, '2');
  const guidelines = '## Respect others\nReport abusive behaviour from call details.';
  await call('/admin/guidelines', 401, { body: guidelines }, { ...userSession, method: 'PATCH' });
  await call('/admin/guidelines', 400, { body: 'Short' }, adminPatch);
  await call('/admin/guidelines', 200, { body: guidelines }, adminPatch);
  assert.deepEqual(await call('/platform/guidelines', 200), { body: guidelines });
  await assert.rejects(pool.query('DELETE FROM community_guidelines'), /append-only/);
  const forced = (await call('/calls', 201, halfMinuteCall, userSession)).call;
  assert.equal((await pool.query('SELECT commission_bps FROM voice_calls WHERE id=$1', [forced.id])).rows[0].commission_bps, 3000);
  const forcePath = `/admin/calls/${forced.id}/force-end`;
  await call(forcePath, 401, { confirmation: 'END', note: 'Demo moderation.' }, userSession);
  await call(forcePath, 400, { confirmation: 'YES', note: 'Demo moderation.' }, admin);
  await call(forcePath, 204, { confirmation: 'END', note: 'Demo moderation.' }, admin);
  assert.equal((await call(`/calls/${forced.id}`, 200, undefined, userSession)).call.endReason, 'moderation');
  assert.equal((await pool.query('SELECT count(*) FROM call_admin_actions')).rows[0].count, '1');
  const userDetail = '/admin/users/' + userSession.user.id;
  const listenerDetail = '/admin/listeners/' + agreed.user.id;
  await call(userDetail, 401, undefined, userSession);
  await call('/admin/users/' + agreed.user.id, 404, undefined, admin);
  assert.equal((await call(userDetail, 200, undefined, admin)).balancePaise, '3500');
  const searched = await call('/admin/directory?role=user&search=' + encodeURIComponent(userSession.user.phone), 200, undefined, admin);
  assert.equal(searched.accounts[0].id, userSession.user.id);
  assert.equal(searched.accounts[0].totalSpentPaise, '1500');
  assert.deepEqual((await call('/admin/directory?role=user&page=2', 200, undefined, admin)).accounts, []);
  const indiaJoined = new Date(searched.accounts[0].createdAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
  const filters = '&from=' + indiaJoined + '&to=' + indiaJoined + '&minSpendPaise=1500';
  assert.equal((await call('/admin/directory?role=user' + filters, 200, undefined, admin)).accounts[0].id, userSession.user.id);
  assert.deepEqual((await call('/admin/directory?role=user&minSpendPaise=1501', 200, undefined, admin)).accounts, []);
  await call('/admin/directory?role=user&from=2026-02-30', 400, undefined, admin);
  await call('/admin/directory?role=user&format=csv', 401, undefined, userSession);
  const exported = await fetch(`http://127.0.0.1:${server.address().port}/admin/directory?role=user&format=csv${filters}`, {
    headers: { Authorization: 'Bearer ' + admin.token },
  });
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /^text\/csv/);
  const csv = await exported.text();
  assert.ok(csv.includes(userSession.user.id));
  assert.ok(!csv.includes(userSession.user.phone));
  assert.ok(!csv.includes(userSession.user.email));
  assert.equal((await pool.query('SELECT account_count FROM admin_directory_exports')).rows[0].account_count, 1);
  await assert.rejects(pool.query('DELETE FROM admin_directory_exports'), /append-only/);
  assert.ok((await call(userDetail + '/wallet', 200, undefined, admin)).rows.some(({ kind }) => kind === 'call_charge'));
  assert.ok((await call(userDetail + '/calls', 200, undefined, admin)).rows.some(({ id }) => id === forced.id));
  assert.equal((await call(listenerDetail, 200, undefined, admin)).verified, true);
  assert.deepEqual(Object.keys((await call(listenerDetail + '/bank', 200, undefined, admin)).rows[0]).sort(),
    ['createdAt', 'lastFour', 'status']);
  assert.equal((await call(listenerDetail + '/commission', 200, undefined, admin)).rows[0].rateBps, 3000);
  assert.ok((await call(listenerDetail + '/earnings', 200, undefined, admin)).rows.length > 0);
  await call(listenerDetail + '/wallet', 404, undefined, admin);
  const cancelledByAdmin = (await call('/calls', 201, halfMinuteCall, userSession)).call;
  const statusAction = { status: 'suspended', expectedStatus: 'active', reason: 'Fictional account action test.' };
  await call(userDetail + '/status', 400, { ...statusAction, reason: '' }, adminPatch);
  await call(userDetail + '/status', 409, { ...statusAction, expectedStatus: 'inactive' }, adminPatch);
  await call(userDetail + '/status', 200, statusAction, adminPatch);
  await call('/me', 401, undefined, userSession);
  assert.equal((await call('/calls/' + cancelledByAdmin.id, 200, undefined, agreed)).call.endReason, 'moderation');
  await call(userDetail + '/status', 200, { ...statusAction, status: 'active', expectedStatus: 'suspended' }, adminPatch);
  await call('/me', 401, undefined, userSession);
  const restored = await call('/login', 200, { ...credentials, role: 'user' });
  assert.equal(restored.user.id, userSession.user.id);
  userSession.token = restored.token;
  assert.equal((await pool.query('SELECT count(*) FROM admin_account_actions')).rows[0].count, '2');
  await call('/admin/analytics', 401, undefined, userSession);
  await call('/admin/analytics?metric=invalid', 400, undefined, admin);
  await call('/admin/analytics?range=3', 400, undefined, admin);
  for (const [metric, total] of [['revenue', 5000], ['calls', 3], ['users', 1], ['listeners', 1], ['commission', 25400]]) {
    const result = await call('/admin/analytics?metric=' + metric + '&range=30', 200, undefined, admin);
    assert.equal(result.points.length, 30);
    assert.equal(result.points.reduce((sum, point) => sum + Number(point.value), 0), total, metric);
    assert.ok(result.points[0].day < result.points.at(-1).day);
  }
  await assert.rejects(pool.query('DELETE FROM admin_account_actions'), /append-only/);
  const ringing = (await call('/calls', 201, halfMinuteCall, userSession)).call;
  await call(feedback + '/block', 204, {}, userSession);
  assert.equal((await call(`/calls/${ringing.id}`, 200, undefined, agreed)).call.status, 'cancelled');
  assert.deepEqual((await call('/platform/listeners', 200, undefined, userSession)).listeners, []);
  await call('/calls', 409, requestCall, userSession);
  await call('/admin/reports/' + report.id, 204, { action: 'suspend', note: 'Demo restriction.' }, { ...admin, method: 'PATCH' });
  await call('/me', 401, undefined, agreed);
  await call('/admin/reports/' + report.id, 204, { action: 'resolve', note: 'Demo resolution.' }, { ...admin, method: 'PATCH' });
  await call('/admin/reports/' + report.id, 409, { action: 'resolve', note: 'Already closed.' }, { ...admin, method: 'PATCH' });
  assert.equal((await call('/admin/reports/' + report.id, 200, undefined, admin)).report.status, 'resolved');
  await assert.rejects(pool.query('DELETE FROM safety_audit'), /append-only/);
  await call('/admin/calls?view=history', 401, undefined, userSession);
  await call('/admin/calls?view=history&status=unknown', 400, undefined, admin);
  const history = await call('/admin/calls?view=history&status=completed&q=' + opened.id, 200, undefined, admin);
  assert.equal(history.hasMore, false);
  assert.equal(history.calls.length, 1);
  assert.equal(history.calls[0].id, opened.id);
  assert.equal(BigInt(history.calls[0].grossPaise), BigInt(history.calls[0].commissionPaise) + BigInt(history.calls[0].listenerPaise));
  assert.deepEqual((await call('/admin/calls?view=active&q=' + opened.id, 200, undefined, admin)).calls, []);
  assert.deepEqual((await call('/admin/calls?view=history&page=2', 200, undefined, admin)).calls, []);

  await t.test('provider-verified refund reconciliation is authorized, audited, and idempotent', async () => {
    const reconcile = '/admin/payments/' + topup.topupId + '/reconcile-refund';
    const input = { reference: 'rfnd_Fixture1', reason: 'Fictional duplicate payment investigation.' };
    await call(reconcile, 401, input, userSession);
    await call(reconcile, 403, input, admin);
    await pool.query('UPDATE admin_accounts SET can_reconcile_refunds = true WHERE email = $1', [adminCredentials.email]);
    await call(reconcile, 400, { ...input, reason: '' }, admin);
    await call('/admin/payments?page=0', 400, undefined, admin);
    const listed = await call('/admin/payments?status=credited&q=pay_Test', 200, undefined, admin);
    assert.equal(listed.canReconcile, true);
    assert.equal(listed.payments[0].id, topup.topupId);
    providerRefund = { id: input.reference, payment_id: payment.id, currency: 'INR', amount: 100, status: 'processed' };
    assert.equal((await call(reconcile, 409, input, admin)).code, 'REFUND_PAYMENT_MISMATCH');
    providerRefund.amount = 5000;
    providerRefund.status = 'pending';
    assert.equal((await call(reconcile, 409, input, admin)).code, 'REFUND_NOT_PROCESSED');
    providerRefund.status = 'processed';
    assert.equal((await call(reconcile, 409, input, admin)).code, 'REFUND_WALLET_BALANCE');
    await pool.query("INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id) VALUES ($1, 'topup', 5000, $2)",
      [userSession.user.id, randomUUID()]);
    const balance = BigInt((await call('/wallet', 200, undefined, userSession)).balancePaise);
    await Promise.all([call(reconcile, 204, input, admin), call(reconcile, 204, input, admin)]);
    await call(reconcile, 409, { ...input, reference: 'rfnd_Fixture2' }, admin);
    const refunded = await call('/admin/payments?status=refunded', 200, undefined, admin);
    assert.equal(refunded.payments[0].refundReference, input.reference);
    assert.equal(refunded.summary.refundedPaise, '5000');
    const wallet = await call('/wallet', 200, undefined, userSession);
    assert.equal(BigInt(wallet.balancePaise), balance - 5000n);
    assert.equal(wallet.transactions.filter(({ kind }) => kind === 'refund').length, 1);
    const audit = await pool.query('SELECT reason FROM wallet_refund_reconciliations WHERE topup_id = $1', [topup.topupId]);
    assert.deepEqual(audit.rows, [{ reason: input.reason }]);
    await assert.rejects(pool.query('DELETE FROM wallet_refund_reconciliations'), /append-only/);
  });

  await t.test('direct admin wallet credit is authorized, audited, and applied once', async () => {
    const userPath = '/admin/users/' + userSession.user.id;
    const endpoint = userPath + '/wallet/credits';
    const credit = { requestId: randomUUID(), amountPaise: 12345, reason: 'Fictional wallet adjustment.' };
    await call(endpoint, 401, credit, userSession);
    assert.equal((await call(userPath, 200, undefined, admin)).canCreditWallet, false);
    await call(endpoint, 403, credit, admin);
    await pool.query('UPDATE admin_accounts SET can_credit_wallets = true WHERE email = $1', [adminCredentials.email]);
    assert.equal((await call(userPath, 200, undefined, admin)).canCreditWallet, true);
    await call(endpoint, 400, { ...credit, amountPaise: 0 }, admin);
    await call(endpoint, 400, { ...credit, reason: '  ' }, admin);
    await call('/admin/users/' + agreed.user.id + '/wallet/credits', 404, credit, admin);
    const before = BigInt((await call('/wallet', 200, undefined, userSession)).balancePaise);
    const gatewayOrders = orders;
    const [first, retry] = await Promise.all([call(endpoint, 200, credit, admin), call(endpoint, 200, credit, admin)]);
    assert.deepEqual(first, retry);
    assert.equal(BigInt(first.balancePaise), before + 12345n);
    assert.equal(orders, gatewayOrders);
    await call(endpoint, 409, { ...credit, amountPaise: 12346 }, admin);
    const wallet = await call('/wallet', 200, undefined, userSession);
    const rows = wallet.transactions.filter(({ kind }) => kind === 'admin_credit');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amountPaise, '12345');
    const audit = await pool.query(`SELECT c.reason, c.amount_paise, a.email FROM admin_wallet_credits c
      JOIN admin_accounts a ON a.id = c.admin_id WHERE c.id = $1`, [credit.requestId]);
    assert.deepEqual(audit.rows, [{ reason: credit.reason, amount_paise: '12345', email: adminCredentials.email }]);
    await assert.rejects(pool.query('DELETE FROM admin_wallet_credits'), /append-only/);
  });

  await t.test('seeker and listener can sign up without SMS in testing mode', async (t) => {
    const phoneOtpRequired = false;
    const directApp = createApp({
      phoneOtpRequired,
      saveDraft: (role, fields) => createSignupDraft(pool, role, fields),
      signupFlow: createSignupFlow({ pool, otp, phoneOtpRequired }),
      accounts: createAccounts({ pool, phoneOtpRequired }),
    });
    const target = await new Promise((resolve, reject) => {
      const httpServer = directApp.listen(0, '127.0.0.1', () => resolve(httpServer));
      httpServer.once('error', reject);
    });
    t.after(() => new Promise((resolve) => target.close(resolve)));
    const direct = (path, status, body, options) => call(path, status, body, { ...options, target });
    const details = { ...profile, email: 'direct-signup@example.com', phone: '+919876543249' };
    const underage = new Date();
    underage.setUTCFullYear(underage.getUTCFullYear() - 16);
    const rejected = await direct('/signup/user/step1', 400, { ...details, dateOfBirth: underage.toISOString().slice(0, 10) });
    assert.ok(rejected.errors.dateOfBirth);
    const draft = await direct('/signup/user/step1', 201, details);
    assert.equal(draft.phoneOtpRequired, false);
    const seeker = await direct('/signup/user/complete', 201, { draftId: draft.draftId, ...password });
    assert.equal(seeker.user.status, 'active');
    const login = await direct('/login', 200, { identifier: details.email, password: password.password });
    assert.equal(login.user.id, seeker.user.id);
    await direct('/login', 401, { identifier: details.phone, password: password.password });

    const listenerDraft = await direct('/signup/listener/step1', 201, { ...details, photo });
    const draftId = listenerDraft.draftId;
    assert.equal((await direct('/signup/listener/password', 409, { draftId, ...password })).code,
      'LISTENER_PROFILE_REQUIRED');
    await direct('/signup/listener/step2', 204, { draftId, ...listenerProfile }, { method: 'PATCH' });
    await direct('/signup/listener/password', 204, { draftId, ...password });
    const { commissionRateBps } = await direct('/signup/listener/commission', 200);
    const listener = await direct('/signup/listener/agree-commission', 201, { draftId, accepted: true, commissionRateBps });
    assert.equal(listener.user.status, 'inactive');
    const { rows } = await pool.query('SELECT phone_verified_at FROM accounts WHERE email = $1', [details.email]);
    assert.deepEqual(rows.map((row) => row.phone_verified_at), [null, null]);
    const response = await fetch(`http://127.0.0.1:${target.address().port}/auth/otp/send`, { method: 'POST' });
    assert.equal(response.status, 404);
  });
});
