import { createHmac } from 'node:crypto';
import express, { Router } from 'express';
import { requireSession } from './accounts.js';
import { inTransaction } from './database.js';
import { RequestError } from './signup-flow.js';
import { callBillingPolicy } from './call-billing.js';
import { addParticipantRecordingRoutes } from './call-audio.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reconnectWindow = 20_000;
const absent = () => new RequestError(404, 'CALL_NOT_FOUND', 'This call could not be found.');
const funds = (minimum) => new RequestError(409, 'INSUFFICIENT_BALANCE',
  `Add enough to bring your wallet balance to ₹${(minimum / 100).toFixed(2)} before calling.`);
const unavailable = () => new RequestError(409, 'LISTENER_UNAVAILABLE', 'This listener is no longer available.');

const query = `SELECT c.*, s.full_name AS seeker_name, l.full_name AS listener_name,
  EXISTS (SELECT 1 FROM call_recording_tracks t WHERE t.call_id=c.id AND t.deleted_at IS NULL AND t.expires_at>now()) AS recording_saved,
  (SELECT t.id::text FROM wallet_transactions t WHERE t.account_id=c.seeker_id AND t.kind='call_charge' AND t.reference_id=c.id) AS transaction_id,
  EXISTS (SELECT 1 FROM call_reviews r WHERE r.call_id=c.id) AS reviewed,
  EXISTS (SELECT 1 FROM safety_reports r WHERE r.call_id=c.id AND r.reporter_id=c.seeker_id) AS seeker_reported,
  EXISTS (SELECT 1 FROM safety_reports r WHERE r.call_id=c.id AND r.reporter_id=c.listener_id) AS listener_reported,
  now() AS server_now, coalesce(w.balance_paise, 0) AS balance_paise
  FROM voice_calls c JOIN accounts s ON s.id = c.seeker_id JOIN accounts l ON l.id = c.listener_id
  LEFT JOIN wallets w ON w.account_id = c.seeker_id`;

function view(call, account) {
  const outgoing = call.seeker_id === account;
  const elapsed = call.connected_at && !call.ended_at ? Math.max(0, call.server_now - call.connected_at) : 0;
  const interval = call.billing_interval_seconds * 1000;
  const rate = intervalPrice(call.rate_paise, call.billing_interval_seconds);
  const maxIntervals = BigInt(call.balance_paise) / rate;
  const usage = BigInt(Math.ceil(elapsed / interval));
  const charge = call.ended_at ? BigInt(call.gross_paise) : (usage < maxIntervals ? usage : maxIntervals) * rate;
  return {
    id: call.id, status: call.status, outgoing, peerName: outgoing ? call.listener_name : call.seeker_name?.split(' ')[0],
    ratePaise: call.rate_paise, durationSeconds: call.ended_at ? call.duration_seconds : Math.floor(elapsed / 1000),
    grossPaise: charge.toString(), earningPaise: call.ended_at ? (charge - BigInt(call.commission_paise)).toString() : null,
    billingIntervalSeconds: call.billing_interval_seconds, billingWarningSeconds: call.billing_warning_seconds,
    recordingRequested: !!call.seeker_recording_consent_at,
    recordingConsented: !!call.seeker_recording_consent_at && !!call.listener_recording_consent_at,
    recordingStopped: !!call.recording_stopped_at,
    elapsedMs: elapsed,
    recordingSaved: call.recording_saved,
    secondsLeft: outgoing && call.status === 'connected' ? Math.max(0, Number(maxIntervals * BigInt(interval) - BigInt(elapsed)) / 1000) : null,
    startedAt: call.created_at, endReason: call.end_reason, transactionId: call.transaction_id || null,
    canReport: !!call.accepted_at, reviewed: outgoing && call.reviewed, reported: outgoing ? call.seeker_reported : call.listener_reported,
  };
}

function intervalPrice(ratePaise, seconds) {
  return BigInt(Math.ceil(ratePaise * seconds / 60));
}

function minimumBalance(call) {
  const interval = Number(intervalPrice(call.rate_paise, call.billing_interval_seconds));
  return Math.max(call.billing_minimum_paise, interval);
}

