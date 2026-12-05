-- Earlier tracked migrations extend these legacy tables but never create them.
-- Use the current Prisma-mapped names so empty databases and db-push-created
-- schemas both continue through the existing additive migrations.
CREATE TABLE IF NOT EXISTS "payments" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "plan_tier" TEXT NOT NULL,
  "billing_cycle" TEXT NOT NULL DEFAULT 'MONTHLY',
  "amount_uzs" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'UZS',
  "fee_uzs" INTEGER NOT NULL DEFAULT 0,
  "net_amount_uzs" INTEGER NOT NULL DEFAULT 0,
  "method" TEXT NOT NULL DEFAULT 'CLICK',
  "provider" TEXT NOT NULL DEFAULT 'CLICK',
  "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
  "source" TEXT NOT NULL DEFAULT 'paid',
  "period_days" INTEGER NOT NULL DEFAULT 30,
  "expires_at" TIMESTAMP(3),
  "transaction_id" TEXT NOT NULL,
  "order_id" TEXT,
  "masked_card" TEXT,
  "paid_at" TIMESTAMP(3),
  "refunded_at" TIMESTAMP(3),
  "refund_reason" TEXT,
  "refunded_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_transaction_id_key" UNIQUE ("transaction_id")
);

CREATE INDEX IF NOT EXISTS "payments_user_id_status_idx"
  ON "payments" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "payments_plan_tier_status_paid_at_idx"
  ON "payments" ("plan_tier", "status", "paid_at");

CREATE TABLE IF NOT EXISTS "announcements" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "image_url" TEXT,
  "button_text" TEXT NOT NULL DEFAULT 'Batafsil',
  "button_action" TEXT NOT NULL DEFAULT '/kids/leaderboard',
  "type" TEXT NOT NULL DEFAULT 'ANNOUNCEMENT',
  "start_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_at" TIMESTAMP(3),
  "priority" INTEGER NOT NULL DEFAULT 0,
  "auto_close_seconds" INTEGER NOT NULL DEFAULT 0,
  "show_delay_seconds" INTEGER NOT NULL DEFAULT 0,
  "audience" TEXT NOT NULL DEFAULT 'all',
  "frequency" TEXT NOT NULL DEFAULT 'every_open',
  "show_close_button" BOOLEAN NOT NULL DEFAULT true,
  "max_shows_per_session" INTEGER NOT NULL DEFAULT 2,
  "repeat_interval_minutes" INTEGER NOT NULL DEFAULT 15,
  "max_daily_shows" INTEGER,
  "total_limit" INTEGER,
  "session_gap_sec" INTEGER NOT NULL DEFAULT 30,
  "is_draft" BOOLEAN NOT NULL DEFAULT false,
  "animation_type" TEXT NOT NULL DEFAULT 'zoom',
  "views" INTEGER NOT NULL DEFAULT 0,
  "clicks" INTEGER NOT NULL DEFAULT 0,
  "discount_percent" INTEGER,
  "discount_price" INTEGER,
  "original_price" INTEGER,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "design" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "announcements_is_active_priority_idx"
  ON "announcements" ("is_active", "priority");
