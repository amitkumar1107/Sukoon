import express, { Router } from 'express';
import { requireSession } from './accounts.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';
import { listenerEarnings } from './withdrawals.js';
import { callBillingPolicy } from './call-billing.js';
import { addAdminDirectoryRoute } from './admin-directory.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LISTENER_BUSY = 'EXISTS (SELECT 1 FROM voice_calls c WHERE c.listener_id = a.id AND c.ended_at IS NULL)';
const DIRECTORY = `SELECT a.id, a.full_name AS "fullName", a.gender, l.about, l.languages, l.topics,
  l.price_paise_per_minute AS "pricePaise", l.online, ${LISTENER_BUSY} AS busy, ratings.rating, ratings."reviewCount"
  FROM listener_profiles l JOIN accounts a ON a.id = l.account_id LEFT JOIN LATERAL (
    SELECT round(avg(r.rating), 1)::float AS rating, count(*)::int AS "reviewCount" FROM call_reviews r WHERE r.listener_id=a.id AND r.visible
  ) ratings ON true
  WHERE a.status = 'active'`;

async function getAppearance(pool) {
  const { rows: [appearance] } = await pool.query('SELECT accent_color AS "accentColor" FROM platform_appearance');
  return appearance;
}

async function getGuidelines(pool) {
  const { rows: [guidelines] } = await pool.query('SELECT body FROM community_guidelines ORDER BY id DESC LIMIT 1');
  return guidelines;
}

