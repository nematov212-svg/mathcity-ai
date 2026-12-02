import fs from 'fs';
import path from 'path';
import { prisma, isDatabaseHealthy } from '../../db/client.js';

export interface PlatformSettings {
  ragSimilarityThreshold: number; // 0.05..0.95 (default 0.25)
  freeImageDailyLimit: number;    // default 5
  proImageDailyLimit: number;     // 0 = unlimited
  paymentCommissionPercent: number; // default 2 (Click/Uzcard/Humo %)
  aiFreeDailyLimit: number;       // default 5
  aiProDailyLimit: number;        // default 50
  aiMaxSoftDailyLimit: number;    // default 500 (soft abuse guard, shown as Cheksiz)
  rewardFreeCoins: number;        // default 1
  rewardFreeXp: number;           // default 10
  rewardProCoins: number;         // default 2
  rewardProXp: number;            // default 20
  rewardMaxCoins: number;         // default 5
  rewardMaxXp: number;            // default 50
  diffEasyMult: number;           // default 1
  diffMediumMult: number;         // default 1.5
  diffHardMult: number;           // default 2
  houseModelMaxMb: number;        // default 15 MB (.glb/.gltf)
  bonusDailyLimitCoins: number;   // default 5000
  bonusMonthlyLimitCoins: number; // default 50000
  bonusMaxDaysLimit: number;      // default 90
}

const DEFAULT_SETTINGS: PlatformSettings = {
  ragSimilarityThreshold: 0.25,
  freeImageDailyLimit: 5,
  proImageDailyLimit: 0,
  paymentCommissionPercent: 2,
  aiFreeDailyLimit: 5,
  aiProDailyLimit: 50,
  aiMaxSoftDailyLimit: 500,
  rewardFreeCoins: 1,
  rewardFreeXp: 10,
  rewardProCoins: 2,
  rewardProXp: 20,
  rewardMaxCoins: 5,
  rewardMaxXp: 50,
  diffEasyMult: 1,
  diffMediumMult: 1.5,
  diffHardMult: 2,
  houseModelMaxMb: 15,
  bonusDailyLimitCoins: 5000,
  bonusMonthlyLimitCoins: 50000,
  bonusMaxDaysLimit: 90,
};

function clampNum(val: any, min: number, max: number, fallback: number, roundInt = false): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const c = Math.max(min, Math.min(max, n));
  return roundInt ? Math.round(c) : Number(c.toFixed(2));
}

class PlatformConfigStore {
  private settings: PlatformSettings = { ...DEFAULT_SETTINGS };
  private filePath: string;

  constructor() {
    this.filePath = path.resolve(process.cwd(), 'data/platform_settings.json');
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        this.settings = { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch (_) {}
  }

  private saveToDisk() {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf-8');
    } catch (_) {}
  }

  async initFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const row = await (prisma as any).platformConfig?.findUnique({ where: { key: 'main_settings' } });
      if (row && row.value && typeof row.value === 'object') {
        this.settings = { ...DEFAULT_SETTINGS, ...row.value };
        this.saveToDisk();
      } else {
        await this.persistToDb();
      }
    } catch (_) {}
  }

  private async persistToDb() {
    if (!isDatabaseHealthy()) return;
    try {
      await (prisma as any).platformConfig?.upsert({
        where: { key: 'main_settings' },
        update: { value: this.settings },
        create: { key: 'main_settings', value: this.settings },
      });
    } catch (_) {}
  }

  getSettings(): PlatformSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<PlatformSettings>): PlatformSettings {
    const s = this.settings;
    const next: PlatformSettings = {
      ragSimilarityThreshold: clampNum(patch.ragSimilarityThreshold, 0.05, 0.95, s.ragSimilarityThreshold),
      freeImageDailyLimit: clampNum(patch.freeImageDailyLimit, 0, 500, s.freeImageDailyLimit, true),
      proImageDailyLimit: clampNum(patch.proImageDailyLimit, 0, 5000, s.proImageDailyLimit, true),
      paymentCommissionPercent: clampNum(patch.paymentCommissionPercent, 0, 25, s.paymentCommissionPercent),
      aiFreeDailyLimit: clampNum(patch.aiFreeDailyLimit, 1, 1000, s.aiFreeDailyLimit, true),
      aiProDailyLimit: clampNum(patch.aiProDailyLimit, 1, 5000, s.aiProDailyLimit, true),
      aiMaxSoftDailyLimit: clampNum(patch.aiMaxSoftDailyLimit, 50, 10000, s.aiMaxSoftDailyLimit, true),
      rewardFreeCoins: clampNum(patch.rewardFreeCoins, 0, 100, s.rewardFreeCoins, true),
      rewardFreeXp: clampNum(patch.rewardFreeXp, 0, 500, s.rewardFreeXp, true),
      rewardProCoins: clampNum(patch.rewardProCoins, 0, 500, s.rewardProCoins, true),
      rewardProXp: clampNum(patch.rewardProXp, 0, 1000, s.rewardProXp, true),
      rewardMaxCoins: clampNum(patch.rewardMaxCoins, 0, 1000, s.rewardMaxCoins, true),
      rewardMaxXp: clampNum(patch.rewardMaxXp, 0, 2000, s.rewardMaxXp, true),
      diffEasyMult: clampNum(patch.diffEasyMult, 0.5, 5, s.diffEasyMult),
      diffMediumMult: clampNum(patch.diffMediumMult, 0.5, 5, s.diffMediumMult),
      diffHardMult: clampNum(patch.diffHardMult, 0.5, 10, s.diffHardMult),
      houseModelMaxMb: clampNum(patch.houseModelMaxMb, 1, 100, s.houseModelMaxMb, true),
      bonusDailyLimitCoins: clampNum(patch.bonusDailyLimitCoins, 100, 1000000, s.bonusDailyLimitCoins, true),
      bonusMonthlyLimitCoins: clampNum(patch.bonusMonthlyLimitCoins, 500, 10000000, s.bonusMonthlyLimitCoins, true),
      bonusMaxDaysLimit: clampNum(patch.bonusMaxDaysLimit, 1, 365, s.bonusMaxDaysLimit, true),
    };
    this.settings = next;
    this.saveToDisk();
    void this.persistToDb();
    return this.getSettings();
  }
}

export const platformConfigStore = new PlatformConfigStore();
