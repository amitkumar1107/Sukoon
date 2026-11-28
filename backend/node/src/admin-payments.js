import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refundReference = /^rfnd_[a-z0-9]{1,50}$/i;
const statuses = ['', 'pending', 'credited', 'refunded'];

export function addAdminPaymentRoutes(router, pool, gateway) {
  router.get('/payments', async (request, response) => {
    const { q = '', status = '', page: rawPage = '1' } = request.query;
    const page = Number(rawPage);
    if (typeof q !== 'string' || q.length > 100 || !statuses.includes(status) ||
        typeof rawPage !== 'string' || !/^[1-9]\d{0,4}$/.test(rawPage)) {
      throw new RequestError(400, 'INVALID_PAYMENT_FILTER', 'Check the search, status, and page.');
    }
    const { rows: [result] } = await pool.query(`WITH stats AS (
      SELECT count(*) FILTER (WHERE credited_at IS NOT NULL)::int AS "capturedCount",
        count(*) FILTER (WHERE credited_at IS NULL)::int AS "pendingCount",
        coalesce(sum(amount_paise) FILTER (WHERE credited_at IS NOT NULL), 0)::text AS "capturedPaise"
      FROM wallet_topups
    ), page AS (
      SELECT t.id, a.full_name AS "fullName", t.amount_paise::text AS "amountPaise", t.method,
        t.created_at AS "createdAt", t.credited_at IS NOT NULL AS credited,
        t.gateway_payment_id AS "paymentReference", r.provider_refund_id AS "refundReference",
        CASE WHEN r.topup_id IS NOT NULL THEN 'refunded'
          WHEN t.credited_at IS NOT NULL THEN 'credited' ELSE 'pending' END AS status
      FROM wallet_topups t JOIN accounts a ON a.id = t.account_id
      LEFT JOIN wallet_refund_reconciliations r ON r.topup_id = t.id
      WHERE ($1 = '' OR strpos(lower(a.full_name), lower($1)) > 0 OR strpos(t.id::text, lower($1)) > 0
        OR strpos(lower(coalesce(t.gateway_payment_id, '')), lower($1)) > 0)
        AND ($2 = '' OR ($2 = 'refunded' AND r.topup_id IS NOT NULL)
          OR ($2 = 'credited' AND t.credited_at IS NOT NULL AND r.topup_id IS NULL)
          OR ($2 = 'pending' AND t.credited_at IS NULL))
      ORDER BY t.created_at DESC, t.id DESC LIMIT 26 OFFSET $3
    )
    SELECT stats.*, (SELECT coalesce(sum(amount_paise), 0)::text FROM wallet_refund_reconciliations) AS "refundedPaise",
      (SELECT coalesce(json_agg(page ORDER BY "createdAt" DESC, id DESC), '[]') FROM page) AS payments
      FROM stats`, [q.trim(), status, (page - 1) * 25]);
    const { payments, ...summary } = result;
    response.json({ payments: payments.slice(0, 25), summary, page, hasMore: payments.length > 25,
      canReconcile: request.canReconcileRefunds && Boolean(gateway?.refund && gateway.keyId) });
  });

  router.post('/payments/:id/reconcile-refund', async (request, response) => {
    if (!request.canReconcileRefunds) throw new RequestError(403, 'REFUND_PERMISSION_REQUIRED', 'Refund reconciliation permission is required.');
    const { id } = request.params;
    const { reference, reason: rawReason } = request.body ?? {};
    const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
    if (!UUID.test(id) || typeof reference !== 'string' || !refundReference.test(reference) || !reason || reason.length > 500) {
      throw new RequestError(400, 'INVALID_REFUND', 'Enter a valid Razorpay refund reference and reconciliation reason.');
    }
    const { rows: [topup] } = await pool.query(`SELECT t.*, r.provider_refund_id
      FROM wallet_topups t LEFT JOIN wallet_refund_reconciliations r ON r.topup_id = t.id WHERE t.id = $1`, [id]);
    if (!topup) throw new RequestError(404, 'TOPUP_NOT_FOUND', 'This top-up could not be found.');
    if (!topup.credited_at) throw new RequestError(409, 'REFUND_TOPUP_NOT_CREDITED', 'Only credited top-ups can be reconciled.');
    function existingRefund(existing) {
      if (existing !== reference) throw new RequestError(409, 'REFUND_ALREADY_RECONCILED', 'This top-up already has a different reconciled refund.');
    }
    if (topup.provider_refund_id) {
      existingRefund(topup.provider_refund_id);
      return response.sendStatus(204);
    }
    if (!gateway?.refund) throw new RequestError(503, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Refund verification is unavailable.');
    const refund = await gateway.refund(topup.gateway_payment_id, reference);
    if (!refund || refund.id !== reference || refund.payment_id !== topup.gateway_payment_id ||
        refund.currency !== 'INR' || !Number.isSafeInteger(refund.amount) || BigInt(refund.amount) !== BigInt(topup.amount_paise)) {
      throw new RequestError(409, 'REFUND_PAYMENT_MISMATCH', 'The refund must match the original payment and its full amount.');
    }
    if (refund.status !== 'processed') {
      throw new RequestError(409, 'REFUND_NOT_PROCESSED', 'Check the refund status in Razorpay and retry after processing succeeds.');
    }
    await inTransaction(pool, async (db) => {
      // Dialing locks the same account row before checking funds and opening a call.
      await db.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [topup.account_id]);
      const { rows: [existing] } = await db.query('SELECT provider_refund_id FROM wallet_refund_reconciliations WHERE topup_id = $1', [id]);
      if (existing) return existingRefund(existing.provider_refund_id);
      const { rows: [wallet] } = await db.query(`SELECT balance_paise, EXISTS (
        SELECT 1 FROM voice_calls WHERE seeker_id = $1 AND ended_at IS NULL
      ) AS busy FROM wallets WHERE account_id = $1 FOR UPDATE`, [topup.account_id]);
      if (wallet.busy) throw new RequestError(409, 'REFUND_CALL_ACTIVE', 'Wait for the current call to end before reconciling.');
      if (BigInt(wallet.balance_paise) < BigInt(topup.amount_paise)) {
        throw new RequestError(409, 'REFUND_WALLET_BALANCE', 'This wallet cannot cover the refund. Escalate for manual review.');
      }
      const { rowCount } = await db.query(`INSERT INTO wallet_refund_reconciliations
        (topup_id, provider_refund_id, admin_id, amount_paise, reason) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (provider_refund_id) DO NOTHING`, [id, reference, request.adminId, topup.amount_paise, reason]);
      if (!rowCount) throw new RequestError(409, 'REFUND_REFERENCE_USED', 'This refund reference has already been reconciled.');
      await db.query(`INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id)
        VALUES ($1, 'refund', -$2::bigint, $3)`, [topup.account_id, topup.amount_paise, id]);
      await db.query(`INSERT INTO account_notifications (account_id, kind, message)
        VALUES ($1, 'payment', 'Your payment refund has been reconciled and the refunded amount was removed from your wallet.')`, [topup.account_id]);
    });
    response.sendStatus(204);
  });
}
