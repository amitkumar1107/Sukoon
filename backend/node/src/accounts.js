import { Router } from 'express';
import { inTransaction } from './database.js';
import { digest, hashPassword, newSessionToken, passwordMatches } from './credentials.js';
import { draftId, lockDraft, RequestError } from './signup-flow.js';

const ACCOUNT_COLUMNS = 'id, role, full_name, email, phone, status';

function publicAccount(row) {
  return { id: row.id, role: row.role, fullName: row.full_name, email: row.email, phone: row.phone, status: row.status };
}

function passwordFields(body) {
  const { password, confirmPassword } = body;
  const errors = {};
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 256 || !/\d/.test(password)) {
    errors.password = 'Use at least 8 characters, including a number.';
  }
  if (typeof confirmPassword !== 'string' || confirmPassword !== password) {
    errors.confirmPassword = 'The passwords do not match.';
  }
  if (Object.keys(errors).length) throw new RequestError(400, 'INVALID_PASSWORD', 'Review the password fields.', { errors });
  return password;
}

async function defaultCommission(db) {
  const { rows: [rule] } = await db.query(`SELECT rate_bps FROM commission_rules
    WHERE listener_id IS NULL AND effective_from <= now() ORDER BY effective_from DESC, id DESC LIMIT 1`);
  return rule.rate_bps;
}

async function issueSession(db, account) {
  const token = newSessionToken();
  const { rows: [session] } = await db.query(`INSERT INTO app_sessions (token_hash, account_id)
    VALUES ($1, $2) RETURNING expires_at`, [digest(token), account.id]);
  return { token, expiresAt: session.expires_at, user: publicAccount(account) };
}

async function completeSignup(db, draft, passwordHash, commission) {
  const { rows: [account] } = await db.query(`INSERT INTO accounts
    (role, full_name, email, phone, date_of_birth, gender, photo_content_type, photo_bytes, status, phone_verified_at, password_hash)
    SELECT role, full_name, email, phone, date_of_birth, gender, photo_content_type, photo_bytes, $2, phone_verified_at, $3
      FROM signup_drafts WHERE id = $1
    ON CONFLICT DO NOTHING RETURNING ${ACCOUNT_COLUMNS}`,
  [draft.id, draft.role === 'user' ? 'active' : 'inactive', passwordHash]);
  if (!account) {
    const { rows: [conflicts] } = await db.query(`SELECT
      EXISTS (SELECT 1 FROM accounts WHERE role = $1 AND email = $2) AS email_taken,
      EXISTS (SELECT 1 FROM accounts WHERE role = $1 AND phone = $3) AS phone_taken`, [draft.role, draft.email, draft.phone]);
    const errors = {};
    if (conflicts.email_taken) errors.email = 'This email is already registered for this role.';
    if (conflicts.phone_taken) errors.phone = 'This phone number is already registered for this role.';
    throw new RequestError(409, 'CONTACT_ALREADY_REGISTERED', 'The account could not be created.', { errors });
  }
  if (draft.role === 'user') {
    await db.query('INSERT INTO wallets (account_id) VALUES ($1)', [account.id]);
  } else {
    const { languages, about, topics, pricePerMinute } = draft.listener_profile;
    await db.query(`INSERT INTO listener_profiles
      (account_id, languages, about, topics, price_paise_per_minute, commission_rate_bps)
      VALUES ($1, $2, $3, $4, $5, $6)`, [account.id, languages, about, topics, pricePerMinute * 100, commission]);
    await db.query('INSERT INTO commission_rules (listener_id, rate_bps) VALUES ($1, $2)', [account.id, commission]);
  }
  const session = await issueSession(db, account);
  await db.query('DELETE FROM signup_drafts WHERE id = $1', [draft.id]);
  return session;
}

export function tokenHash(request) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.get('Authorization') ?? '')?.[1];
  if (!token) throw new RequestError(401, 'SESSION_REQUIRED', 'Log in to continue.');
  return digest(token);
}

export function requireSession(pool) {
  return async (request, _response, next) => {
    const hash = tokenHash(request);
    const { rows: [account] } = await pool.query(`SELECT a.id, a.role, a.full_name, a.email, a.phone, a.status
      FROM app_sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND a.status NOT IN ('suspended', 'blocked')`, [hash]);
    if (!account) throw new RequestError(401, 'SESSION_EXPIRED', 'Log in to continue.');
    request.account = account;
    next();
  };
}

