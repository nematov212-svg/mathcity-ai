# Billing Integration Report

## Scope and safeguards

- Work remains on `feature/click-payme-billing`.
- No production database, merchant account, or live payment was accessed.
- No push or merge was performed.
- `BILLING_CLICK_ENABLED` and `BILLING_PAYME_ENABLED` default to `false`.
- The full test suite modified `backend/data/rag_knowledge.json`; it was restored with `git checkout -- backend/data/rag_knowledge.json`.

## Click

- Implemented `POST /api/payments/click/prepare` and `/api/payments/click/complete`.
- Prepare accepts a saved order ID or a case-insensitive username catalog identifier. Catalog purchases resolve a plan through the four `CLICK_SERVICE_ID_*` values and lock the current `PricingService` amount in a quote.
- Complete requires the prepared transaction ID, matching quote/service/amount, a valid signature, and provider `error = 0` before settlement. Any non-zero provider error cancels rather than activating a subscription.
- Signatures are compared using `crypto.timingSafeEqual`; callback event payloads exclude `sign_string`.
- Successful settlement updates the provider transaction, quote, user subscription, subscription/tariff history, and discount eligibility in one Prisma transaction. Duplicate settlement does not re-activate a plan.
- Username lookup for app-created orders is rate-limited and does not expose email, phone, birth date, or full name.
- Click's official docs landing page was reachable and confirms the Shop API uses Prepare and Complete. The specific request/error pages did not return their contents. Therefore the exact signature formula, error mapping, username-as-`merchant_trans_id` catalog flow, and four-service catalog setup remain **TASDIQLANMAGAN** by Click; implementation follows the user-specified formula and must be verified in Click's sandbox.

## Payme

- Mounted `POST /api/billing/payme` by default; `PAYME_ENDPOINT_PATH` can override it. Legacy `/api/payments/payme` paths remain available.
- Implemented `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, and `GetStatement`.
- Basic auth is checked on each request. Sandbox/test uses `PAYME_TEST_KEY`; production uses `PAYME_KEY`. Checkout generation requires `PAYME_MERCHANT_ID`; no placeholder merchant ID is used.
- Requests are event-recorded. The handler implements JSON-RPC request validation, including `-32300` for non-POST, `-32600` for malformed RPC requests, `-32504` for auth/disabled integration, and `-32400` for persistence/system failures.
- Quotes and Payme transactions are stored in PostgreSQL. Amount is checked in tiyin against the locked UZS quote, repeated Create returns the existing transaction, and Perform is idempotent and settles atomically.
- A pending Payme transaction expires 12 hours after `CreateTransaction`, with state `-1` and reason `4`. A scheduled expiry job processes late pending transactions.
- `CancelTransaction` cancels a created transaction. A completed transaction is rejected with `-31007`; refunds are not implemented in the app. Payme's docs direct refunds to the merchant cabinet, and any automated refund policy needs owner approval.
- Official docs verified persistent transaction storage, tiyin amounts, 12-hour timeout/reason 4, `-31001`, `-31050..-31099`, `-31003`, `-31007`, `-31008`, `-32300`, `-32400`, and inclusive ascending `GetStatement` filtering. See [Merchant API protocol](https://developer.help.paycom.uz/protokol-merchant-api/), [common errors](https://developer.help.paycom.uz/protokol-merchant-api/obschie-oshibki/), [CreateTransaction](https://developer.help.paycom.uz/metody-merchant-api/createtransaction/), [CancelTransaction](https://developer.help.paycom.uz/metody-merchant-api/canceltransaction/), and [GetStatement](https://developer.help.paycom.uz/metody-merchant-api/getstatement/).
- **TASDIQLANMAGAN:** Payme's docs show a generic `account` object, not this merchant's custom `account.username` and `account.order_id` fields. Confirm those exact fields and the checkout URL configuration with Payme's technical representative. The official request/response examples also omit the JSON-RPC `jsonrpc` member; this handler accepts requests with it omitted or set to `2.0`, and the sandbox must confirm response compatibility.

## Shared implementation and current limitations

- Added `payment_quotes`, `payment_transactions`, `payment_events`, `subscription_plans`, `user_discounts`, and `subscription_history`. `(provider, providerTransactionId)` is unique.
- Production billing routes fail closed when the database is unavailable. The legacy `paymentDataStore` and in-memory Payme records remain only for test-mode fallback and existing non-provider/admin flows; they are not the production source of truth for provider callbacks.
- Existing users are backfilled with `discountEligible = false`. New eligibility is persisted and expires after 168 hours from the server-side start time. Pricing displays use the four configured UZS amounts: Pro monthly 29,000; Pro yearly 348,000; Max monthly 56,000; Max yearly 672,000. The 30% amounts are 20,300; 243,600; 39,200; and 470,400.
- The username lookup endpoint returns exactly: `MathCity AI foydalanuvchisi topilmadi. Username'ni tekshirib, qayta urinib ko‘ring.`
- Subscription expiry runs on the existing periodic scheduler and emits subscription update events. Payme transaction timeout is also scheduled. There is no verified provider-status query/polling API implemented for delayed Click or Payme callbacks; **provider reconciliation is not completed**.
- The existing admin finance UI is present and was not removed. A new `/api/admin/finance/billing` API provides billing summary, filters, and transaction/event details, but the existing UI is not wired to that API. The requested billing-specific admin UI expansion is **not completed**.
- Flutter source includes the username copy button, four-plan Pro display, checkout/status synchronization, app-resume refresh, and `subscription_updated` handling. No device or live provider checkout was performed.

