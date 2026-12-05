import type { UserAccount } from '../utils/repository.js';

export type BillingPlanId = 'pro_monthly' | 'pro_yearly' | 'max_monthly' | 'max_yearly';

export interface BillingPrice {
  base_price: number;
  discount_available: boolean;
  discount_percent: number;
  discount_amount: number;
  final_amount: number;
  discount_expires_at: string | null;
  currency: 'UZS';
}

const BASE_PRICES: Record<BillingPlanId, number> = {
  pro_monthly: 29000,
  pro_yearly: 348000,
  max_monthly: 56000,
  max_yearly: 672000,
};

const LEGACY_PLAN_IDS: Record<string, BillingPlanId> = {
  monthly: 'pro_monthly',
  yearly: 'pro_yearly',
  max_monthly: 'max_monthly',
  max_yearly: 'max_yearly',
};

export function normalizePlanId(planId: string): BillingPlanId {
  const normalized = String(planId || '').toLowerCase();
  if (normalized in LEGACY_PLAN_IDS) return LEGACY_PLAN_IDS[normalized];
  if (normalized in BASE_PRICES) return normalized as BillingPlanId;
  throw new Error('Unknown subscription plan');
}

export function calculateDiscount(basePrice: number, percent: number = 30): number {
  if (!Number.isInteger(basePrice) || basePrice < 0) throw new Error('Invalid base price');
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new Error('Invalid discount percent');
  return Math.floor((basePrice * percent) / 100);
}

export function calculatePricing(
  user: UserAccount | undefined,
  planId: string,
  nowMs: number = Date.now()
): BillingPrice {
  const normalizedPlanId = normalizePlanId(planId);
  const basePrice = BASE_PRICES[normalizedPlanId];
  let eligible = false;
  let expiresAt: string | null = null;

  if (user) {
    const usedAt = (user as any).newUserDiscountUsedAt;
    const plan = (user as any).plan;
    const activeSubscription = (user as any).subscription?.status === 'PRO_ACTIVE';
    const createdAtMs = new Date((user as any).createdAt).getTime();
    if (!usedAt && !activeSubscription && (plan === undefined || plan === 'FREE')) {
      if (Number.isFinite(createdAtMs)) {
        const expiryMs = createdAtMs + 7 * 24 * 60 * 60 * 1000;
        expiresAt = new Date(expiryMs).toISOString();
        eligible = nowMs >= createdAtMs && nowMs < expiryMs;
      }
    }
  }

  if (!eligible) expiresAt = null;
  const discountPercent = eligible ? 30 : 0;
  const discountAmount = eligible ? calculateDiscount(basePrice, discountPercent) : 0;

  return {
    base_price: basePrice,
    discount_available: eligible,
    discount_percent: discountPercent,
    discount_amount: discountAmount,
    final_amount: eligible ? basePrice - discountAmount : basePrice,
    discount_expires_at: expiresAt,
    currency: 'UZS',
  };
}
