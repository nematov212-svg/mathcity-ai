import type { UserAccount } from '../../utils/repository.js';

export interface DiscountSettings {
  enabled: boolean;
  discountPercent: number; // default: 30
  durationDays: number; // fixed 168-hour discount window
  applicablePlans: ('monthly' | 'yearly')[]; // default: ['monthly']
  updatedAt: string;
  updatedBy: string;
}

class DiscountStore {
  private settings: DiscountSettings = {
    enabled: true,
    discountPercent: 30,
    durationDays: 7,
    applicablePlans: ['monthly', 'yearly'],
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  };

  getSettings(): DiscountSettings {
    return { ...this.settings };
  }

  updateSettings(data: Partial<DiscountSettings>, adminUsername: string = 'admin'): DiscountSettings {
    if (typeof data.enabled === 'boolean') {
      this.settings.enabled = data.enabled;
    }
    if (Array.isArray(data.applicablePlans)) {
      const valid = data.applicablePlans.filter((p): p is 'monthly' | 'yearly' => p === 'monthly' || p === 'yearly');
      if (valid.length > 0) {
        this.settings.applicablePlans = valid;
      }
    }
    this.settings.updatedAt = new Date().toISOString();
    this.settings.updatedBy = adminUsername;
    return this.getSettings();
  }
}

export const discountStore = new DiscountStore();

