import { createClient } from '@supabase/supabase-js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';
import { addSuperAdminRecordingRoutes, purgeExpiredTracks } from './call-audio.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const absent = () => new RequestError(404, 'RECORDING_NOT_FOUND', 'No available recording is linked to this open report.');
const unavailable = () => new RequestError(503, 'RECORDING_STORAGE_UNAVAILABLE', 'Recording storage is temporarily unavailable.');

export function createRecordingStorage({ url, secretKey, bucket }) {
  const client = url && secretKey && bucket ? createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
  }) : null;
  async function privateBucket() {
    if (!client) throw unavailable();
    const { data, error } = await client.storage.getBucket(bucket);
    if (error || data?.public !== false) throw unavailable();
    return client.storage.from(bucket);
  }
  return {
    async write(path, bytes, contentType) {
      const { error } = await (await privateBucket()).upload(path, bytes, { contentType, upsert: true });
      if (error) throw unavailable();
    },
    async stream(path) {
      const { data, error } = await (await privateBucket()).createSignedUrl(path, 30);
      if (error || !data?.signedUrl) throw unavailable();
      const response = await fetch(data.signedUrl, { redirect: 'error', signal: AbortSignal.timeout(120000) });
      if (!response.ok || !response.body) throw unavailable();
      return response.body;
    },
    async remove(path) {
      const { error } = await (await privateBucket()).remove([path]);
      if (error) throw unavailable();
    },
  };
}

export function addAdminRecordingRoutes(router, pool, storage) {
  addSuperAdminRecordingRoutes(router, pool, storage);
  router.get('/recordings', async (request, response) => {
    const page = Number(request.query.page ?? 1);
    const status = request.query.status ?? 'all';
    const search = request.query.search ?? '';
    if (!Number.isInteger(page) || page < 1 || page > 10000 || !['all','available','expired','deleted'].includes(status) ||
        typeof search !== 'string' || search.length > 100) {
      throw new RequestError(400, 'INVALID_FILTER', 'Choose a valid recording filter and page.');
    }
    const { rows } = await pool.query(`WITH recorded AS (
      SELECT call_id,created_at,expires_at,deleted_at,'[]'::jsonb AS tracks FROM call_recordings
      UNION ALL
      SELECT call_id,min(created_at),min(expires_at),CASE WHEN bool_and(deleted_at IS NOT NULL) THEN max(deleted_at) END,
        coalesce(jsonb_agg(jsonb_build_object('speaker',speaker,'contentType',content_type,'startOffsetMs',start_offset_ms) ORDER BY speaker)
          FILTER (WHERE deleted_at IS NULL AND expires_at>now()),'[]'::jsonb)
        FROM call_recording_tracks GROUP BY call_id
    ), catalog AS (
      SELECT r.call_id AS "callId", r.created_at AS "createdAt", r.expires_at AS "expiresAt",
        user_account.full_name AS seeker, listener.full_name AS listener, c.duration_seconds AS "durationSeconds",r.tracks,
        CASE WHEN r.deleted_at IS NOT NULL THEN 'deleted' WHEN r.expires_at <= now() THEN 'expired' ELSE 'available' END AS status
      FROM recorded r JOIN voice_calls c ON c.id=r.call_id
      JOIN accounts user_account ON user_account.id=c.seeker_id JOIN accounts listener ON listener.id=c.listener_id
      WHERE strpos(lower(concat_ws(' ', r.call_id::text, user_account.full_name, listener.full_name)), lower($1)) > 0
    ) SELECT * FROM catalog WHERE ($2='all' OR status=$2)
      ORDER BY "createdAt" DESC,"callId" LIMIT 26 OFFSET $3`, [search.trim(), status, (page - 1) * 25]);
    response.json({ recordings: rows.slice(0, 25), hasMore: rows.length > 25, canManage: request.canManageRecordings });
  });

  router.get('/reports/:id/recording', async (request, response) => {
    if (!request.canPlayRecordings) throw new RequestError(403, 'RECORDING_PERMISSION_REQUIRED', 'Recording playback requires Trust & Safety permission.');
    const reportId = request.params.id;
    if (!uuid.test(reportId)) throw absent();
    const result = await inTransaction(pool, async (db) => {
      const { rows: [recording] } = await db.query(`SELECT r.call_id,r.object_path,r.content_type
        FROM safety_reports s JOIN call_recordings r ON r.call_id=s.call_id
        WHERE s.id=$1 AND s.status IN ('open','investigating') AND r.deleted_at IS NULL
          AND r.expires_at > statement_timestamp() FOR SHARE OF s,r`, [reportId]);
      if (!recording) throw absent();
      if (!storage) throw unavailable();
      await db.query('INSERT INTO recording_access_log (admin_id,call_id,report_id) VALUES ($1,$2,$3)',
        [request.adminId, recording.call_id, reportId]);
      return recording;
    });
    const body = await storage.stream(result.object_path);
    response.set('X-Content-Type-Options', 'nosniff');
    response.type(result.content_type);
    await pipeline(Readable.fromWeb(body), response);
  });
}

export async function purgeExpiredRecordings(pool, storage) {
  await inTransaction(pool, async (db) => {
    const { rows } = await db.query(`SELECT call_id,object_path FROM call_recordings
      WHERE deleted_at IS NULL AND expires_at <= statement_timestamp()
      ORDER BY expires_at LIMIT 10 FOR UPDATE SKIP LOCKED`);
    for (const recording of rows) {
      await storage.remove(recording.object_path);
      await db.query('UPDATE call_recordings SET deleted_at=now() WHERE call_id=$1', [recording.call_id]);
    }
  });
}

export function startRecordingRetention(pool, storage) {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try { await purgeExpiredRecordings(pool, storage); await purgeExpiredTracks(pool, storage); }
    catch (error) { console.error('Recording retention failed.', error.code ?? error.name); }
    finally { running = false; }
  }
  void run();
  return setInterval(run, 60_000).unref();
}
