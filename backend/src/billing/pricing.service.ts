import type { Prisma } from '@prisma/client';
import type { UserAccount } from '../utils/repository.js';
import { prisma, isDatabaseHealthy } from '../db/client.js';
import { discountStore } from '../modules/pricing/discountStore.js';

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

export interface BillingUserContext {
  id: string;
  createdAt: string | Date;
  plan?: string;
  discountEligible?: boolean;
  discountExpiresAt?: string | Date | null;
  newUserDiscountUsedAt?: string | Date | null;
  subscription: { status: string };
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

export function calculateDiscount(basePrice: number, percent = 30): number {
  if (!Number.isInteger(basePrice) || basePrice < 0) throw new Error('Invalid base price');
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new Error('Invalid discount percent');
  return Math.floor((basePrice * percent) / 100);
}

export function calculatePricing(
  user: UserAccount | undefined,
  planId: string,
  nowMs = Date.now()
): BillingPrice {
  const normalizedPlanId = normalizePlanId(planId);
  const discountSettings = discountStore.getSettings();
  const billingCycle = normalizedPlanId.endsWith('_yearly') ? 'yearly' : 'monthly';
  const basePrice = BASE_PRICES[normalizedPlanId];
  const discountStartedAtMs = user ? new Date(user.createdAt).getTime() : Number.NaN;
  const expiresAtMs = user?.discountExpiresAt
    ? new Date(user.discountExpiresAt).getTime()
    : Number.NaN;
  const eligible = Boolean(
    user &&
    user.discountEligible === true &&
    discountSettings.enabled &&
    discountSettings.applicablePlans.includes(billingCycle) &&
    Number.isFinite(discountStartedAtMs) &&
    nowMs >= discountStartedAtMs &&
    Number.isFinite(expiresAtMs) &&
    nowMs < expiresAtMs &&
    !user.newUserDiscountUsedAt &&
    (!user.plan || user.plan === 'FREE') &&
    user.subscription.status !== 'PRO_ACTIVE'
  );
  const discountPercent = eligible ? 30 : 0;
  const discountAmount = eligible ? calculateDiscount(basePrice, discountPercent) : 0;

  return {
    base_price: basePrice,
    discount_available: eligible,
    discount_percent: discountPercent,
    discount_amount: discountAmount,
    final_amount: basePrice - discountAmount,
    discount_expires_at: eligible ? new Date(expiresAtMs).toISOString() : null,
    currency: 'UZS',
  };
}

export async function getAuthoritativeBillingPrice(
  user: BillingUserContext | UserAccount,
  planId: string,
  now = new Date(),
  transaction?: Prisma.TransactionClient
): Promise<BillingPrice> {
  const normalizedPlanId = normalizePlanId(planId);
  const discountSettings = discountStore.getSettings();
  const billingCycle = normalizedPlanId.endsWith('_yearly') ? 'yearly' : 'monthly';
  const databaseAvailable = Boolean(transaction) || isDatabaseHealthy();
  const database = transaction ?? prisma;
  const plan = databaseAvailable
    ? await database.subscriptionPlan.findUnique({ where: { id: normalizedPlanId } })
    : null;
  if (databaseAvailable && !plan) throw new Error(`Billing plan ${normalizedPlanId} is not configured`);
  const basePrice = plan?.basePriceUzs ?? BASE_PRICES[normalizedPlanId];

  let discountPercent = 0;
  let discountExpiresAt: string | null = null;
  let eligible = false;
  if (databaseAvailable) {
    const discount = await database.userDiscount.findUnique({ where: { userId: user.id } });
    const priorPaidTransaction = await database.paymentTransaction.findFirst({
      where: { userId: user.id, status: { in: ['COMPLETED', 'SUCCESS'] } },
      select: { id: true },
    });
    eligible = Boolean(
      discount?.discountEligible &&
      discountSettings.enabled &&
      discountSettings.applicablePlans.includes(billingCycle) &&
      discount.discountStartedAt <= now &&
      !priorPaidTransaction &&
      discount.discountExpiresAt > now &&
      user.plan === 'FREE' &&
      user.subscription.status !== 'PRO_ACTIVE'
    );
    if (eligible && discount) {
      discountPercent = 30;
      discountExpiresAt = discount.discountExpiresAt.toISOString();
    }
  } else {
    const discountStartedAtMs = new Date(user.createdAt).getTime();
    const expiresAtMs = user.discountExpiresAt
      ? new Date(user.discountExpiresAt).getTime()
      : Number.NaN;
    eligible = Boolean(
      Number.isFinite(discountStartedAtMs) &&
      now.getTime() >= discountStartedAtMs &&
      Number.isFinite(expiresAtMs) &&
      now.getTime() < expiresAtMs &&
      discountSettings.enabled &&
      discountSettings.applicablePlans.includes(billingCycle) &&
      user.discountEligible === true &&
      !user.newUserDiscountUsedAt &&
      (!user.plan || user.plan === 'FREE') &&
      user.subscription.status !== 'PRO_ACTIVE'
    );
    if (eligible) {
      discountPercent = 30;
      discountExpiresAt = new Date(user.discountExpiresAt!).toISOString();
    }
  }

  const discountAmount = eligible ? calculateDiscount(basePrice, discountPercent) : 0;
  return {
    base_price: basePrice,
    discount_available: eligible,
    discount_percent: eligible ? discountPercent : 0,
    discount_amount: discountAmount,
    final_amount: basePrice - discountAmount,
    discount_expires_at: discountExpiresAt,
    currency: 'UZS',
  };
}
