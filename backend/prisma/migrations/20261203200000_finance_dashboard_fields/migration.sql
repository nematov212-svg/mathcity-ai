-- AlterTable: payments finance dashboard fields
ALTER TABLE "payments"
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS "period_days" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3);
