import { platformConfigStore } from '../admin/platformConfigStore.js';
import { prisma, isDatabaseHealthy } from '../../db/client.js';

export interface AiRequestLog {
  id: string;
  userId: string;
  timestamp: number; // Unix ms
  type: 'TEXT' | 'IMAGE' | 'VOICE';
}

export type AiUserPlan = 'FREE' | 'PRO' | 'MAX';

export function getTashkentTodayStartMs(nowMs: number = Date.now()): number {
  const tashkentOffsetMs = 5 * 60 * 60 * 1000;
  const tashkentDate = new Date(nowMs + tashkentOffsetMs);
  tashkentDate.setUTCHours(0, 0, 0, 0);
  return tashkentDate.getTime() - tashkentOffsetMs;
}

export function getTashkentDateKey(nowMs: number = Date.now()): string {
  const tashkentOffsetMs = 5 * 60 * 60 * 1000;
  return new Date(nowMs + tashkentOffsetMs).toISOString().slice(0, 10);
}

export function getTashkentNextMidnightIso(nowMs: number = Date.now()): string {
  const startMs = getTashkentTodayStartMs(nowMs);
  return new Date(startMs + 24 * 60 * 60 * 1000).toISOString();
}

class AiQuotaStore {
  private requestLogs: AiRequestLog[] = [];
  private tableInitialized = false;

