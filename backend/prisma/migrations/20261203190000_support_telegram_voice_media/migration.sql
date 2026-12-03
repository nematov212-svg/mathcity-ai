ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_id" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_text" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_sender" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "duration_sec" DOUBLE PRECISION;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "waveform_json" TEXT;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "is_deleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "delivered_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "media_blobs" (
  "id" TEXT NOT NULL,
  "file_key" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_blobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "media_blobs_file_key_key" ON "media_blobs"("file_key");
