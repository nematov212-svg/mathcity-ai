import { Router, Response } from 'express';
import { optionalAuthMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { calculatePricing, discountStore } from './discountStore.js';
import { getAuthoritativeBillingPrice } from '../../billing/pricing.service.js';

export const offerRouter = Router();

/**
 * GET /api/user/offer (and /api/users/offer)
 * Authoritative single source of truth for "Maxsus taklif • 30% chegirma".
 * Rules:
 * 1. Discount applies strictly for 168 hours from the persisted discount start time.
 * 2. After 168 hours: eligible = false, expiresAt = null, regular prices (Monthly 29 000, Yearly 348 000).
 * 3. If user purchased Pro or already used discount: eligible = false.
 * 4. Calculated purely on server to prevent client clock tampering.
 */
offerRouter.get('/', optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  const nowMs = Date.now();
  const settings = discountStore.getSettings();

  const baseMonthlyPrice = 29000;
  const baseYearlyPrice = 348000;
  const baseMaxMonthlyPrice = 56000;
  const baseMaxYearlyPrice = 672000;
  let discountPercent = settings.enabled ? (settings.discountPercent || 30) : 0;

  const discountedMonthlyPrice = baseMonthlyPrice - Math.floor(baseMonthlyPrice * discountPercent / 100);
  const discountedYearlyPrice = baseYearlyPrice - Math.floor(baseYearlyPrice * discountPercent / 100);

  const discountedMaxMonthlyPrice = baseMaxMonthlyPrice - Math.floor(baseMaxMonthlyPrice * discountPercent / 100);
  const discountedMaxYearlyPrice = baseMaxYearlyPrice - Math.floor(baseMaxYearlyPrice * discountPercent / 100);

  const elig = repository.isNewUserDiscountEligible(user, nowMs);
  let eligible = elig.eligible && settings.enabled;
  let expiresAt = eligible ? elig.expiresAt : null;

  let monthlyPrice = eligible ? discountedMonthlyPrice : baseMonthlyPrice;
  let yearlyPrice = eligible ? discountedYearlyPrice : baseYearlyPrice;

  let maxMonthlyPrice = eligible ? discountedMaxMonthlyPrice : baseMaxMonthlyPrice;
  let maxYearlyPrice = eligible ? discountedMaxYearlyPrice : baseMaxYearlyPrice;
  let actualDiscountPercent = eligible ? discountPercent : 0;
  if (user) {
    const [proMonthly, proYearly, maxMonthly, maxYearly] = await Promise.all([
      getAuthoritativeBillingPrice(user, 'pro_monthly'),
      getAuthoritativeBillingPrice(user, 'pro_yearly'),
      getAuthoritativeBillingPrice(user, 'max_monthly'),
      getAuthoritativeBillingPrice(user, 'max_yearly'),
    ]);
    eligible = proMonthly.discount_available;
    expiresAt = proMonthly.discount_expires_at;
    actualDiscountPercent = proMonthly.discount_percent;
    discountPercent = actualDiscountPercent;
    monthlyPrice = proMonthly.final_amount;
    yearlyPrice = proYearly.final_amount;
    maxMonthlyPrice = maxMonthly.final_amount;
    maxYearlyPrice = maxYearly.final_amount;
  }

  const responsePayload = {
    eligible,
    expiresAt,
    discountPercent: actualDiscountPercent,
    monthlyPrice,
    yearlyPrice,
    baseMonthlyPrice,
    discountedMonthlyPrice,
    baseYearlyPrice,
    discountedYearlyPrice,
    maxMonthlyPrice,
    maxYearlyPrice,
    baseMaxMonthlyPrice,
    baseMaxYearlyPrice,
    discountedMaxMonthlyPrice,
    discountedMaxYearlyPrice,
    pro: {
      monthlyPrice,
      yearlyPrice,
      baseMonthlyPrice,
      baseYearlyPrice,
      discountedMonthlyPrice,
      discountedYearlyPrice,
    },
    max: {
      monthlyPrice: maxMonthlyPrice,
      yearlyPrice: maxYearlyPrice,
      baseMonthlyPrice: baseMaxMonthlyPrice,
      baseYearlyPrice: baseMaxYearlyPrice,
      discountedMonthlyPrice: discountedMaxMonthlyPrice,
      discountedYearlyPrice: discountedMaxYearlyPrice,
    },
    serverNow: new Date(nowMs).toISOString(),
    serverTimestampMs: nowMs,
    reason: elig.reason,
    success: true,
    data: {
      eligible,
      expiresAt,
      discountPercent: actualDiscountPercent,
      monthlyPrice,
      yearlyPrice,
      baseMonthlyPrice,
      discountedMonthlyPrice,
      baseYearlyPrice,
      discountedYearlyPrice,
      maxMonthlyPrice,
      maxYearlyPrice,
      baseMaxMonthlyPrice,
      baseMaxYearlyPrice,
      discountedMaxMonthlyPrice,
      discountedMaxYearlyPrice,
      pro: {
        monthlyPrice,
        yearlyPrice,
        baseMonthlyPrice,
        baseYearlyPrice,
        discountedMonthlyPrice,
        discountedYearlyPrice,
      },
      max: {
        monthlyPrice: maxMonthlyPrice,
        yearlyPrice: maxYearlyPrice,
        baseMonthlyPrice: baseMaxMonthlyPrice,
        baseYearlyPrice: baseMaxYearlyPrice,
        discountedMonthlyPrice: discountedMaxMonthlyPrice,
        discountedYearlyPrice: discountedMaxYearlyPrice,
      },
      serverNow: new Date(nowMs).toISOString(),
      serverTimestampMs: nowMs,
      reason: elig.reason,
      plans: [
        {
          planId: 'monthly',
          tier: 'PRO',
          name: 'Pro 1 oylik',
          basePrice: baseMonthlyPrice,
          finalPrice: monthlyPrice,
          discountPercent: actualDiscountPercent,
          isDiscounted: eligible,
          savings: eligible ? (baseMonthlyPrice - discountedMonthlyPrice) : 0,
          billingCycle: 'month',
        },
        {
          planId: 'yearly',
          tier: 'PRO',
          name: 'Pro 1 yillik',
          basePrice: baseYearlyPrice,
          finalPrice: yearlyPrice,
          discountPercent: actualDiscountPercent,
          isDiscounted: eligible,
          savings: eligible ? (baseYearlyPrice - discountedYearlyPrice) : 0,
          billingCycle: 'year',
        },
        {
          planId: 'max_monthly',
          tier: 'MAX',
          name: 'Max 1 oylik',
          basePrice: baseMaxMonthlyPrice,
          finalPrice: maxMonthlyPrice,
          discountPercent: actualDiscountPercent,
          isDiscounted: eligible,
          savings: eligible ? (baseMaxMonthlyPrice - discountedMaxMonthlyPrice) : 0,
          billingCycle: 'month',
        },
        {
          planId: 'max_yearly',
          tier: 'MAX',
          name: 'Max 1 yillik',
          basePrice: baseMaxYearlyPrice,
          finalPrice: maxYearlyPrice,
          discountPercent: actualDiscountPercent,
          isDiscounted: eligible,
          savings: eligible ? (baseMaxYearlyPrice - discountedMaxYearlyPrice) : 0,
          billingCycle: 'year',
        },
      ],
    },
  };

  return res.json(responsePayload);
});
