import pg from 'pg';

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('Set DATABASE_URL to a PostgreSQL connection string.');
  }
  return new pg.Pool({ connectionString });
}

export async function inTransaction(pool, action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createSignupDraft(pool, role, profile) {
  const { rows: [result] } = await pool.query(
    `WITH conflicts AS (
       SELECT EXISTS (SELECT 1 FROM accounts WHERE role = $1 AND email = $3) AS email_taken,
              EXISTS (SELECT 1 FROM accounts WHERE role = $1 AND phone = $4) AS phone_taken
     ), draft AS (
       INSERT INTO signup_drafts
         (role, full_name, email, phone, date_of_birth, gender, photo_content_type, photo_bytes)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8
       FROM conflicts WHERE NOT email_taken AND NOT phone_taken
       RETURNING id, expires_at
     )
     SELECT conflicts.*, draft.id, draft.expires_at FROM conflicts LEFT JOIN draft ON true`,
    [role, profile.fullName, profile.email, profile.phone, profile.dateOfBirth, profile.gender,
      profile.photo?.contentType ?? null, profile.photo?.bytes ?? null],
  );
  return result;
}
