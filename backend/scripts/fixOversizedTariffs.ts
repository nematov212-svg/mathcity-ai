import 'dotenv/config';
import { prisma, checkDatabaseConnection, disconnectDatabase } from '../src/db/client.js';

/**
 * Audit & Repair Script for Oversized Active Monthly PRO/MAX Tariffs (> 30 days remaining).
 *
 * Usage:
 *   npx tsx scripts/fixOversizedTariffs.ts --dry-run   # Ko'rsatadi nechta yozuv o'zgaradi
 *   npx tsx scripts/fixOversizedTariffs.ts --apply     # Bazada tuzatadi
 */
export async function runTariffAuditAndFix(dryRun: boolean = true) {
  const now = new Date();
  const thresholdMs = now.getTime() + 31 * 86400000;

  const activeUsers = await prisma.user.findMany({
    where: {
      plan: { in: ['PRO', 'MAX'] },
      planExpiresAt: { not: null },
    },
    include: { subscription: true },
  });

  const affected: Array<{
    userId: string;
    username: string | null;
    plan: string;
    activatedAt: Date;
    oldExpiresAt: Date;
    newExpiresAt: Date;
    oldDaysLeft: number;
    newDaysLeft: number;
  }> = [];

  for (const u of activeUsers) {
    if (!u.planExpiresAt) continue;
    const activatedAt = u.subscription?.proStartedAt || u.updatedAt || u.createdAt;
    const durationDays = Math.ceil((u.planExpiresAt.getTime() - activatedAt.getTime()) / 86400000);
    // Yearly plans (~365d) are valid; monthly plans exceeding 31 days or remaining > 31 days are oversized
    const isYearly = durationDays >= 180;
    if (isYearly) continue;

    if (u.planExpiresAt.getTime() > thresholdMs || durationDays > 31) {
      const targetExpiry = new Date(
        Math.min(activatedAt.getTime() + 30 * 86400000, now.getTime() + 30 * 86400000)
      );
      const oldDaysLeft = Math.max(0, Math.ceil((u.planExpiresAt.getTime() - now.getTime()) / 86400000));
      const newDaysLeft = Math.max(0, Math.ceil((targetExpiry.getTime() - now.getTime()) / 86400000));
      affected.push({
        userId: u.id,
        username: u.username,
        plan: u.plan,
        activatedAt,
        oldExpiresAt: u.planExpiresAt,
        newExpiresAt: targetExpiry,
        oldDaysLeft,
        newDaysLeft,
      });
    }
  }

  console.log(`📊 Topilgan muddati 30 kundan oshib ketgan faol PRO/MAX yozuvlar soni: ${affected.length}`);
  for (const row of affected) {
    console.log(
      `  - ${row.username || row.userId} [${row.plan}]: ${row.oldDaysLeft} kun -> ${row.newDaysLeft} kun (activated=${row.activatedAt.toISOString()}, old=${row.oldExpiresAt.toISOString()}, new=${row.newExpiresAt.toISOString()})`
    );
  }

  if (dryRun || affected.length === 0) {
    return { dryRun, foundCount: affected.length, updatedCount: 0, affected };
  }

  let updatedCount = 0;
  for (const row of affected) {
    await prisma.user.update({
      where: { id: row.userId },
      data: { planExpiresAt: row.newExpiresAt },
    });
    await prisma.subscription.updateMany({
      where: { userId: row.userId },
      data: { proExpiresAt: row.newExpiresAt },
    });
    await (prisma as any).tariffHistory?.updateMany({
      where: { userId: row.userId, status: 'ACTIVE' },
      data: { expiresAt: row.newExpiresAt },
    });
    updatedCount++;
  }

  console.log(`✅ Tuzatilgan yozuvlar soni: ${updatedCount}`);
  return { dryRun: false, foundCount: affected.length, updatedCount, affected };
}

const isCli = process.argv[1]?.includes('fixOversizedTariffs');
if (isCli) {
  const apply = process.argv.includes('--apply');
  (async () => {
    const db = await checkDatabaseConnection();
    if (!db.connected) {
      console.error('❌ DATABASE_URL ulanmagan:', db.error);
      process.exit(1);
    }
    await runTariffAuditAndFix(!apply);
    await disconnectDatabase();
    process.exit(0);
  })();
}
