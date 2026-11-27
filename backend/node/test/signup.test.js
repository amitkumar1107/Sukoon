import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSignup } from '../src/signup.js';

const profile = {
  fullName: '  अमित  शर्मा  ',
  email: ' Test@Example.com ',
  phone: '+919876543210',
  dateOfBirth: '2008-11-25',
  gender: 'prefer_not_to_say',
};

test('the 18th birthday follows the India calendar and normalizes signup fields', () => {
  const beforeBirthday = validateSignup('user', profile, new Date('2026-11-24T18:29:59Z'));
  assert.equal(beforeBirthday.errors.dateOfBirth, 'You must be 18 or older to use Sukoon.');

  const birthday = validateSignup('user', profile, new Date('2026-11-24T18:30:00Z'));
  assert.deepEqual(birthday.errors, {});
  assert.equal(birthday.profile.fullName, 'अमित शर्मा');
  assert.equal(birthday.profile.email, 'test@example.com');
});

test('malformed dates and other invalid fields have field-specific errors', () => {
  const { errors } = validateSignup('user', {
    fullName: 'A1', email: 'missing-at', phone: '9876543210', dateOfBirth: '2000-02-30', gender: 'invalid',
  });
  assert.deepEqual(Object.keys(errors), ['fullName', 'email', 'phone', 'dateOfBirth', 'gender']);
});

test('only listener drafts require a photo, and the image type and size are checked', () => {
  const now = new Date('2026-11-25');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XQAAAAASUVORK5CYII=';
  assert.deepEqual(validateSignup('user', profile, now).errors, {});
  assert.ok(validateSignup('listener', profile, now).errors.photo);
  assert.deepEqual(validateSignup('listener', {
    ...profile, photo: { contentType: 'image/png', base64: png },
  }, now).errors, {});
  assert.ok(validateSignup('listener', {
    ...profile, photo: { contentType: 'image/jpeg', base64: png },
  }, now).errors.photo);
  assert.ok(validateSignup('user', {
    ...profile, photo: { contentType: 'image/jpeg', base64: Buffer.alloc(1024 * 1024 + 1).toString('base64') },
  }, now).errors.photo);
});
