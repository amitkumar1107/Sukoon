ALTER TABLE admin_accounts ADD COLUMN can_reconcile_refunds boolean NOT NULL DEFAULT false;

CREATE TABLE wallet_refund_reconciliations (
    topup_id uuid PRIMARY KEY REFERENCES wallet_topups(id),
    provider_refund_id text NOT NULL UNIQUE,
    admin_id uuid NOT NULL REFERENCES admin_accounts(id),
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER wallet_refund_reconciliations_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON wallet_refund_reconciliations
    FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_transaction_mutation();

ALTER TABLE wallet_refund_reconciliations ENABLE ROW LEVEL SECURITY;
