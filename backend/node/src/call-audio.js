import express from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const types = { 'audio/webm': 'webm', 'audio/mp4': 'm4a' };
const unavailable = () => new RequestError(503, 'RECORDING_STORAGE_UNAVAILABLE', 'Recording storage is temporarily unavailable.');
const absent = () => new RequestError(404, 'RECORDING_NOT_FOUND', 'No available recording was found.');

export function addParticipantRecordingRoutes(router, pool, storage) {
  router.put('/:id/recording', express.raw({ type: ['audio/webm','audio/mp4'], limit: '12mb' }), async (req, res) => {
    if (!storage?.write) throw unavailable();
    const id = req.params.id;
    if (!uuid.test(id)) throw absent();
    const type = req.get('Content-Type');
    const audio = req.body;
    const offset = req.query.startOffsetMs === undefined ? null : Number(req.query.startOffsetMs);
    if (offset !== null && (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647)) {
      throw new RequestError(400, 'INVALID_RECORDING', 'Invalid recording start offset.');
    }
    const signature = Buffer.isBuffer(audio) && (
      type === 'audio/webm' && audio.subarray(0,4).equals(Buffer.from('1a45dfa3','hex')) ||
      type === 'audio/mp4' && audio.subarray(4,8).toString() === 'ftyp');
    if (!signature) throw new RequestError(400, 'INVALID_RECORDING', 'Upload a valid audio recording.');
    await inTransaction(pool, async (db) => {
      const { rows: [call] } = await db.query(`SELECT *, ended_at > now()-interval '15 minutes' AS upload_open
        FROM voice_calls WHERE id=$1 AND $2 IN (seeker_id,listener_id) FOR UPDATE`, [id, req.account.id]);
      if (!call) throw absent();
      if (!call.connected_at || !call.upload_open || !call.seeker_recording_consent_at || !call.listener_recording_consent_at) {
        throw new RequestError(409, 'RECORDING_UNAVAILABLE', 'A completed call with consent from both participants is required.');
      }
      if (offset !== null && offset > call.ended_at - call.connected_at) {
        throw new RequestError(400,'INVALID_RECORDING','The recording starts outside the call.');
      }
      const speaker = call.seeker_id === req.account.id ? 'seeker' : 'listener';
      const { rowCount: existing } = await db.query('SELECT 1 FROM call_recording_tracks WHERE call_id=$1 AND speaker=$2', [id,speaker]);
      if (existing) return;
      const { rowCount: deleted } = await db.query(`SELECT 1 FROM call_recording_track_audit WHERE call_id=$1 AND action='delete'`, [id]);
      if (deleted) throw absent();
      const path = `consented/${call.id}/${speaker}.${types[type]}`;
      await storage.write(path, audio, type);
      await db.query(`INSERT INTO call_recording_tracks (call_id,speaker,bytes,content_type,object_path,created_at,expires_at,start_offset_ms)
        VALUES ($1,$2,$3,$4,$5,$6,$6::timestamptz+interval '2160 hours',$7)`, [id,speaker,audio.length,type,path,call.ended_at,offset]);
    });
    res.sendStatus(204);
  });
}

export function addSuperAdminRecordingRoutes(router, pool, storage) {
  const requirePermission = (req, _res, next) => {
    if (!req.canManageRecordings) throw new RequestError(403, 'RECORDING_PERMISSION_REQUIRED', 'Super Admin recording permission is required.');
    if (!storage) throw unavailable();
    if (!uuid.test(req.params.id)) throw absent();
    next();
  };
  router.get('/recordings/:id/:speaker/:action', requirePermission, async (req, res) => {
    const { id, speaker, action } = req.params;
    if (!['play','download'].includes(action) || !['seeker','listener'].includes(speaker)) throw absent();
    const track = await inTransaction(pool, async (db) => {
      const { rows: [record] } = await db.query(`SELECT t.* FROM call_recording_tracks t JOIN voice_calls c ON c.id=t.call_id
        WHERE t.call_id=$1 AND t.speaker=$2 AND t.deleted_at IS NULL AND t.expires_at>now()
          AND c.seeker_recording_consent_at IS NOT NULL AND c.listener_recording_consent_at IS NOT NULL
        FOR SHARE OF t`, [id,speaker]);
      if (!record) throw absent();
      await db.query('INSERT INTO call_recording_track_audit (admin_id,call_id,action) VALUES ($1,$2,$3)', [req.adminId,id,action]);
      return record;
    });
    const body = await storage.stream(track.object_path);
    res.set('X-Content-Type-Options','nosniff');
    if (action === 'download') res.attachment(`sukoon-${id}-${speaker}.${types[track.content_type]}`);
    res.type(track.content_type);
    await pipeline(Readable.fromWeb(body), res);
  });
  router.delete('/recordings/:id', requirePermission, async (req,res) => {
    const id = req.params.id;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason || reason.length > 500) throw new RequestError(400, 'RECORDING_DELETE_REASON', 'Enter a deletion reason up to 500 characters.');
    await inTransaction(pool, async (db) => {
      await db.query('SELECT id FROM voice_calls WHERE id=$1 FOR UPDATE', [id]);
      const { rows } = await db.query('SELECT * FROM call_recording_tracks WHERE call_id=$1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!rows.length) {
        const { rowCount } = await db.query(`SELECT 1 FROM call_recording_track_audit WHERE call_id=$1 AND action='delete'`, [id]);
        if (rowCount) return;
        throw absent();
      }
      for (const row of rows) await storage.remove(row.object_path);
      await db.query('UPDATE call_recording_tracks SET deleted_at=now() WHERE call_id=$1 AND deleted_at IS NULL', [id]);
      await db.query(`INSERT INTO call_recording_track_audit (admin_id,call_id,action,reason) VALUES ($1,$2,'delete',$3)`, [req.adminId,id,reason]);
    });
    res.sendStatus(204);
  });
}

export async function purgeExpiredTracks(pool, storage) {
  await inTransaction(pool, async (db) => {
    const { rows } = await db.query(`SELECT call_id,speaker,object_path FROM call_recording_tracks
      WHERE deleted_at IS NULL AND expires_at<=now() ORDER BY expires_at LIMIT 10 FOR UPDATE SKIP LOCKED`);
    for (const row of rows) {
      await storage.remove(row.object_path);
      await db.query('UPDATE call_recording_tracks SET deleted_at=now() WHERE call_id=$1 AND speaker=$2', [row.call_id,row.speaker]);
      await db.query("INSERT INTO call_recording_track_audit (call_id,action) VALUES ($1,'expire')", [row.call_id]);
    }
  });
}
