ALTER TABLE commission_rules ADD COLUMN changed_by uuid REFERENCES admin_accounts(id);
CREATE INDEX commission_rules_latest ON commission_rules (listener_id, effective_from DESC, id DESC);
CREATE TRIGGER commission_rules_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON commission_rules
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
