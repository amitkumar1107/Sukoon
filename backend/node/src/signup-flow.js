import { Router } from 'express';
import { inTransaction } from './database.js';
import { OtpProviderError } from './supabase-otp.js';

const TOPICS = new Set(['Friendship', 'Career', 'Studies', 'Family', 'Relationship', 'Loneliness',
  'General Conversation', 'Life Experiences']);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class RequestError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, options);
  }
}

export function draftId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new RequestError(400, 'INVALID_DRAFT_ID', 'Provide a valid signup draft ID.');
  }
  return value.toLowerCase();
}

export async function lockDraft(db, id, role) {
  const { rows: [draft] } = await db.query(`SELECT * FROM signup_drafts
    WHERE id = $1 AND expires_at > now() AND ($2::text IS NULL OR role = $2) FOR UPDATE`, [id, role ?? null]);
  if (!draft) throw new RequestError(404, 'DRAFT_NOT_FOUND', 'This signup draft has expired or could not be found.');
  return draft;
}

function checkOtpStep(draft) {
  if (draft.role === 'listener' && !draft.listener_profile) {
    throw new RequestError(409, 'LISTENER_PROFILE_REQUIRED', 'Complete your listener profile first.');
  }
}

async function lockChallenge(db, phone) {
  await db.query('INSERT INTO signup_phone_challenges (phone) VALUES ($1) ON CONFLICT DO NOTHING', [phone]);
  const { rows: [challenge] } = await db.query(
    'SELECT * FROM signup_phone_challenges WHERE phone = $1 FOR UPDATE', [phone],
  );
  return challenge;
}

function retryAfter(ms) {
  return Math.ceil(ms / SECOND);
}

function lockedError(until, now) {
  return new RequestError(429, 'OTP_LOCKED', 'Too many incorrect codes. Try again later.', {
    retryAfter: retryAfter(until - now),
  });
}

function providerError(error) {
  if (!(error instanceof OtpProviderError)) throw error;
  if (error.status === 429) {
    return new RequestError(429, 'SMS_RATE_LIMITED', 'Please wait before trying SMS verification again.', { retryAfter: 60 });
  }
  return new RequestError(503, 'SMS_UNAVAILABLE', 'SMS verification is temporarily unavailable. Try again.');
}

function validateListenerProfile(body, priceCeiling) {
  const languages = Array.isArray(body.languages)
    ? [...new Set(body.languages.map((item) => typeof item === 'string' ? item.trim() : ''))] : [];
  const topics = Array.isArray(body.topics) ? [...new Set(body.topics)] : [];
  const about = typeof body.about === 'string' ? body.about.trim() : '';
  const { pricePerMinute } = body;
  const errors = {};
  if (!languages.length || languages.length > 20 || languages.some((language) => !language || language.length > 60)) {
    errors.languages = 'Choose at least one language.';
  }
  if (about.length < 30 || about.length > 500) errors.about = 'Enter 30 to 500 characters.';
  if (!topics.length || topics.some((topic) => !TOPICS.has(topic))) errors.topics = 'Choose at least one valid topic.';
  if (!Number.isInteger(pricePerMinute) || pricePerMinute < 5 || pricePerMinute > priceCeiling) {
    errors.pricePerMinute = `Enter a whole-rupee amount from ₹5 to ₹${priceCeiling}.`;
  }
  if (Object.keys(errors).length) {
    throw new RequestError(400, 'INVALID_LISTENER_PROFILE', 'Review the listener profile fields.', { errors });
  }
  return { languages, about, topics, pricePerMinute };
}

export function createSignupFlow({ pool, otp, phoneOtpRequired = true, priceCeiling = 50, clock = Date.now }) {
  const router = Router();
  router.patch('/signup/listener/step2', async (request, response) => {
    const body = request.body ?? {};
    const id = draftId(body.draftId);
    const profile = validateListenerProfile(body, priceCeiling);
    await inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id, 'listener');
      if (draft.phone_verified_at) throw new RequestError(409, 'STEP_ALREADY_COMPLETED', 'This profile has already been verified.');
      await db.query('UPDATE signup_drafts SET listener_profile = $1 WHERE id = $2', [profile, id]);
    });
    response.sendStatus(204);
  });

  if (!phoneOtpRequired) return router;

  async function sendCode(id, resend) {
    return inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id);
      checkOtpStep(draft);
      if (draft.phone_verified_at) return { verified: true };
      const challenge = await lockChallenge(db, draft.phone);
      const now = clock();
      if (challenge.locked_until > now) throw lockedError(challenge.locked_until, now);
      const wait = (challenge.last_sent_at?.getTime() ?? 0) + 30 * SECOND - now;
      if (wait > 0) {
        if (!resend && challenge.draft_id === id) return { retryAfter: retryAfter(wait) };
        throw new RequestError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code.', { retryAfter: retryAfter(wait) });
      }
      const resends = challenge.resend_times.filter((sentAt) => sentAt.getTime() > now - HOUR);
      if (resends.length >= 5) {
        throw new RequestError(429, 'OTP_RESEND_LIMIT', 'Too many codes requested. Try again later.', {
          retryAfter: retryAfter(resends[0].getTime() + HOUR - now),
        });
      }
      try {
        await otp.send(draft.phone);
      } catch (error) {
        throw providerError(error);
      }
      const sentAt = new Date(clock());
      if (resend || challenge.last_sent_at > now - HOUR) resends.push(sentAt);
      await db.query(`UPDATE signup_phone_challenges SET draft_id = $1, last_sent_at = $2, resend_times = $3
        WHERE phone = $4`, [id, sentAt, resends, draft.phone]);
      return { retryAfter: 30 };
    });
  }

  for (const path of ['send', 'resend']) {
    router.post(`/otp/${path}`, async (request, response) => {
      response.json(await sendCode(draftId(request.body?.draftId), path === 'resend'));
    });
  }

  router.post('/otp/verify', async (request, response) => {
    const id = draftId(request.body?.draftId);
    const code = request.body?.code;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new RequestError(400, 'INVALID_CODE_FORMAT', 'Enter the six-digit verification code.');
    }
    const error = await inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id);
      checkOtpStep(draft);
      if (draft.phone_verified_at) return;
      const challenge = await lockChallenge(db, draft.phone);
      const now = clock();
      if (challenge.locked_until > now) throw lockedError(challenge.locked_until, now);
      if (challenge.draft_id !== id || challenge.last_sent_at < now - 10 * MINUTE) {
        throw new RequestError(409, 'OTP_REQUIRED', 'Request a new code for this signup.');
      }
      let verified;
      try {
        verified = await otp.verify(draft.phone, code);
      } catch (providerFailure) {
        throw providerError(providerFailure);
      }
      if (verified) {
        await db.query('UPDATE signup_drafts SET phone_verified_at = now() WHERE id = $1', [id]);
        await db.query(`UPDATE signup_phone_challenges SET draft_id = NULL, failures = 0, locked_until = NULL
          WHERE phone = $1`, [draft.phone]);
        return;
      }
      const failures = challenge.locked_until ? 1 : challenge.failures + 1;
      const lockedUntil = failures === 5 ? new Date(now + 15 * MINUTE) : null;
      await db.query('UPDATE signup_phone_challenges SET failures = $1, locked_until = $2 WHERE phone = $3',
        [failures, lockedUntil, draft.phone]);
      return lockedUntil ? lockedError(lockedUntil, now)
        : new RequestError(400, 'INCORRECT_CODE', 'Incorrect code, try again.');
    });
    if (error) throw error;
    response.json({ verified: true });
  });
  return router;
}
