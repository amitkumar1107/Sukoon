ALTER TABLE account_notifications DROP CONSTRAINT account_notifications_kind_check;
ALTER TABLE account_notifications ADD CONSTRAINT account_notifications_kind_check
    CHECK (kind IN ('verification', 'payment', 'moderation', 'review', 'withdrawal', 'call'));
