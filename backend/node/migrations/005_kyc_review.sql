CREATE TABLE admin_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
    password_hash text NOT NULL,
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE admin_sessions (
    token_hash text PRIMARY KEY,
    admin_id uuid NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '8 hours')
);

CREATE TABLE kyc_audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id uuid NOT NULL REFERENCES admin_accounts(id),
    listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
    group_type text NOT NULL CHECK (group_type IN ('documents', 'bank')),
    action text NOT NULL CHECK (action IN ('reviewed', 'document_preview')),
    before_state text,
    after_state text,
    before_account_state text,
    after_account_state text,
    reason text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION reject_kyc_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'KYC audit records are append-only';
END;
$$;

CREATE TRIGGER kyc_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON kyc_audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();

ALTER TABLE admin_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE kyc_audit_log ENABLE ROW LEVEL SECURITY;
