# Billing Integration Report

## Scope and safeguards

- Current branch: `feature/google-play-billing`, based on `feature/click-payme-billing`.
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
- The `discountAndPricingSystem.test.ts` 14-day case is not a second waiting policy: it verifies that a 14-day discount duration is rejected because the supported duration is fixed at 168 hours. It was kept unchanged; the unrelated time-based feature was not altered.
- The username lookup endpoint returns exactly: `MathCity AI foydalanuvchisi topilmadi. Username'ni tekshirib, qayta urinib ko‘ring.`
- Subscription expiry and pending-payment timeout run on the periodic scheduler. They lock the relevant user/quote/transaction rows and update the database atomically; repeats and concurrent scheduler runs do not duplicate expiry. Click pending quotes expire from their locked quote deadline; Payme uses its 12-hour timeout and reason 4. These local expiry jobs do not query provider systems for late settlement state. External provider-status reconciliation is **not implemented**.
- The existing admin finance UI remains intact and is now extended with a provider billing panel connected to `/api/admin/finance/billing`. It displays today/month/year/total revenue, active PRO/MAX counts, Click/Payme breakdown, discounted/regular purchases, active/expired discount counts, and searchable/filterable/paginated transaction details including user ID, plan, ordinary price, discount, amount paid, provider IDs, date, subscription expiry, and status. No commission is inferred for Click or Payme.
- Flutter source includes the username copy button, four-plan Pro display, checkout/status synchronization, app-resume refresh, and `subscription_updated` handling. No device or live provider checkout was performed.

## Audit against `main`

- Reviewed the full `git diff main`.
- The unrelated coin/reward/game-limit fixtures were restored: `gamesDailyLimitAndRewards.test.ts` and `proLessonsAndNewGames.test.ts` now have no unintended diff against `main` (the unrelated `priceMonthlyUzs` fixture is `175000`).
- No unrelated coin, reward, daily-limit, or test-data substitutions remain in the current diff.
- Billing tests that formerly relied on direct/client activation were changed to exercise a signed Click Prepare → Complete flow instead. The test behavior was not weakened. Frontend test edits update only stale yearly-price constants/text to 348,000 / 243,600.

## Tests and build

- `main` baseline `flutter test`: 444 o‘tdi, 4 yiqildi. Main’da yiqilganlar: 360/390/430px home goldenlari va `grade2_part2_and_test_lock_test.dart`dagi dars natijasi assertioni.
- Feature branch oldingi to‘liq Flutter natijasi 440 o‘tdi, 8 yiqildi edi. Pro va profilning 768/1280 goldenlari Play/profil o‘zgarishiga mos yangilandi; keyingi to‘liq natija: **446 o‘tdi, 4 yiqildi (450 jami)**. 4 yiqilishning barchasi main baseline bilan bir xil.
- Qolgan 4 yiqilish: 3 ta home phone golden (360/390/430) va 1 ta dars mini-test assertion/framework assertioni. Ular main’da ham bor; feature o‘zgarishi deb tasdiqlanmagan.
- Latest full `npm test` with isolated PostgreSQL URL: **49 suites passed, 1,284 tests passed, 0 failed**.
- Isolated database suites: `billingPersistence.test.ts` va `googlePlayBilling.test.ts` — **2 suites, 7 tests passed**.
- Focused login and subscription security suites: auth/login va security suites — **2 suites, 23 tests passed**.
- `npm run build`: passed (`tsc`).
- `cd frontend && flutter analyze --no-pub`: passed with no issues.
- Play AAB: `frontend/build/app/outputs/bundle/release/app-release.aab` — **70 MB**.
- Standalone APK: `frontend/build/app/outputs/flutter-apk/app-standalone-debug.apk` — **176 MB**.
- Play flavor applicationId: `com.mathcityai.mathcity_ai`.
- Admin and support: admin 401 session handling tested; 2 admin/support suites passed with 27 tests.
- Generated `frontend/test/failures/` rasmlari tozalandi; `backend/data/rag_knowledge.json` testdan oldingi holatga tiklandi.
- No Play Store upload or device purchase was run.

## Google Play Billing

