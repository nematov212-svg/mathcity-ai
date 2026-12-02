-- Migration: Ensure read_at column exists on support_messages for existing databases

ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "support_messages_user_role_read_idx" ON "support_messages"("user_id", "sender_role", "read_at");
