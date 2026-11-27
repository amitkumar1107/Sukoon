import express, { Router } from 'express';
import { requireSession } from './accounts.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GATEWAY_ORDER = /^order_[a-z0-9]{1,50}$/i;
const GATEWAY_PAYMENT = /^pay_[a-z0-9]{1,50}$/i;

function paymentError(message = 'The payment has not been captured yet. Check again shortly.') {
  return new RequestError(409, 'PAYMENT_NOT_CAPTURED', message);
}

async function credit(db, topup, payment) {
  if (payment.order_id !== topup.gateway_order_id || payment.amount !== Number(topup.amount_paise) ||
      payment.currency !== 'INR' || !GATEWAY_PAYMENT.test(payment.id ?? '') || payment.status !== 'captured') {
    throw paymentError();
  }
  if (topup.gateway_payment_id && topup.gateway_payment_id !== payment.id) {
    throw new RequestError(409, 'PAYMENT_ALREADY_CREDITED', 'This top-up was credited using a different payment.');
  }
  if (!topup.credited_at) {
    await db.query(`UPDATE wallet_topups SET gateway_payment_id = $2, credited_at = now() WHERE id = $1`, [topup.id, payment.id]);
    await db.query(`INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id)
      VALUES ($1, 'topup', $2, $3)`, [topup.account_id, topup.amount_paise, topup.id]);
    await db.query(`INSERT INTO account_notifications (account_id, kind, message)
      VALUES ($1, 'payment', 'Your wallet top-up was successful.')`, [topup.account_id]);
  }
  return (await db.query('SELECT balance_paise FROM wallets WHERE account_id = $1', [topup.account_id])).rows[0].balance_paise;
}

async function initiate(pool, gateway, accountId, body) {
  const { requestId, amountPaise, method } = body;
  if (typeof requestId !== 'string' || !UUID.test(requestId) || !Number.isSafeInteger(amountPaise) ||
      amountPaise < 5000 || !['upi', 'card', 'netbanking'].includes(method)) {
    throw new RequestError(400, 'INVALID_TOPUP', 'Choose a payment method and enter an amount of at least ₹50.');
  }
  if (!gateway.keyId) throw new RequestError(503, 'PAYMENT_GATEWAY_UNAVAILABLE', 'The payment gateway is temporarily unavailable.');
  await pool.query(`INSERT INTO wallet_topups (account_id, request_id, amount_paise, method) VALUES ($1,$2,$3,$4)
    ON CONFLICT (account_id, request_id) DO NOTHING`, [accountId, requestId, amountPaise, method]);
  return inTransaction(pool, async (db) => {
    const { rows: [topup] } = await db.query('SELECT * FROM wallet_topups WHERE account_id = $1 AND request_id = $2 FOR UPDATE',
      [accountId, requestId]);
    if (Number(topup.amount_paise) !== amountPaise || topup.method !== method) {
      throw new RequestError(409, 'TOPUP_REQUEST_CONFLICT', 'This request already uses a different amount or payment method.');
    }
    if (topup.credited_at) throw new RequestError(409, 'PAYMENT_ALREADY_CREDITED', 'This top-up has already been credited.');
    let orderId = topup.gateway_order_id;
    if (!orderId) {
      const receipt = `SUK_${topup.id}`;
      const order = await gateway.order(amountPaise, receipt);
      if (!GATEWAY_ORDER.test(order.id ?? '') || order.amount !== amountPaise || order.currency !== 'INR' || order.receipt !== receipt) {
        throw new RequestError(503, 'PAYMENT_GATEWAY_INVALID_ORDER', 'The payment order could not be verified. Try again.');
      }
      orderId = order.id;
      await db.query('UPDATE wallet_topups SET gateway_order_id = $2 WHERE id = $1', [topup.id, orderId]);
    }
    return { topupId: topup.id, orderId, amountPaise, currency: 'INR', keyId: gateway.keyId, method };
  });
}

