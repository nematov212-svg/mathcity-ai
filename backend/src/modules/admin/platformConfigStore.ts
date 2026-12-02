import fs from 'fs';
import path from 'path';
import { prisma, isDatabaseHealthy } from '../../db/client.js';

export interface PlatformSettings {
  ragSimilarityThreshold: number; // 0.05..0.95 (default 0.25)
  freeImageDailyLimit: number;    // default 5
  proImageDailyLimit: number;     // 0 = unlimited
  paymentCommissionPercent: number; // default 2 (Click/Uzcard/Humo %)
}

const DEFAULT_SETTINGS: PlatformSettings = {
  ragSimilarityThreshold: 0.25,
  freeImageDailyLimit: 5,
  proImageDailyLimit: 0,
  paymentCommissionPercent: 2,
};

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
    const next: PlatformSettings = {
      ragSimilarityThreshold:
        patch.ragSimilarityThreshold !== undefined
          ? Math.max(0.05, Math.min(0.95, Number(patch.ragSimilarityThreshold) || 0.25))
          : this.settings.ragSimilarityThreshold,
      freeImageDailyLimit:
        patch.freeImageDailyLimit !== undefined
          ? Math.max(0, Math.min(500, Math.round(Number(patch.freeImageDailyLimit) || 5)))
          : this.settings.freeImageDailyLimit,
      proImageDailyLimit:
        patch.proImageDailyLimit !== undefined
          ? Math.max(0, Math.min(5000, Math.round(Number(patch.proImageDailyLimit) || 0)))
          : this.settings.proImageDailyLimit,
      paymentCommissionPercent:
        patch.paymentCommissionPercent !== undefined
          ? Math.max(0, Math.min(25, Number(patch.paymentCommissionPercent)))
          : this.settings.paymentCommissionPercent,
    };
    this.settings = next;
    this.saveToDisk();
    void this.persistToDb();
    return this.getSettings();
  }
}

export const platformConfigStore = new PlatformConfigStore();
