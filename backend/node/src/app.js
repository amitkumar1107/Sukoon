import express from 'express';
import { validateSignup } from './signup.js';
import { RequestError } from './signup-flow.js';

export function createApp({ saveDraft, signupFlow, accounts, kyc, admin, wallet, platform, calls, safety, withdrawals,
  readiness, adminOrigins = [], phoneOtpRequired = true, now = () => new Date() }) {
  const app = express();
  app.disable('x-powered-by');
  const noStore = (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  };
  app.use('/auth', express.json({ limit: '1.5mb' }), noStore);

  app.post('/auth/signup/:role/step1', async (request, response) => {
    const { role } = request.params;
    if (role !== 'user' && role !== 'listener') return response.sendStatus(404);

    const { errors, profile } = validateSignup(role, request.body, now());
    if (Object.keys(errors).length) return response.status(400).json({ errors });

    const draft = await saveDraft(role, profile);
    if (draft.email_taken) errors.email = 'This email is already registered for this role.';
    if (draft.phone_taken) errors.phone = 'This phone number is already registered for this role.';
    if (Object.keys(errors).length) return response.status(409).json({ errors });

    return response.status(201).json({ draftId: draft.id, expiresAt: draft.expires_at, phoneOtpRequired });
  });

  if (signupFlow) app.use('/auth', signupFlow);
  if (accounts) app.use('/auth', accounts);
  if (kyc) app.use('/kyc', express.json({ limit: '32kb' }), noStore, kyc);
  if (admin) app.use('/admin', noStore, (request, response, next) => {
    const origin = request.get('Origin');
    response.vary('Origin');
    if (adminOrigins.includes(origin)) {
      response.set('Access-Control-Allow-Origin', origin);
      if (request.method === 'OPTIONS') {
        response.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
        response.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        return response.sendStatus(204);
      }
    }
    next();
  }, express.json({ limit: '16kb' }), admin);
  if (wallet) app.use('/wallet', noStore, wallet);
  if (platform) app.use('/platform', noStore, platform);
  if (calls) app.use('/calls', noStore, calls);
  else app.get('/calls/current', noStore, (_request, response) => response.json({ enabled: false, call: null }));
  if (safety) app.use('/safety', noStore, safety);
  if (withdrawals) app.use('/withdrawals', noStore, withdrawals);
  app.get('/health/live', noStore, (_request, response) => response.json({ status: 'ok' }));
  if (readiness) app.get('/health/ready', noStore, async (_request, response) => {
    try { await readiness(); response.json({ status: 'ready' }); }
    catch (error) {
      console.error('Readiness check failed.', error.code ?? error.name);
      response.status(503).json({ status: 'unavailable' });
    }
  });

  app.use((error, request, response, _next) => {
    response.set('Cache-Control', 'no-store');
    if (error instanceof RequestError) {
      if (error.retryAfter) response.set('Retry-After', String(error.retryAfter));
      return response.status(error.status).json({
        code: error.code, error: error.message, errors: error.errors, retryAfter: error.retryAfter,
      });
    }
    if (error.type === 'entity.too.large') {
      return request.path.endsWith('/step1')
        ? response.status(413).json({ errors: { photo: 'Upload a photo up to 1 MB.' } })
        : response.status(413).json({ error: 'The request is too large.' });
    }
    if (error.type === 'entity.parse.failed') return response.status(400).json({ error: 'Invalid JSON.' });
    console.error('Signup request failed.', error.code ?? error.name);
    return response.status(500).json({ error: 'Unable to complete the request. Try again.' });
  });

  return app;
}
