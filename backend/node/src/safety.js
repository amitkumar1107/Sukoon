import express, { Router } from 'express';
import { requireSession } from './accounts.js';
import { endCallsForModeration, forceEndCall } from './calls.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reasons = ['harassment', 'abuse', 'inappropriate', 'fraud', 'impersonation', 'unsafe', 'other'];
const tags = ['Friendly', 'Good listener', 'Respectful', 'Good communication', 'Helpful'];
const text = (value) => typeof value === 'string' ? value.trim() : '';
const missing = () => new RequestError(404, 'NOT_FOUND', 'This record could not be found.');
const invalid = (message) => new RequestError(400, 'INVALID_INPUT', message);

async function participant(db, callId, account) {
  if (!uuid.test(callId)) throw missing();
  const { rows: [call] } = await db.query(`SELECT id, seeker_id, listener_id, status, accepted_at
    FROM voice_calls WHERE id = $1 AND $2 IN (seeker_id,listener_id)`, [callId, account]);
  if (!call) throw missing();
  return call;
}

function peerOf(call, account) { return call.seeker_id === account ? call.listener_id : call.seeker_id; }

async function notify(db, account, kind, message) {
  await db.query('INSERT INTO account_notifications (account_id,kind,message) VALUES ($1,$2,$3)', [account, kind, message]);
}

export async function restrictAccount(db, id, status) {
  await db.query('UPDATE accounts SET status=$2 WHERE id=$1', [id, status]);
  await db.query('UPDATE listener_profiles SET online=false WHERE account_id=$1', [id]);
  await db.query('DELETE FROM app_sessions WHERE account_id=$1', [id]);
  await endCallsForModeration(db, id);
}

export function createSafety(pool) {
  const router = Router();
  router.use(express.json({ limit: '12kb' }), requireSession(pool));

  router.post('/calls/:id/review', async (request, response) => {
    const account = request.account.id;
    const { rating, tags: selected = [] } = request.body ?? {};
    const review = text(request.body?.text);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !Array.isArray(selected) ||
        selected.length > tags.length || !selected.every((tag) => tags.includes(tag)) || review.length > 1000) {
      throw invalid('Choose a rating from one to five stars and keep the review within 1,000 characters.');
    }
    await inTransaction(pool, async (db) => {
      const call = await participant(db, request.params.id, account);
      if (call.seeker_id !== account || call.status !== 'completed') throw new RequestError(409, 'REVIEW_UNAVAILABLE', 'Only the seeker can rate a completed call.');
      const { rowCount } = await db.query(`INSERT INTO call_reviews (call_id,seeker_id,listener_id,rating,tags,review_text)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (call_id) DO NOTHING`, [call.id, account, call.listener_id, rating, [...new Set(selected)], review]);
      if (!rowCount) throw new RequestError(409, 'ALREADY_REVIEWED', 'You’ve already reviewed this call.');
      await notify(db, call.listener_id, 'review', `You received a new ${rating}-star review.`);
    });
    response.status(201).json({ reviewed: true });
  });

  router.get('/listeners/:id/reviews', async (request, response) => {
    const listener = request.params.id;
    if (!uuid.test(listener)) throw missing();
    const { rows: [access] } = await pool.query(`SELECT id FROM accounts WHERE id=$1 AND role='listener' AND status='active'
      AND NOT EXISTS (SELECT 1 FROM account_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1))`,
    [listener, request.account.id]);
    if (!access) throw missing();
    const { rows } = await pool.query(`SELECT r.call_id AS id, r.rating, r.tags, r.review_text AS text,
      r.created_at AS "createdAt", split_part(coalesce(a.full_name,''),' ',1) AS "firstName"
      FROM call_reviews r JOIN accounts a ON a.id=r.seeker_id WHERE r.listener_id=$1 AND r.visible ORDER BY r.created_at DESC LIMIT 20`, [listener]);
    response.json({ reviews: rows });
  });

  router.post('/calls/:id/report', async (request, response) => {
    const account = request.account.id;
    const { reason } = request.body ?? {};
    const description = text(request.body?.description);
    if (!reasons.includes(reason) || description.length > 2000 || (reason === 'other' && !description)) {
      throw invalid('Choose a reason and describe what happened if you selected Other.');
    }
    const call = await participant(pool, request.params.id, account);
    if (!call.accepted_at) throw new RequestError(409, 'REPORT_UNAVAILABLE', 'You can report a call after the other side accepts it.');
    const { rows: [report] } = await pool.query(`INSERT INTO safety_reports (call_id,reporter_id,reported_id,reason,description,priority)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (call_id,reporter_id) DO NOTHING RETURNING id`,
    [call.id, account, peerOf(call, account), reason, description, reasons.slice(0, 3).includes(reason)]);
    if (!report) throw new RequestError(409, 'ALREADY_REPORTED', 'You’ve already reported this call.');
    response.status(201).json({ id: report.id });
  });

  router.post('/calls/:id/block', async (request, response) => {
    const account = request.account.id;
    await inTransaction(pool, async (db) => {
      const call = await participant(db, request.params.id, account);
      const peer = peerOf(call, account);
      await db.query('SELECT id FROM accounts WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', [account, peer]);
      await db.query('INSERT INTO account_blocks (blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [account, peer]);
      await endCallsForModeration(db, account, peer);
    });
    response.sendStatus(204);
  });
  return router;
}

