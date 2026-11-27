CREATE TABLE kyc_uploads (
    id uuid PRIMARY KEY,
    listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
    kind text NOT NULL CHECK (kind IN ('government_id', 'tax_id')),
    object_path text NOT NULL UNIQUE,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '2 hours')
);
CREATE INDEX kyc_uploads_listener_created_idx ON kyc_uploads (listener_id, created_at DESC);

CREATE TABLE kyc_submissions (
    listener_id uuid NOT NULL REFERENCES listener_profiles(account_id),
    group_type text NOT NULL CHECK (group_type IN ('documents', 'bank')),
    status text NOT NULL CHECK (status IN ('under_review', 'verified', 'rejected')),
    government_upload_id uuid REFERENCES kyc_uploads(id),
    tax_upload_id uuid REFERENCES kyc_uploads(id),
    date_of_birth date,
    encrypted_bank_details text,
    account_last_four text CHECK (account_last_four ~ '^[0-9]{4}$'),
    rejection_reason text,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (listener_id, group_type),
    CHECK (
        (group_type = 'documents' AND government_upload_id IS NOT NULL AND tax_upload_id IS NOT NULL
            AND date_of_birth IS NOT NULL AND encrypted_bank_details IS NULL AND account_last_four IS NULL)
        OR
        (group_type = 'bank' AND government_upload_id IS NULL AND tax_upload_id IS NULL
            AND date_of_birth IS NULL AND encrypted_bank_details IS NOT NULL AND account_last_four IS NOT NULL)
    ),
    CHECK ((status = 'rejected') = (rejection_reason IS NOT NULL))
);

ALTER TABLE kyc_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE kyc_submissions ENABLE ROW LEVEL SECURITY;
