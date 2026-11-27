import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

export async function callBillingPolicy(db, lock = false) {
  const { rows: [policy] } = await db.query(`SELECT default_price_rupees AS "defaultPriceRupees",
    minimum_balance_paise AS "minimumBalancePaise", interval_seconds AS "intervalSeconds",
    warning_seconds AS "warningSeconds" FROM call_billing_policy WHERE singleton${lock ? ' FOR UPDATE' : ''}`);
  return policy;
}

export function addCallBillingAdminRoutes(router, pool, priceCeiling) {
  router.get('/call-billing', async (_request, response) => {
    response.json({ ...await callBillingPolicy(pool), priceCeiling });
  });
  router.patch('/call-billing', async (request, response) => {
    const { defaultPriceRupees, minimumBalancePaise, intervalSeconds, warningSeconds } = request.body ?? {};
    const within = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    if (!within(defaultPriceRupees, 5, priceCeiling) || !within(minimumBalancePaise, 0, 2147483647) ||
        ![30,60].includes(intervalSeconds) || !within(warningSeconds, 0, 3600)) {
      throw new RequestError(400, 'INVALID_CALL_BILLING', 'Review the suggested price, minimum balance, interval and warning threshold.');
    }
    const settings = { defaultPriceRupees, minimumBalancePaise, intervalSeconds, warningSeconds };
    await inTransaction(pool, async (db) => {
      const before = await callBillingPolicy(db, true);
      if (Object.keys(settings).every((field) => settings[field] === before[field])) return;
      await db.query(`UPDATE call_billing_policy SET default_price_rupees=$1,minimum_balance_paise=$2,
        interval_seconds=$3,warning_seconds=$4 WHERE singleton`, [defaultPriceRupees, minimumBalancePaise, intervalSeconds, warningSeconds]);
      await db.query('INSERT INTO call_billing_policy_audit (admin_id,before_settings,after_settings) VALUES ($1,$2,$3)',
        [request.adminId, before, settings]);
    });
    response.json({ ...settings, priceCeiling });
  });
}
