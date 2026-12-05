import http from 'http';
import { app } from './app.js';
import { config } from './config/env.js';
import { checkDatabaseConnection, disconnectDatabase, onDatabaseConnected, prisma, isDatabaseHealthy } from './db/client.js';
import { repository } from './utils/repository.js';
import { backupPostgresDatabase } from './db/backupPostgres.js';
import { supportSocketManager } from './modules/support/support.socket.js';
import { initSmsReminderScheduler } from './modules/reminders/smsScheduler.js';
import { platformConfigStore } from './modules/admin/platformConfigStore.js';
import { ragKnowledgeStore } from './modules/admin/ragKnowledgeStore.js';
import { aiAnalyticsStore } from './modules/admin/aiAnalyticsStore.js';
import { bonusStore } from './modules/admin/bonusStore.js';
import { paymentDataStore } from './modules/payments/paymentStore.js';
import { reconcileGooglePlayPurchasesWithLock } from './billing/googlePlay.billing.js';
import {
  expireElapsedSubscriptions,
  expirePendingBillingTransactions,
} from './billing/billing.persistence.js';
import { exec } from 'child_process';
import util from 'util';

const execAsync = util.promisify(exec);

const port = Number(process.env.PORT || config.port || (config.isProduction ? 10000 : 4000));
const host = '0.0.0.0';

const server = http.createServer(app);
// Initialize Real-time Support WebSockets (/ws) immediately so cold starts don't drop /ws upgrades
supportSocketManager.init(server);

