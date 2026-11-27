CREATE TABLE wallet_topups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES wallets(account_id),
    request_id uuid NOT NULL,
    amount_paise bigint NOT NULL CHECK (amount_paise >= 5000),
    method text NOT NULL CHECK (method IN ('upi', 'card', 'netbanking')),
    gateway_order_id text UNIQUE,
    gateway_payment_id text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    credited_at timestamptz,
    UNIQUE (account_id, request_id),
    CHECK ((gateway_payment_id IS NULL) = (credited_at IS NULL))
);

CREATE TABLE wallet_transactions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES wallets(account_id),
    kind text NOT NULL CHECK (kind IN ('topup', 'call_charge', 'refund')),
    amount_paise bigint NOT NULL,
    reference_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, kind, reference_id),
    CHECK ((kind = 'topup' AND amount_paise > 0) OR (kind <> 'topup' AND amount_paise < 0))
);
CREATE INDEX wallet_transaction_account_idx ON wallet_transactions (account_id, id DESC);

CREATE FUNCTION apply_wallet_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Roll back the entry as well if the balance would become negative.
    UPDATE wallets SET balance_paise = balance_paise + NEW.amount_paise WHERE account_id = NEW.account_id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER apply_wallet_transaction AFTER INSERT ON wallet_transactions
    FOR EACH ROW EXECUTE FUNCTION apply_wallet_transaction();

CREATE FUNCTION reject_wallet_transaction_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Wallet transactions are append-only';
END;
$$;

CREATE TRIGGER wallet_transactions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wallet_transactions
    FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_transaction_mutation();

ALTER TABLE wallet_topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
