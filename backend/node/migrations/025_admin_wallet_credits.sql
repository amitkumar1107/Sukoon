ALTER TABLE admin_accounts ADD COLUMN can_credit_wallets boolean NOT NULL DEFAULT false;

ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_kind_check;
ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_kind_check
    CHECK (kind IN ('topup', 'admin_credit', 'call_charge', 'refund'));
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_amount_sign_check
    CHECK ((kind IN ('topup', 'admin_credit') AND amount_paise > 0) OR
           (kind IN ('call_charge', 'refund') AND amount_paise < 0));

CREATE TABLE admin_wallet_credits (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES wallets(account_id),
    admin_id uuid NOT NULL REFERENCES admin_accounts(id),
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_wallet_credits_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_wallet_credits
    FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_transaction_mutation();
ALTER TABLE admin_wallet_credits ENABLE ROW LEVEL SECURITY;
