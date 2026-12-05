import { Router, Response } from 'express';
import { optionalAuthMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { calculatePricing, discountStore } from './discountStore.js';

export const offerRouter = Router();

/**
 * GET /api/user/offer (and /api/users/offer)
 * Authoritative single source of truth for "Maxsus taklif • 30% chegirma".
 * Rules:
 * 1. Discount applies strictly to new users within 7 days of registration (user.createdAt).
 * 2. After 7 days: eligible = false, expiresAt = null, regular prices (Monthly 29 000, Yearly 348 000).
 * 3. If user purchased Pro or already used discount: eligible = false.
 * 4. Calculated purely on server to prevent client clock tampering.
 */
offerRouter.get('/', optionalAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  const nowMs = Date.now();
  const settings = discountStore.getSettings();

  const baseMonthlyPrice = 29000;
  const baseYearlyPrice = 348000;
  const baseMaxMonthlyPrice = 56000;
  const baseMaxYearlyPrice = 672000;
  const discountPercent = settings.enabled ? (settings.discountPercent || 30) : 0;

  const discountedMonthlyPrice = baseMonthlyPrice - Math.floor(baseMonthlyPrice * discountPercent / 100);
  const discountedYearlyPrice = baseYearlyPrice - Math.floor(baseYearlyPrice * discountPercent / 100);

  const discountedMaxMonthlyPrice = baseMaxMonthlyPrice - Math.floor(baseMaxMonthlyPrice * discountPercent / 100);
  const discountedMaxYearlyPrice = baseMaxYearlyPrice - Math.floor(baseMaxYearlyPrice * discountPercent / 100);

  const elig = repository.isNewUserDiscountEligible(user, nowMs);
  const eligible = elig.eligible && settings.enabled;
  const expiresAt = eligible ? elig.expiresAt : null;

  const monthlyPrice = eligible ? discountedMonthlyPrice : baseMonthlyPrice;
  const yearlyPrice = eligible ? discountedYearlyPrice : baseYearlyPrice;

  const maxMonthlyPrice = eligible ? discountedMaxMonthlyPrice : baseMaxMonthlyPrice;
  const maxYearlyPrice = eligible ? discountedMaxYearlyPrice : baseMaxYearlyPrice;

  const responsePayload = {
    eligible,
    expiresAt,
    discountPercent: eligible ? discountPercent : 0,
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
      discountPercent: eligible ? discountPercent : 0,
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
          discountPercent: eligible ? discountPercent : 0,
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
          discountPercent: eligible ? discountPercent : 0,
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
          discountPercent: eligible ? discountPercent : 0,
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
          discountPercent: eligible ? discountPercent : 0,
          isDiscounted: eligible,
          savings: eligible ? (baseMaxYearlyPrice - discountedMaxYearlyPrice) : 0,
          billingCycle: 'year',
        },
      ],
    },
  };

  return res.json(responsePayload);
});