  public get FREE_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiFreeDailyLimit;
  }
  public get PRO_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiProDailyLimit;
  }
  public get MAX_SOFT_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiMaxSoftDailyLimit;
  }

  private async ensureDailyTableExists(): Promise<void> {
    if (this.tableInitialized || !isDatabaseHealthy()) return;
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "ai_daily_usage" (
          "id" TEXT NOT NULL,
          "user_id" TEXT NOT NULL,
          "date_key" TEXT NOT NULL,
          "used_count" INTEGER NOT NULL DEFAULT 0,
          "text_count" INTEGER NOT NULL DEFAULT 0,
          "image_count" INTEGER NOT NULL DEFAULT 0,
          "voice_count" INTEGER NOT NULL DEFAULT 0,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "ai_daily_usage_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "ai_daily_usage_user_id_date_key_key" ON "ai_daily_usage"("user_id", "date_key");`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "ai_daily_usage_date_key_idx" ON "ai_daily_usage"("date_key");`
      );
      this.tableInitialized = true;
    } catch (_) { }
  }

  private mergeDbRowIntoLogs(row: {
    userId: string;
    dateKey: string;
    usedCount: number;
    textCount?: number;
    imageCount?: number;
    voiceCount?: number;
  }): void {
    const [y, m, d] = row.dateKey.split('-').map(Number);
    if (!y || !m || !d) return;
    const tashkentOffsetMs = 5 * 60 * 60 * 1000;
    const dayStartMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - tashkentOffsetMs;
    const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;

    const existingLogs = this.requestLogs.filter(
      (l) => l.userId === row.userId && l.timestamp >= dayStartMs && l.timestamp < dayEndMs
    );
    const missingTotal = Math.max(0, row.usedCount - existingLogs.length);
    if (missingTotal <= 0) return;

    const existingImg = existingLogs.filter((l) => l.type === 'IMAGE').length;
    const existingVoice = existingLogs.filter((l) => l.type === 'VOICE').length;
    let imgToAdd = Math.min(missingTotal, Math.max(0, (row.imageCount || 0) - existingImg));
    let voiceToAdd = Math.min(missingTotal - imgToAdd, Math.max(0, (row.voiceCount || 0) - existingVoice));

    for (let i = 0; i < missingTotal; i++) {
      let reqType: 'TEXT' | 'IMAGE' | 'VOICE' = 'TEXT';
      if (imgToAdd > 0) {
        reqType = 'IMAGE';
        imgToAdd--;
      } else if (voiceToAdd > 0) {
        reqType = 'VOICE';
        voiceToAdd--;
      }
      this.requestLogs.push({
        id: `db_ai_${row.dateKey}_${i}_${row.userId.slice(0, 6)}`,
        userId: row.userId,
        timestamp: dayStartMs + 1000 + i,
        type: reqType,
      });
    }
  }

  /**
   * Hydrate today's & yesterday's daily AI counters from PostgreSQL at server boot.
   */
  public async initFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      await this.ensureDailyTableExists();
      const todayKey = getTashkentDateKey();
      const yesterdayKey = getTashkentDateKey(Date.now() - 24 * 60 * 60 * 1000);
      const rows = await (prisma as any).aiDailyUsage.findMany({
        where: { dateKey: { in: [todayKey, yesterdayKey] } },
      });
      for (const r of rows) {
        this.mergeDbRowIntoLogs(r);
      }
    } catch (err: any) {
      console.warn('⚠️ [AiQuotaStore] DB init notice:', err?.message);
    }
  }

  /**
   * Ensures today's DB counter for a user is synced into local memory (multi-device / restart safe).
   */
  public async ensureSyncedFromDb(userId: string, nowMs: number = Date.now()): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      await this.ensureDailyTableExists();
      const dateKey = getTashkentDateKey(nowMs);
      const row = await (prisma as any).aiDailyUsage.findUnique({
        where: { userId_dateKey: { userId, dateKey } },
      });
      if (row) {
        this.mergeDbRowIntoLogs(row);
      }
    } catch (_) { }
  }

  /**
   * Atomically increments userId + Tashkent YYYY-MM-DD usage in PostgreSQL.
   */
  public async persistDailyIncrement(
    userId: string,
    type: 'TEXT' | 'IMAGE' | 'VOICE',
    nowMs: number = Date.now()
  ): Promise<void> {
    if (!isDatabaseHealthy()) return;
    const dateKey = getTashkentDateKey(nowMs);
    try {
      await this.ensureDailyTableExists();
      await (prisma as any).aiDailyUsage.upsert({
        where: { userId_dateKey: { userId, dateKey } },
        create: {
          userId,
          dateKey,
          usedCount: 1,
          textCount: type === 'TEXT' ? 1 : 0,
          imageCount: type === 'IMAGE' ? 1 : 0,
          voiceCount: type === 'VOICE' ? 1 : 0,
        },
        update: {
          usedCount: { increment: 1 },
          ...(type === 'TEXT' ? { textCount: { increment: 1 } } : {}),
          ...(type === 'IMAGE' ? { imageCount: { increment: 1 } } : {}),
          ...(type === 'VOICE' ? { voiceCount: { increment: 1 } } : {}),
        },
      });
    } catch (_) { }
  }

  /**
   * Check remaining quota for a user for today (resets at Tashkent 00:00 UTC+5)
   */
  public checkQuota(
    userId: string,
    planOrIsPro: AiUserPlan | boolean,
    nowMs: number = Date.now()
  ): {
    allowed: boolean;
    remaining: number;
    used: number;
    limit: number;
    isUnlimited: boolean;
    resetAt: string;
    dateKey: string;
    plan: AiUserPlan;
    isPro: boolean;
    isMax: boolean;
    upgradeMessage?: string;
    upgradeToMax?: boolean;
    upgradeToPro?: boolean;
  } {
    let plan: AiUserPlan = 'FREE';
    if (typeof planOrIsPro === 'boolean') {
      plan = planOrIsPro ? 'PRO' : 'FREE';
    } else {
      plan = planOrIsPro;
    }

    const todayStart = getTashkentTodayStartMs(nowMs);
    const todayEnd = todayStart + 24 * 60 * 60 * 1000;
    const resetAt = getTashkentNextMidnightIso(nowMs);
    const dateKey = getTashkentDateKey(nowMs);

    // Requests logged today within [Tashkent 00:00, next Tashkent 00:00)
    const todayRequests = this.requestLogs.filter(
      (log) => log.userId === userId && log.timestamp >= todayStart && log.timestamp < todayEnd
    );
    const used = todayRequests.length;

    if (plan === 'MAX') {
      // MAX tariff is strictly unlimited: NEVER block with "limit tugadi"
      return {
        allowed: true,
        remaining: 999999,
        used,
        limit: 0,
        isUnlimited: true,
        resetAt,
        dateKey,
        plan: 'MAX',
        isPro: true,
        isMax: true,
        upgradeMessage: undefined,
        upgradeToMax: false,
        upgradeToPro: false,
      };
    }

    if (plan === 'PRO') {
      const proLimit = this.PRO_DAILY_LIMIT;
      const allowed = used < proLimit;
      const remaining = Math.max(0, proLimit - used);
      return {
        allowed,
        remaining,
        used,
        limit: proLimit,
        isUnlimited: false,
        resetAt,
        dateKey,
        plan: 'PRO',
        isPro: true,
        isMax: false,
        upgradeMessage: allowed
          ? undefined
          : `Bugungi ${proLimit} ta limit tugadi. Ertaga yangilanadi yoki Max'ga o'ting`,
        upgradeToMax: !allowed,
        upgradeToPro: false,
      };
    }

    // Free plan (unchanged)
    const freeLimit = this.FREE_DAILY_LIMIT;
    const allowed = used < freeLimit;
    const remaining = Math.max(0, freeLimit - used);
    return {
      allowed,
      remaining,
      used,
      limit: freeLimit,
      isUnlimited: false,
      resetAt,
      dateKey,
      plan: 'FREE',
      isPro: false,
      isMax: false,
      upgradeMessage: allowed ? undefined : `Bugungi ${freeLimit} ta bepul AI so‘rovingiz tugadi. MathCity Pro yoki Max tarifiga o‘ting.`,
      upgradeToPro: !allowed,
      upgradeToMax: false,
    };
  }

  /**
   * Consumes one quota unit if allowed (call ONLY AFTER a successful AI response!)
   * Persists increment to PostgreSQL (userId + Tashkent dateKey).
   */
  public consumeQuota(
    userId: string,
    planOrIsPro: AiUserPlan | boolean,
    type: 'TEXT' | 'IMAGE' | 'VOICE' = 'TEXT',
    nowMs: number = Date.now()
  ): boolean {
    const status = this.checkQuota(userId, planOrIsPro, nowMs);
    if (!status.allowed) return false;

    this.requestLogs.push({
      id: `ai_${nowMs}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      timestamp: nowMs,
      type,
    });

    // Fire-and-forget DB persistence (survives restarts & works across devices)
    void this.persistDailyIncrement(userId, type, nowMs);

    // Prune logs older than 7 days
    const purgeThreshold = Date.now() - 7 * 24 * 60 * 60 * 1000;
    if (this.requestLogs.length > 5000) {
      this.requestLogs = this.requestLogs.filter((l) => l.timestamp >= purgeThreshold);
    }

    return true;
  }

  /**
   * Async variant of consumeQuota that awaits PostgreSQL persistence.
   */
  public async consumeQuotaAsync(
    userId: string,
    planOrIsPro: AiUserPlan | boolean,
    type: 'TEXT' | 'IMAGE' | 'VOICE' = 'TEXT',
    nowMs: number = Date.now()
  ): Promise<boolean> {
    const status = this.checkQuota(userId, planOrIsPro, nowMs);
    if (!status.allowed) return false;

    this.requestLogs.push({
      id: `ai_${nowMs}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      timestamp: nowMs,
      type,
    });

    await this.persistDailyIncrement(userId, type, nowMs);
    return true;
  }

  /**
   * Checks dedicated daily image solve limit (configurable from Admin Settings).
   * A limit <= 0 means unlimited. MAX is always unlimited.
   */
  public checkImageQuota(
    userId: string,
    plan: AiUserPlan,
    freeImageLimit: number = 5,
    proImageLimit: number = 0,
    nowMs: number = Date.now()
  ): { allowed: boolean; used: number; limit: number } {
    if (plan === 'MAX') return { allowed: true, used: 0, limit: 0 };
    const effectiveLimit = plan === 'PRO' ? proImageLimit : freeImageLimit;
    const todayStart = getTashkentTodayStartMs(nowMs);
    const todayEnd = todayStart + 24 * 60 * 60 * 1000;
    const used = this.requestLogs.filter(
      (l) => l.userId === userId && l.type === 'IMAGE' && l.timestamp >= todayStart && l.timestamp < todayEnd
    ).length;

    if (effectiveLimit <= 0) return { allowed: true, used, limit: 0 };
    return { allowed: used < effectiveLimit, used, limit: effectiveLimit };
  }

  /**
   * Resets quota for a given user (useful for tests or admin override)
   */
  public resetQuota(userId: string): void {
    this.requestLogs = this.requestLogs.filter((l) => l.userId !== userId);
    if (isDatabaseHealthy()) {
      void (prisma as any).aiDailyUsage
        .deleteMany({ where: { userId } })
        .catch(() => { });
    }
  }

  /**
   * Returns total statistics for operator admin dashboard
   */
  public getStats(): {
    totalRequests24h: number;
    freeRequests24h: number;
    proRequests24h: number;
    textCount: number;
    imageCount: number;
    voiceCount: number;
  } {
    const windowStart = getTashkentTodayStartMs();
    const recent = this.requestLogs.filter((l) => l.timestamp >= windowStart);

    let textCount = 0;
    let imageCount = 0;
    let voiceCount = 0;

    for (const log of recent) {
      if (log.type === 'TEXT') textCount++;
      else if (log.type === 'IMAGE') imageCount++;
      else if (log.type === 'VOICE') voiceCount++;
    }

    return {
      totalRequests24h: recent.length,
      freeRequests24h: recent.length,
      proRequests24h: 0,
      textCount,
      imageCount,
      voiceCount,
    };
  }
}

export const aiQuotaStore = new AiQuotaStore();
