-- Migration: Single active tariff enforcement (tariff_history) & repair oversized (>30d monthly) active tariffs

CREATE TABLE IF NOT EXISTS "tariff_history" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "plan" TEXT NOT NULL,
  "period" TEXT NOT NULL DEFAULT 'MONTHLY',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "activated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'PAYMENT',
  "order_id" TEXT,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tariff_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tariff_history_user_id_status_idx" ON "tariff_history"("user_id", "status");
CREATE INDEX IF NOT EXISTS "tariff_history_status_expires_at_idx" ON "tariff_history"("status", "expires_at");
CREATE UNIQUE INDEX IF NOT EXISTS "tariff_history_one_active_per_user_idx" ON "tariff_history"("user_id") WHERE "status" = 'ACTIVE';

-- Audit & repair oversized active monthly PRO/MAX records (where remaining > 31 days and duration < 180 days)
DO $$
DECLARE
  v_users_oversized INTEGER := 0;
  v_subs_oversized  INTEGER := 0;
BEGIN
  SELECT COUNT(*) INTO v_users_oversized
  FROM "users" u
  LEFT JOIN "subscriptions" s ON s."userId" = u."id"
  WHERE u."plan" IN ('PRO', 'MAX')
    AND u."plan_expires_at" IS NOT NULL
    AND u."plan_expires_at" > NOW() + INTERVAL '31 days'
    AND (
      s."proStartedAt" IS NULL
      OR u."plan_expires_at" < s."proStartedAt" + INTERVAL '180 days'
    );

  SELECT COUNT(*) INTO v_subs_oversized
  FROM "subscriptions" s
  WHERE s."status" = 'PRO_ACTIVE'
    AND s."proExpiresAt" IS NOT NULL
    AND s."proExpiresAt" > NOW() + INTERVAL '31 days'
    AND (
      s."proStartedAt" IS NULL
      OR s."proExpiresAt" < s."proStartedAt" + INTERVAL '180 days'
    );

  RAISE NOTICE '[Tariff Repair] Oversized >30d monthly users: %, subscriptions: %', v_users_oversized, v_subs_oversized;

  -- Clamp subscriptions to activated date (proStartedAt or updatedAt) + 30 days (not less than NOW() if still active window? Rule: faollashgan sanadan +30 kun)
  UPDATE "subscriptions" s
  SET "proExpiresAt" = LEAST(
    COALESCE(s."proStartedAt", NOW()) + INTERVAL '30 days',
    NOW() + INTERVAL '30 days'
  ),
  "updatedAt" = NOW()
  WHERE s."status" = 'PRO_ACTIVE'
    AND s."proExpiresAt" IS NOT NULL
    AND s."proExpiresAt" > NOW() + INTERVAL '31 days'
    AND (
      s."proStartedAt" IS NULL
      OR s."proExpiresAt" < s."proStartedAt" + INTERVAL '180 days'
    );

  -- Mirror fixed expiry onto users table
  UPDATE "users" u
  SET "plan_expires_at" = COALESCE(
    (SELECT s."proExpiresAt" FROM "subscriptions" s WHERE s."userId" = u."id" LIMIT 1),
    NOW() + INTERVAL '30 days'
  ),
  "updatedAt" = NOW()
  WHERE u."plan" IN ('PRO', 'MAX')
    AND u."plan_expires_at" IS NOT NULL
    AND u."plan_expires_at" > NOW() + INTERVAL '31 days'
    AND NOT EXISTS (
      SELECT 1 FROM "subscriptions" s
      WHERE s."userId" = u."id"
        AND s."proStartedAt" IS NOT NULL
        AND u."plan_expires_at" >= s."proStartedAt" + INTERVAL '180 days'
    );
END $$;

-- Backfill one ACTIVE tariff_history row per currently active PRO/MAX user
INSERT INTO "tariff_history" ("id", "user_id", "plan", "period", "status", "activated_at", "expires_at", "source", "reason")
SELECT
  'th_' || replace(u."id", '-', '') || '_' || extract(epoch from NOW())::bigint::text,
  u."id",
  u."plan"::text,
  CASE
    WHEN s."proStartedAt" IS NOT NULL AND u."plan_expires_at" >= s."proStartedAt" + INTERVAL '180 days' THEN 'YEARLY'
    ELSE 'MONTHLY'
  END,
  'ACTIVE',
  COALESCE(s."proStartedAt", u."updatedAt", NOW()),
  u."plan_expires_at",
  'MIGRATION',
  'Mavjud faol tarif migratsiyasi'
FROM "users" u
LEFT JOIN "subscriptions" s ON s."userId" = u."id"
WHERE u."plan" IN ('PRO', 'MAX')
  AND u."plan_expires_at" IS NOT NULL
  AND u."plan_expires_at" > NOW()
  AND NOT EXISTS (
    SELECT 1 FROM "tariff_history" th WHERE th."user_id" = u."id" AND th."status" = 'ACTIVE'
  );
