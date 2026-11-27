ALTER TABLE account_notifications DROP CONSTRAINT account_notifications_kind_check;
ALTER TABLE account_notifications ADD CONSTRAINT account_notifications_kind_check
  CHECK (kind IN ('verification','payment','moderation','review'));

CREATE TABLE account_blocks (
  blocker_id uuid NOT NULL REFERENCES accounts(id),
  blocked_id uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX account_blocks_reverse ON account_blocks (blocked_id, blocker_id);

CREATE TABLE call_reviews (
  call_id uuid PRIMARY KEY REFERENCES voice_calls(id),
  seeker_id uuid NOT NULL REFERENCES accounts(id),
  listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  tags text[] NOT NULL DEFAULT '{}',
  review_text text NOT NULL DEFAULT '',
  visible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX call_reviews_visible ON call_reviews (listener_id, created_at DESC) WHERE visible;

CREATE TABLE safety_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES voice_calls(id),
  reporter_id uuid NOT NULL REFERENCES accounts(id),
  reported_id uuid NOT NULL REFERENCES accounts(id),
  reason text NOT NULL CHECK (reason IN ('harassment','abuse','inappropriate','fraud','impersonation','unsafe','other')),
  description text NOT NULL DEFAULT '',
  priority boolean NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved')),
  assigned_admin uuid REFERENCES admin_accounts(id),
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (call_id, reporter_id),
  CHECK (reporter_id <> reported_id),
  CHECK ((status = 'resolved') = (resolution_note IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE INDEX safety_reports_queue ON safety_reports (status, priority DESC, created_at DESC);

CREATE TABLE safety_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  report_id uuid REFERENCES safety_reports(id),
  review_call_id uuid REFERENCES call_reviews(call_id),
  action text NOT NULL CHECK (action IN ('investigate','warn','suspend','block','resolve','hide','restore')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((report_id IS NULL) <> (review_call_id IS NULL))
);
CREATE TRIGGER safety_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON safety_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();

ALTER TABLE account_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety_audit ENABLE ROW LEVEL SECURITY;
