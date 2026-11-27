CREATE TABLE call_billing_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  default_price_rupees integer NOT NULL DEFAULT 10 CHECK (default_price_rupees BETWEEN 5 AND 21474836),
  minimum_balance_paise integer NOT NULL DEFAULT 2000 CHECK (minimum_balance_paise >= 0),
  interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds IN (30,60)),
  warning_seconds integer NOT NULL DEFAULT 120 CHECK (warning_seconds BETWEEN 0 AND 3600)
);
INSERT INTO call_billing_policy DEFAULT VALUES;

CREATE TABLE call_billing_policy_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  before_settings jsonb NOT NULL,
  after_settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER call_billing_policy_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON call_billing_policy_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE call_billing_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_billing_policy_audit ENABLE ROW LEVEL SECURITY;

ALTER TABLE voice_calls
  ADD COLUMN billing_interval_seconds integer NOT NULL DEFAULT 60 CHECK (billing_interval_seconds IN (30,60)),
  ADD COLUMN billing_minimum_paise integer NOT NULL DEFAULT 0 CHECK (billing_minimum_paise >= 0),
  ADD COLUMN billing_warning_seconds integer NOT NULL DEFAULT 60 CHECK (billing_warning_seconds BETWEEN 0 AND 3600);

CREATE OR REPLACE FUNCTION preserve_call_billing_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.seeker_id, NEW.listener_id, NEW.rate_paise, NEW.commission_bps, NEW.billing_interval_seconds,
         NEW.billing_minimum_paise, NEW.billing_warning_seconds)
     IS DISTINCT FROM ROW(OLD.seeker_id, OLD.listener_id, OLD.rate_paise, OLD.commission_bps, OLD.billing_interval_seconds,
                          OLD.billing_minimum_paise, OLD.billing_warning_seconds) THEN
    RAISE EXCEPTION 'Call participants and billing rates are fixed when a call starts.';
  END IF;
  IF OLD.ended_at IS NOT NULL AND ROW(NEW.status, NEW.ended_at, NEW.duration_seconds, NEW.gross_paise, NEW.commission_paise)
     IS DISTINCT FROM ROW(OLD.status, OLD.ended_at, OLD.duration_seconds, OLD.gross_paise, OLD.commission_paise) THEN
    RAISE EXCEPTION 'Settled call billing is immutable.';
  END IF;
  RETURN NEW;
END;
$$;