export function createPlatform(pool, priceCeiling = 50) {
  const router = Router();
  router.get('/appearance', async (_request, response) => response.json(await getAppearance(pool)));
  router.get('/guidelines', async (_request, response) => response.json(await getGuidelines(pool)));
  router.get('/call-billing', async (_request, response) => {
    const billing = await callBillingPolicy(pool);
    response.json({ ...billing, defaultPriceRupees: Math.min(billing.defaultPriceRupees, priceCeiling) });
  });
  router.use(express.json({ limit: '16kb' }), requireSession(pool));
  router.get('/dashboard', async (request, response) => {
    const account = request.account;
    if (account.role === 'user') {
      const { rows: [summary] } = await pool.query(`SELECT coalesce((SELECT balance_paise FROM wallets WHERE account_id = $1), 0) AS "balancePaise",
        (SELECT count(*)::int FROM listener_profiles l JOIN accounts a ON a.id = l.account_id WHERE l.online AND a.status = 'active'
          AND NOT ${LISTENER_BUSY}
          AND NOT EXISTS (SELECT 1 FROM account_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=a.id) OR (b.blocker_id=a.id AND b.blocked_id=$1))) AS "onlineListeners"`, [account.id]);
      return response.json(summary);
    }
    const { rows: [summary] } = await pool.query(`SELECT l.online, a.status, l.price_paise_per_minute AS "pricePaise",
      l.languages, l.topics, l.about, (SELECT rate_bps FROM commission_rules
       WHERE effective_from <= statement_timestamp() AND (listener_id IS NULL OR (listener_id=a.id AND changed_by IS NOT NULL))
       ORDER BY (listener_id IS NOT NULL) DESC, effective_from DESC,id DESC LIMIT 1) AS "commissionRateBps"
      FROM listener_profiles l JOIN accounts a ON a.id = l.account_id WHERE a.id = $1`, [account.id]);
    response.json(summary ? { ...summary, priceCeiling, ...await listenerEarnings(pool, account.id) } : {});
  });
  router.get('/listeners', async (request, response) => {
    const search = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    const language = typeof request.query.language === 'string' ? request.query.language.trim().slice(0, 60) : '';
    const gender = typeof request.query.gender === 'string' ? request.query.gender : '';
    const max = Number(request.query.maxPricePaise ?? '0');
    const minRating = request.query.minRating ?? '';
    if (!Number.isInteger(max) || max < 0 || max > 2147483647 ||
        typeof minRating !== 'string' || (minRating !== '' && !/^(?:[1-4](?:\.\d)?|5(?:\.0)?)$/.test(minRating)) ||
        !['', 'female', 'male', 'other', 'prefer_not_to_say'].includes(gender)) {
      throw new RequestError(400, 'INVALID_FILTER', 'Check the discovery filters.');
    }
    const sort = request.query.sort;
    const ordering = sort === 'low' ? 'l.price_paise_per_minute ASC'
      : sort === 'high' ? 'l.price_paise_per_minute DESC' : sort === 'experience' ? 'ratings."reviewCount" DESC'
      : sort === 'available' ? `(l.online AND NOT ${LISTENER_BUSY}) DESC`
      : 'ratings.rating DESC NULLS LAST, l.online DESC, busy ASC';
    const { rows } = await pool.query(`${DIRECTORY}
      AND (NOT $1::boolean OR (l.online AND NOT ${LISTENER_BUSY})) AND (strpos(lower(a.full_name || ' ' || array_to_string(l.topics,' ')), lower($2)) > 0 OR $2 = '')
      AND ($3 = '' OR EXISTS (SELECT 1 FROM unnest(l.languages) AS lang WHERE lower(lang) = lower($3)))
      AND ($4 = '' OR a.gender = $4) AND ($5 = 0 OR l.price_paise_per_minute <= $5)
      AND NOT EXISTS (SELECT 1 FROM account_blocks b WHERE (b.blocker_id=$6 AND b.blocked_id=a.id) OR (b.blocker_id=a.id AND b.blocked_id=$6))
      AND ($7::float IS NULL OR ratings.rating >= $7)
      ORDER BY ${ordering}, a.full_name, a.id LIMIT 100`, [request.query.online === 'true', search, language, gender, max, request.account.id, minRating || null]);
    response.json({ listeners: rows });
  });
  router.patch('/presence', async (request, response) => {
    if (request.account.role !== 'listener') throw new RequestError(403, 'LISTENER_REQUIRED', 'A listener account is required.');
    const online = request.body?.online;
    if (typeof online !== 'boolean') throw new RequestError(400, 'INVALID_PRESENCE', 'Choose online or offline.');
    await inTransaction(pool, async (db) => {
      const { rows: [account] } = await db.query('SELECT status FROM accounts WHERE id = $1 FOR UPDATE', [request.account.id]);
      if (online && account?.status !== 'active') throw new RequestError(409, 'VERIFICATION_REQUIRED', 'Complete listener verification before going online.');
      const { rowCount } = await db.query('UPDATE listener_profiles SET online = $2 WHERE account_id = $1', [request.account.id, online]);
      if (!rowCount) throw new RequestError(404, 'PROFILE_NOT_FOUND', 'The listener profile could not be found.');
    });
    response.json({ online });
  });
  router.patch('/profile', async (request, response) => {
    const name = typeof request.body?.fullName === 'string' ? request.body.fullName.trim().replace(/ +/g, ' ') : '';
    if (name.length < 2 || name.length > 100 || !/^\p{L}[\p{L}\p{M}]*(?: [\p{L}][\p{L}\p{M}]*)*$/u.test(name)) {
      throw new RequestError(400, 'INVALID_NAME', 'Enter a name with 2 to 100 letters and spaces.');
    }
    await pool.query('UPDATE accounts SET full_name = $2 WHERE id = $1', [request.account.id, name]);
    response.json({ fullName: name });
  });
  router.patch('/listener-price', async (request, response) => {
    if (request.account.role !== 'listener') throw new RequestError(403, 'LISTENER_REQUIRED', 'A listener account is required.');
    const price = request.body?.pricePerMinute;
    if (!Number.isInteger(price) || price < 5 || price > priceCeiling) {
      throw new RequestError(400, 'INVALID_PRICE', `Enter a whole-rupee amount from ₹5 to ₹${priceCeiling}.`);
    }
    const id = request.account.id;
    await inTransaction(pool, async (db) => {
      await db.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [id]);
      const { rowCount } = await db.query(`SELECT 1 FROM voice_calls WHERE listener_id=$1 AND ended_at IS NULL`, [id]);
      if (rowCount) throw new RequestError(409, 'CALL_IN_PROGRESS', 'Finish your call before changing your price.');
      await db.query('UPDATE listener_profiles SET price_paise_per_minute=$2 WHERE account_id=$1', [id, price * 100]);
    });
    response.json({ pricePaise: price * 100 });
  });
  router.get('/notifications', async (request, response) => {
    const { rows } = await pool.query(`SELECT id, kind, message, created_at AS "createdAt", read_at IS NOT NULL AS read
      FROM account_notifications WHERE account_id = $1 ORDER BY created_at DESC, id LIMIT 100`, [request.account.id]);
    response.json({ notifications: rows });
  });
  router.patch('/notifications/:id', async (request, response) => {
    if (!UUID.test(request.params.id)) throw new RequestError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    const { rowCount } = await pool.query('UPDATE account_notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND account_id = $2', [request.params.id, request.account.id]);
    if (!rowCount) throw new RequestError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    response.sendStatus(204);
  });
  return router;
}

