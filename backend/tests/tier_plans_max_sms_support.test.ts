import { repository } from '../src/utils/repository.js';
import { aiQuotaStore } from '../src/modules/ai_teacher/aiQuotaStore.js';
import { isTashkentQuietHours } from '../src/modules/reminders/smsScheduler.js';

describe('MathCity AI — MAX Plan, Proration, AI Quotas & SMS Reminders', () => {
  const testUserId = `test-user-plans-${Date.now()}`;

  beforeAll(() => {
    // Create mock student user in repository
    repository.createUser({
      id: testUserId,
      email: `${testUserId}@example.com`,
      username: `student_${Date.now()}`,
      displayName: 'Temur Aliyev',
      role: 'STUDENT',
      plan: 'FREE',
      planExpiresAt: undefined,
      lastActiveAt: new Date().toISOString(),
      phone: '+998901234567',
      reminderSmsEnabled: true,
      reminderSmsTime: '19:00',
      createdAt: new Date().toISOString(),
      coinBalance: 100,
      totalXP: 500,
      level: 1,
      grade: 4,
      subscription: {
        status: 'FREE_TRIAL_ACTIVE',
        trialDaysRemaining: 30,
        isProActive: false,
        isMaxActive: false,
        plan: 'FREE',
        planName: 'MathCity Free Trial',
        priceMonthlyUzs: 29000,
      },
    } as any);
  });

  describe('1. Plan multipliers & Content access', () => {
    it('Free plan has 1x multiplier and isUserPro is false', () => {
      const user = repository.getUserById(testUserId)!;
      expect(repository.getUserPlan(user)).toBe('FREE');
      expect(repository.getCoinMultiplier(user)).toBe(1);
      expect(repository.isUserPro(user)).toBe(false);
      expect(repository.isUserMax(user)).toBe(false);
    });

    it('Pro plan has 2x multiplier and isUserPro is true', () => {
      repository.upgradeUserPlan(testUserId, 'PRO', 'MONTHLY');
      const updated = repository.getUserById(testUserId)!;
      expect(repository.getUserPlan(updated)).toBe('PRO');
      expect(repository.getCoinMultiplier(updated)).toBe(2);
      expect(repository.isUserPro(updated)).toBe(true);
      expect(repository.isUserMax(updated)).toBe(false);
    });

    it('Max plan has 5x multiplier and both isUserPro and isUserMax are true', () => {
      repository.upgradeUserPlan(testUserId, 'MAX', 'MONTHLY');
      const updated = repository.getUserById(testUserId)!;
      expect(repository.getUserPlan(updated)).toBe('MAX');
      expect(repository.getCoinMultiplier(updated)).toBe(5);
      expect(repository.isUserPro(updated)).toBe(true);
      expect(repository.isUserMax(updated)).toBe(true);
    });
  });

  describe('2. Upgrade from PRO to MAX Proration & Downgrade Prevention', () => {
    const upgradeUserId = `upgrade-user-${Date.now()}`;

    beforeEach(() => {
      repository.createUser({
        id: upgradeUserId,
        email: `${upgradeUserId}@example.com`,
        username: `upgrader_${Date.now()}`,
        displayName: 'Aziza Rahimova',
        role: 'STUDENT',
        plan: 'FREE',
        createdAt: new Date().toISOString(),
        subscription: {
          status: 'FREE_TRIAL_ACTIVE',
          trialDaysRemaining: 30,
          isProActive: false,
          isMaxActive: false,
          plan: 'FREE',
          planName: 'MathCity Free Trial',
          priceMonthlyUzs: 29000,
        },
      } as any);
    });

    it('Calculates monetary proration when transitioning PRO -> MAX', () => {
      // Step 1: User has 28 remaining Pro days
      repository.upgradeUserPlan(upgradeUserId, 'PRO', 'MONTHLY', { customDays: 28 });
      const proUser = repository.getUserById(upgradeUserId)!;
      expect(repository.getUserPlan(proUser)).toBe('PRO');

      // Step 2: User buys 1 month (30 days) of MAX
      // Prorated days added: Math.round(28 * 29000 / 56000) = Math.round(14.5) = 15 days
      // Total Max days = 30 + 15 = 45 days
      const result = repository.upgradeUserPlan(upgradeUserId, 'MAX', 'MONTHLY', { customDays: 30 });
      expect(result.plan).toBe('MAX');
      expect(result.proratedDaysAdded).toBe(15);

      const maxUser = repository.getUserById(upgradeUserId)!;
      expect(repository.getUserPlan(maxUser)).toBe('MAX');
      expect(result.daysRemaining).toBeGreaterThanOrEqual(44);
      expect(result.daysRemaining).toBeLessThanOrEqual(46);
    });

    it('Blocks MAX user from downgrading to PRO', () => {
      repository.upgradeUserPlan(upgradeUserId, 'MAX', 'MONTHLY');
      const maxUser = repository.getUserById(upgradeUserId)!;
      expect(repository.getUserPlan(maxUser)).toBe('MAX');

      expect(() => {
        repository.upgradeUserPlan(upgradeUserId, 'PRO', 'MONTHLY');
      }).toThrow(/Sizda Max faol, Pro kerak emas/i);
    });
  });

  describe('3. AI Ustoz Quotas & Tashkent Boundary (Free: 5, Pro: 50, Max: Unlimited)', () => {
    const aiUserFree = `ai-user-free-${Date.now()}`;
    const aiUserPro = `ai-user-pro-${Date.now()}`;
    const aiUserMax = `ai-user-max-${Date.now()}`;

    it('Free user gets 5 questions and blocks on 6th', () => {
      aiQuotaStore.resetQuota(aiUserFree);
      for (let i = 0; i < 5; i++) {
        const check = aiQuotaStore.checkQuota(aiUserFree, 'FREE');
        expect(check.allowed).toBe(true);
        expect(check.remaining).toBe(5 - i);
        aiQuotaStore.consumeQuota(aiUserFree, 'FREE', 'TEXT');
      }

      const blockedCheck = aiQuotaStore.checkQuota(aiUserFree, 'FREE');
      expect(blockedCheck.allowed).toBe(false);
      expect(blockedCheck.remaining).toBe(0);
    });

    it('Pro user gets 50 questions and blocks on 51st with upgrade notice', () => {
      aiQuotaStore.resetQuota(aiUserPro);
      for (let i = 0; i < 50; i++) {
        const check = aiQuotaStore.checkQuota(aiUserPro, 'PRO');
        expect(check.allowed).toBe(true);
        aiQuotaStore.consumeQuota(aiUserPro, 'PRO', 'TEXT');
      }

      const blockedCheck = aiQuotaStore.checkQuota(aiUserPro, 'PRO');
      expect(blockedCheck.allowed).toBe(false);
      expect(blockedCheck.remaining).toBe(0);
      expect(blockedCheck.limit).toBe(50);
    });

    it('Max user gets completely unlimited questions', () => {
      aiQuotaStore.resetQuota(aiUserMax);
      for (let i = 0; i < 120; i++) {
        aiQuotaStore.consumeQuota(aiUserMax, 'MAX', 'TEXT');
      }
      const check = aiQuotaStore.checkQuota(aiUserMax, 'MAX');
      expect(check.allowed).toBe(true);
      expect(check.isUnlimited).toBe(true);
      expect(check.remaining).toBe(999999);
      expect(check.limit).toBeGreaterThanOrEqual(500);
    });
  });

  describe('4. SMS Reminders (Quiet Hours & 5-Hour Inactivity)', () => {
    it('isTashkentQuietHours correctly identifies quiet hours (23:00 - 08:00 UTC+5)', () => {
      // 03:00 Tashkent time = 22:00 UTC previous day -> Quiet hour!
      const nightTime = new Date('2026-11-29T22:00:00.000Z').getTime(); // 03:00 Tashkent
      expect(isTashkentQuietHours(nightTime)).toBe(true);

      // 07:30 Tashkent time = 02:30 UTC -> Quiet hour!
      const earlyMorning = new Date('2026-11-29T02:30:00.000Z').getTime(); // 07:30 Tashkent
      expect(isTashkentQuietHours(earlyMorning)).toBe(true);

      // 14:00 Tashkent time = 09:00 UTC -> Daytime, NOT quiet hour!
      const dayTime = new Date('2026-11-29T09:00:00.000Z').getTime(); // 14:00 Tashkent
      expect(isTashkentQuietHours(dayTime)).toBe(false);

      // 20:00 Tashkent time = 15:00 UTC -> Evening, NOT quiet hour!
      const eveningTime = new Date('2026-11-29T15:00:00.000Z').getTime(); // 20:00 Tashkent
      expect(isTashkentQuietHours(eveningTime)).toBe(false);

      // 23:30 Tashkent time = 18:30 UTC -> Quiet hour!
      const lateNight = new Date('2026-11-29T18:30:00.000Z').getTime(); // 23:30 Tashkent
      expect(isTashkentQuietHours(lateNight)).toBe(true);
    });
  });
});
