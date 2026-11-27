CREATE TABLE voice_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seeker_id uuid NOT NULL REFERENCES accounts(id),
  listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
  status text NOT NULL CHECK (status IN ('ringing','accepted','connected','completed','cancelled','declined','missed','failed')),
  rate_paise integer NOT NULL CHECK (rate_paise > 0),
  commission_bps integer NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  connected_at timestamptz,
  seeker_seen_at timestamptz,
  listener_seen_at timestamptz,
  seeker_ready boolean NOT NULL DEFAULT false,
  listener_ready boolean NOT NULL DEFAULT false,
  ended_at timestamptz,
  end_reason text,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  gross_paise bigint NOT NULL DEFAULT 0 CHECK (gross_paise >= 0),
  commission_paise bigint NOT NULL DEFAULT 0 CHECK (commission_paise BETWEEN 0 AND gross_paise),
  CHECK (seeker_id <> listener_id)
);
CREATE UNIQUE INDEX one_seeker_call ON voice_calls (seeker_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_listener_call ON voice_calls (listener_id) WHERE ended_at IS NULL;
CREATE INDEX voice_calls_seeker_history ON voice_calls (seeker_id, created_at DESC);
CREATE INDEX voice_calls_listener_history ON voice_calls (listener_id, created_at DESC);

CREATE TABLE voice_signals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id uuid NOT NULL REFERENCES voice_calls(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES accounts(id),
  kind text NOT NULL CHECK (kind IN ('offer','answer','ice')),
  payload jsonb NOT NULL
);
CREATE INDEX voice_signals_poll ON voice_signals (call_id, id);
CREATE UNIQUE INDEX voice_signals_description ON voice_signals (call_id, kind) WHERE kind IN ('offer','answer');

ALTER TABLE voice_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_signals ENABLE ROW LEVEL SECURITY;
