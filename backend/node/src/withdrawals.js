import express, { Router } from 'express';
import { requireSession } from './accounts.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const columns = `w.id, w.status, w.amount_paise AS "amountPaise", w.fee_paise AS "feePaise",
  (w.amount_paise - w.fee_paise) AS "netPaise", w.bank_last_four AS "bankLastFour",
  w.rejection_reason AS "rejectionReason", w.bank_reference AS "bankReference", w.created_at AS "createdAt"`;
const conflict = (message) => new RequestError(409, 'WITHDRAWAL_CONFLICT', message);
const invalid = (message) => new RequestError(400, 'INVALID_INPUT', message);
const missing = () => new RequestError(404, 'WITHDRAWAL_NOT_FOUND', 'Withdrawal could not be found.');

async function policy(db) {
  const { rows: [result] } = await db.query(`SELECT minimum_paise AS "minimumPaise", fee_bps AS "feeBps"
    FROM withdrawal_policy WHERE singleton`);
  return result;
}

async function bank(db, id) {
  const { rows: [result] } = await db.query(`SELECT account_last_four AS "bankLastFour",
    extract(epoch FROM submitted_at)::text AS "bankRevision" FROM kyc_submissions
    WHERE listener_id=$1 AND group_type='bank' AND status='verified' AND account_last_four IS NOT NULL`, [id]);
  return result ?? null;
}

export async function listenerEarnings(db, id) {
  const { rows: [result] } = await db.query(`WITH earned AS (
    SELECT gross_paise - commission_paise AS net, ended_at AT TIME ZONE 'Asia/Kolkata' AS local_end
    FROM voice_calls WHERE listener_id=$1 AND status='completed'
  ), today AS (SELECT now() AT TIME ZONE 'Asia/Kolkata' AS local_now)
  SELECT (COALESCE(sum(net),0) - (SELECT COALESCE(sum(amount_paise),0)
    FROM listener_withdrawals WHERE listener_id=$1 AND status <> 'rejected'))::text AS "availablePaise",
    COALESCE(sum(net) FILTER (WHERE local_end >= date_trunc('day', local_now)),0)::text AS "todayPaise",
    COALESCE(sum(net) FILTER (WHERE local_end >= date_trunc('week', local_now)),0)::text AS "weekPaise",
    COALESCE(sum(net) FILTER (WHERE local_end >= date_trunc('month', local_now)),0)::text AS "monthPaise"
    FROM earned CROSS JOIN today`, [id]);
  return result;
}

export function createWithdrawals(pool) {
  const router = Router();
  router.use(express.json({ limit: '8kb' }), requireSession(pool), (req, _res, next) => {
    if (req.account.role !== 'listener') throw new RequestError(403, 'LISTENER_REQUIRED', 'A listener account is required.');
    next();
  });
  router.get('/', async (req, res) => {
    const id = req.account.id;
    const [balance, settings, destination, history, calls] = await Promise.all([
      listenerEarnings(pool, id), policy(pool), bank(pool, id),
      pool.query(`SELECT ${columns} FROM listener_withdrawals w WHERE w.listener_id=$1 ORDER BY w.created_at DESC LIMIT 50`, [id]),
      pool.query(`SELECT c.id, (c.gross_paise-c.commission_paise) AS "earningPaise", c.ended_at AS "endedAt",
        c.gross_paise AS "grossPaise", c.commission_paise AS "commissionPaise", c.commission_bps AS "commissionBps",
        c.duration_seconds AS "durationSeconds",
        concat_ws(' ', split_part(a.full_name, ' ', 1), nullif(left(split_part(a.full_name, ' ', 2), 1), '') || '.') AS "seekerName"
        FROM voice_calls c JOIN accounts a ON a.id=c.seeker_id
        WHERE c.listener_id=$1 AND c.status='completed' ORDER BY c.ended_at DESC LIMIT 50`, [id]),
    ]);
    res.json({ ...balance, ...settings, bank: destination, active: req.account.status === 'active', withdrawals: history.rows, calls: calls.rows });
  });
  router.post('/', async (req, res) => {
    const { requestId, amountPaise, feePaise, bankRevision } = req.body ?? {};
    if (typeof requestId !== 'string' || !uuid.test(requestId) || !Number.isSafeInteger(amountPaise) ||
      amountPaise < 50000 || !Number.isSafeInteger(feePaise) || feePaise < 0 ||
      typeof bankRevision !== 'string' || bankRevision.length > 40) throw invalid('Enter a valid withdrawal amount.');
    const id = req.account.id;
    const result = await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query('SELECT status FROM accounts WHERE id=$1 FOR UPDATE', [id]);
      const { rows: [previous] } = await db.query(`SELECT ${columns}, w.bank_revision AS "bankRevision"
        FROM listener_withdrawals w WHERE w.listener_id=$1 AND w.request_id=$2`, [id, requestId]);
      if (previous) {
        const { bankRevision: previousRevision, ...withdrawal } = previous;
        if (Number(previous.amountPaise) !== amountPaise || Number(previous.feePaise) !== feePaise ||
          previousRevision !== bankRevision) throw conflict('This request was already used for a different withdrawal.');
        return { withdrawal, created: false };
      }
      const destination = await bank(db, id);
      if (account.status !== 'active' || !destination) throw conflict('Verify your bank details before withdrawing.');
      const rules = await policy(db);
      const fee = (BigInt(amountPaise) * BigInt(rules.feeBps) + 5000n) / 10000n;
      if (amountPaise < rules.minimumPaise || BigInt(feePaise) !== fee || destination.bankRevision !== bankRevision) {
        throw conflict('The withdrawal details changed. Refresh Payments and review the amount and bank again.');
      }
      const balance = await listenerEarnings(db, id);
      if (BigInt(balance.availablePaise) < BigInt(amountPaise)) throw conflict('Your available earnings are lower than this withdrawal.');
      const { rows: [withdrawal] } = await db.query(`INSERT INTO listener_withdrawals AS w
        (listener_id, request_id, amount_paise, fee_paise, bank_last_four, bank_revision)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${columns}`,
      [id, requestId, amountPaise, feePaise, destination.bankLastFour, bankRevision]);
      return { withdrawal, created: true };
    });
    res.status(result.created ? 201 : 200).json(result.withdrawal);
  });
  return router;
}

export function addWithdrawalAdminRoutes(router, pool) {
  router.get('/withdrawals', async (req, res) => {
    const search = String(req.query.search ?? '').trim().slice(0, 100);
    const status = req.query.status ?? 'all';
    const page = Number(req.query.page ?? 1);
    if (!['all','pending','processing','completed','rejected'].includes(status) ||
      !Number.isInteger(page) || page < 1 || page > 10000) throw invalid('Choose a valid queue filter and page.');
    const { rows } = await pool.query(`SELECT ${columns}, a.full_name AS "listenerName", w.listener_id AS "listenerId"
      FROM listener_withdrawals w JOIN accounts a ON a.id=w.listener_id
      WHERE ($1='all' OR w.status=$1) AND (strpos(lower(a.full_name),lower($2)) > 0
        OR strpos(w.id::text,$2) > 0)
      ORDER BY (w.status='pending') DESC, w.created_at DESC, w.id LIMIT 26 OFFSET $3`, [status, search, (page - 1) * 25]);
    res.json({ withdrawals: rows.slice(0, 25), hasMore: rows.length > 25, ...await policy(pool) });
  });

  router.patch('/withdrawal-policy', async (req, res) => {
    const { minimumPaise, feeBps } = req.body ?? {};
    if (!Number.isInteger(minimumPaise) || minimumPaise < 50000 || minimumPaise > 2147483647 ||
      !Number.isInteger(feeBps) || feeBps < 0 || feeBps > 9999) throw invalid('Enter a minimum of at least ₹500 and a fee from 0 to 99.99%.');
    const updated = await inTransaction(pool, async (db) => {
      const { rows: [before] } = await db.query('SELECT minimum_paise,fee_bps FROM withdrawal_policy WHERE singleton FOR UPDATE');
      await db.query('UPDATE withdrawal_policy SET minimum_paise=$1, fee_bps=$2 WHERE singleton', [minimumPaise, feeBps]);
      await db.query(`INSERT INTO withdrawal_policy_audit
        (admin_id,before_minimum_paise,after_minimum_paise,before_fee_bps,after_fee_bps) VALUES ($1,$2,$3,$4,$5)`,
      [req.adminId, before.minimum_paise, minimumPaise, before.fee_bps, feeBps]);
      return { minimumPaise, feeBps };
    });
    res.json(updated);
  });

  router.post('/withdrawals/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    if (!uuid.test(id) || !['approve','reject','complete'].includes(action)) throw missing();
    const detail = typeof req.body?.detail === 'string' ? req.body.detail.trim() : '';
    if (action === 'reject' && (!detail || detail.length > 500)) throw invalid('Enter a rejection reason up to 500 characters.');
    if (action === 'complete' && !/^[A-Z0-9-]{6,80}$/i.test(detail)) throw invalid('Enter a valid bank transfer reference.');
    const result = await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query(`SELECT a.id, a.status FROM accounts a
        JOIN listener_withdrawals w ON w.listener_id=a.id WHERE w.id=$1 FOR UPDATE OF a`, [id]);
      if (!account) throw missing();
      const { rows: [current] } = await db.query('SELECT * FROM listener_withdrawals WHERE id=$1 FOR UPDATE', [id]);
      const expected = action === 'complete' ? 'processing' : 'pending';
      if (current.status !== expected) throw conflict('This withdrawal has already moved to another status.');
      if (action === 'approve') {
        const destination = await bank(db, account.id);
        if (account.status !== 'active' || destination?.bankRevision !== current.bank_revision) {
          throw conflict('The listener or verified bank changed. Reject the request to release the funds.');
        }
      }
      const status = { approve: 'processing', reject: 'rejected', complete: 'completed' }[action];
      const { rows: [withdrawal] } = await db.query(`UPDATE listener_withdrawals AS w SET status=$2,
        rejection_reason=$3, bank_reference=$4 WHERE id=$1 RETURNING ${columns}`,
      [id, status, action === 'reject' ? detail : null, action === 'complete' ? detail.toUpperCase() : null]);
      await db.query('INSERT INTO withdrawal_audit (withdrawal_id,admin_id,action) VALUES ($1,$2,$3)', [id, req.adminId, action]);
      await db.query(`INSERT INTO account_notifications (account_id,kind,message)
        VALUES ($1,'withdrawal',$2)`, [account.id, {
        approve: 'Your withdrawal was approved and is awaiting bank transfer.',
        reject: 'Your withdrawal was rejected and the held amount is available again.',
        complete: 'Your bank transfer was marked processed.',
      }[action]]);
      return withdrawal;
    }).catch((err) => {
      if (err.code === '23505' && err.constraint === 'listener_withdrawals_bank_reference_key') {
        throw conflict('That bank transfer reference is already used.');
      }
      throw err;
    });
    res.json(result);
  });
}
