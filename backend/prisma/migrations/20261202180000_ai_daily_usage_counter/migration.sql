-- Migration: DB-persisted per-user daily AI Ustoz usage counter (userId + Tashkent YYYY-MM-DD)

CREATE TABLE IF NOT EXISTS "ai_daily_usage" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "date_key" TEXT NOT NULL,
  "used_count" INTEGER NOT NULL DEFAULT 0,
  "text_count" INTEGER NOT NULL DEFAULT 0,
  "image_count" INTEGER NOT NULL DEFAULT 0,
  "voice_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_daily_usage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_daily_usage_user_id_date_key_key" ON "ai_daily_usage"("user_id", "date_key");
CREATE INDEX IF NOT EXISTS "ai_daily_usage_date_key_idx" ON "ai_daily_usage"("date_key");
