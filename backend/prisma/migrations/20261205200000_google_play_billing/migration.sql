CREATE TABLE "google_play_purchases" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "plan_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "encrypted_token" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "base_plan_id" TEXT NOT NULL,
  "offer_id" TEXT,
  "subscription_state" TEXT NOT NULL,
  "acknowledgement_state" TEXT NOT NULL,
  "latest_order_id" TEXT,
  "started_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "test_purchase" BOOLEAN NOT NULL DEFAULT false,
  "metadata" JSONB,
  "last_verified_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "google_play_purchases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "google_play_purchases_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "google_play_purchases_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "google_play_purchases_token_hash_key" ON "google_play_purchases"("token_hash");
CREATE UNIQUE INDEX "google_play_purchases_latest_order_id_key" ON "google_play_purchases"("latest_order_id");
CREATE INDEX "google_play_purchases_user_id_subscription_state_expires_at_idx" ON "google_play_purchases"("user_id", "subscription_state", "expires_at");
CREATE INDEX "google_play_purchases_last_verified_at_idx" ON "google_play_purchases"("last_verified_at");

CREATE TABLE "google_play_purchase_intents" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "plan_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "base_plan_id" TEXT NOT NULL,
  "offer_id" TEXT,
  "discount_percent" INTEGER NOT NULL DEFAULT 0,
  "base_price_uzs" INTEGER NOT NULL,
  "discount_amount_uzs" INTEGER NOT NULL DEFAULT 0,
  "final_price_uzs" INTEGER NOT NULL,
  "discount_expires_at" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMP(3) NOT NULL,
  "purchase_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "google_play_purchase_intents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "google_play_purchase_intents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "google_play_purchase_intents_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "google_play_purchase_intents_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "google_play_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "google_play_purchase_intents_purchase_id_key" ON "google_play_purchase_intents"("purchase_id");
CREATE INDEX "google_play_purchase_intents_user_id_status_expires_at_idx" ON "google_play_purchase_intents"("user_id", "status", "expires_at");

CREATE TABLE "google_play_events" (
  "id" TEXT NOT NULL,
  "user_id" TEXT,
  "purchase_id" TEXT,
  "message_id" TEXT,
  "event_type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "processed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "google_play_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "google_play_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "google_play_events_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "google_play_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "google_play_events_message_id_key" ON "google_play_events"("message_id");
CREATE INDEX "google_play_events_event_type_created_at_idx" ON "google_play_events"("event_type", "created_at");
CREATE INDEX "google_play_events_user_id_created_at_idx" ON "google_play_events"("user_id", "created_at");