async function fetchCall(db, id, account, lock = false) {
  if (!uuid.test(id)) throw absent();
  const { rows: [call] } = await db.query(`${query} WHERE c.id = $1 AND ($2::uuid IS NULL OR $2 IN (c.seeker_id,c.listener_id))${lock ? ' FOR UPDATE OF c' : ''}`, [id, account]);
  if (!call) throw absent();
  return call;
}

async function endCall(db, call, status, reason, now, elapsedLimit = Infinity) {
  if (call.ended_at) return;
  let gross = 0n;
  let duration = 0;
  if (call.connected_at) {
    const { rows: [wallet] } = await db.query('SELECT balance_paise FROM wallets WHERE account_id = $1 FOR UPDATE', [call.seeker_id]);
    const rate = intervalPrice(call.rate_paise, call.billing_interval_seconds);
    const interval = call.billing_interval_seconds * 1000;
    const funded = BigInt(wallet.balance_paise) / rate;
    const elapsed = Math.max(0, Math.min(now - call.connected_at, elapsedLimit, Number(funded * BigInt(interval))));
    gross = BigInt(Math.ceil(elapsed / interval)) * rate;
    duration = Math.floor(elapsed / 1000);
    if (gross > 0n) await db.query(`INSERT INTO wallet_transactions (account_id, kind, amount_paise, reference_id)
      VALUES ($1,'call_charge',$2,$3)`, [call.seeker_id, (-gross).toString(), call.id]);
  }
  const commission = (gross * BigInt(call.commission_bps) + 5000n) / 10000n;
  await db.query(`UPDATE voice_calls SET status = $2, end_reason = $3, ended_at = now(),
    duration_seconds = $4, gross_paise = $5, commission_paise = $6 WHERE id = $1`,
  [call.id, status, reason, duration, gross.toString(), commission.toString()]);
  await db.query('DELETE FROM voice_signals WHERE call_id = $1', [call.id]);
  if (call.connected_at) {
    await db.query(`INSERT INTO account_notifications (account_id, kind, message)
      VALUES ($1, 'call', $3), ($2, 'call', 'Your call has ended. View your call history for details.')`,
    [call.seeker_id, call.listener_id, reason === 'wallet_limit'
      ? 'Your call ended because the wallet balance was exhausted.'
      : 'Your call has ended. View your call history for details.']);
  }
}

async function expireCall(db, call, now) {
  if (call.ended_at) return false;
  const elapsed = call.connected_at ? now - call.connected_at : 0;
  const lastBoth = Math.min(call.seeker_seen_at?.getTime() ?? 0, call.listener_seen_at?.getTime() ?? 0);
  if (call.status === 'ringing' && now - call.created_at >= 35_000) {
    await endCall(db, call, 'missed', 'no_answer', now);
  } else if (call.status === 'accepted' && now - call.accepted_at >= 35_000) {
    await endCall(db, call, 'failed', 'connection_timeout', now);
  } else if (call.status === 'connected' && now - lastBoth >= reconnectWindow) {
    await endCall(db, call, 'completed', 'connection_lost', now, Math.max(0, lastBoth - call.connected_at));
  } else if (call.status === 'connected' && BigInt(elapsed) >=
    (BigInt(call.balance_paise) / intervalPrice(call.rate_paise, call.billing_interval_seconds)) * BigInt(call.billing_interval_seconds * 1000)) {
    await endCall(db, call, 'completed', 'wallet_limit', now);
  } else return false;
  return true;
}

export async function endCallsForModeration(db, account, peer = null) {
  const { rows } = await db.query(`${query} WHERE c.ended_at IS NULL AND $1 IN (c.seeker_id,c.listener_id)
    AND ($2::uuid IS NULL OR $2 IN (c.seeker_id,c.listener_id)) ORDER BY c.id FOR UPDATE OF c`, [account,peer]);
  for (const call of rows) await endCall(db, call, call.connected_at ? 'completed' : 'cancelled', 'moderation', call.server_now);
}

