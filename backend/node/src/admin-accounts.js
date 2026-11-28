import { restrictAccount } from './safety.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';
import { listenerEarnings } from './withdrawals.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roles = { users: 'user', listeners: 'listener' };
const missing = () => new RequestError(404, 'ACCOUNT_NOT_FOUND', 'The account could not be found.');
const tabs = {
  wallet: `SELECT id, kind, amount_paise AS "amountPaise", created_at AS "createdAt"
    FROM wallet_transactions WHERE account_id=$1 ORDER BY id DESC LIMIT 100`,
  calls: `SELECT c.id, seeker.full_name AS seeker, listener.full_name AS listener, c.status,
    c.duration_seconds AS "durationSeconds", c.gross_paise AS "grossPaise", c.created_at AS "createdAt"
    FROM voice_calls c JOIN accounts seeker ON seeker.id=c.seeker_id JOIN accounts listener ON listener.id=c.listener_id
    WHERE $1 IN (c.seeker_id,c.listener_id) ORDER BY c.created_at DESC,c.id LIMIT 100`,
  reports: `SELECT r.id,r.reason,r.status,r.created_at AS "createdAt", reporter.full_name AS reporter,
    target.full_name AS target FROM safety_reports r JOIN accounts reporter ON reporter.id=r.reporter_id
    JOIN accounts target ON target.id=r.reported_id WHERE $1 IN (r.reporter_id,r.reported_id)
    ORDER BY r.created_at DESC,r.id LIMIT 100`,
  reviews: `SELECT r.call_id AS id,r.rating,r.review_text AS "reviewText",r.visible,r.created_at AS "createdAt",
    seeker.full_name AS seeker, listener.full_name AS listener
    FROM call_reviews r JOIN accounts seeker ON seeker.id=r.seeker_id JOIN accounts listener ON listener.id=r.listener_id
    WHERE $1 IN (r.seeker_id,r.listener_id) ORDER BY r.created_at DESC,r.call_id LIMIT 100`,
  commission: `SELECT r.id,r.rate_bps AS "rateBps",r.effective_from AS "createdAt",a.email AS "changedBy",
    CASE WHEN r.listener_id IS NULL THEN 'Global default' ELSE 'Listener' END AS scope
    FROM commission_rules r LEFT JOIN admin_accounts a ON a.id=r.changed_by
    WHERE r.listener_id=$1 OR r.listener_id IS NULL ORDER BY r.effective_from DESC,r.id DESC LIMIT 100`,
  bank: `SELECT status,account_last_four AS "lastFour",submitted_at AS "createdAt"
    FROM kyc_submissions WHERE listener_id=$1 AND group_type='bank'`,
  earnings: `SELECT id,amount_paise AS "amountPaise",status,created_at AS "createdAt"
    FROM listener_withdrawals WHERE listener_id=$1 ORDER BY created_at DESC,id LIMIT 100`,
};

