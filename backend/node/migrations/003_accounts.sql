ALTER TABLE accounts
    ADD COLUMN full_name text,
    ADD COLUMN date_of_birth date,
    ADD COLUMN gender text CHECK (gender IN ('female', 'male', 'other', 'prefer_not_to_say')),
    ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended', 'blocked')),
    ADD COLUMN phone_verified_at timestamptz,
    ADD COLUMN photo_content_type text CHECK (photo_content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    ADD COLUMN photo_bytes bytea CHECK (octet_length(photo_bytes) BETWEEN 1 AND 1048576),
    ADD CHECK ((photo_bytes IS NULL) = (photo_content_type IS NULL));

ALTER TABLE signup_drafts ADD COLUMN password_hash text;

CREATE TABLE wallets (
    account_id uuid PRIMARY KEY REFERENCES accounts(id),
    balance_paise bigint NOT NULL DEFAULT 0 CHECK (balance_paise >= 0)
);

CREATE TABLE listener_profiles (
    account_id uuid PRIMARY KEY REFERENCES accounts(id),
    languages text[] NOT NULL CHECK (cardinality(languages) > 0),
    about text NOT NULL CHECK (char_length(about) BETWEEN 30 AND 500),
    topics text[] NOT NULL CHECK (cardinality(topics) > 0),
    price_paise_per_minute integer NOT NULL CHECK (price_paise_per_minute >= 500),
    commission_rate_bps integer NOT NULL CHECK (commission_rate_bps BETWEEN 0 AND 10000),
    commission_accepted_at timestamptz NOT NULL DEFAULT now(),
    online boolean NOT NULL DEFAULT false
);

CREATE TABLE commission_rules (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    listener_id uuid REFERENCES listener_profiles(account_id),
    rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    effective_from timestamptz NOT NULL DEFAULT now()
);
INSERT INTO commission_rules (rate_bps) VALUES (2000);

CREATE TABLE app_sessions (
    token_hash text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);
CREATE INDEX app_sessions_account_id_idx ON app_sessions(account_id);

CREATE TABLE login_limits (
    key text PRIMARY KEY,
    count integer NOT NULL CHECK (count > 0),
    expires_at timestamptz NOT NULL
);

ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE listener_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE commission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_limits ENABLE ROW LEVEL SECURITY;
