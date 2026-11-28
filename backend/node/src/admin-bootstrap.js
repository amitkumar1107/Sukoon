import { createPool } from './database.js';
import { hashPassword } from './credentials.js';

const email = process.env.SUKOON_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SUKOON_ADMIN_PASSWORD;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password || password.length < 14 || Buffer.byteLength(password) > 256) {
  throw new Error('Set a valid admin email and a password with at least 14 characters.');
}
const pool = createPool();
try {
  const { rowCount } = await pool.query(`INSERT INTO admin_accounts (email, password_hash, can_play_recordings, can_manage_recordings, can_reconcile_refunds, can_credit_wallets)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (email) DO NOTHING`,
  [email, await hashPassword(password), process.env.SUKOON_ADMIN_CAN_PLAY_RECORDINGS === 'true',
    process.env.SUKOON_ADMIN_CAN_MANAGE_RECORDINGS === 'true', process.env.SUKOON_ADMIN_CAN_RECONCILE_REFUNDS === 'true',
    process.env.SUKOON_ADMIN_CAN_CREDIT_WALLETS === 'true']);
  if (!rowCount) throw new Error('This admin account already exists.');
  console.log('Created a Sukoon administrator account.');
} finally {
  await pool.end();
}
