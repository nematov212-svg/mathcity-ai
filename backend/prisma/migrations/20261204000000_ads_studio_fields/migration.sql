-- AlterTable: announcements studio fields
ALTER TABLE "announcements"
  ADD COLUMN IF NOT EXISTS "total_limit" INTEGER,
  ADD COLUMN IF NOT EXISTS "session_gap_sec" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "is_draft" BOOLEAN NOT NULL DEFAULT false;
