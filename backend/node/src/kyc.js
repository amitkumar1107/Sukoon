import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { requireSession } from './accounts.js';
import { inTransaction } from './database.js';
import { birthDateError } from './signup.js';
import { RequestError } from './signup-flow.js';

const TYPES = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['application/pdf', 'pdf']]);
const MAX_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encryptDetails(details, key, accountId) {
  if (!key) throw new RequestError(503, 'KYC_ENCRYPTION_UNAVAILABLE', 'Bank verification is temporarily unavailable.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`kyc-bank:${accountId}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(details), 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), ciphertext].map((part) => typeof part === 'string' ? part : part.toString('base64url')).join('.');
}

export function maskedBankDetails(encrypted, lastFour, key, accountId) {
  if (!key) throw new RequestError(503, 'KYC_ENCRYPTION_UNAVAILABLE', 'Bank verification is temporarily unavailable.');
  const [version, ...parts] = encrypted.split('.');
  if (version !== 'v1' || parts.length !== 3) throw new Error('Invalid encrypted bank record.');
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`kyc-bank:${accountId}`));
  decipher.setAuthTag(tag);
  const { accountHolder, ifsc } = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
  return { accountHolder, ifsc, accountLastFour: lastFour };
}

function readSubmission(body) {
  const errors = {};
  const { documents, bank } = body;
  if (documents == null && bank == null) {
    throw new RequestError(400, 'KYC_GROUP_REQUIRED', 'Submit documents or bank details.');
  }
  if (documents != null) {
    if (typeof documents.governmentUploadId !== 'string' || !UUID.test(documents.governmentUploadId)) errors.governmentUploadId = 'Upload your government ID.';
    if (typeof documents.taxUploadId !== 'string' || !UUID.test(documents.taxUploadId)) errors.taxUploadId = 'Upload your PAN card.';
    const dateError = birthDateError(documents.dateOfBirth);
    if (dateError) errors.dateOfBirth = dateError;
  }
  let bankDetails;
  if (bank != null) {
    const accountHolder = typeof bank.accountHolder === 'string' ? bank.accountHolder.trim() : '';
    const accountNumber = typeof bank.accountNumber === 'string' ? bank.accountNumber.trim() : '';
    const ifsc = typeof bank.ifsc === 'string' ? bank.ifsc.trim().toUpperCase() : '';
    if (accountHolder.length < 2 || accountHolder.length > 100) errors.accountHolder = 'Enter the account holder name.';
    if (!/^\d{6,20}$/.test(accountNumber)) errors.accountNumber = 'Enter a valid bank account number.';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.ifsc = 'Enter a valid IFSC code.';
    bankDetails = { accountHolder, accountNumber, ifsc };
  }
  if (Object.keys(errors).length) throw new RequestError(400, 'INVALID_KYC_DETAILS', 'Review the verification fields.', { errors });
  return { documents, bankDetails };
}

async function statusFor(db, id) {
  const { rows } = await db.query(`SELECT group_type, status, rejection_reason, account_last_four, submitted_at,
    government_upload_id, tax_upload_id, date_of_birth::text
    FROM kyc_submissions WHERE listener_id = $1`, [id]);
  const result = { documents: { status: 'not_submitted' }, bank: { status: 'not_submitted' } };
  for (const row of rows) {
    result[row.group_type] = { status: row.status, rejectionReason: row.rejection_reason, submittedAt: row.submitted_at };
    if (row.account_last_four) result.bank.accountLastFour = row.account_last_four;
    if (row.group_type === 'documents') {
      Object.assign(result.documents, { governmentUploadId: row.government_upload_id, taxUploadId: row.tax_upload_id, dateOfBirth: row.date_of_birth });
    }
  }
  return result;
}

function uploadMissing() {
  return new RequestError(409, 'KYC_UPLOAD_MISSING', 'Upload both verification documents and try again.');
}

async function confirmDocumentObjects(db, storage, accountId, documents) {
  const ids = [documents.governmentUploadId.toLowerCase(), documents.taxUploadId.toLowerCase()];
  const { rows } = await db.query(`SELECT * FROM kyc_uploads WHERE listener_id = $1 AND id = ANY($2::uuid[])
    AND expires_at > now()`, [accountId, ids]);
  const government = rows.find((row) => row.id === ids[0] && row.kind === 'government_id');
  const tax = rows.find((row) => row.id === ids[1] && row.kind === 'tax_id');
  if (!government || !tax) throw uploadMissing();
  const objects = await Promise.all([government, tax].map(async (upload) => {
    const file = await storage.fileInfo(upload.object_path);
    if (!file || file.size !== upload.size_bytes || file.contentType !== upload.content_type) throw uploadMissing();
    return upload.id;
  }));
  return objects;
}

