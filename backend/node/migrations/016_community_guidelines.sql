CREATE TABLE community_guidelines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 20 AND 12000),
  changed_by uuid REFERENCES admin_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO community_guidelines (body) VALUES ($guidelines$
Sukoon is a peer-listening space for friendly conversation.

## Peer listening
Listeners offer friendly support. For therapy or medical advice, speak with a qualified professional.

## Respect others
Harassment, abuse, threats and sexual content are prohibited.

## Report a concern or block an account
Open the call details to report behaviour or block the other participant.

## Get help in an emergency
If someone is in immediate danger, contact local emergency services.
$guidelines$);
CREATE TRIGGER community_guidelines_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON community_guidelines
  FOR EACH STATEMENT EXECUTE FUNCTION reject_kyc_audit_mutation();
ALTER TABLE community_guidelines ENABLE ROW LEVEL SECURITY;
