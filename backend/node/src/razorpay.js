import { createHmac, timingSafeEqual } from 'node:crypto';
import { RequestError } from './signup-flow.js';

export function validSignature(secret, payload, signature) {
  if (!secret || typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(payload).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function createRazorpay({ keyId, secret, webhookSecret }) {
  const unavailable = () => new RequestError(503, 'PAYMENT_GATEWAY_UNAVAILABLE', 'The payment gateway is temporarily unavailable. Try again.');
  async function call(path, body) {
    if (!keyId || !secret) throw unavailable();
    try {
      const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000), redirect: 'error', body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw unavailable();
      return await response.json();
    } catch {
      throw unavailable();
    }
  }
  return {
    keyId,
    async order(amount, receipt) {
      try {
        return await call('orders', { amount, receipt, currency: 'INR', partial_payment: false });
      } catch (error) {
        if (!keyId || !secret) throw error;
        const { items } = await call(`orders?${new URLSearchParams({ receipt, count: '10' })}`);
        const existing = items?.find((order) => order.receipt === receipt);
        if (!existing) throw error;
        return existing;
      }
    },
    payment: (id) => call(`payments/${encodeURIComponent(id)}`),
    refund: (paymentId, refundId) => call(`payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`),
    verifyCheckout: (order, id, signature) => validSignature(secret, `${order}|${id}`, signature),
    verifyWebhook: (body, signature) => validSignature(webhookSecret, body, signature),
  };
}