export function addAdminAccountRoutes(router, pool) {
  router.get(/^\/(users|listeners)\/([^/]+)$/, async (request, response) => {
    const { 0: directory, 1: id } = request.params;
    if (!uuid.test(id)) throw missing();
    const { rows: [account] } = await pool.query(`SELECT a.id,a.full_name AS "fullName",a.email,a.phone,a.status,
      a.created_at AS "createdAt",a.gender,w.balance_paise AS "balancePaise",
      l.online,l.about,l.languages,l.topics,l.price_paise_per_minute AS "pricePaise",
      (SELECT count(*)::int=2 FROM kyc_submissions WHERE listener_id=a.id AND status='verified') AS verified
      FROM accounts a LEFT JOIN wallets w ON w.account_id=a.id LEFT JOIN listener_profiles l ON l.account_id=a.id
      WHERE a.id=$1 AND a.role=$2`, [id, roles[directory]]);
    if (!account) throw missing();
    response.json({ ...account, canCreditWallet: directory === 'users' && request.canCreditWallets === true });
  });

  router.get(/^\/(users|listeners)\/([^/]+)\/(wallet|calls|reports|reviews|commission|bank|earnings)$/, async (request, response) => {
    const { 0: directory, 1: id, 2: tab } = request.params;
    if (!uuid.test(id) || (directory === 'users' && ['commission','bank','earnings'].includes(tab)) ||
        (directory === 'listeners' && tab === 'wallet')) throw missing();
    const { rowCount } = await pool.query('SELECT 1 FROM accounts WHERE id=$1 AND role=$2', [id, roles[directory]]);
    if (!rowCount) throw missing();
    const { rows } = await pool.query(tabs[tab], [id]);
    response.json({ rows, ...(tab === 'earnings' ? { balance: await listenerEarnings(pool, id) } : {}) });
  });

  router.patch(/^\/(users|listeners)\/([^/]+)\/status$/, async (request, response) => {
    const { 0: directory, 1: id } = request.params;
    const { status, expectedStatus } = request.body ?? {};
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    if (!uuid.test(id)) throw missing();
    if (!['active','suspended','blocked'].includes(status) ||
        !['active','inactive','suspended','blocked'].includes(expectedStatus) || !reason || reason.length > 500) {
      throw new RequestError(400, 'INVALID_ACCOUNT_ACTION', 'Choose a status and provide a reason of up to 500 characters.');
    }
    await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query('SELECT status FROM accounts WHERE id=$1 AND role=$2 FOR UPDATE', [id, roles[directory]]);
      if (!account) throw missing();
      if (account.status !== expectedStatus || account.status === status) {
        throw new RequestError(409, 'ACCOUNT_STATUS_CHANGED', 'Refresh the account and review its current status.');
      }
      if (status === 'active' && directory === 'listeners') {
        const { rows: [kyc] } = await db.query(`SELECT count(*)::int AS count FROM kyc_submissions
          WHERE listener_id=$1 AND status='verified'`, [id]);
        if (kyc.count !== 2) throw new RequestError(409, 'VERIFICATION_REQUIRED', 'Complete identity and bank verification before activating the listener.');
      }
      if (status === 'active') await db.query('UPDATE accounts SET status=$2 WHERE id=$1', [id, status]);
      else await restrictAccount(db, id, status);
      await db.query(`INSERT INTO admin_account_actions (admin_id,account_id,previous_status,new_status,reason)
        VALUES ($1,$2,$3,$4,$5)`, [request.adminId, id, account.status, status, reason]);
    });
    response.json({ status });
  });

  router.post('/users/:id/wallet/credits', async (request, response) => {
    if (!request.canCreditWallets) {
      throw new RequestError(403, 'WALLET_CREDIT_PERMISSION_REQUIRED', 'Wallet credit permission is required.');
    }
    const { id } = request.params;
    const { requestId, amountPaise } = request.body ?? {};
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    if (!uuid.test(id)) throw missing();
    if (typeof requestId !== 'string' || !uuid.test(requestId) ||
        !Number.isSafeInteger(amountPaise) || amountPaise <= 0 || !reason || reason.length > 500) {
      throw new RequestError(400, 'INVALID_WALLET_CREDIT', 'Enter a positive amount, a valid request reference, and a reason.');
    }

    const result = await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query(`SELECT a.status FROM accounts a
        JOIN wallets w ON w.account_id = a.id WHERE a.id = $1 AND a.role = 'user' FOR UPDATE OF a`, [id]);
      if (!account) throw missing();
      const { rows: [existing] } = await db.query('SELECT * FROM admin_wallet_credits WHERE id = $1', [requestId]);
      if (existing) {
        if (existing.account_id !== id.toLowerCase() || existing.admin_id !== request.adminId ||
            existing.amount_paise !== String(amountPaise) || existing.reason !== reason) {
          throw new RequestError(409, 'WALLET_CREDIT_REQUEST_CONFLICT', 'This reference was used for a different wallet credit.');
        }
      } else {
        if (account.status !== 'active') throw new RequestError(409, 'ACCOUNT_INACTIVE', 'Only active user wallets can be credited.');
        const { rowCount } = await db.query(`INSERT INTO admin_wallet_credits (id, account_id, admin_id, amount_paise, reason)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`, [requestId, id, request.adminId, amountPaise, reason]);
        if (!rowCount) throw new RequestError(409, 'WALLET_CREDIT_REQUEST_CONFLICT', 'This reference was used for a different wallet credit.');
        await db.query(`INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id)
          VALUES ($1, 'admin_credit', $2, $3)`, [id, amountPaise, requestId]);
        await db.query(`INSERT INTO account_notifications (account_id, kind, message)
          VALUES ($1, 'payment', 'Sukoon support added funds to your wallet.')`, [id]);
      }
      const { rows: [wallet] } = await db.query('SELECT balance_paise AS "balancePaise" FROM wallets WHERE account_id = $1', [id]);
      return { creditId: requestId, amountPaise, balancePaise: wallet.balancePaise };
    });
    response.json(result);
  });
}
