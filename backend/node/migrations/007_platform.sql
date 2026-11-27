CREATE TABLE platform_appearance (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    accent_color text NOT NULL CHECK (accent_color ~ '^#[0-9A-F]{6}$')
);
INSERT INTO platform_appearance (accent_color) VALUES ('#2D6A63');

CREATE TABLE appearance_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id uuid NOT NULL REFERENCES admin_accounts(id),
    old_color text NOT NULL,
    new_color text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER appearance_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON appearance_audit
    FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();

CREATE TABLE account_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('verification', 'payment')),
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz
);
CREATE INDEX notification_account_date ON account_notifications (account_id, created_at DESC);

ALTER TABLE platform_appearance ENABLE ROW LEVEL SECURITY;
ALTER TABLE appearance_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_notifications ENABLE ROW LEVEL SECURITY;
