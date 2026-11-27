CREATE TABLE admin_directory_exports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  role text NOT NULL CHECK (role IN ('user', 'listener')),
  account_count integer NOT NULL CHECK (account_count BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_directory_exports_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_directory_exports
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE admin_directory_exports ENABLE ROW LEVEL SECURITY;
