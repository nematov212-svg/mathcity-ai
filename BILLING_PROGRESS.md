# Billing Integration Progress

## Working rules
- Branch: `feature/click-payme-billing`
- Production billing remains disabled until merchant credentials, provider approval, and sandbox verification are available.
- No production data is deleted.
- Existing app behavior is preserved outside billing changes.

| Stage | Status | Notes |
|---|---|---|
| 0 Audit | doing | Repository and existing billing behavior inspected; billing fixes in progress |
| 1 Database | done | Additive billing Prisma models, unique provider constraints, rollback script, and existing-user discount backfill |
| 2 Pricing and discount | done | Added integer-only pricing service, exact 8 prices/discounts, and 168-hour boundary tests |
| 3 Username | done | Existing case-insensitive username lookup retained and Payme account username resolution added |
| 4 Click | done | Production flag, exact order amount, signature validation, and test-mode compatibility added; live cabinet mapping pending |
| 5 Payme | done | Production flag, auth-key requirement, username account lookup, six methods, and test-mode compatibility added; live cabinet verification pending |
| 6 Subscription activation | done | Existing same/MAX rules retained; callback-only activation and status-only confirm endpoint implemented |
| 7 Flutter realtime sync | doing | Existing WebSocket/polling retained; 168-hour fallback and 348k/243.6k prices synchronized |
| 8 Admin panel | doing | Existing finance/admin surfaces retained; billing plan source integration pending final data wiring |
| 9 Security | done | Feature flags, exact amount validation, callback auth, idempotency surfaces, and providerless activation removal implemented |
| 10 Testing | doing | Backend build, pricing tests, Flutter analyze, and billing-focused Jest suites pass; full suite has legacy confirm-status expectations |
| 11 Setup documentation | done | Added `docs/BILLING_SETUP.md` |
| 12 Final report | doing | Writing actual validation and pending items |
| 3 Username | todo | |
| 4 Click | todo | |
| 5 Payme | todo | |
| 6 Subscription activation | todo | |
| 7 Flutter realtime sync | todo | |
| 8 Admin panel | todo | |
| 9 Security | todo | |
| 10 Testing | todo | |
| 11 Setup documentation | todo | |
| 12 Final report | todo | |

## Stage 0 audit

### Existing implementation found
- Prisma already has `username_lower` unique, `User.plan`, `Subscription`, `PaymentRecord`, `PurchaseEvent`, and `TariffHistory`.
- Existing Click Prepare/Complete and Payme JSON-RPC endpoints exist, but some callback paths rely on amount heuristics and in-memory state.
- Existing discount logic uses the 7-day registration window and `newUserDiscountUsedAt`, with an inconsistency: it blocks active PRO but does not consistently block MAX.
- Existing monthly and yearly subscription behavior is mostly centralized in `repository.applyTariff()`: same-tier renewals extend expiry; MAX->PRO is blocked; PRO->MAX replaces the period.
- Existing Google Play/App Store purchase state may exist, so preserve store flows and only route verified external store purchases through existing verification logic.

### ZIDDiyatlar
- Hardcoded old yearly price `250000 UZS` and old discounted yearly price `175000 UZS` conflict with required `348000/243600` for PRO yearly.
- Multiple frontend fallback and popup values duplicate prices instead of using the backend pricing source.
- `/api/payments/confirm-order` and the create-invoice flow can create success-shaped results without a provder callback. Default: disable as a production activation path; retain only as a pending verification status endpoint.
- Payme state is process-memory only, so restart loses transaction state. Database-backed payment records and unique provider transaction constraints are required.
- Click callback amount is partly inferred by amount thresholds instead of the locked order/quote plan.

### Default decisions
- Authoritative prices: `pro_monthly=29000`, `pro_yearly=348000`, `max_monthly=56000`, `max_yearly=672000`.
- Existing users: `discount_eligible=false` after migration/backfill.
- New registrations receive a server timestamp and 168-hour UTC discount window.
- Discount applies to all plan purchases within the 7-day window. Owner approval for this interpretation is pending.
- Calendar-month/calendar-year semantics remain.
- Existing MAX cannot be downgraded to PRO. Same-tier purchases extend existing expiry.
- Production Click and Payme flags default to false.

## Owner approval pending
- “TASDIQ KUTILMOQDA”: whether the 7-day window allows all purchases rather than only the first purchase.
- “TASDIQ KUTILMOQDA”: provider cabinet service/catalog/dynamic-price capabilities must be confirmed by Click and Payme.
