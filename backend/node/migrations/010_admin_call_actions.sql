CREATE TABLE call_admin_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  call_id uuid NOT NULL REFERENCES voice_calls(id),
  action text NOT NULL CHECK (action = 'force_end'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER call_admin_actions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON call_admin_actions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE call_admin_actions ENABLE ROW LEVEL SECURITY;
