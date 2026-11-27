ALTER TABLE signup_drafts
    ADD COLUMN listener_profile jsonb,
    ADD COLUMN phone_verified_at timestamptz;

CREATE TABLE signup_phone_challenges (
    phone text PRIMARY KEY,
    draft_id uuid REFERENCES signup_drafts(id) ON DELETE SET NULL,
    last_sent_at timestamptz,
    resend_times timestamptz[] NOT NULL DEFAULT '{}',
    failures smallint NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 5),
    locked_until timestamptz
);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE signup_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE signup_phone_challenges ENABLE ROW LEVEL SECURITY;