export function createWallet({ pool, gateway }) {
  const router = Router();

  router.post('/webhooks/razorpay', express.raw({ type: 'application/json', limit: '64kb' }), async (request, response) => {
    const raw = request.body;
    if (!Buffer.isBuffer(raw) || !gateway.verifyWebhook(raw, request.get('X-Razorpay-Signature'))) {
      throw new RequestError(400, 'INVALID_WEBHOOK_SIGNATURE', 'The webhook signature is invalid.');
    }
    let event;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new RequestError(400, 'INVALID_WEBHOOK_DATA', 'The webhook data is invalid.');
    }
    const payment = event?.payload?.payment?.entity;
    if (event?.event === 'payment.captured' && typeof payment?.order_id === 'string' && GATEWAY_ORDER.test(payment.order_id)) {
      await inTransaction(pool, async (db) => {
        const { rows: [topup] } = await db.query('SELECT * FROM wallet_topups WHERE gateway_order_id = $1 FOR UPDATE', [payment.order_id]);
        if (topup) await credit(db, topup, payment);
      });
    }
    response.sendStatus(204);
  });

  router.use(express.json({ limit: '16kb' }), requireSession(pool), (request, _response, next) => {
    if (request.account.role !== 'user' || request.account.status !== 'active') {
      throw new RequestError(403, 'SEEKER_REQUIRED', 'An active seeker account is required.');
    }
    next();
  });

  router.get('/', async (request, response) => {
    const page = Number(request.query.page ?? '1');
    if (!Number.isInteger(page) || page < 1 || page > 100_000) throw new RequestError(400, 'INVALID_WALLET_PAGE', 'Choose a valid page.');
    const { rows: [wallet] } = await pool.query(`SELECT w.balance_paise AS "balancePaise", coalesce((
      SELECT json_agg(items ORDER BY items."createdAt" DESC, items.id DESC) FROM (
        SELECT reference_id AS id, kind, amount_paise::text AS "amountPaise", 'successful' AS status, created_at AS "createdAt"
          FROM wallet_transactions WHERE account_id = $1
        UNION ALL
        SELECT id, 'topup', amount_paise::text, 'pending', created_at FROM wallet_topups
          WHERE account_id = $1 AND credited_at IS NULL AND gateway_order_id IS NOT NULL AND created_at > now() - interval '24 hours'
        ORDER BY "createdAt" DESC, id DESC LIMIT 26 OFFSET $2
      ) items
    ), '[]') AS transactions FROM wallets w WHERE w.account_id = $1`, [request.account.id, (page - 1) * 25]);
    if (!wallet) throw new RequestError(404, 'WALLET_NOT_FOUND', 'Your wallet could not be found.');
    response.json({ currency: 'INR', balancePaise: wallet.balancePaise, transactions: wallet.transactions.slice(0, 25), page, hasMore: wallet.transactions.length > 25 });
  });

  router.post('/topup/initiate', async (request, response) => {
    response.json(await initiate(pool, gateway, request.account.id, request.body ?? {}));
  });

  router.post('/topup/confirm', async (request, response) => {
    const { topupId, paymentId, signature } = request.body ?? {};
    if (typeof topupId !== 'string' || !UUID.test(topupId) || typeof paymentId !== 'string' || !GATEWAY_PAYMENT.test(paymentId)) {
      throw new RequestError(400, 'INVALID_PAYMENT', 'Provide a valid payment reference.');
    }
    const result = await inTransaction(pool, async (db) => {
      const { rows: [topup] } = await db.query('SELECT * FROM wallet_topups WHERE account_id = $1 AND id = $2 FOR UPDATE', [request.account.id, topupId]);
      if (!topup?.gateway_order_id) throw new RequestError(404, 'TOPUP_NOT_FOUND', 'This top-up could not be found.');
      if (!gateway.verifyCheckout(topup.gateway_order_id, paymentId, signature)) {
        throw new RequestError(400, 'INVALID_PAYMENT_SIGNATURE', 'The payment could not be verified.');
      }
      const payment = topup.credited_at ? {
        id: paymentId,
        order_id: topup.gateway_order_id,
        amount: Number(topup.amount_paise),
        currency: 'INR',
        status: 'captured',
      } : await gateway.payment(paymentId);
      if (payment.id !== paymentId) throw paymentError();
      const balancePaise = await credit(db, topup, payment);
      return { topupId: topup.id, amountPaise: topup.amount_paise, currency: 'INR', balancePaise };
    });
    response.json(result);
  });
  return router;
}
