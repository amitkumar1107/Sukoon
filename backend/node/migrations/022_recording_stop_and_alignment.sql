ALTER TABLE voice_calls ADD COLUMN recording_stopped_at timestamptz;
ALTER TABLE call_recording_tracks ADD COLUMN start_offset_ms integer CHECK (start_offset_ms >= 0);
