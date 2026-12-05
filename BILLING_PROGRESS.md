# Billing Integration Progress

Branch: `feature/click-payme-billing`

Production was not accessed. No push or merge was performed.

| Area | Status | Verified state |
|---|---|---|
| Click | Implemented; provider verification pending | Prepare/Complete, four service IDs, case-insensitive username/order lookup, locked prices, timing-safe signatures, callback events, cancellation, and idempotent atomic settlement are present. Click's detailed protocol/catalog settings still require sandbox confirmation. |
| Payme | Implemented; provider verification pending | All six Merchant API methods, per-request Basic auth, quote and quote-less username catalog flows, tiyin amount validation, 12-hour timeout, and idempotent atomic Perform are present. Custom account fields still require Payme confirmation. |
| Persistence | Implemented | Quotes, transactions, and events use PostgreSQL. Provider transaction IDs are unique per provider. Settlement and subscription-history updates are atomic. |
| Pricing/discount | Implemented | Four current prices use `PricingService`; `user_discounts` is authoritative, legacy users remain ineligible, and eligibility lasts 168 server-time hours. |
| Username lookup | Implemented | Case-insensitive lookups are rate-limited, avoid PII, and use the exact required not-found message. |
| Flutter | Implemented; analyzer/widget checks previously passed | Username copy, four-plan pricing, checkout/status refresh, app-resume sync, and subscription update handling are present. |
| Admin finance | Implemented | Existing finance features remain. The page now calls `/api/admin/finance/billing` for period revenue, active PRO/MAX counts, Click/Payme and discounted/regular breakdowns, discount eligibility counts, searchable/filterable transaction details, and pagination. It does not estimate provider commission. |
| Expiry jobs | Implemented; PostgreSQL execution requires opt-in DB test | A periodic job expires subscriptions and stale Click/Payme transactions. Each update uses DB row locks and a transaction; repeated/concurrent runs are idempotent. Payme uses its 12-hour timeout. External provider-status reconciliation is not implemented. |
| Migration history | Repository issue confirmed; production origin unknown | A clean deploy fails because tracked earlier migrations do not create legacy `payments`/`announcements` tables that later migrations expect. This does not prove whether production used `db push` or has an incomplete migration history; production was not inspected. |
| Tests/build | Passed; PostgreSQL integration skipped | `npm test`: 47 suites passed, 1 skipped; 1,275 tests passed, 5 skipped. Root `npm run build`, `flutter analyze --no-pub`, and the admin inline-JavaScript syntax check passed. The opt-in PostgreSQL suite was skipped without `BILLING_TEST_DATABASE_URL`; exact details are in `BILLING_REPORT.md`. |
| Production readiness | Not ready | Click and Payme sandbox verification, Payme account-field approval, and a production migration path validated on a restored clone remain operator/provider tasks. |

Detailed evidence, exact test output, limitations, and safe rollout steps: [BILLING_REPORT.md](./BILLING_REPORT.md).