- Added backend catalog, purchase-intent, verify, restore, sync, and RTDN routes under `/api/subscriptions/google-play`. `PLAY_BILLING_ENABLED` and `PLAY_ALLOW_TEST_PURCHASES` default to `false`.
- The server checks Google Play subscription state, package, product/base plan/offer, account association, and expiry before granting entitlement. Purchase tokens are encrypted with AES-256-GCM; token lookup uses a separate HMAC fingerprint. Entitlement projection, purchase/event records, and subscription history are written transactionally.
- RTDN requests validate the configured Pub/Sub OIDC claims and trigger server-side reconciliation; an RTDN message itself is not treated as proof of entitlement. Reconciliation uses a PostgreSQL advisory lock.
- Flutter has separate `play` and `standalone` Android flavors. The Play flow compares the Play product/offer and first localized UZS price phase against the server catalog, then sends purchase tokens to the backend for verification. Client-side optimistic subscription activation was removed. Restore and app-resume synchronization are included.
- Verified purchase reporting appears separately in the admin finance panel and is not included in Click/Payme cash revenue.
- Play flavor widget testi Click/Payme matni va provayder oynasi yo‘qligini, standalone flavor esa mavjud oqimni tekshiradi.
- O‘zbekiston uchun Google Play merchant/so‘tish va UZS billing qo‘llab-quvvatlanishi Play Console/merchant hisobida tekshirilmadi; rasmiy target API hujjati `API 36` talabi tasdiqlaydi, ammo O‘zbekiston/UZS sotish imkoniyati **TASDIQLANMAGAN**.
- **Not verified:** no Play Console account, Google Publisher API credentials, Pub/Sub delivery, isolated PostgreSQL database, license-tester purchase, or real device purchase was available. The additive Play migration was not deployed or rolled back. Product/base-plan/offer IDs, local UZS prices, offer phases, and country/account availability require owner/operator confirmation in Play Console. The Developer API response does not universally prove the initial amount charged for every offer configuration.
- Keep Play billing disabled until the migration is tested on an isolated database, Console and Cloud configuration are confirmed, and license-tester flows (purchase, pending/declined, restore, duplicate verify, acknowledgement retry, RTDN, expiry, and account mismatch) pass.

## Login 401 tekshiruvi

- `git diff main` bo‘yicha login route va auth/rate-limit o‘zgarishlari login oqimiga test muvofiqligida tekshirildi. Google Play entitlement qo‘shilishiga ulash faqat Bearer user middleware’da; `/api/auth/login` route to‘g‘ri/noto‘g‘ri parolni shu billing entitlement funksiyasiga o'tkazmaydi.
- To‘g‘ri va noto‘g‘ri parol supertestlari o‘tdi. Noto‘g‘ri login javobiga `code: INVALID_CREDENTIALS`, majburiy identifier’ga `LOGIN_IDENTIFIER_REQUIRED`, 429ga `AUTH_RATE_LIMITED` qo‘shildi. Parollar javobda qaytarilmaydi.
- Admin 401 javoblari uchun panel 15 daqiqalik JWT tugaganda sessiyani tozalaydi, polling/WebSocket'ni to‘xtatadi va qayta login ochadi.

## Migration history and local migration test

- Temporary isolated PostgreSQL cluster: `127.0.0.1:55439`; it was stopped and `/tmp` data removed after testing. No production connection string was used.
- A fresh `prisma migrate deploy` stopped at the pre-existing `20261202150000_add_house_store_finance_card_bonuses` migration because the earlier chain does not create `"payments"`.
- On that isolated DB only, the failed migration was marked rolled back and minimal legacy `"payments"` and `"announcements"` tables were created so the remaining chain could be tested. `prisma migrate deploy` then applied all 16 migrations, including the billing migration.
- The Play migration was rolled back with `20261205200000_google_play_billing/rollback.sql`, then redeployed.
- Database-backed billing and Play tests ran without skips: **2 suites, 7 tests passed**. Billing race write-conflict retry was added and verified.
- The repository evidence confirms a migration-chain gap: an earlier tracked migration does not create `"payments"`/`"announcements"`, while a later migration assumes `"payments"` exists. No production database was inspected, so it is **unknown** whether production was initialized with `prisma db push` or instead has incomplete/altered migration history. Neither cause can be asserted from this repository alone.
- Result: the billing migration and rollback work after the legacy-schema workaround; **a pristine empty-database migration still fails before reaching billing**. Do not edit historical migrations or apply a guessed baseline. The production-safe backup/status/schema comparison/rehearsal procedure is in [BILLING_SETUP.md](./docs/BILLING_SETUP.md).

## Not completed / operator confirmation required

- Click Shop API's detailed protocol rules and catalog-service configuration: **TASDIQLANMAGAN**; verify with Click and a sandbox Prepare/Complete callback.
- Payme custom `account.username`/`account.order_id` fields and response compatibility: **TASDIQLANMAGAN**; confirm with Payme and a sandbox callback.
- No Click or Payme sandbox payment was performed; merchant credentials/cabinet access were unavailable.
- External provider-side delayed-payment reconciliation is not implemented; the scheduled jobs only expire locally pending records according to stored deadlines/protocol timeout.
- Completed Payme refunds remain a Payme merchant-cabinet operation; app-side refund requires owner approval.
- Clean empty-database migration deployment remains blocked by the earlier `payments`/`announcements` migration gap.
- Production deployment, migration, and flags were deliberately not attempted.

## Safe enablement sequence

1. Keep both billing flags `false`.
2. Obtain Click service IDs/secrets and Payme merchant/key/account-field approval; put secrets only in backend environment variables.
3. Verify sandbox callbacks for each plan and test retries/cancellation.
4. Deploy the migration only after the earlier migration-chain issue is resolved for the target database.
5. Enable one provider at a time after a successful sandbox payment and owner/operator approval.
