CREATE FUNCTION preserve_call_billing_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.seeker_id IS DISTINCT FROM OLD.seeker_id OR NEW.listener_id IS DISTINCT FROM OLD.listener_id
     OR NEW.rate_paise IS DISTINCT FROM OLD.rate_paise OR NEW.commission_bps IS DISTINCT FROM OLD.commission_bps THEN
    RAISE EXCEPTION 'Call participants and billing rates are fixed when a call starts.';
  END IF;
  IF OLD.ended_at IS NOT NULL AND ROW(NEW.status, NEW.ended_at, NEW.duration_seconds, NEW.gross_paise, NEW.commission_paise)
     IS DISTINCT FROM ROW(OLD.status, OLD.ended_at, OLD.duration_seconds, OLD.gross_paise, OLD.commission_paise) THEN
    RAISE EXCEPTION 'Settled call billing is immutable.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER voice_call_billing_immutable BEFORE UPDATE ON voice_calls
  FOR EACH ROW EXECUTE FUNCTION preserve_call_billing_snapshot();