export async function forceEndCall(db, id) {
  const call = await fetchCall(db, id, null, true);
  if (call.ended_at) throw new RequestError(409, 'CALL_ALREADY_ENDED', 'This call has already ended.');
  await endCall(db, call, call.connected_at ? 'completed' : 'cancelled', 'moderation', call.server_now);
}

export async function reapCalls(pool) {
  await inTransaction(pool, async (db) => {
    const { rows } = await db.query(`${query} WHERE c.ended_at IS NULL AND (
      (c.status = 'ringing' AND c.created_at <= now() - interval '35 seconds') OR
      (c.status = 'accepted' AND c.accepted_at <= now() - interval '35 seconds') OR
      (c.status = 'connected' AND (least(c.seeker_seen_at, c.listener_seen_at) <= now() - interval '20 seconds'
        OR extract(epoch FROM (now() - c.connected_at)) >=
          (coalesce(w.balance_paise, 0) / ((c.rate_paise::bigint * c.billing_interval_seconds + 59) / 60)) * c.billing_interval_seconds))
    ) LIMIT 50 FOR UPDATE OF c SKIP LOCKED`);
    for (const call of rows) await expireCall(db, call, call.server_now);
  });
}

export function startCallExpiry(pool) {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    try { await reapCalls(pool); } catch (error) { console.error('Call expiration failed.', error.code ?? error.name); }
    finally { running = false; }
  }, 2000).unref();
}

function voiceIce(call, account, ice) {
  const servers = ice.stunUrls.length ? [{ urls: ice.stunUrls }] : [];
  if (ice.turnUrls.length && ice.turnSecret) {
    const username = `${Math.floor(Date.now() / 1000) + 3600}:${call.id}:${account}`;
    servers.push({ urls: ice.turnUrls, username, credential: createHmac('sha1', ice.turnSecret).update(username).digest('base64') });
  }
  return servers;
}