export function calculatePricing(user?: UserAccount, nowMs: number = Date.now()) {
  const settings = discountStore.getSettings();
  const serverNow = new Date(nowMs).toISOString();

  let isEligible = false;
  let reason = '';
  let discountEndsAt: string | null = null;
  let secondsRemaining = 0;
  let daysRemaining = 0;

  if (!settings.enabled) {
    isEligible = false;
    reason = 'Chegirma tizimi vaqtincha o‘chirilgan.';
  } else if (!user) {
    reason = 'Chegirma ro‘yxatdan o‘tgan yangi foydalanuvchi uchun amal qiladi.';
  } else {
    const isPro = user.subscription && user.subscription.status === 'PRO_ACTIVE';
    if (isPro) {
      isEligible = false;
      reason = 'Siz allaqachon PRO obunasiga egasiz.';
    } else {
      const expiryMs = user.discountExpiresAt
        ? new Date(user.discountExpiresAt).getTime()
        : Number.NaN;
      if (user.newUserDiscountUsedAt) {
        isEligible = false;
        reason = 'Chegirma faqat bir marta amal qiladi.';
      } else if (
        user.discountEligible !== true ||
        user.plan && user.plan !== 'FREE' ||
        !Number.isFinite(expiryMs)
      ) {
        isEligible = false;
        reason = 'Chegirma ushbu foydalanuvchi uchun faol emas.';
      } else if (nowMs < new Date(user.createdAt).getTime()) {
        isEligible = false;
        reason = 'Chegirma muddati hali boshlanmagan.';
      } else if (nowMs >= expiryMs) {
        isEligible = false;
        reason = 'Chegirma muddati tugagan (168 soat o‘tgan).';
      } else {
        isEligible = true;
        reason = `Yangi foydalanuvchi uchun ${settings.discountPercent}% chegirma`;
        discountEndsAt = user.discountExpiresAt!;
        secondsRemaining = Math.max(0, Math.floor((expiryMs - nowMs) / 1000));
        daysRemaining = Math.ceil(secondsRemaining / 86400);
      }
    }
  }

  const basePrices = {
    monthly: 29000,
    yearly: 348000,
    proMonthly: 29000,
    proYearly: 348000,
    maxMonthly: 56000,
    maxYearly: 672000,
  };

  const isMonthlyDiscounted = isEligible && settings.applicablePlans.includes('monthly');
  const isYearlyDiscounted = isEligible && settings.applicablePlans.includes('yearly');

  const monthlyFinalPrice = isMonthlyDiscounted
    ? basePrices.monthly - Math.floor(basePrices.monthly * settings.discountPercent / 100)
    : basePrices.monthly;

  const yearlyFinalPrice = isYearlyDiscounted
    ? basePrices.yearly - Math.floor(basePrices.yearly * settings.discountPercent / 100)
    : basePrices.yearly;

  const maxMonthlyFinalPrice = isMonthlyDiscounted
    ? basePrices.maxMonthly - Math.floor(basePrices.maxMonthly * settings.discountPercent / 100)
    : basePrices.maxMonthly; // 56 000

  const maxYearlyFinalPrice = isYearlyDiscounted
    ? basePrices.maxYearly - Math.floor(basePrices.maxYearly * settings.discountPercent / 100)
    : basePrices.maxYearly; // 672 000

  return {
    plans: [
      {
        planId: 'monthly',
        tier: 'PRO',
        name: 'Pro 1 Oylik',
        period: 'month',
        basePrice: basePrices.monthly,
        finalPrice: monthlyFinalPrice,
        discountPercent: isMonthlyDiscounted ? settings.discountPercent : 0,
        isDiscounted: isMonthlyDiscounted,
        formattedBasePrice: `${basePrices.monthly.toLocaleString('uz-UZ')} so‘m`,
        formattedFinalPrice: `${monthlyFinalPrice.toLocaleString('uz-UZ')} so‘m`,
      },
      {
        planId: 'yearly',
        tier: 'PRO',
        name: 'Pro 1 Yillik',
        period: 'year',
        basePrice: basePrices.yearly,
        finalPrice: yearlyFinalPrice,
        discountPercent: isYearlyDiscounted ? settings.discountPercent : 0,
        isDiscounted: isYearlyDiscounted,
        formattedBasePrice: `${basePrices.yearly.toLocaleString('uz-UZ')} so‘m`,
        formattedFinalPrice: `${yearlyFinalPrice.toLocaleString('uz-UZ')} so‘m`,
      },
      {
        planId: 'max_monthly',
        tier: 'MAX',
        name: 'Max 1 Oylik',
        period: 'month',
        basePrice: basePrices.maxMonthly,
        finalPrice: maxMonthlyFinalPrice,
        discountPercent: isMonthlyDiscounted ? settings.discountPercent : 0,
        isDiscounted: isMonthlyDiscounted,
        formattedBasePrice: `${basePrices.maxMonthly.toLocaleString('uz-UZ')} so‘m`,
        formattedFinalPrice: `${maxMonthlyFinalPrice.toLocaleString('uz-UZ')} so‘m`,
      },
      {
        planId: 'max_yearly',
        tier: 'MAX',
        name: 'Max 1 Yillik',
        period: 'year',
        basePrice: basePrices.maxYearly,
        finalPrice: maxYearlyFinalPrice,
        discountPercent: isYearlyDiscounted ? settings.discountPercent : 0,
        isDiscounted: isYearlyDiscounted,
        formattedBasePrice: `${basePrices.maxYearly.toLocaleString('uz-UZ')} so‘m`,
        formattedFinalPrice: `${maxYearlyFinalPrice.toLocaleString('uz-UZ')} so‘m`,
      },
    ],
    pro: {
      monthlyPrice: monthlyFinalPrice,
      yearlyPrice: yearlyFinalPrice,
      baseMonthlyPrice: basePrices.proMonthly,
      baseYearlyPrice: basePrices.proYearly,
      discountedMonthlyPrice: basePrices.proMonthly - Math.floor(basePrices.proMonthly * settings.discountPercent / 100),
      discountedYearlyPrice: basePrices.proYearly - Math.floor(basePrices.proYearly * settings.discountPercent / 100),
    },
    max: {
      monthlyPrice: maxMonthlyFinalPrice,
      yearlyPrice: maxYearlyFinalPrice,
      baseMonthlyPrice: basePrices.maxMonthly,
      baseYearlyPrice: basePrices.maxYearly,
      discountedMonthlyPrice: basePrices.maxMonthly - Math.floor(basePrices.maxMonthly * settings.discountPercent / 100),
      discountedYearlyPrice: basePrices.maxYearly - Math.floor(basePrices.maxYearly * settings.discountPercent / 100),
    },
    hasDiscount: isEligible,
    discountPercent: isEligible ? settings.discountPercent : 0,
    discountEndsAt,
    serverNow,
    serverTimestampMs: nowMs,
    eligibility: {
      eligible: isEligible,
      reason,
      daysRemaining,
      secondsRemaining,
    },
  };
}
