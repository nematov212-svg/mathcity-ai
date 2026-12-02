-- Migration: Add 3D House Store catalog items, Admin bonuses ledger, Owner card config, and Payment refund metadata

ALTER TABLE "payments"
  ADD COLUMN IF NOT EXISTS "refunded_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refund_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "refunded_by" TEXT;

CREATE TABLE IF NOT EXISTS "house_store_items" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'extras',
  "stage_number" INTEGER NOT NULL DEFAULT 1,
  "price" INTEGER NOT NULL DEFAULT 50,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "description" TEXT NOT NULL DEFAULT '',
  "xp_reward" INTEGER NOT NULL DEFAULT 10,
  "prerequisite" TEXT,
  "prerequisites_json" JSONB,
  "dependency_label" TEXT NOT NULL DEFAULT '—',
  "tier_restriction" TEXT NOT NULL DEFAULT 'ALL',
  "zone" TEXT NOT NULL DEFAULT 'any',
  "width" INTEGER NOT NULL DEFAULT 1,
  "depth" INTEGER NOT NULL DEFAULT 1,
  "height" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  "default_color" TEXT,
  "available_colors" JSONB,
  "model_url" TEXT,
  "model_lod_url" TEXT,
  "thumbnail_url" TEXT,
  "scale" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  "pos_x" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "pos_y" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "pos_z" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "rot_x" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "rot_y" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "rot_z" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  "badge" TEXT,
  "discount_percent" INTEGER,
  "discount_ends_at" TIMESTAMP(3),
  "sold_count" INTEGER NOT NULL DEFAULT 0,
  "is_special" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_deleted" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "house_store_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "house_store_items_category_stage_sort_idx"
  ON "house_store_items" ("category", "stage_number", "sort_order");
CREATE INDEX IF NOT EXISTS "house_store_items_active_idx"
  ON "house_store_items" ("is_active", "is_deleted");

CREATE TABLE IF NOT EXISTS "admin_bonuses" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "student_name" TEXT NOT NULL DEFAULT 'O‘quvchi',
  "student_username" TEXT NOT NULL DEFAULT '—',
  "bonus_type" TEXT NOT NULL DEFAULT 'COIN',
  "coins_granted" INTEGER NOT NULL DEFAULT 0,
  "xp_granted" INTEGER NOT NULL DEFAULT 0,
  "pro_days_granted" INTEGER NOT NULL DEFAULT 0,
  "max_days_granted" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "admin_id" TEXT NOT NULL DEFAULT 'admin',
  "admin_name" TEXT NOT NULL DEFAULT 'MathCity Admin',
  "is_revenue_included" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "admin_bonuses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "admin_bonuses_user_created_idx"
  ON "admin_bonuses" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "owner_card_configs" (
  "id" TEXT NOT NULL DEFAULT 'primary',
  "masked_card" TEXT NOT NULL,
  "last4" TEXT NOT NULL DEFAULT '7821',
  "brand" TEXT NOT NULL DEFAULT 'HUMO',
  "holder_name" TEXT NOT NULL DEFAULT 'MathCity AI',
  "provider_token" TEXT,
  "is_verified" BOOLEAN NOT NULL DEFAULT true,
  "updated_by" TEXT NOT NULL DEFAULT 'MathCity Admin',
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "owner_card_configs_pkey" PRIMARY KEY ("id")
);