const reportQuery = `SELECT r.id,r.call_id AS "callId",r.reporter_id AS "reporterId",r.reported_id AS "reportedId",
  r.reason,r.description,r.priority,r.status,r.created_at AS "createdAt",r.resolution_note AS "resolutionNote",
  r.assigned_admin AS "assignedAdmin", a.full_name AS reporter,b.full_name AS reported,b.status AS "accountStatus"
  FROM safety_reports r JOIN accounts a ON a.id=r.reporter_id JOIN accounts b ON b.id=r.reported_id`;

function moderationFilters({ q = '', status = '', page = '1' }, statuses) {
  if (typeof q !== 'string' || q.length > 100 || !statuses.includes(status) ||
      typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page)) throw invalid('Check the search, status, and page.');
  return { q: q.trim(), status, page: Number(page) };
}

export function addSafetyAdminRoutes(router, pool) {
  router.post('/calls/:id/force-end', async (request, response) => {
    const { id } = request.params;
    const note = text(request.body?.note);
    if (!uuid.test(id)) throw missing();
    if (request.body?.confirmation !== 'END' || !note || note.length > 2000) throw invalid('Type END and enter a reason.');
    await inTransaction(pool, async (db) => {
      await forceEndCall(db, id);
      await db.query(`INSERT INTO call_admin_actions (admin_id,call_id,action,reason)
        VALUES ($1,$2,'force_end',$3)`, [request.adminId,id,note]);
    });
    response.sendStatus(204);
  });
  router.get('/reports', async (request, response) => {
    const { q, status, page } = moderationFilters(request.query, ['', 'priority', 'open', 'investigating', 'resolved']);
    const { rows } = await pool.query(`${reportQuery}
      WHERE ($1='' OR strpos(lower(a.full_name),lower($1))>0 OR strpos(lower(b.full_name),lower($1))>0
        OR strpos(r.id::text,lower($1))>0)
        AND ($2='' OR r.status=$2 OR ($2='priority' AND r.status<>'resolved' AND r.priority))
      ORDER BY (r.status = 'resolved'),r.priority DESC,r.created_at DESC,r.id LIMIT 26 OFFSET $3`, [q, status, (page - 1) * 25]);
    const { rows: [summary] } = await pool.query(`SELECT count(*) FILTER (WHERE status <> 'resolved')::int AS "openReports",
      count(*) FILTER (WHERE status <> 'resolved' AND priority)::int AS "highPriority",
      count(*) FILTER (WHERE resolved_at >= date_trunc('month',now()))::int AS "resolvedThisMonth",
      (SELECT count(*)::int FROM accounts WHERE status='suspended') AS "suspendedAccounts" FROM safety_reports`);
    response.json({ reports: rows.slice(0, 25).map(({ description: _description, ...item }) => item), summary, page, hasMore: rows.length > 25 });
  });
  router.get('/reports/:id', async (request, response) => {
    const id = request.params.id;
    if (!uuid.test(id)) throw missing();
    const { rows: [report] } = await pool.query(`${reportQuery} WHERE r.id=$1`, [id]);
    if (!report) throw missing();
    const { rowCount } = request.canPlayRecordings && report.status !== 'resolved'
      ? await pool.query(`SELECT 1 FROM call_recordings WHERE call_id=$1 AND deleted_at IS NULL AND expires_at > now()`, [report.callId])
      : { rowCount: 0 };
    response.json({ report: { ...report, recordingAvailable: rowCount > 0 } });
  });
  router.patch('/reports/:id', async (request, response) => {
    const id = request.params.id;
    const { action } = request.body ?? {};
    const note = text(request.body?.note);
    if (!uuid.test(id)) throw missing();
    if (!['investigate','warn','suspend','block','resolve'].includes(action) || note.length > 2000 ||
        (['warn','suspend','block','resolve'].includes(action) && !note)) throw invalid('Choose an action and give a reason.');
    await inTransaction(pool, async (db) => {
      const { rows: [report] } = await db.query('SELECT * FROM safety_reports WHERE id=$1 FOR UPDATE', [id]);
      if (!report) throw missing();
      if (report.status === 'resolved') throw new RequestError(409, 'REPORT_RESOLVED', 'This report has already been resolved.');
      if (action === 'investigate') {
        await db.query(`UPDATE safety_reports SET status='investigating',assigned_admin=$2 WHERE id=$1`, [id, request.adminId]);
      } else if (action === 'warn') {
        await notify(db, report.reported_id, 'moderation', `Safety warning: ${note}`);
      } else if (action === 'resolve') {
        await db.query(`UPDATE safety_reports SET status='resolved',assigned_admin=$2,resolution_note=$3,resolved_at=now() WHERE id=$1`, [id, request.adminId, note]);
        await notify(db, report.reporter_id, 'moderation', 'We’ve reviewed your report.');
      } else {
        const {rows: [target]} = await db.query('SELECT status FROM accounts WHERE id=$1 FOR UPDATE', [report.reported_id]);
        const next = action === 'block' ? 'blocked' : 'suspended';
        if (target.status === 'blocked' || target.status === next) throw new RequestError(409, 'ACCOUNT_RESTRICTED', 'This restriction is already in place.');
        await restrictAccount(db, report.reported_id, next);
      }
      await db.query('INSERT INTO safety_audit (admin_id,report_id,action,reason) VALUES ($1,$2,$3,$4)', [request.adminId,id,action,note]);
    });
    response.sendStatus(204);
  });
  router.get('/reviews', async (request, response) => {
    const { q, status, page } = moderationFilters(request.query, ['', 'visible', 'hidden']);
    const { rows } = await pool.query(`SELECT r.call_id AS id,r.rating,r.review_text AS text,r.visible,r.created_at AS "createdAt",
      a.full_name AS seeker,b.full_name AS listener FROM call_reviews r JOIN accounts a ON a.id=r.seeker_id
      JOIN accounts b ON b.id=r.listener_id
      WHERE ($1='' OR strpos(lower(a.full_name),lower($1))>0 OR strpos(lower(b.full_name),lower($1))>0
        OR strpos(lower(coalesce(r.review_text,'')),lower($1))>0)
        AND ($2='' OR r.visible=($2='visible'))
      ORDER BY r.created_at DESC,r.call_id LIMIT 26 OFFSET $3`, [q, status, (page - 1) * 25]);
    response.json({ reviews: rows.slice(0, 25), page, hasMore: rows.length > 25 });
  });
  router.patch('/reviews/:id', async (request, response) => {
    const id = request.params.id;
    const visible = request.body?.visible;
    const note = text(request.body?.note);
    if (!uuid.test(id)) throw missing();
    if (typeof visible !== 'boolean' || !note || note.length > 2000) throw invalid('Enter a moderation reason.');
    await inTransaction(pool, async (db) => {
      const { rows: [review] } = await db.query('SELECT visible FROM call_reviews WHERE call_id=$1 FOR UPDATE', [id]);
      if (!review) throw missing();
      if (review.visible === visible) return;
      await db.query('UPDATE call_reviews SET visible=$2 WHERE call_id=$1', [id,visible]);
      await db.query('INSERT INTO safety_audit (admin_id,review_call_id,action,reason) VALUES ($1,$2,$3,$4)',
      [request.adminId,id,visible ? 'restore' : 'hide',note]);
    });
    response.sendStatus(204);
  });
}
