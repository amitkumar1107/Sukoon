import { Router } from 'express';
import { recordLoginAttempt, tokenHash } from './accounts.js';
import { digest, newSessionToken, passwordMatches } from './credentials.js';
import { inTransaction } from './database.js';
import { maskedBankDetails } from './kyc.js';
import { RequestError } from './signup-flow.js';
import { addAdminPlatformRoutes } from './platform.js';
import { addSafetyAdminRoutes } from './safety.js';
import { addWithdrawalAdminRoutes } from './withdrawals.js';
import { addCallBillingAdminRoutes } from './call-billing.js';
import { addAdminAccountRoutes } from './admin-accounts.js';
import { addAdminRecordingRoutes } from './recordings.js';
import { addAdminPaymentRoutes } from './admin-payments.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function missing() {
  return new RequestError(404, 'KYC_RECORD_NOT_FOUND', 'This verification record could not be found.');
}

export function createAdminKyc({ pool, storage, key, priceCeiling = 50, recordingStorage, gateway }) {
  const router = Router();

  router.post('/login', async (request, response) => {
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const password = request.body?.password;
    if (!email || email.length > 254 || typeof password !== 'string' || !password || Buffer.byteLength(password) > 256) {
      throw new RequestError(400, 'LOGIN_FIELDS_REQUIRED', 'Enter your admin email and password.');
    }
    await recordLoginAttempt(pool, request.ip, email, 'admin');
    const { rows: [admin] } = await pool.query('SELECT * FROM admin_accounts WHERE email = $1', [email]);
    if (!await passwordMatches(password, admin?.password_hash) || !admin?.active) {
      throw new RequestError(401, 'INVALID_CREDENTIALS', 'Check your admin email and password.');
    }
    const token = newSessionToken();
    const { rows: [session] } = await pool.query(`INSERT INTO admin_sessions (token_hash, admin_id)
      VALUES ($1, $2) RETURNING expires_at`, [digest(token), admin.id]);
    response.json({ token, expiresAt: session.expires_at });
  });

  router.use(async (request, _response, next) => {
    const { rows: [admin] } = await pool.query(`SELECT a.id,a.can_play_recordings,a.can_manage_recordings,a.can_reconcile_refunds,a.can_credit_wallets FROM admin_sessions s JOIN admin_accounts a ON a.id = s.admin_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND a.active`, [tokenHash(request)]);
    if (!admin) throw new RequestError(401, 'ADMIN_SESSION_REQUIRED', 'Log in to the admin dashboard.');
    request.adminId = admin.id;
    request.canPlayRecordings = admin.can_play_recordings;
    request.canManageRecordings = admin.can_manage_recordings;
    request.canReconcileRefunds = admin.can_reconcile_refunds;
    request.canCreditWallets = admin.can_credit_wallets;
    next();
  });

  addAdminPlatformRoutes(router, pool);
  addSafetyAdminRoutes(router, pool);
  addWithdrawalAdminRoutes(router, pool);
  addCallBillingAdminRoutes(router, pool, priceCeiling);
  addAdminAccountRoutes(router, pool);
  addAdminRecordingRoutes(router, pool, recordingStorage);
  addAdminPaymentRoutes(router, pool, gateway);

  router.post('/logout', async (request, response) => {
    await pool.query('DELETE FROM admin_sessions WHERE token_hash = $1', [tokenHash(request)]);
    response.sendStatus(204);
  });

  router.get('/kyc', async (request, response) => {
    const status = request.query.status ?? 'under_review';
    const page = Number(request.query.page ?? '1');
    if (!['under_review', 'verified', 'rejected'].includes(status) || !Number.isInteger(page) || page < 1 || page > 10_000) {
      throw new RequestError(400, 'INVALID_FILTER', 'Choose a verification status and a valid page.');
    }
    const { rows } = await pool.query(`SELECT s.listener_id AS "listenerId", a.full_name AS "listenerName",
      s.group_type AS "group", s.status, s.submitted_at AS "submittedAt"
      FROM kyc_submissions s JOIN accounts a ON a.id = s.listener_id
      WHERE s.status = $1 ORDER BY s.submitted_at, s.listener_id, s.group_type LIMIT 26 OFFSET $2`, [status, (page - 1) * 25]);
    response.json({ records: rows.slice(0, 25), page, hasMore: rows.length > 25 });
  });

  router.get('/kyc/:id', async (request, response) => {
    const id = request.params.id;
    if (!UUID.test(id)) throw missing();
    const { rows } = await pool.query(`SELECT s.*, s.date_of_birth::text AS dob, a.full_name, a.status AS account_status
      FROM kyc_submissions s JOIN accounts a ON a.id = s.listener_id WHERE s.listener_id = $1`, [id]);
    const account = rows[0] ?? (await pool.query(`SELECT full_name,status AS account_status
      FROM accounts WHERE id=$1 AND role='listener'`, [id])).rows[0];
    if (!account) throw missing();
    const data = { listenerId: id, listenerName: account.full_name, accountStatus: account.account_status };
    for (const row of rows) {
      const group = { status: row.status, reason: row.rejection_reason, submittedAt: row.submitted_at };
      data[row.group_type] = { ...group, ...(row.group_type === 'documents' ? {
        dateOfBirth: row.dob, governmentUploadId: row.government_upload_id, taxUploadId: row.tax_upload_id,
      } : maskedBankDetails(row.encrypted_bank_details, row.account_last_four, key, id.toLowerCase())) };
    }
    response.json(data);
  });

  router.get('/kyc/:id/documents/:uploadId/preview', async (request, response) => {
    const { id, uploadId } = request.params;
    if (!UUID.test(id) || !UUID.test(uploadId)) throw missing();
    const previewUrl = await inTransaction(pool, async (db) => {
      const { rows: [upload] } = await db.query(`SELECT u.object_path FROM kyc_submissions s JOIN kyc_uploads u
        ON u.id IN (s.government_upload_id, s.tax_upload_id)
        WHERE s.listener_id = $1 AND u.id = $2 AND u.listener_id = $1`, [id, uploadId]);
      if (!upload) throw missing();
      const url = await storage.previewUrl(upload.object_path);
      await db.query(`INSERT INTO kyc_audit_log (admin_id, listener_id, group_type, action)
        VALUES ($1, $2, 'documents', 'document_preview')`, [request.adminId, id]);
      return url;
    });
    response.json({ previewUrl });
  });

  router.patch('/kyc/:id', async (request, response) => {
    const id = request.params.id;
    const { group, status, expectedStatus } = request.body ?? {};
    if (!UUID.test(id)) throw missing();
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    if (!['documents', 'bank'].includes(group) || !['verified', 'rejected'].includes(status) ||
        !['under_review', 'verified'].includes(expectedStatus) || (status === 'rejected' && !reason) || reason.length > 500) {
      throw new RequestError(400, 'INVALID_KYC_DECISION', 'Choose a verification decision and provide a reason for rejection.');
    }
    const accountStatus = await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query(`SELECT status FROM accounts WHERE id = $1 AND role = 'listener' FOR UPDATE`, [id]);
      if (!account) throw missing();
      const { rows: [record] } = await db.query('SELECT status FROM kyc_submissions WHERE listener_id = $1 AND group_type = $2', [id, group]);
      if (!record) throw missing();
      if (record.status !== expectedStatus || record.status === status) {
        throw new RequestError(409, 'KYC_REVIEW_CONFLICT', 'The verification status has changed. Refresh and review it again.');
      }
      await db.query('UPDATE kyc_submissions SET status = $3, rejection_reason = $4 WHERE listener_id = $1 AND group_type = $2',
        [id, group, status, status === 'rejected' ? reason : null]);
      const { rows: [review] } = await db.query(`SELECT count(*)::int AS verified,
        max(date_of_birth) FILTER (WHERE group_type = 'documents')::text AS date_of_birth
        FROM kyc_submissions WHERE listener_id = $1 AND status = 'verified'`, [id]);
      const next = ['suspended', 'blocked'].includes(account.status) ? account.status : review.verified === 2 ? 'active' : 'inactive';
      await db.query('UPDATE accounts SET status = $2, date_of_birth = coalesce($3::date, date_of_birth) WHERE id = $1',
        [id, next, review.date_of_birth]);
      if (next !== 'active') await db.query('UPDATE listener_profiles SET online = false WHERE account_id = $1', [id]);
      await db.query(`INSERT INTO kyc_audit_log
        (admin_id, listener_id, group_type, action, before_state, after_state, before_account_state, after_account_state, reason)
        VALUES ($1, $2, $3, 'reviewed', $4, $5, $6, $7, $8)`,
      [request.adminId, id, group, record.status, status, account.status, next, reason || null]);
      if (status === 'rejected' || (next === 'active' && account.status !== 'active')) {
        const message = status === 'rejected' ? 'Your verification needs another look.' : 'Your listener verification has been approved.';
        await db.query(`INSERT INTO account_notifications (account_id, kind, message) VALUES ($1, 'verification', $2)`, [id, message]);
      }
      return next;
    });
    response.json({ group, status, accountStatus });
  });

  return router;
}