export async function recordLoginAttempt(pool, ip, identifier, scope = 'mobile') {
  const limits = [[digest(`${scope}:ip:${ip}`), 60], [digest(`${scope}:account:${identifier}`), 10]];
  const wait = await inTransaction(pool, async (db) => {
    let retryAfter = 0;
    for (const [key, limit] of limits) {
      const { rows: [attempts] } = await db.query(`INSERT INTO login_limits (key, count, expires_at)
        VALUES ($1, 1, now() + interval '15 minutes') ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN login_limits.expires_at <= now() THEN 1 ELSE least(login_limits.count + 1, $2 + 1) END,
        expires_at = CASE WHEN login_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE login_limits.expires_at END
        RETURNING count, ceil(extract(epoch FROM (expires_at - now())))::integer AS retry_after`, [key, limit]);
      if (attempts.count > limit) retryAfter = Math.max(retryAfter, attempts.retry_after);
    }
    return retryAfter;
  });
  if (wait) throw new RequestError(429, 'LOGIN_RATE_LIMITED', 'Too many login attempts. Try again later.', { retryAfter: wait });
}

export function createAccounts({ pool, phoneOtpRequired = true }) {
  const router = Router();

  function requireSignupDetails(draft) {
    if (phoneOtpRequired && !draft.phone_verified_at) {
      throw new RequestError(409, 'PHONE_NOT_VERIFIED', 'Verify your phone number first.');
    }
    if (draft.role === 'listener' && !draft.listener_profile) {
      throw new RequestError(409, 'LISTENER_PROFILE_REQUIRED', 'Complete your listener profile first.');
    }
  }

  router.post('/signup/user/complete', async (request, response) => {
    const body = request.body ?? {};
    const id = draftId(body.draftId);
    const password = passwordFields(body);
    const session = await inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id, 'user');
      requireSignupDetails(draft);
      return completeSignup(db, draft, await hashPassword(password));
    });
    response.status(201).json(session);
  });

  router.post('/signup/listener/password', async (request, response) => {
    const body = request.body ?? {};
    const id = draftId(body.draftId);
    const password = passwordFields(body);
    await inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id, 'listener');
      requireSignupDetails(draft);
      await db.query('UPDATE signup_drafts SET password_hash = $1 WHERE id = $2', [await hashPassword(password), id]);
    });
    response.sendStatus(204);
  });

  router.get('/signup/listener/commission', async (_request, response) => {
    response.json({ commissionRateBps: await defaultCommission(pool) });
  });

  router.post('/signup/listener/agree-commission', async (request, response) => {
    const body = request.body ?? {};
    const id = draftId(body.draftId);
    if (body.accepted !== true || !Number.isInteger(body.commissionRateBps)) {
      throw new RequestError(400, 'AGREEMENT_REQUIRED', 'Review and accept the commission agreement.');
    }
    const session = await inTransaction(pool, async (db) => {
      const draft = await lockDraft(db, id, 'listener');
      requireSignupDetails(draft);
      if (!draft.password_hash) throw new RequestError(409, 'PASSWORD_REQUIRED', 'Set your password first.');
      const current = await defaultCommission(db);
      if (current !== body.commissionRateBps) {
        throw new RequestError(409, 'COMMISSION_CHANGED', 'The commission has changed. Review the current agreement.');
      }
      return completeSignup(db, draft, draft.password_hash, current);
    });
    response.status(201).json(session);
  });

  router.post('/login', async (request, response) => {
    const body = request.body ?? {};
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
    const { password, role } = body;
    if (!identifier || identifier.length > 254 || typeof password !== 'string' || !password ||
        Buffer.byteLength(password) > 256 || (role != null && !['user', 'listener'].includes(role))) {
      throw new RequestError(400, 'LOGIN_FIELDS_REQUIRED', 'Enter your email or phone and password.');
    }
    await recordLoginAttempt(pool, request.ip, identifier);
    const { rows } = await pool.query(`SELECT ${ACCOUNT_COLUMNS}, password_hash FROM accounts
      WHERE (email = $1 OR (phone = $1 AND phone_verified_at IS NOT NULL))
        AND ($2::text IS NULL OR role = $2)`, [identifier, role ?? null]);
    const candidates = rows.length ? rows : [{ password_hash: null }];
    const matches = await Promise.all(candidates.map(async (account) => {
      const validPassword = await passwordMatches(password, account.password_hash);
      return validPassword && !['blocked', 'suspended'].includes(account.status);
    }));
    const allowed = rows.filter((_account, index) => matches[index]);
    if (!allowed.length) throw new RequestError(401, 'INVALID_CREDENTIALS', 'Check your email or phone and password.');
    if (allowed.length > 1) throw new RequestError(409, 'LOGIN_ROLE_REQUIRED', 'Choose the account role you want to use.');
    response.json(await issueSession(pool, allowed[0]));
  });

  router.get('/me', requireSession(pool), (request, response) => response.json({ user: publicAccount(request.account) }));
  router.post('/logout', async (request, response) => {
    await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [tokenHash(request)]);
    response.sendStatus(204);
  });
  return router;
}
