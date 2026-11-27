CREATE TABLE withdrawal_policy_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  before_minimum_paise integer NOT NULL,
  after_minimum_paise integer NOT NULL,
  before_fee_bps integer NOT NULL,
  after_fee_bps integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER withdrawal_policy_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_policy_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE withdrawal_policy_audit ENABLE ROW LEVEL SECURITY;
