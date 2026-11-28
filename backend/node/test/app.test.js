import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';

const input = {
  fullName: 'Sukoon Tester', email: 'Demo@Example.com', phone: '+919876543210',
  dateOfBirth: '1995-01-01', gender: 'other',
};
const saved = [];
const draft = { id: '8d6d1afb-90e4-4fe3-8b76-5e1df3c49f20', expires_at: '2026-11-26T00:00:00.000Z' };
let server;

before(async () => {
  const app = createApp({ saveDraft: async (role, profile) => {
    saved.push({ role, profile });
    return profile.email === 'taken@example.com' ? { email_taken: true, phone_taken: true } : draft;
  } });
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve).once('error', reject);
  });
});

after(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
});

function post(role, body) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: server.address().port, path: `/auth/signup/${role}/step1`,
      method: 'POST', headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

test('step one saves a normalized draft and reports the default OTP policy', async () => {
  const response = await post('user', input);
  assert.equal(response.status, 201);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(response.text), { draftId: draft.id, expiresAt: draft.expires_at, phoneOtpRequired: true });
  assert.equal(saved.at(-1).role, 'user');
  assert.equal(saved.at(-1).profile.email, 'demo@example.com');
});

test('signup rejects unsupported roles, underage dates, and missing listener photos before persisting', async () => {
  const previous = saved.length;
  assert.equal((await post('admin', input)).status, 404);
  assert.equal((await post('user', { ...input, dateOfBirth: '2099-01-01' })).status, 400);
  assert.equal((await post('listener', input)).status, 400);
  assert.equal(saved.length, previous);
});

test('registered contact details return a field-specific conflict', async () => {
  const response = await post('user', { ...input, email: 'taken@example.com' });
  assert.equal(response.status, 409);
  assert.deepEqual(Object.keys(JSON.parse(response.text).errors), ['email', 'phone']);
});
