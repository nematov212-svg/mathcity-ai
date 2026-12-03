ALTER TABLE "test_attempts" ADD COLUMN IF NOT EXISTS "saved_answers" TEXT DEFAULT '{}';
