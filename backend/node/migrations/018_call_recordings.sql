ALTER TABLE admin_accounts ADD COLUMN can_play_recordings boolean NOT NULL DEFAULT false;

CREATE TABLE call_recordings (
  call_id uuid PRIMARY KEY REFERENCES voice_calls(id),
  object_path text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (content_type IN ('audio/webm','audio/mp4','audio/ogg','audio/wav')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz GENERATED ALWAYS AS (((created_at AT TIME ZONE 'UTC') + interval '90 days') AT TIME ZONE 'UTC') STORED,
  deleted_at timestamptz
);
CREATE INDEX call_recordings_retention ON call_recordings (expires_at) WHERE deleted_at IS NULL;

CREATE TABLE recording_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES admin_accounts(id),
  call_id uuid NOT NULL REFERENCES call_recordings(call_id),
  report_id uuid NOT NULL REFERENCES safety_reports(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER recording_access_log_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON recording_access_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE call_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE recording_access_log ENABLE ROW LEVEL SECURITY;
