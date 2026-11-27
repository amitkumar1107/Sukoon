import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.js';
import { createAccounts } from './accounts.js';
import { createPool, createSignupDraft } from './database.js';
import { createSignupFlow } from './signup-flow.js';
import { createSupabaseOtp } from './supabase-otp.js';
import { createKyc } from './kyc.js';
import { createKycStorage } from './kyc-storage.js';
import { createAdminKyc } from './admin-kyc.js';
import { createRazorpay } from './razorpay.js';
import { createWallet } from './wallet.js';
import { createPlatform } from './platform.js';
import { createCalls, startCallExpiry } from './calls.js';
import { createSafety } from './safety.js';
import { createWithdrawals } from './withdrawals.js';
import { createRecordingStorage, startRecordingRetention } from './recordings.js';
import { createNeonStorage } from './neon-storage.js';

const pool = createPool();
pool.on('error', (error) => console.error('Idle PostgreSQL connection failed.', error.code ?? error.name));
const port = Number(process.env.PORT ?? '8001');
const host = process.env.HOST ?? '127.0.0.1';
const callsEnabled = process.env.ENABLE_VOICE_CALLS === 'true';
const urls = (value) => (value ?? '').split(',').map((url) => url.trim()).filter(Boolean);
const adminOrigins = urls(process.env.ADMIN_WEB_ORIGINS).map((value) => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value.replace(/\/$/, '')) {
    throw new Error('ADMIN_WEB_ORIGINS must contain exact HTTPS origins.');
  }
  return url.origin;
});
const ice = { stunUrls: urls(process.env.WEBRTC_STUN_URLS), turnUrls: urls(process.env.WEBRTC_TURN_URLS), turnSecret: process.env.WEBRTC_TURN_SECRET };
if (callsEnabled && process.env.NODE_ENV === 'production' && (!ice.turnUrls.some((url) => /^turns?:/.test(url)) || !ice.turnSecret)) {
  throw new Error('Production voice calls require TURN URLs and a TURN secret.');
}
const otp = createSupabaseOtp({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY });
const priceCeiling = Number(process.env.LISTENER_PRICE_CEILING ?? '50');
if (!Number.isSafeInteger(priceCeiling) || priceCeiling < 5 || priceCeiling > 21474836) {
  throw new Error('LISTENER_PRICE_CEILING must be a supported whole-rupee amount of at least 5.');
}
const neonStorage = createNeonStorage();
const storage = neonStorage?.(process.env.KYC_BUCKET || 'uploads') ?? createKycStorage({
  url: process.env.SUPABASE_URL, secretKey: process.env.SUPABASE_SECRET_KEY, bucket: process.env.KYC_BUCKET,
});
const bankKey = process.env.KYC_BANK_ENCRYPTION_KEY ? Buffer.from(process.env.KYC_BANK_ENCRYPTION_KEY, 'base64') : null;
const recordingStorage = neonStorage
  ? neonStorage(process.env.RECORDINGS_BUCKET || 'uploads')
  : process.env.RECORDINGS_BUCKET ? createRecordingStorage({
    url: process.env.SUPABASE_URL, secretKey: process.env.SUPABASE_SECRET_KEY, bucket: process.env.RECORDINGS_BUCKET,
  }) : undefined;
const app = createApp({
  saveDraft: (role, profile) => createSignupDraft(pool, role, profile),
  signupFlow: createSignupFlow({ pool, otp, priceCeiling }),
  accounts: createAccounts({ pool }),
  kyc: createKyc({ pool, storage, key: bankKey }),
  admin: createAdminKyc({ pool, storage, key: bankKey, priceCeiling, recordingStorage }),
  adminOrigins,
  platform: createPlatform(pool, priceCeiling),
  calls: callsEnabled ? createCalls({ pool, ice, recordingStorage }) : undefined,
  safety: createSafety(pool),
  withdrawals: createWithdrawals(pool),
  readiness: async () => { await pool.query('SELECT commission_rules.changed_by, voice_calls.billing_interval_seconds, voice_calls.listener_recording_consent_at, admin_accounts.can_manage_recordings FROM commission_rules, platform_appearance, voice_calls, safety_reports, call_admin_actions, listener_withdrawals, withdrawal_policy, withdrawal_audit, withdrawal_policy_audit, call_billing_policy, call_billing_policy_audit, community_guidelines, admin_account_actions, admin_accounts, call_recordings, recording_access_log, admin_directory_exports, call_recording_tracks, call_recording_track_audit WHERE false'); },
  wallet: createWallet({ pool, gateway: createRazorpay({
    keyId: process.env.RAZORPAY_KEY_ID,
    secret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
  }) }),
});
app.use('/console', express.static(fileURLToPath(new URL('../../../frontend/admin/dist/', import.meta.url))));
const expiry = callsEnabled ? startCallExpiry(pool) : null;
const retention = recordingStorage ? startRecordingRetention(pool, recordingStorage) : null;
const server = app.listen(port, host, () => console.log(`Sukoon API listening on ${host}:${port}`));
function shutdown() {
  if (expiry) clearInterval(expiry);
  if (retention) clearInterval(retention);
  server.close(async () => { await pool.end(); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
