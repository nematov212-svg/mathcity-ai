import { prisma, isDatabaseHealthy } from '../../db/client.js';

export type BonusType = 'COIN' | 'XP' | 'PRO_DAYS' | 'MAX_DAYS';

export interface BonusRecord {
  id: string;
  userId: string;
  studentName: string;
  studentUsername: string;
  adminId: string;
  adminUsername: string;
  adminName: string;
  bonusType: BonusType;
  amount: number;
  coinsGranted: number;
  xpGranted: number;
  proDaysGranted: number;
  maxDaysGranted: number;
  reason: string;
  isRevenueIncluded: false;
  createdAt: string;
}

const TASHKENT_OFFSET_MS = 5 * 3600000;

class BonusStore {
  private records: BonusRecord[] = [];
  private dbHydrated = false;

  async initFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy() || !(prisma as any).adminBonus) return;
    try {
      const rows = await (prisma as any).adminBonus.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      if (Array.isArray(rows) && rows.length > 0) {
        const seen = new Set(this.records.map((r) => r.id));
        for (const row of rows) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          this.records.push({
            id: row.id,
            userId: row.userId,
            studentName: row.studentName || 'O‘quvchi',
            studentUsername: row.studentUsername || '—',
            adminId: row.adminId || 'admin-01',
            adminUsername: row.adminName || 'Admin',
            adminName: row.adminName || 'MathCity Admin',
            bonusType: (row.bonusType as BonusType) || 'COIN',
            amount: Number(row.amount || row.coinsGranted || row.xpGranted || row.proDaysGranted || row.maxDaysGranted || 0),
            coinsGranted: Number(row.coinsGranted || 0),
            xpGranted: Number(row.xpGranted || 0),
            proDaysGranted: Number(row.proDaysGranted || 0),
            maxDaysGranted: Number(row.maxDaysGranted || 0),
            reason: row.reason && row.reason.trim().length > 1 ? row.reason : 'Rag‘batlantiruvchi bonus',
            isRevenueIncluded: false,
            createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
          });
        }
        this.records.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
      this.dbHydrated = true;
    } catch (_) {}
  }

  private async persistBonusToDb(record: BonusRecord): Promise<void> {
    if (!isDatabaseHealthy() || !(prisma as any).adminBonus) return;
    try {
      await (prisma as any).adminBonus.create({
        data: {
          id: record.id,
          userId: record.userId,
          studentName: record.studentName,
          studentUsername: record.studentUsername,
          adminId: record.adminId,
          adminName: record.adminName,
          bonusType: record.bonusType,
          coinsGranted: record.coinsGranted,
          xpGranted: record.xpGranted,
          proDaysGranted: record.proDaysGranted,
          maxDaysGranted: record.maxDaysGranted,
          reason: record.reason,
          isRevenueIncluded: false,
          createdAt: new Date(record.createdAt),
        },
      });
    } catch (_) {}
  }

  recordBonus(
    entry: Omit<
      BonusRecord,
      'id' | 'createdAt' | 'isRevenueIncluded' | 'adminName' | 'bonusType' | 'amount' | 'maxDaysGranted'
    > & {
      adminName?: string;
      bonusType?: BonusType;
      amount?: number;
      maxDaysGranted?: number;
    }
  ): BonusRecord {
    const coins = Math.max(0, Math.round(Number(entry.coinsGranted || 0)));
    const xp = Math.max(0, Math.round(Number(entry.xpGranted || 0)));
    const proDays = Math.max(0, Math.round(Number(entry.proDaysGranted || 0)));
    const maxDays = Math.max(0, Math.round(Number(entry.maxDaysGranted || 0)));

    let bonusType: BonusType = entry.bonusType || 'COIN';
    let amount = Number(entry.amount || 0);
    if (!entry.bonusType) {
      if (maxDays > 0) {
        bonusType = 'MAX_DAYS';
        amount = maxDays;
      } else if (proDays > 0) {
        bonusType = 'PRO_DAYS';
        amount = proDays;
      } else if (xp > 0 && coins === 0) {
        bonusType = 'XP';
        amount = xp;
      } else {
        bonusType = 'COIN';
        amount = coins;
      }
    }

    const safeAdminName =
      entry.adminName && entry.adminName !== 'undefined'
        ? entry.adminName
        : entry.adminUsername && entry.adminUsername !== 'undefined'
          ? entry.adminUsername
          : 'MathCity Bosh Administrator';

    const record: BonusRecord = {
      id: `bonus-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: entry.userId,
      studentName: entry.studentName || 'O‘quvchi',
      studentUsername: entry.studentUsername || '—',
      adminId: entry.adminId || 'admin-01',
      adminUsername: entry.adminUsername && entry.adminUsername !== 'undefined' ? entry.adminUsername : safeAdminName,
      adminName: safeAdminName,
      bonusType,
      amount: amount || coins || xp || proDays || maxDays,
      coinsGranted: coins,
      xpGranted: xp,
      proDaysGranted: proDays,
      maxDaysGranted: maxDays,
      reason: (entry.reason || '').trim() || 'Admin rag‘batlantiruvchi bonusi',
      isRevenueIncluded: false,
      createdAt: new Date().toISOString(),
    };
    this.records.unshift(record);
    void this.persistBonusToDb(record);
    return record;
  }

  getAllRecords(): BonusRecord[] {
    return [...this.records];
  }

  getRecordsByUserId(userId: string): BonusRecord[] {
    return this.records.filter((r) => r.userId === userId);
  }

  getTotalBonusesCount(): number {
    return this.records.length;
  }

  getUsageWindowStats() {
    const nowMs = Date.now();
    const tNow = new Date(nowMs + TASHKENT_OFFSET_MS);
    const todayKey = tNow.toISOString().split('T')[0];
    const monthPrefix = todayKey.slice(0, 7);

    let dailyCoins = 0;
    let monthlyCoins = 0;
    let dailyDays = 0;
    let monthlyDays = 0;

    for (const r of this.records) {
      const rKey = new Date(new Date(r.createdAt).getTime() + TASHKENT_OFFSET_MS).toISOString().split('T')[0];
      if (rKey === todayKey) {
        dailyCoins += r.coinsGranted || 0;
        dailyDays += (r.proDaysGranted || 0) + (r.maxDaysGranted || 0);
      }
      if (rKey.startsWith(monthPrefix)) {
        monthlyCoins += r.coinsGranted || 0;
        monthlyDays += (r.proDaysGranted || 0) + (r.maxDaysGranted || 0);
      }
    }

    return {
      dailyCoins,
      monthlyCoins,
      dailyDays,
      monthlyDays,
      isDbHydrated: this.dbHydrated,
    };
  }
}

export const bonusStore = new BonusStore();
