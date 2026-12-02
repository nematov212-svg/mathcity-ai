import { platformConfigStore } from '../admin/platformConfigStore.js';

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

export function getTashkentNextMidnightIso(nowMs: number = Date.now()): string {
  const startMs = getTashkentTodayStartMs(nowMs);
  return new Date(startMs + 24 * 60 * 60 * 1000).toISOString();
}

class AiQuotaStore {
  private requestLogs: AiRequestLog[] = [];
  public get FREE_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiFreeDailyLimit;
  }
  public get PRO_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiProDailyLimit;
  }
  public get MAX_SOFT_DAILY_LIMIT() {
    return platformConfigStore.getSettings().aiMaxSoftDailyLimit;
  }

  /**
   * Check remaining quota for a user for today (resets at Tashkent 00:00 UTC+5)
   */
  public checkQuota(userId: string, planOrIsPro: AiUserPlan | boolean): {
    allowed: boolean;
    remaining: number;
    used: number;
    limit: number;
    isUnlimited: boolean;
    resetAt: string;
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

    const now = Date.now();
    const todayStart = getTashkentTodayStartMs(now);
    const resetAt = getTashkentNextMidnightIso(now);

    // Requests logged today since Tashkent 00:00
    const todayRequests = this.requestLogs.filter(
      (log) => log.userId === userId && log.timestamp >= todayStart
    );
    const used = todayRequests.length;

    if (plan === 'MAX') {
      const softLimit = this.MAX_SOFT_DAILY_LIMIT;
      const allowed = used < softLimit;
      return {
        allowed,
        remaining: 999999,
        used,
        limit: softLimit,
        isUnlimited: true,
        resetAt,
        plan: 'MAX',
        isPro: true,
        isMax: true,
        upgradeMessage: allowed
          ? undefined
          : 'Bugungi xavfsizlik limiti (texnik himoya) tugadi. Ertaga 00:00 da tiklanadi.',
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
        plan: 'PRO',
        isPro: true,
        isMax: false,
        upgradeMessage: allowed ? undefined : 'Bugungi limit tugadi. Ertaga 00:00 da yangilanadi yoki Max tarifiga o‘ting.',
        upgradeToMax: !allowed,
      };
    }

    // Free plan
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
      plan: 'FREE',
      isPro: false,
      isMax: false,
      upgradeMessage: allowed ? undefined : `Bugungi ${freeLimit} ta bepul AI so‘rovingiz tugadi. MathCity Pro yoki Max tarifiga o‘ting.`,
      upgradeToPro: !allowed,
    };
  }

  /**
   * Consumes one quota unit if allowed
   */
  public consumeQuota(userId: string, planOrIsPro: AiUserPlan | boolean, type: 'TEXT' | 'IMAGE' | 'VOICE' = 'TEXT'): boolean {
    const status = this.checkQuota(userId, planOrIsPro);
    if (!status.allowed) return false;

    this.requestLogs.push({
      id: `ai_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      timestamp: Date.now(),
      type,
    });

    // Prune logs older than 7 days
    const purgeThreshold = Date.now() - 7 * 24 * 60 * 60 * 1000;
    if (this.requestLogs.length > 5000) {
      this.requestLogs = this.requestLogs.filter((l) => l.timestamp >= purgeThreshold);
    }

    return true;
  }

  /**
   * Checks dedicated daily image solve limit (configurable from Admin Settings).
   * A limit <= 0 means unlimited.
   */
  public checkImageQuota(
    userId: string,
    plan: AiUserPlan,
    freeImageLimit: number = 5,
    proImageLimit: number = 0
  ): { allowed: boolean; used: number; limit: number } {
    if (plan === 'MAX') return { allowed: true, used: 0, limit: 0 };
    const effectiveLimit = plan === 'PRO' ? proImageLimit : freeImageLimit;
    const todayStart = getTashkentTodayStartMs();
    const used = this.requestLogs.filter(
      (l) => l.userId === userId && l.type === 'IMAGE' && l.timestamp >= todayStart
    ).length;

    if (effectiveLimit <= 0) return { allowed: true, used, limit: 0 };
    return { allowed: used < effectiveLimit, used, limit: effectiveLimit };
  }

  /**
   * Resets quota for a given user (useful for tests or admin override)
   */
  public resetQuota(userId: string): void {
    this.requestLogs = this.requestLogs.filter((l) => l.userId !== userId);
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