export function addAdminPlatformRoutes(router, pool) {
  router.get('/guidelines', async (_request, response) => response.json(await getGuidelines(pool)));
  router.patch('/guidelines', async (request, response) => {
    const body = typeof request.body?.body === 'string' ? request.body.body.trim().replace(/\r\n/g, '\n') : '';
    if (body.length < 20 || body.length > 12000) throw new RequestError(400, 'INVALID_GUIDELINES', 'Enter guidelines between 20 and 12,000 characters.');
    await pool.query('INSERT INTO community_guidelines (body,changed_by) VALUES ($1,$2)', [body, request.adminId]);
    response.json({ body });
  });
  router.get('/appearance', async (_request, response) => response.json(await getAppearance(pool)));
  router.patch('/appearance', async (request, response) => {
    const color = typeof request.body?.accentColor === 'string' ? request.body.accentColor.trim().toUpperCase() : '';
    if (!/^#[0-9A-F]{6}$/.test(color)) throw new RequestError(400, 'INVALID_COLOR', 'Use a six-digit hex color such as #2D6A63.');
    await inTransaction(pool, async (db) => {
      const { rows: [appearance] } = await db.query('SELECT accent_color FROM platform_appearance FOR UPDATE');
      if (appearance.accent_color !== color) {
        await db.query('UPDATE platform_appearance SET accent_color = $1', [color]);
        await db.query('INSERT INTO appearance_audit (admin_id, old_color, new_color) VALUES ($1,$2,$3)', [request.adminId, appearance.accent_color, color]);
      }
    });
    response.json({ accentColor: color });
  });
  router.get('/overview', async (_request, response) => {
    const { rows: [overview] } = await pool.query(`SELECT
      (SELECT count(*)::int FROM accounts WHERE role = 'user') AS "totalUsers",
      (SELECT count(*)::int FROM accounts WHERE role = 'listener') AS "totalListeners",
      (SELECT count(*)::int FROM listener_profiles l JOIN accounts a ON a.id = l.account_id WHERE l.online AND a.status = 'active') AS "onlineListeners",
      (SELECT count(DISTINCT listener_id)::int FROM kyc_submissions WHERE status = 'under_review') AS "pendingKyc",
      (SELECT count(*)::int FROM voice_calls WHERE ended_at IS NULL) AS "activeCalls",
      (SELECT count(*)::int FROM safety_reports WHERE status <> 'resolved') AS "openReports",
      (SELECT count(*)::int FROM listener_withdrawals WHERE status = 'pending') AS "pendingWithdrawals",
      (SELECT coalesce(sum(amount_paise), 0)::text FROM wallet_topups WHERE credited_at >= current_date) AS "todayTopupsPaise"`);
    const { rows: activity } = await pool.query(`SELECT * FROM (
      SELECT full_name AS name, 'Account created' AS action, created_at AS "createdAt" FROM accounts
      UNION ALL SELECT a.full_name, 'Verification submitted', k.submitted_at FROM kyc_submissions k JOIN accounts a ON a.id = k.listener_id
      UNION ALL SELECT a.full_name, 'Wallet credited', w.credited_at FROM wallet_topups w JOIN accounts a ON a.id = w.account_id WHERE w.credited_at IS NOT NULL
    ) activities ORDER BY "createdAt" DESC LIMIT 8`);
    response.json({ ...overview, activity });
  });
  router.get('/analytics', async (request, response) => {
    const range = Number(request.query.range ?? '7');
    const metric = request.query.metric ?? 'calls';
    const sources = new Map([
      ['revenue', ['wallet_topups', 'credited_at', 'sum(amount_paise)']],
      ['calls', ['voice_calls', 'ended_at', "count(*) FILTER (WHERE status='completed')"]],
      ['users', ['accounts', 'created_at', "count(*) FILTER (WHERE role='user')"]],
      ['listeners', ['accounts', 'created_at', "count(*) FILTER (WHERE role='listener')"]],
      ['commission', ['voice_calls', 'ended_at', 'sum(commission_paise)']],
    ]);
    if (![7,30,90].includes(range) || !sources.has(metric)) {
      throw new RequestError(400, 'INVALID_ANALYTICS_FILTER', 'Choose a metric and a 7, 30 or 90 day range.');
    }
    const [table, timestamp, aggregate] = sources.get(metric);
    const { rows } = await pool.query(`WITH bounds AS (
      SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today
    ), dates AS (
      SELECT today - offsets.value AS day FROM bounds, generate_series(0, $1::int - 1) offsets(value)
    ), totals AS (
      SELECT (${timestamp} AT TIME ZONE 'Asia/Kolkata')::date AS day, ${aggregate} AS total FROM ${table}, bounds
      WHERE ${timestamp} >= ((today - ($1::int - 1))::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND ${timestamp} < ((today + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') GROUP BY 1
    ) SELECT dates.day::text AS day, coalesce(totals.total,0)::text AS value
      FROM dates LEFT JOIN totals USING (day) ORDER BY dates.day`, [range]);
    response.json({ points: rows });
  });
  addAdminDirectoryRoute(router, pool);
  router.get('/calls', async (request, response) => {
    const { view = 'all', q = '', status = '', page: rawPage = '1' } = request.query;
    if (!['all', 'active', 'history'].includes(view)) {
      throw new RequestError(400, 'INVALID_CALL_VIEW', 'Choose active calls or call history.');
    }
    if (typeof q !== 'string' || q.length > 100 ||
        !['', 'completed', 'declined', 'missed', 'cancelled', 'failed'].includes(status) ||
        typeof rawPage !== 'string' || !/^[1-9]\d{0,4}$/.test(rawPage)) {
      throw new RequestError(400, 'INVALID_CALL_FILTER', 'Check the call status, search, and page.');
    }
    const page = Number(rawPage);
    const { rows } = await pool.query(`SELECT c.id, s.full_name AS seeker, l.full_name AS listener, c.status,
      c.created_at AS "startedAt", c.ended_at IS NULL AS active, c.rate_paise AS "ratePaise",
      CASE WHEN c.connected_at IS NOT NULL AND c.ended_at IS NULL THEN floor(extract(epoch FROM now()-c.connected_at))::int ELSE c.duration_seconds END AS "durationSeconds",
      c.gross_paise AS "grossPaise", c.commission_paise AS "commissionPaise",
      (c.gross_paise-c.commission_paise) AS "listenerPaise"
      FROM voice_calls c JOIN accounts s ON s.id = c.seeker_id JOIN accounts l ON l.id = c.listener_id
      WHERE ($1='all' OR (c.ended_at IS NULL)=($1='active'))
        AND ($2='' OR strpos(lower(s.full_name),lower($2))>0 OR strpos(lower(l.full_name),lower($2))>0 OR strpos(c.id::text,lower($2))>0)
        AND ($3='' OR c.status=$3)
      ORDER BY (c.ended_at IS NULL) DESC, c.created_at DESC, c.id LIMIT 26 OFFSET $4`,
    [view, q.trim(), status, (page - 1) * 25]);
    response.json({ calls: rows.slice(0, 25), page, hasMore: rows.length > 25 });
  });
  router.get('/commission', async (request, response) => {
    const search = String(request.query.search ?? '').trim().slice(0, 100);
    const page = Number(request.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 10000) {
      throw new RequestError(400, 'INVALID_FILTER', 'Choose a valid page.');
    }
    const { rows: [rule] } = await pool.query(`SELECT rate_bps AS "commissionRateBps" FROM commission_rules
      WHERE listener_id IS NULL AND effective_from <= now() ORDER BY effective_from DESC, id DESC LIMIT 1`);
    const { rows: listeners } = await pool.query(`SELECT a.id, a.full_name AS "fullName",
      override.rate_bps AS "overrideBps", override.effective_from AS "effectiveFrom"
      FROM listener_profiles l JOIN accounts a ON a.id=l.account_id LEFT JOIN LATERAL (
        SELECT rate_bps,effective_from FROM commission_rules
        WHERE listener_id=a.id AND changed_by IS NOT NULL AND effective_from <= now()
        ORDER BY effective_from DESC,id DESC LIMIT 1
      ) override ON true WHERE strpos(lower(a.full_name), lower($1)) > 0
      ORDER BY a.full_name,a.id LIMIT 26 OFFSET $2`, [search, (page - 1) * 25]);
    const { rows: history } = await pool.query(`SELECT r.id, r.rate_bps AS "rateBps", r.effective_from AS "effectiveFrom",
      a.full_name AS "listenerName", admin.email AS "changedBy" FROM commission_rules r
      LEFT JOIN accounts a ON a.id=r.listener_id LEFT JOIN admin_accounts admin ON admin.id=r.changed_by
      WHERE r.listener_id IS NULL OR r.changed_by IS NOT NULL ORDER BY r.effective_from DESC,r.id DESC LIMIT 50`);
    response.json({ ...rule, listeners: listeners.slice(0, 25), history, hasMore: listeners.length > 25 });
  });
  router.patch('/commission', async (request, response) => {
    const { rateBps, listenerId = null } = request.body ?? {};
    if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000 ||
      (listenerId !== null && (typeof listenerId !== 'string' || !UUID.test(listenerId)))) {
      throw new RequestError(400, 'INVALID_COMMISSION', 'Enter a commission rate from 0% to 100%.');
    }
    const { rowCount } = await pool.query(`INSERT INTO commission_rules (listener_id,rate_bps,effective_from,changed_by)
      SELECT $1,$2,statement_timestamp(),$3 WHERE $1::uuid IS NULL OR EXISTS (
        SELECT 1 FROM listener_profiles WHERE account_id=$1
      )`, [listenerId, rateBps, request.adminId]);
    if (!rowCount) throw new RequestError(404, 'LISTENER_NOT_FOUND', 'The listener could not be found.');
    response.sendStatus(204);
  });
}
