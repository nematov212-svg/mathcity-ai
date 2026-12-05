import { calculateDiscount, calculatePricing } from '../src/billing/pricing.service.js';

describe('billing pricing service', () => {
  it('uses exact integer UZS prices and discounts', () => {
    const cases = [
      ['pro_monthly', 29000, 20300],
      ['pro_yearly', 348000, 243600],
      ['max_monthly', 56000, 39200],
      ['max_yearly', 672000, 470400],
    ] as const;

    for (const [planId, basePrice, discountedPrice] of cases) {
      expect(calculatePricing(undefined, planId, Date.now()).base_price).toBe(basePrice);
      expect(calculateDiscount(basePrice, 30)).toBe(basePrice - discountedPrice);
    }
  });

  it('enforces the 168-hour discount boundary to the second', () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const expiryMs = createdAt.getTime() + 168 * 60 * 60 * 1000;
    const user = {
      id: 'discount-test',
      createdAt: createdAt.toISOString(),
      plan: 'FREE',
      discountEligible: true,
      discountExpiresAt: new Date(expiryMs).toISOString(),
      newUserDiscountUsedAt: null,
      subscription: { status: 'FREE_TRIAL_ACTIVE' },
    } as any;

    expect(calculatePricing(user, 'pro_monthly', expiryMs - 1).discount_available).toBe(true);
    expect(calculatePricing(user, 'pro_monthly', expiryMs).discount_available).toBe(false);
  });

  it('does not make existing paid or premium users eligible', () => {
    const existing = {
      id: 'existing',
      createdAt: new Date().toISOString(),
      plan: 'PRO',
      subscription: { status: 'PRO_ACTIVE' },
    } as any;
    expect(calculatePricing(existing, 'max_monthly').discount_available).toBe(false);
  });
});