export function createCalls({ pool, ice = { stunUrls: [], turnUrls: [] }, recordingStorage }) {
  const router = Router();
  router.use(express.json({ limit: '48kb' }), requireSession(pool));
  addParticipantRecordingRoutes(router, pool, recordingStorage);
  router.get('/current', async (request, response) => {
    const { rows: [value] } = await pool.query(`${query} WHERE $1 IN (c.seeker_id,c.listener_id) AND c.ended_at IS NULL LIMIT 1`, [request.account.id]);
    response.json({ enabled: true, recordingEnabled: Boolean(recordingStorage?.write), call: value ? view(value, request.account.id) : null });
  });
  router.get('/history', async (request, response) => {
    const { rows } = await pool.query(`${query} WHERE $1 IN (c.seeker_id,c.listener_id) AND c.ended_at IS NOT NULL
      ORDER BY c.created_at DESC LIMIT 50`, [request.account.id]);
    response.json({ calls: rows.map((call) => view(call, request.account.id)) });
  });
  router.post('/', async (request, response) => {
    const seeker = request.account;
    const { listenerId, consent, ratePaise, billingIntervalSeconds = 60 } = request.body ?? {};
    if (seeker.role !== 'user' || seeker.status !== 'active') throw new RequestError(403, 'SEEKER_REQUIRED', 'An active seeker account is required.');
    if (typeof listenerId !== 'string' || !uuid.test(listenerId) || consent !== true || !Number.isInteger(ratePaise) ||
        ![30,60].includes(billingIntervalSeconds)) {
      throw new RequestError(400, 'INVALID_CALL', 'Confirm the listener, rate, and microphone use first.');
    }
    try {
      const call = await inTransaction(pool, async (db) => {
        const { rows: parties } = await db.query('SELECT id,status FROM accounts WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', [seeker.id, listenerId]);
        if (parties.find((party) => party.id === seeker.id)?.status !== 'active') {
          throw new RequestError(403, 'SEEKER_REQUIRED', 'An active seeker account is required.');
        }
        const { rows: [listener] } = await db.query(`SELECT a.status, l.online, l.price_paise_per_minute,
          (SELECT rate_bps FROM commission_rules
           WHERE effective_from <= statement_timestamp() AND (listener_id IS NULL OR (listener_id=a.id AND changed_by IS NOT NULL))
           ORDER BY (listener_id IS NOT NULL) DESC, effective_from DESC, id DESC LIMIT 1) AS commission_rate_bps
          FROM accounts a JOIN listener_profiles l ON a.id = l.account_id WHERE a.id = $1`, [listenerId]);
        if (listener?.status !== 'active' || !listener.online) throw unavailable();
        const { rows: [blocked] } = await db.query(`SELECT 1 FROM account_blocks
          WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1`, [seeker.id,listenerId]);
        if (blocked) throw unavailable();
        const billing = await callBillingPolicy(db);
        if (ratePaise !== listener.price_paise_per_minute || billingIntervalSeconds !== billing.intervalSeconds) {
          throw new RequestError(409, 'RATE_CHANGED', 'The call pricing changed. Review the new pricing before calling.');
        }
        const { rows: [wallet] } = await db.query('SELECT balance_paise FROM wallets WHERE account_id = $1', [seeker.id]);
        const minimum = Math.max(billing.minimumBalancePaise, Number(intervalPrice(ratePaise, billing.intervalSeconds)));
        if (!wallet || BigInt(wallet.balance_paise) < BigInt(minimum)) throw funds(minimum);
        const { rows: [call] } = await db.query(`INSERT INTO voice_calls (seeker_id,listener_id,status,rate_paise,commission_bps,
          billing_interval_seconds,billing_minimum_paise,billing_warning_seconds,seeker_recording_consent_at)
          VALUES ($1,$2,'ringing',$3,$4,$5,$6,$7,CASE WHEN $8::boolean THEN now() END) RETURNING id`,
        [seeker.id, listenerId, ratePaise, listener.commission_rate_bps, billing.intervalSeconds, billing.minimumBalancePaise,
          billing.warningSeconds, Boolean(recordingStorage?.write) && request.body?.recordingConsent === true]);
        return fetchCall(db, call.id, seeker.id);
      });
      response.status(201).json({ call: view(call, seeker.id) });
    } catch (error) {
      if (error.code === '23505' && ['one_seeker_call','one_listener_call'].includes(error.constraint)) {
        throw new RequestError(409, 'CALL_BUSY', 'One participant is already in a call.');
      }
      throw error;
    }
  });

  router.get('/:id/ice', async (request, response) => {
    const call = await fetchCall(pool, request.params.id, request.account.id);
    if (!['accepted','connected'].includes(call.status)) throw absent();
    response.json({ iceServers: voiceIce(call, request.account.id, ice) });
  });
  router.get('/:id', async (request, response) => {
    const account = request.account.id;
    const after = request.query.after ?? '0';
    if (typeof after !== 'string' || !/^\d{1,18}$/.test(after)) throw new RequestError(400, 'INVALID_CURSOR', 'Invalid call request.');
    const result = await inTransaction(pool, async (db) => {
      let call = await fetchCall(db, request.params.id, account, true);
      if (await expireCall(db, call, call.server_now)) call = await fetchCall(db, call.id, account);
      const { rows: signals } = await db.query(`SELECT id, kind, payload FROM voice_signals
        WHERE call_id = $1 AND sender_id <> $2 AND id > $3 ORDER BY id LIMIT 128`, [call.id, account, after]);
      return { call: view(call, account), signals };
    });
    response.json(result);
  });

  router.post('/:id/control', async (request, response) => {
    const account = request.account.id;
    const action = request.body?.action;
    if (!['accept','decline','hangup','ready','seen','failed','stop_recording'].includes(action)) throw new RequestError(400, 'INVALID_ACTION', 'Invalid call action.');
    const result = await inTransaction(pool, async (db) => {
      const call = await fetchCall(db, request.params.id, account, true);
      const now = call.server_now;
      if (call.ended_at || await expireCall(db, call, now)) return fetchCall(db, call.id, account);
      const listener = call.listener_id === account;
      if (action === 'accept' || action === 'decline') {
        if (!listener) throw absent();
        if (call.status !== 'ringing') return call;
        if (action === 'decline') await endCall(db, call, 'declined', 'declined', now);
        else if (request.account.status !== 'active' || BigInt(call.balance_paise) < BigInt(minimumBalance(call))) {
          await endCall(db, call, 'failed', 'unavailable', now);
        } else {
          await db.query(`UPDATE voice_calls SET status = 'accepted', accepted_at = now(),
            listener_recording_consent_at = CASE WHEN seeker_recording_consent_at IS NOT NULL AND $2::boolean THEN now() END
            WHERE id = $1`, [call.id, Boolean(recordingStorage?.write) && request.body?.recordingConsent === true]);
          await db.query(`INSERT INTO account_notifications (account_id, kind, message)
            VALUES ($1, 'call', 'A listener accepted your call.')`, [call.seeker_id]);
        }
      } else if (action === 'stop_recording') {
        if (call.status !== 'connected' || !call.seeker_recording_consent_at || !call.listener_recording_consent_at) {
          throw new RequestError(409, 'RECORDING_UNAVAILABLE', 'This call has no active recording consent.');
        }
        await db.query('UPDATE voice_calls SET recording_stopped_at=coalesce(recording_stopped_at,now()) WHERE id=$1', [call.id]);
      } else if (action === 'hangup' || action === 'failed') {
        await endCall(db, call, call.connected_at ? 'completed' : action === 'failed' ? 'failed' : 'cancelled',
          action === 'failed' ? 'connection_failed' : 'hangup', now);
      } else if (['accepted','connected'].includes(call.status)) {
        const seenColumn = listener ? 'listener_seen_at' : 'seeker_seen_at';
        const readyColumn = listener ? 'listener_ready' : 'seeker_ready';
        await db.query(`UPDATE voice_calls SET ${seenColumn} = now(), ${readyColumn} = ${readyColumn} OR $2 WHERE id = $1`, [call.id, action === 'ready']);
        const latest = await fetchCall(db, call.id, account);
        if (latest.status === 'accepted' && latest.seeker_ready && latest.listener_ready) {
          if (BigInt(latest.balance_paise) < BigInt(minimumBalance(latest))) await endCall(db, latest, 'failed', 'wallet_limit', now);
          else await db.query(`UPDATE voice_calls SET status = 'connected', connected_at = now(), seeker_seen_at = now(), listener_seen_at = now()
            WHERE id = $1`, [call.id]);
        }
      }
      return fetchCall(db, call.id, account);
    });
    response.json({ call: view(result, account) });
  });

  router.post('/:id/signals', async (request, response) => {
    const account = request.account.id;
    const { kind, payload } = request.body ?? {};
    const valid = kind === 'ice' ? typeof payload?.candidate === 'string' && payload.candidate.length <= 4096
      && (payload.sdpMid == null || (typeof payload.sdpMid === 'string' && payload.sdpMid.length < 100))
      && (payload.sdpMLineIndex == null || (Number.isInteger(payload.sdpMLineIndex) && payload.sdpMLineIndex >= 0 && payload.sdpMLineIndex < 5))
      : ['offer','answer'].includes(kind) && typeof payload?.sdp === 'string' && payload.sdp.length > 0 && payload.sdp.length <= 32000;
    if (!valid) throw new RequestError(400, 'INVALID_SIGNAL', 'Invalid voice call signal.');
    const filtered = kind === 'ice' ? { candidate: payload.candidate, sdpMid: payload.sdpMid, sdpMLineIndex: payload.sdpMLineIndex } : { sdp: payload.sdp };
    await inTransaction(pool, async (db) => {
      const call = await fetchCall(db, request.params.id, account, true);
      if (!['accepted','connected'].includes(call.status) || (kind === 'offer' && call.seeker_id !== account)
        || (kind === 'answer' && call.listener_id !== account)) throw absent();
      const { rows: [count] } = await db.query('SELECT count(*)::int AS count FROM voice_signals WHERE call_id = $1 AND sender_id = $2', [call.id, account]);
      if (count.count >= 256) throw new RequestError(429, 'SIGNAL_LIMIT', 'Too many voice connection messages.');
      await db.query(`INSERT INTO voice_signals (call_id,sender_id,kind,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [call.id, account, kind, filtered]);
    });
    response.sendStatus(204);
  });
  return router;
}
