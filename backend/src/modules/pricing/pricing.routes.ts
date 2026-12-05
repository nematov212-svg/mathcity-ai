import { Router, Response } from 'express';
import { optionalAuthMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { calculatePricing, discountStore } from './discountStore.js';
import { getAuthoritativeBillingPrice } from '../../billing/pricing.service.js';

export const pricingRouter = Router();

/**
 * GET /api/pricing
 * Authoritative server-side pricing single source of truth:
 * - basePrice & finalPrice for monthly and yearly plans
 * - Dynamic discount eligibility (persisted 168-hour window, first-time buyer, non-Pro)
 * - discountEndsAt and serverNow timestamps for offset synchronization
 */
pricingRouter.get('/', optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  const pricingData = calculatePricing(user);
  if (user) {
    const discountSettings = discountStore.getSettings();
    const [monthly, yearly, maxMonthly, maxYearly] = await Promise.all([
      getAuthoritativeBillingPrice(user, 'pro_monthly'),
      getAuthoritativeBillingPrice(user, 'pro_yearly'),
      getAuthoritativeBillingPrice(user, 'max_monthly'),
      getAuthoritativeBillingPrice(user, 'max_yearly'),
    ]);
    const configuredPrices = [
      { price: monthly, planId: 'monthly', tier: 'PRO', name: 'Pro 1 Oylik', period: 'month' },
      { price: yearly, planId: 'yearly', tier: 'PRO', name: 'Pro 1 Yillik', period: 'year' },
      { price: maxMonthly, planId: 'max_monthly', tier: 'MAX', name: 'Max 1 Oylik', period: 'month' },
      { price: maxYearly, planId: 'max_yearly', tier: 'MAX', name: 'Max 1 Yillik', period: 'year' },
    ];
    const authoritative = {
      monthly: configuredPrices[0],
      yearly: configuredPrices[1],
      max_monthly: configuredPrices[2],
      max_yearly: configuredPrices[3],
    };
    const prices = Object.values(authoritative).map(({ price, ...plan }) => {
      const applicablePeriod = plan.period === 'month' ? 'monthly' : 'yearly';
      const discountApplies = discountSettings.enabled &&
        discountSettings.applicablePlans.includes(applicablePeriod) &&
        price.discount_available;
      return {
        ...plan,
        ...price,
        discount_available: discountApplies,
        discount_percent: discountApplies ? price.discount_percent : 0,
        discount_amount: discountApplies ? price.discount_amount : 0,
        final_amount: discountApplies ? price.final_amount : price.base_price,
        discount_expires_at: discountApplies ? price.discount_expires_at : null,
      };
    });
    const first = prices.find((price) => price.planId === 'monthly')!;
    pricingData.plans = prices.map((price) => ({
      planId: price.planId,
      tier: price.tier,
      name: price.name,
      period: price.period,
      basePrice: price.base_price,
      finalPrice: price.final_amount,
      discountPercent: price.discount_percent,
      isDiscounted: price.discount_available,
      formattedBasePrice: `${price.base_price.toLocaleString('uz-UZ')} so‘m`,
      formattedFinalPrice: `${price.final_amount.toLocaleString('uz-UZ')} so‘m`,
    }));
    pricingData.hasDiscount = first.discount_available;
    pricingData.discountPercent = first.discount_percent;
    pricingData.discountEndsAt = first.discount_expires_at;
    pricingData.eligibility.eligible = first.discount_available;
    pricingData.eligibility.reason = first.discount_available
      ? 'Yangi foydalanuvchi uchun 30% chegirma'
      : pricingData.eligibility.reason;
    pricingData.pro.monthlyPrice = prices.find((price) => price.planId === 'monthly')!.final_amount;
    pricingData.pro.yearlyPrice = prices.find((price) => price.planId === 'yearly')!.final_amount;
    pricingData.max.monthlyPrice = prices.find((price) => price.planId === 'max_monthly')!.final_amount;
    pricingData.max.yearlyPrice = prices.find((price) => price.planId === 'max_yearly')!.final_amount;
  }

  return res.json({
    success: true,
    data: pricingData,
  });
});
