-- CreateEnum "Plan" idempotently
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Plan') THEN
        CREATE TYPE "Plan" AS ENUM ('FREE', 'PRO', 'MAX');
    END IF;
END $$;

-- Ensure missing User columns exist
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username_lower" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "new_user_discount_used_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "plan" "Plan" NOT NULL DEFAULT 'FREE';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "plan_expires_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reminder_sms_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reminder_sms_time" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone" TEXT;

-- CreateTable (support_threads)
CREATE TABLE IF NOT EXISTS "support_threads" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unread_for_admin" INTEGER NOT NULL DEFAULT 0,
    "unread_for_user" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable (support_messages)
CREATE TABLE IF NOT EXISTS "support_messages" (
    "id" TEXT NOT NULL,
    "thread_id" TEXT,
    "user_id" TEXT NOT NULL,
    "sender_role" TEXT NOT NULL,
    "sender_type" TEXT,
    "sender_id" TEXT,
    "message" TEXT NOT NULL,
    "text" TEXT,
    "type" TEXT NOT NULL DEFAULT 'text',
    "image_url" TEXT,
    "attachment_mime" TEXT,
    "attachment_size" INTEGER,
    "attachment_width" INTEGER,
    "attachment_height" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable (sms_logs)
CREATE TABLE IF NOT EXISTS "sms_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provider_response" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_logs_pkey" PRIMARY KEY ("id")
);

-- AlterTable for existing support_messages tables
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "thread_id" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "sender_type" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "sender_id" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "text" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'text';
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "image_url" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "attachment_mime" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "attachment_size" INTEGER;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "attachment_width" INTEGER;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "attachment_height" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "support_threads_user_id_key" ON "support_threads"("user_id");
CREATE INDEX IF NOT EXISTS "support_threads_last_message_at_idx" ON "support_threads"("last_message_at");
CREATE INDEX IF NOT EXISTS "support_messages_user_id_idx" ON "support_messages"("user_id");
CREATE INDEX IF NOT EXISTS "support_messages_thread_id_idx" ON "support_messages"("thread_id");
CREATE INDEX IF NOT EXISTS "sms_logs_user_id_idx" ON "sms_logs"("user_id");

-- AddForeignKeys
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'support_threads_user_id_fkey'
    ) THEN
        ALTER TABLE "support_threads" ADD CONSTRAINT "support_threads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'support_messages_thread_id_fkey'
    ) THEN
        ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "support_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'support_messages_user_id_fkey'
    ) THEN
        ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'sms_logs_user_id_fkey'
    ) THEN
        ALTER TABLE "sms_logs" ADD CONSTRAINT "sms_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
