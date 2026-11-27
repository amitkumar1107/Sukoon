ALTER TABLE account_notifications DROP CONSTRAINT account_notifications_kind_check;
ALTER TABLE account_notifications ADD CONSTRAINT account_notifications_kind_check
  CHECK (kind IN ('verification','payment','moderation','review','withdrawal'));

CREATE TABLE withdrawal_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  minimum_paise integer NOT NULL DEFAULT 50000 CHECK (minimum_paise >= 50000),
  fee_bps integer NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 9999)
);
INSERT INTO withdrawal_policy DEFAULT VALUES;

CREATE TABLE listener_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
  request_id uuid NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 50000),
  fee_paise bigint NOT NULL CHECK (fee_paise BETWEEN 0 AND amount_paise - 1),
  bank_last_four text NOT NULL CHECK (bank_last_four ~ '^[0-9]{4}$'),
  bank_revision text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','rejected')),
  bank_reference text UNIQUE,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (listener_id, request_id),
  CHECK ((status = 'completed') = (bank_reference IS NOT NULL)),
  CHECK ((status = 'rejected') = (rejection_reason IS NOT NULL))
);
CREATE INDEX listener_withdrawals_history ON listener_withdrawals (listener_id, created_at DESC);
CREATE INDEX listener_withdrawals_queue ON listener_withdrawals (status, created_at DESC);

CREATE TABLE withdrawal_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  withdrawal_id uuid NOT NULL REFERENCES listener_withdrawals(id),
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  action text NOT NULL CHECK (action IN ('approve','reject','complete')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER withdrawal_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();

ALTER TABLE withdrawal_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawal_audit ENABLE ROW LEVEL SECURITY;
