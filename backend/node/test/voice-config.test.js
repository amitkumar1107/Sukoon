import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voiceConfig } from '../src/voice-config.js';

test('production requires TURN unless the explicit STUN-only test mode is set', () => {
  const env = { NODE_ENV: 'production', ENABLE_VOICE_CALLS: 'true' };
  assert.throws(() => voiceConfig(env), /require TURN/);
  assert.throws(() => voiceConfig({ ...env, WEBRTC_MODE: 'stun' }), /WEBRTC_MODE/);
  assert.deepEqual(voiceConfig({ ...env, WEBRTC_MODE: 'stun-only', WEBRTC_TURN_URLS: 'turn:relay.invalid' }), {
    enabled: true, ice: { stunUrls: ['stun:stun.l.google.com:19302'], turnUrls: [] },
  });
  assert.equal(voiceConfig({ ...env, ENABLE_VOICE_CALLS: 'false' }).enabled, false);
  assert.equal(voiceConfig({ ...env, WEBRTC_TURN_URLS: 'turn:relay.invalid', WEBRTC_TURN_SECRET: 'fixture' }).enabled, true);
});
