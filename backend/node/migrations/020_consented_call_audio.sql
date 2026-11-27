ALTER TABLE voice_calls ADD COLUMN seeker_recording_consent_at timestamptz,
  ADD COLUMN listener_recording_consent_at timestamptz;

CREATE TABLE call_recording_tracks (
  call_id uuid NOT NULL REFERENCES voice_calls(id),
  speaker text NOT NULL CHECK (speaker IN ('seeker','listener')),
  bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 12582912),
  content_type text NOT NULL CHECK (content_type IN ('audio/webm','audio/mp4')),
  object_path text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (call_id,speaker)
);
CREATE INDEX call_recording_tracks_expiry ON call_recording_tracks (expires_at) WHERE deleted_at IS NULL;
CREATE TABLE call_recording_track_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid REFERENCES admin_accounts(id),
  call_id uuid NOT NULL REFERENCES voice_calls(id),
  action text NOT NULL CHECK (action IN ('play','download','delete','expire')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER call_recording_track_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON call_recording_track_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE call_recording_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_recording_track_audit ENABLE ROW LEVEL SECURITY;