## Audit against `main`

- Reviewed the full `git diff main`.
- The unrelated coin/reward/game-limit fixtures were restored: `gamesDailyLimitAndRewards.test.ts` and `proLessonsAndNewGames.test.ts` now have no unintended diff against `main` (the unrelated `priceMonthlyUzs` fixture is `175000`).
- No unrelated coin, reward, daily-limit, or test-data substitutions remain in the current diff.
- Billing tests that formerly relied on direct/client activation were changed to exercise a signed Click Prepare → Complete flow instead. The test behavior was not weakened. Frontend test edits update only stale yearly-price constants/text to 348,000 / 243,600.

## Tests and build

- `npm test`: **47 passed, 1 skipped suite (48 total); 1,273 passed, 2 skipped tests (1,275 total); 0 failed.** The opt-in PostgreSQL suite is skipped in the normal run unless `BILLING_TEST_DATABASE_URL` is set.
- Focused Click/Payme/finance/v6 regression run: **4 suites passed; 29 tests passed**.
- `backend/tests/billingPersistence.test.ts` against isolated local PostgreSQL: **1 suite passed; 2 tests passed**, including concurrent duplicate settlement (one completed payment and one active subscription/history) and Payme timeout expiry.
- `npm run build`: passed (`tsc`).
- `cd frontend && flutter analyze --no-pub`: passed, no issues.
- Four targeted Flutter widget-test files: **105 tests passed**.
- Test run modified `backend/data/rag_knowledge.json`; it was restored afterward.

## Local migration test

- Used only a temporary isolated PostgreSQL cluster on `127.0.0.1:55441`; it was stopped after testing. No production connection string was used.
- A fresh `prisma migrate deploy` stopped at the pre-existing `20261202150000_add_house_store_finance_card_bonuses` migration because the earlier chain does not create `"payments"`.
- On that isolated DB only, the failed migration was marked rolled back and minimal legacy `"payments"` and `"announcements"` tables were created so the remaining chain could be tested. `prisma migrate deploy` then applied all 16 migrations, including the billing migration.
- The billing persistence integration tests passed against that DB. `rollback.sql` ran, and a query confirmed all six billing tables were absent.
- Result: the billing migration and rollback work after the legacy-schema workaround; **a pristine empty-database migration still fails before reaching billing** and needs separate migration-chain repair.

## Not completed / operator confirmation required

- Click Shop API's detailed protocol rules and catalog-service configuration: **TASDIQLANMAGAN**; verify with Click and a sandbox Prepare/Complete callback.
- Payme custom `account.username`/`account.order_id` fields and response compatibility: **TASDIQLANMAGAN**; confirm with Payme and a sandbox callback.
- No Click or Payme sandbox payment was performed; merchant credentials/cabinet access were unavailable.
- Provider delayed-payment reconciliation is not implemented.
- Billing-specific admin UI integration is not implemented.
- Completed Payme refunds remain a Payme merchant-cabinet operation; app-side refund requires owner approval.
- Clean empty-database migration deployment remains blocked by earlier migrations.
- Production deployment, migration, and flags were deliberately not attempted.

## Safe enablement sequence

1. Keep both billing flags `false`.
2. Obtain Click service IDs/secrets and Payme merchant/key/account-field approval; put secrets only in backend environment variables.
3. Verify sandbox callbacks for each plan and test retries/cancellation.
4. Deploy the migration only after the earlier migration-chain issue is resolved for the target database.
5. Enable one provider at a time after a successful sandbox payment and owner/operator approval.
