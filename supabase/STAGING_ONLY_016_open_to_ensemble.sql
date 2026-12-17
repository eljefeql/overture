-- STAGING ONLY. Prod already has this column (migration 016 applied in full there).
-- Staging got migration 016 only partially, so the "I'd happily accept an ensemble
-- role" answer on audition signups is silently dropped on staging. Idempotent.
ALTER TABLE audition_signups
  ADD COLUMN IF NOT EXISTS open_to_ensemble boolean NOT NULL DEFAULT false;
