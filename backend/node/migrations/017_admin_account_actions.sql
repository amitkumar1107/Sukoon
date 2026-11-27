CREATE TABLE admin_account_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  previous_status text NOT NULL,
  new_status text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER admin_account_actions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_account_actions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE admin_account_actions ENABLE ROW LEVEL SECURITY;
