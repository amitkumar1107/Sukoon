import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const pageSize = 25;
const exportLimit = 10000;
const statuses = ['', 'active', 'inactive', 'suspended', 'blocked'];

function validDate(value) {
  if (value === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function csvCell(value) {
  const cell = String(value ?? '');
  const safe = /^[\t\r\n]|^\s*[=+@-]/u.test(cell) ? "'" + cell : cell;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function addAdminDirectoryRoute(router, pool) {
  router.get('/directory', async (request, response) => {
    const { role, status = '', search = '', from = '', to = '', minSpendPaise = '', format = 'json' } = request.query;
    const page = Number(request.query.page ?? 1);
    const exporting = format === 'csv';
    if (!['user', 'listener'].includes(role) || !statuses.includes(status) ||
        typeof search !== 'string' || search.length > 100 || !Number.isInteger(page) || page < 1 || page > 10000 ||
        ![from, to, minSpendPaise].every((value) => typeof value === 'string') ||
        !validDate(from) || !validDate(to) || (from && to && from > to) ||
        (minSpendPaise !== '' && (role !== 'user' || !/^\d{1,15}$/.test(minSpendPaise))) ||
        !['json', 'csv'].includes(format)) {
      throw new RequestError(400, 'INVALID_FILTER', 'Check the role, status, date range, minimum spend, and page.');
    }

    const query = (db) => db.query(`SELECT a.id, a.full_name AS "fullName", a.status, a.created_at AS "createdAt",
      ${exporting ? '' : 'a.email, a.phone,'}
      l.online, l.price_paise_per_minute AS "pricePaise", w.balance_paise AS "balancePaise",
      (SELECT count(*)::int FROM voice_calls c WHERE
        (a.role='user' AND c.seeker_id=a.id) OR (a.role='listener' AND c.listener_id=a.id)) AS "totalCalls",
      CASE WHEN a.role='user' THEN spend.paise::text END AS "totalSpentPaise"
      FROM accounts a LEFT JOIN listener_profiles l ON l.account_id = a.id LEFT JOIN wallets w ON w.account_id = a.id
      LEFT JOIN LATERAL (
        SELECT coalesce(-sum(amount_paise), 0) AS paise
        FROM wallet_transactions WHERE account_id=a.id AND kind='call_charge'
      ) spend ON a.role='user'
      WHERE a.role=$1 AND ($2='' OR a.status=$2)
        AND strpos(lower(concat_ws(' ',a.full_name,a.email,a.phone)), lower($3)) > 0
        AND ($4::date IS NULL OR a.created_at >= ($4::date::timestamp AT TIME ZONE 'Asia/Kolkata'))
        AND ($5::date IS NULL OR a.created_at < (($5::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
        AND ($6::bigint IS NULL OR spend.paise >= $6)
      ORDER BY a.created_at DESC,a.id LIMIT $7 OFFSET $8`, [
      role, status, search.trim(), from || null, to || null, minSpendPaise || null,
      exporting ? exportLimit + 1 : pageSize + 1, exporting ? 0 : (page - 1) * pageSize,
    ]);

    if (!exporting) {
      const { rows } = await query(pool);
      return response.json({ accounts: rows.slice(0, pageSize), hasMore: rows.length > pageSize });
    }

    const rows = await inTransaction(pool, async (db) => {
      const { rows } = await query(db);
      if (rows.length > exportLimit) {
        throw new RequestError(422, 'EXPORT_LIMIT', 'Narrow the filters to export up to 10,000 accounts.');
      }
      await db.query('INSERT INTO admin_directory_exports (admin_id, role, account_count) VALUES ($1,$2,$3)',
        [request.adminId, role, rows.length]);
      return rows;
    });
    const user = role === 'user';
    const headers = ['Account ID', 'Name', 'Status', 'Joined (UTC)', 'Total calls',
      ...(user ? ['Wallet balance (paise)', 'Total spent (paise)'] : ['Online', 'Rate per minute (paise)'])];
    const records = rows.map((row) => [row.id, row.fullName, row.status, row.createdAt.toISOString(), row.totalCalls,
      ...(user ? [row.balancePaise ?? 0, row.totalSpentPaise] : [row.online, row.pricePaise])]);
    response.attachment(`sukoon-${role === 'user' ? 'users' : 'listeners'}.csv`)
      .type('text/csv').send('\ufeff' + [headers, ...records].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');
  });
}
