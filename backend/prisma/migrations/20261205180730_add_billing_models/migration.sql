CREATE TABLE IF NOT EXISTS "subscription_plans" (
  "id" TEXT NOT NULL,
  "tier" "Plan" NOT NULL,
  "billingCycle" TEXT NOT NULL,
  "basePriceUzs" INTEGER NOT NULL,
  "discountPercent" INTEGER NOT NULL DEFAULT 30,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "subscription_plans_tier_billingCycle_key"
  ON "subscription_plans"("tier", "billingCycle");

INSERT INTO "subscription_plans" ("id","tier","billingCycle","basePriceUzs","discountPercent","updatedAt")
VALUES
  ('pro_monthly','PRO','MONTHLY',29000,30,CURRENT_TIMESTAMP),
  ('pro_yearly','PRO','YEARLY',348000,30,CURRENT_TIMESTAMP),
  ('max_monthly','MAX','MONTHLY',56000,30,CURRENT_TIMESTAMP),
  ('max_yearly','MAX','YEARLY',672000,30,CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO UPDATE SET
  "tier"=EXCLUDED."tier",
  "billingCycle"=EXCLUDED."billingCycle",
  "basePriceUzs"=EXCLUDED."basePriceUzs",
  "discountPercent"=EXCLUDED."discountPercent",
  "isActive"=true,
  "updatedAt"=CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "user_discounts" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "discountPercent" INTEGER NOT NULL DEFAULT 30,
  "discountStartedAt" TIMESTAMP(3) NOT NULL,
  "discountExpiresAt" TIMESTAMP(3) NOT NULL,
  "discountEligible" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "user_discounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_discounts_userId_key" UNIQUE ("userId"),
  CONSTRAINT "user_discounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Existing users are not eligible for the new-user campaign.
INSERT INTO "user_discounts" ("id","userId","discountPercent","discountStartedAt","discountExpiresAt","discountEligible","updatedAt")
SELECT 'ud_' || replace("id", '-', ''), "id", 30, "createdAt", "createdAt" + INTERVAL '168 hours', false, CURRENT_TIMESTAMP
FROM "users"
ON CONFLICT ("userId") DO UPDATE SET
  "discountEligible" = false,
  "updatedAt" = CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "payment_transactions" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "providerTransactionId" TEXT NOT NULL,
  "quoteId" TEXT,
  "status" TEXT NOT NULL,
  "amountUzs" INTEGER NOT NULL,
  "baseAmountUzs" INTEGER NOT NULL,
  "discountPercent" INTEGER NOT NULL DEFAULT 0,
  "discountAmountUzs" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'UZS',
  "expiresAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_transactions_provider_providerTransactionId_key" UNIQUE ("provider","providerTransactionId"),
  CONSTRAINT "payment_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "payment_transactions_userId_status_idx" ON "payment_transactions"("userId","status");

CREATE TABLE IF NOT EXISTS "payment_events" (
  "id" TEXT NOT NULL,
  "transactionId" TEXT,
  "userId" TEXT,
  "provider" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "ipAddress" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_events_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "payment_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "payment_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "payment_events_provider_createdAt_idx" ON "payment_events"("provider","createdAt");

CREATE TABLE IF NOT EXISTS "subscription_history" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "source" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subscription_history_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "subscription_history_userId_createdAt_idx" ON "subscription_history"("userId","createdAt");

CREATE TABLE IF NOT EXISTS "payment_quotes" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "baseAmountUzs" INTEGER NOT NULL,
  "discountAmountUzs" INTEGER NOT NULL,
  "finalAmountUzs" INTEGER NOT NULL,
  "discountExpiresAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "checkoutUrl" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_quotes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_quotes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "payment_quotes_userId_expiresAt_idx" ON "payment_quotes"("userId","expiresAt");
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_quotes"
  ADD CONSTRAINT "payment_quotes_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscription_history"
  ADD CONSTRAINT "subscription_history_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_quoteId_key" UNIQUE ("quoteId");
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_quoteId_fkey"
  FOREIGN KEY ("quoteId") REFERENCES "payment_quotes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