server.listen(port, host, async () => {
  console.log(`=================================================`);
  console.log(`🚀 MathCity AI Backend running on http://${host}:${port}`);
  console.log(`✨ Environment: ${config.nodeEnv}`);
  console.log(`📡 Production mode: ${config.isProduction ? 'YES' : 'NO'}`);
  console.log(`=================================================`);

  // Asynchronously run migrations and verify PostgreSQL without blocking HTTP server
  if (process.env.DATABASE_URL) {
    const prismaBin = './node_modules/.bin/prisma';
    try {
      console.log('⏳ Running Prisma migrations in background...');
      await execAsync(`${prismaBin} migrate deploy`, { timeout: 30000 });
      console.log('✅ Prisma migrations applied successfully.');
    } catch (err: any) {
      console.warn('⚠️ `prisma migrate deploy` notice:', err.message);
      if (err.message?.includes('P3005') || err.message?.includes('20261119000000_init')) {
        try {
          console.log('🔄 Resolving baseline migration 20261119000000_init...');
          await execAsync(`${prismaBin} migrate resolve --applied 20261119000000_init`, { timeout: 15000 });
          await execAsync(`${prismaBin} migrate deploy`, { timeout: 30000 });
          console.log('✅ Baseline resolved and migrations deployed.');
        } catch (resolveErr: any) {
          console.warn('⚠️ Baseline resolution notice:', resolveErr.message);
        }
      }
    }
  }

  // Ensure Plan enum, missing User columns, SupportThread and SupportMessage tables exist idempotently
  async function ensureSupportTables() {
    try {
      await prisma.$executeRawUnsafe(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Plan') THEN
            CREATE TYPE "Plan" AS ENUM ('FREE', 'PRO', 'MAX');
          END IF;
        END $$;
      `);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username_lower" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "new_user_discount_used_at" TIMESTAMP(3);`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "plan" "Plan" NOT NULL DEFAULT 'FREE';`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "plan_expires_at" TIMESTAMP(3);`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reminder_sms_enabled" BOOLEAN NOT NULL DEFAULT false;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reminder_sms_time" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone" TEXT;`);
      await prisma.$executeRawUnsafe(`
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
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "support_threads_user_id_key" ON "support_threads"("user_id");`);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "support_messages" (
          "id" TEXT NOT NULL,
          "thread_id" TEXT,
          "user_id" TEXT NOT NULL,
          "sender_role" TEXT NOT NULL,
          "sender_type" TEXT,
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
      `);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "thread_id" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "sender_type" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "sender_id" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "text" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'text';`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "image_url" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_id" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_text" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "reply_to_sender" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "duration_sec" DOUBLE PRECISION;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "waveform_json" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "is_deleted" BOOLEAN NOT NULL DEFAULT false;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "delivered_at" TIMESTAMP(3);`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3);`);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "media_blobs" (
          "id" TEXT NOT NULL,
          "file_key" TEXT NOT NULL,
          "mime_type" TEXT NOT NULL,
          "size_bytes" INTEGER NOT NULL,
          "data" BYTEA NOT NULL,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "media_blobs_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "media_blobs_file_key_key" ON "media_blobs"("file_key");`);
      await prisma.$executeRawUnsafe(`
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
      `);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "announcements_is_active_priority_idx" ON "announcements"("is_active", "priority");`);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "rag_knowledge_docs" (
          "id" TEXT NOT NULL,
          "title" TEXT NOT NULL,
          "category" TEXT NOT NULL DEFAULT 'RULE',
          "topic" TEXT NOT NULL DEFAULT 'Umumiy',
          "content" TEXT NOT NULL,
          "question_variants" JSONB,
          "correct_answer" TEXT,
          "images" JSONB,
          "tags" JSONB,
          "grade" INTEGER,
          "language" TEXT NOT NULL DEFAULT 'uz',
          "is_active" BOOLEAN NOT NULL DEFAULT true,
          "usage_count" INTEGER NOT NULL DEFAULT 0,
          "last_used_at" TIMESTAMP(3),
          "added_by" TEXT NOT NULL DEFAULT 'Administrator',
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "rag_knowledge_docs_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "rag_knowledge_chunks" (
          "id" TEXT NOT NULL,
          "doc_id" TEXT NOT NULL REFERENCES "rag_knowledge_docs"("id") ON DELETE CASCADE,
          "chunk_index" INTEGER NOT NULL,
          "content" TEXT NOT NULL,
          "embedding" JSONB NOT NULL,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "rag_knowledge_chunks_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "ai_query_logs" (
          "id" TEXT NOT NULL,
          "user_id" TEXT NOT NULL,
          "display_name" TEXT NOT NULL DEFAULT 'O‘quvchi',
          "username" TEXT NOT NULL DEFAULT '—',
          "conversation_id" TEXT,
          "prompt" TEXT NOT NULL,
          "answer" TEXT NOT NULL,
          "latency_ms" INTEGER NOT NULL DEFAULT 120,
          "topic" TEXT NOT NULL DEFAULT 'Umumiy matematika',
          "status" TEXT NOT NULL DEFAULT 'SUCCESS',
          "is_suspicious" BOOLEAN NOT NULL DEFAULT false,
          "suspicious_reason" TEXT,
          "from_knowledge_base" BOOLEAN NOT NULL DEFAULT false,
          "matched_doc_ids" JSONB,
          "feedback" TEXT,
          "image_url" TEXT,
          "resolved_to_knowledge_id" TEXT,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "ai_query_logs_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`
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
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "payments_transaction_id_key" ON "payments"("transaction_id");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "payments_plan_tier_status_paid_at_idx" ON "payments"("plan_tier", "status", "paid_at");`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'paid';`).catch(() => {});
      await prisma.$executeRawUnsafe(`ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "period_days" INTEGER NOT NULL DEFAULT 30;`).catch(() => {});
      await prisma.$executeRawUnsafe(`ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3);`).catch(() => {});
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "platform_configs" (
          "key" TEXT NOT NULL,
          "value" JSONB NOT NULL,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "platform_configs_pkey" PRIMARY KEY ("key")
        );
      `);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "test_attempts" ADD COLUMN IF NOT EXISTS "saved_answers" TEXT DEFAULT '{}';`
      ).catch(() => {});
      await prisma.$executeRawUnsafe(`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "total_limit" INTEGER;`).catch(() => {});
      await prisma.$executeRawUnsafe(`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "session_gap_sec" INTEGER NOT NULL DEFAULT 30;`).catch(() => {});
      await prisma.$executeRawUnsafe(`ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "is_draft" BOOLEAN NOT NULL DEFAULT false;`).catch(() => {});
    } catch (ddlErr: any) {
      console.warn('⚠️ ensureSupportTables notice:', ddlErr?.message);
    }
  }

  // Automatically load repository data whenever DB connects/reconnects
  onDatabaseConnected(async () => {
    try {
      await ensureSupportTables();
      await platformConfigStore.initFromDatabase();
      await repository.initFromDatabase();
      await ragKnowledgeStore.initFromDatabase();
      await aiAnalyticsStore.initFromDatabase();
      await paymentDataStore.initFromDatabase(
        repository.getAllUsers(),
        (u) => repository.getUserPlan(u)
      );
      await bonusStore.initFromDatabase();
    } catch (e: any) {
      console.error('Error syncing repository from database:', e?.message);
    }
  });

  // Verify PostgreSQL connection
  try {
    const dbStatus = await checkDatabaseConnection();
    if (dbStatus.connected) {
      console.log(`✅ PostgreSQL Connected successfully (latency: ${dbStatus.latencyMs}ms)`);
      await repository.initFromDatabase();
    } else {
      console.error(`❌ [DATABASE ERROR] PostgreSQL connection check failed: ${dbStatus.error}`);
      if (config.isProduction) {
        console.error('🚨 [CRITICAL ALERT] Production environment requires an active PostgreSQL database! Users and states will not persist if PostgreSQL is unreachable.');
      } else {
        console.log(`ℹ️ Development dual-mode active: In-memory/local repository available for offline testing.`);
      }
    }
  } catch (err: any) {
    console.error(`❌ PostgreSQL connection check error: ${err?.message}`);
  }

  // Initialize background SMS Reminder scheduler (quiet hours 23:00-08:00, 5-hour inactivity)
  initSmsReminderScheduler();

  // Background subscription scheduler: automatically transitions expired Pro and Max to FREE
  setInterval(async () => {
    try {
      const expiredPaymentCount = await expirePendingBillingTransactions();
      if (expiredPaymentCount > 0) {
        console.log(`⏱️ Billing: ${expiredPaymentCount} ta muddati o‘tgan Click/Payme tranzaksiya bekor qilindi.`);
      }
      const reconciledGooglePlayCount = await reconcileGooglePlayPurchasesWithLock();
      if (reconciledGooglePlayCount > 0) {
        console.log(`🔄 Google Play: ${reconciledGooglePlayCount} ta xarid holati qayta tekshirildi.`);
      }
      let expiredUserIds: string[];
      if (isDatabaseHealthy()) {
        expiredUserIds = await expireElapsedSubscriptions();
        for (const userId of expiredUserIds) {
          const user = repository.getUserById(userId) || await repository.ensureUserLoaded(userId);
          if (user) repository.getUserPlan(user);
        }
      } else {
        const now = Date.now();
        expiredUserIds = repository.getAllUsers()
          .filter((user) => {
            const expiresAt = user.planExpiresAt || user.subscription?.proExpiresAt;
            return Boolean(
              (user.plan === 'PRO' || user.plan === 'MAX' || user.subscription?.status === 'PRO_ACTIVE') &&
              expiresAt &&
              new Date(expiresAt).getTime() <= now
            );
          })
          .map((user) => user.id);
        repository.expireElapsedTariffs();
      }
      for (const userId of expiredUserIds) {
        const user = repository.getUserById(userId);
        supportSocketManager.sendToUser(userId, {
          type: 'plan_updated',
          plan: 'FREE',
          isProActive: false,
          isMaxActive: false,
          message: 'Obuna muddati tugaganligi sababli tarifingiz Bepul (FREE) ga qaytdi.',
        });
        supportSocketManager.sendToUser(userId, {
          type: 'subscription_updated',
          data: {
            plan: 'FREE',
            status: 'PRO_EXPIRED',
            planExpiresAt: null,
            proExpiresAt: null,
          },
        });
        console.log(`⏱️ Foydalanuvchi ${userId} (${user?.username || 'user'}) tarifi muddati tugadi, avtomatik bepul (FREE) tarifiga o‘tkazildi.`);
      }
    } catch (err: any) {
      console.error('Subscription scheduler error:', err?.message);
    }
  }, 60 * 1000).unref(); // 1 daqiqalik davriy tekshiruv

  // Daily automated PostgreSQL backup (every 24 hours)
  setInterval(async () => {
    try {
      if (process.env.DATABASE_URL) {
        await backupPostgresDatabase();
      }
    } catch (bErr: any) {
      console.warn('⚠️ Automated backup notice:', bErr.message);
    }
  }, 24 * 60 * 60 * 1000);
});

// Graceful shutdown
const gracefulShutdown = async (signal: string) => {
  console.log(`\n🛑 Received ${signal}. Starting graceful shutdown...`);
  server.close(async () => {
    console.log('HTTP server closed.');
    await disconnectDatabase();
    process.exit(0);
  });

  // Force shutdown after 10 seconds if hanging
  setTimeout(() => {
    console.error('⚠️ Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Global error handlers: prevent unexpected server crashes and log full stack traces
process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
  console.error('💥 [Server Crash Guard] Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err: Error) => {
  console.error('💥 [Server Crash Guard] Uncaught Exception thrown:', err.message, err.stack);
});
