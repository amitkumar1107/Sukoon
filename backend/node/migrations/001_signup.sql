CREATE TABLE IF NOT EXISTS accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    role text NOT NULL CHECK (role IN ('user', 'listener')),
    email text NOT NULL CHECK (email = lower(btrim(email))),
    phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{1,14}$'),
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT accounts_role_email_unique UNIQUE (role, email),
    CONSTRAINT accounts_role_phone_unique UNIQUE (role, phone)
);

CREATE TABLE IF NOT EXISTS signup_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    role text NOT NULL CHECK (role IN ('user', 'listener')),
    full_name text NOT NULL,
    email text NOT NULL CHECK (email = lower(btrim(email))),
    phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{1,14}$'),
    date_of_birth date NOT NULL,
    gender text NOT NULL CHECK (gender IN ('female', 'male', 'other', 'prefer_not_to_say')),
    photo_content_type text CHECK (photo_content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    photo_bytes bytea CHECK (octet_length(photo_bytes) BETWEEN 1 AND 1048576),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    CHECK ((photo_bytes IS NULL) = (photo_content_type IS NULL)),
    CHECK (role <> 'listener' OR photo_bytes IS NOT NULL)
);