function checkCanSubmit(group) {
  if (group.status !== 'not_submitted' && group.status !== 'rejected') {
    throw new RequestError(409, 'KYC_STATUS_CONFLICT', 'Only new or rejected details can be submitted.');
  }
}

export function createKyc({ pool, storage, key }) {
  if (key && key.length !== 32) throw new Error('KYC_BANK_ENCRYPTION_KEY must decode to 32 bytes.');
  const router = Router();
  router.use(requireSession(pool), (request, _response, next) => {
    if (request.account.role !== 'listener') throw new RequestError(403, 'LISTENER_REQUIRED', 'A listener account is required.');
    next();
  });

  router.get('/status', async (request, response) => {
    const id = request.account.id;
    const [{ rows: [account] }, groups] = await Promise.all([
      pool.query('SELECT date_of_birth::text FROM accounts WHERE id = $1', [id]), statusFor(pool, id),
    ]);
    response.json({ ...groups, accountStatus: request.account.status, dateOfBirth: account?.date_of_birth ?? null });
  });

  router.post('/uploads', async (request, response) => {
    const { kind, contentType, sizeBytes } = request.body ?? {};
    if (!['government_id', 'tax_id'].includes(kind) || !TYPES.has(contentType) ||
        !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_BYTES) {
      throw new RequestError(400, 'INVALID_KYC_FILE', 'Choose a JPG, PNG, WebP or PDF document up to 10 MB.');
    }
    const listener = request.account.id;
    const result = await inTransaction(pool, async (db) => {
      await db.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [listener]);
      checkCanSubmit((await statusFor(db, listener)).documents);
      const { rows: [recent] } = await db.query(`SELECT count(*)::int AS count FROM kyc_uploads
        WHERE listener_id = $1 AND created_at > now() - interval '24 hours'`, [listener]);
      if (recent.count >= 20) throw new RequestError(429, 'KYC_UPLOAD_LIMIT', 'Too many documents uploaded. Try again later.');
      const id = randomUUID();
      const path = `${listener}/${id}.${TYPES.get(contentType)}`;
      const uploadUrl = await storage.uploadUrl(path, { contentType, sizeBytes });
      const { rows: [upload] } = await db.query(`INSERT INTO kyc_uploads
        (id, listener_id, kind, object_path, content_type, size_bytes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING expires_at`,
      [id, listener, kind, path, contentType, sizeBytes]);
      return { uploadId: id, uploadUrl, expiresAt: upload.expires_at };
    });
    response.status(201).json(result);
  });

  router.get('/uploads/:id/preview', async (request, response) => {
    const { id } = request.params;
    if (!UUID.test(id)) throw new RequestError(404, 'KYC_FILE_UNAVAILABLE', 'This document could not be found.');
    const { rows: [upload] } = await pool.query(`SELECT u.object_path FROM kyc_uploads u
      WHERE u.listener_id = $1 AND u.id = $2 AND (u.expires_at > now() OR EXISTS (
        SELECT 1 FROM kyc_submissions s WHERE s.listener_id = $1 AND (s.government_upload_id = u.id OR s.tax_upload_id = u.id)
      ))`, [request.account.id, id]);
    if (!upload) throw new RequestError(404, 'KYC_FILE_UNAVAILABLE', 'This document could not be found.');
    response.json({ previewUrl: await storage.previewUrl(upload.object_path) });
  });

  router.post('/submit', async (request, response) => {
    const { documents, bankDetails } = readSubmission(request.body ?? {});
    const id = request.account.id;
    const state = await inTransaction(pool, async (db) => {
      await db.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [id]);
      const current = await statusFor(db, id);
      if (documents) checkCanSubmit(current.documents);
      if (bankDetails) checkCanSubmit(current.bank);
      if (documents) {
        const [government, tax] = await confirmDocumentObjects(db, storage, id, documents);
        await db.query(`INSERT INTO kyc_submissions
          (listener_id, group_type, status, government_upload_id, tax_upload_id, date_of_birth)
          VALUES ($1, 'documents', 'under_review', $2, $3, $4)
          ON CONFLICT (listener_id, group_type) DO UPDATE SET status = 'under_review', government_upload_id = $2,
            tax_upload_id = $3, date_of_birth = $4, rejection_reason = NULL, submitted_at = now()`,
        [id, government, tax, documents.dateOfBirth]);
      }
      if (bankDetails) {
        await db.query(`INSERT INTO kyc_submissions
          (listener_id, group_type, status, encrypted_bank_details, account_last_four)
          VALUES ($1, 'bank', 'under_review', $2, $3)
          ON CONFLICT (listener_id, group_type) DO UPDATE SET status = 'under_review', encrypted_bank_details = $2,
            account_last_four = $3, rejection_reason = NULL, submitted_at = now()`,
        [id, encryptDetails(bankDetails, key, id), bankDetails.accountNumber.slice(-4)]);
      }
      return statusFor(db, id);
    });
    response.json(state);
  });
  return router;
}
