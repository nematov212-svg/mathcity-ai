# Billing Integration Progress

Branch: `feature/click-payme-billing`

Production was not accessed. No push or merge was performed.

| Area | Status | Verified state |
|---|---|---|
| Branch audit | Complete | Reviewed the full change set against `main`. No unrelated coin, reward, or game-limit substitutions remain. |
| Click | Implemented; provider verification pending | Prepare/Complete routes, timing-safe signature comparison, four service IDs, username/order resolution, locked quotes, callback event recording, and atomic settlement are implemented. Exact Shop API details could not be verified from Click's docs pages. |
| Payme | Implemented; provider verification pending | Six Merchant API methods, Basic auth on requests, JSON-RPC validation, persistent quote/transaction handling, 12-hour timeout, and atomic/idempotent Perform are implemented. Account-field configuration still needs Payme confirmation. |
| Persistence | Implemented and locally tested | PostgreSQL quote/transaction/event tables, unique provider transaction key, and single-transaction settlement are present. Two DB integration tests passed on isolated local PostgreSQL. |
| Pricing/discount | Implemented | Four plan prices use integer UZS values; `user_discounts` is authoritative when DB is healthy, existing users are ineligible, and eligibility expires after 168 server-time hours. |
| Username lookup | Implemented | Case-insensitive username-only lookup is rate-limited and returns the required exact not-found text without account PII. |
| Flutter | Implemented; widget/analyzer checks passed | Username copy, four-plan pricing display, checkout/status refresh, resume sync, and subscription update handling are present. Yearly fallbacks now show 348,000 / 243,600 UZS. |
| Admin finance | Partial | The existing finance UI remains; `/api/admin/finance/billing` provides a billing report API, but the UI is not wired to the new provider/discount filters and details. |
| Expiry/reconciliation | Partial | Subscription expiry and Payme's 12-hour transaction expiry run on the scheduler. Provider-side delayed-payment reconciliation is not implemented. |
| Migration | Tested with workaround | Fresh local `migrate deploy` exposed missing legacy `payments`; after supplying legacy `payments` and `announcements` placeholders in the isolated DB, all 16 migrations deployed. Billing rollback removed all six billing tables. A pristine empty DB remains blocked by the earlier migration chain. |
| Tests/build | Passed with opt-in DB suite separately | Full `npm test`: 47 suites passed, 1 skipped; 1,273 tests passed, 2 skipped. Backend build passed. Flutter analyze and 105 targeted widget tests passed. The two DB tests also passed separately against isolated PostgreSQL. |
| Production readiness | Not ready | Click protocol/sandbox verification, Payme account-field confirmation/sandbox, provider reconciliation, and admin UI integration remain. |

Detailed evidence and known limitations: [BILLING_REPORT.md](./BILLING_REPORT.md).
