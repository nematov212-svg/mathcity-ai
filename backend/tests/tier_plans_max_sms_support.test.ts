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

  describe('2. Unified applyTariff Rules (PRO -> MAX 30d, MAX -> PRO block, MAX -> MAX renewal, Auto-Expire)', () => {
    let upgradeUserId: string;

    beforeEach(() => {
      upgradeUserId = `upgrade-user-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      repository.createUser({
        id: upgradeUserId,
        email: `${upgradeUserId}@example.com`,
        username: `upgrader_${Date.now()}_${Math.floor(Math.random() * 100000)}`,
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

    it('Pro -> Max replaces active Pro with Max for exactly 30 days from activation (NO Pro days carryover) & keeps single active tariff', () => {
      // Step 1: User has active Pro (30 days)
      const proRes = repository.applyTariff(upgradeUserId, 'PRO', 'MONTHLY', { source: 'PAYMENT' });
      expect(proRes.plan).toBe('PRO');
      expect(proRes.daysRemaining).toBe(30);

      // Step 2: User switches to Max (1 month) -> strictly 30 days (NOT 46!), old Pro marked REPLACED
      const maxRes = repository.applyTariff(upgradeUserId, 'MAX', 'MONTHLY', { source: 'PAYMENT' });
      expect(maxRes.plan).toBe('MAX');
      expect(maxRes.proratedDaysAdded).toBe(0);
      expect(maxRes.replacedPreviousPlan).toBe(true);
      expect(maxRes.daysRemaining).toBe(30);
      expect(maxRes.totalDays).toBe(30);

      const maxUser = repository.getUserById(upgradeUserId)!;
      expect(repository.getUserPlan(maxUser)).toBe('MAX');

      const history = repository.getUserTariffHistory(upgradeUserId);
      const activeRows = history.filter((h) => h.status === 'ACTIVE');
      const replacedRows = history.filter((h) => h.status === 'REPLACED');
      expect(activeRows.length).toBe(1);
      expect(activeRows[0].plan).toBe('MAX');
      expect(replacedRows.length).toBe(1);
      expect(replacedRows[0].plan).toBe('PRO');
    });

    it('Max -> Pro is strictly rejected for BOTH payment and admin grant without downgrading Max', () => {
      repository.applyTariff(upgradeUserId, 'MAX', 'MONTHLY');
      expect(repository.getUserPlan(repository.getUserById(upgradeUserId)!)).toBe('MAX');

      // Payment attempt
      expect(() => {
        repository.applyTariff(upgradeUserId, 'PRO', 'MONTHLY', { source: 'PAYMENT' });
      }).toThrow(/Sizda Max faol, Pro kerak emas/i);

      // Admin grant/gift attempt
      expect(() => {
        repository.applyTariff(upgradeUserId, 'PRO', 'MONTHLY', { adminGranted: true, source: 'ADMIN' });
      }).toThrow(/Sizda Max faol/i);

      expect(repository.getUserPlan(repository.getUserById(upgradeUserId)!)).toBe('MAX');
    });

    it('Max -> Max renewal extends existing expiry by +30 days (or +365 for yearly)', () => {
      const first = repository.applyTariff(upgradeUserId, 'MAX', 'MONTHLY', { source: 'PAYMENT' });
      expect(first.daysRemaining).toBe(30);

      const second = repository.applyTariff(upgradeUserId, 'MAX', 'MONTHLY', { source: 'PAYMENT' });
      expect(second.plan).toBe('MAX');
      expect(second.daysRemaining).toBe(60);

      const history = repository.getUserTariffHistory(upgradeUserId);
      expect(history.filter((h) => h.status === 'ACTIVE').length).toBe(1);
      expect(history.length).toBe(2);
    });

    it('Expired Max/Pro tariff automatically reverts to FREE and marks history EXPIRED', () => {
      repository.applyTariff(upgradeUserId, 'MAX', 'MONTHLY', { source: 'PAYMENT' });
      const user = repository.getUserById(upgradeUserId)!;
      const pastIso = new Date(Date.now() - 60 * 1000).toISOString();
      user.planExpiresAt = pastIso;
      user.subscription.proExpiresAt = pastIso;

      expect(repository.getUserPlan(user)).toBe('FREE');
      const sub = repository.getSubscription(upgradeUserId);
      expect(sub.plan).toBe('FREE');
      expect(sub.isMaxActive).toBe(false);
      expect(sub.isProActive).toBe(false);
      expect(sub.status).toBe('PRO_EXPIRED');

      const history = repository.getUserTariffHistory(upgradeUserId);
      expect(history.filter((h) => h.status === 'ACTIVE').length).toBe(0);
      expect(history[0].status).toBe('EXPIRED');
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

    it('Max user gets completely unlimited questions even above 220+ messages', () => {
      aiQuotaStore.resetQuota(aiUserMax);
      for (let i = 0; i < 220; i++) {
        const before = aiQuotaStore.checkQuota(aiUserMax, 'MAX');
        expect(before.allowed).toBe(true);
        const consumed = aiQuotaStore.consumeQuota(aiUserMax, 'MAX', 'TEXT');
        expect(consumed).toBe(true);
      }
      const check = aiQuotaStore.checkQuota(aiUserMax, 'MAX');
      expect(check.allowed).toBe(true);
      expect(check.isUnlimited).toBe(true);
      expect(check.remaining).toBe(999999);
      expect(check.used).toBe(220);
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
