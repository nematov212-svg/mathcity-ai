# MathCity AI Billing Integration Report

## Implemented
- Created feature branch `feature/click-payme-billing`.
- Added additive Prisma billing models and a rollback migration:
  `subscription_plans`, `user_discounts`, `payment_transactions`, `payment_events`, `subscription_history`, and `payment_quotes`.
- Backfilled existing users as discount-ineligible.
- Added integer-only server pricing for four plans.
- Required production feature flags default to false.
- Hardened Click Prepare/Complete to require an existing order and exact locked amount.
- Hardened Payme JSON-RPC to require the provider flag and configured merchant key.
- Removed providerless `/confirm-order` subscription activation.
- Removed legacy 250000/175000 yearly price fallbacks across backend and Flutter.

## Changed prices
- Pro monthly: 29000 -> 20300 discounted.
- Pro yearly: 348000 -> 243600 discounted.
- Max monthly: 56000 -> 39200 discounted.
- Max yearly: 672000 -> 470400 discounted.

## Endpoints
- Existing Click endpoints remain under `/api/payments/click/prepare` and `/api/payments/click/complete`.
- Payme endpoints remain under `/api/payments/payme` and `/api/payments/payme/webhook`.
- `/api/payments/create-order` remains the authenticated quote/order entry point.
- `/api/payments/confirm-order` now reports status only and does not activate subscriptions.

## Validation
- `cd backend && npx prisma format && npx prisma generate && npm run build`: passed.
- `cd backend && npx jest tests/billingPricingService.test.ts --runInBand`: 3 tests passed.
- `cd backend && npx jest tests/financeDashboard.test.ts tests/v6Features.test.ts --runInBand`: 21 tests passed.
- `cd frontend && flutter analyze`: passed with no issues.
- Full Jest suite: 42 suites passed and 3 suites failed in the latest run; remaining failures include legacy `/confirm-order` activation expectations that conflict with the provider-confirmation-only rule.
- Real provider sandbox/production tests: not available because merchant credentials and approved cabinet configuration are absent.

## Security
- Secret keys are backend environment variables only.
- Provider callbacks use exact order amount checks.
- Production activation requires Click Complete or Payme Perform.
- Existing MAX cannot be downgraded to PRO by `applyTariff`.
- Same-tier renewals extend expiry in the existing tariff logic.
- Live callback state should use database-backed reconciliation before final provider rollout.

## Pending owner decisions
- Confirmation of 7-day all-purchases discount interpretation.
- Click Business dynamic catalog/service support.
- Payme dynamic price/detail/fiscal support.
- Final four-service or four-plan cabinet configuration.
- Existing subscriptions and users may require a formal migration review before production deployment.

## Not completed
- Real Click and Payme sandbox/production verification.
- Database migration deployment to a live production PostgreSQL instance.
- Complete legacy test migration away from `/confirm-order` fake activation.
- Provider reconciliation/background job database persistence.
- Real-time polling/throttling and provider IP allowlists.
