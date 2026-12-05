# Click and Payme Billing Setup

## Current state

- Both providers are off by default. Keep them disabled until merchant confirmation and sandbox tests are complete.
- No production payment or database operation has been performed.
- Exact Click Shop API details and Payme custom account-field configuration are listed as **TASDIQLANMAGAN** in [BILLING_REPORT.md](../BILLING_REPORT.md).

## Backend environment

Set values only in the backend deployment environment. Do not put keys in Flutter or source control.

```text
BILLING_CLICK_ENABLED=false
CLICK_MERCHANT_ID=
CLICK_SECRET_KEY=
CLICK_MERCHANT_USER_ID=
CLICK_SERVICE_ID_PRO_MONTHLY=
CLICK_SERVICE_ID_PRO_YEARLY=
CLICK_SERVICE_ID_MAX_MONTHLY=
CLICK_SERVICE_ID_MAX_YEARLY=

BILLING_PAYME_ENABLED=false
PAYME_MODE=production
PAYME_MERCHANT_ID=
PAYME_KEY=
PAYME_TEST_KEY=
PAYME_ENDPOINT_PATH=/api/billing/payme
```

Click expects four distinct service IDs in this implementation. Obtain and validate the catalog mapping with Click; do not reuse invented IDs. `PAYME_MODE=sandbox` selects `PAYME_TEST_KEY`; production uses `PAYME_KEY`. The Payme checkout URL is not generated without `PAYME_MERCHANT_ID`.

## Click

- Callback routes:
  - `POST /api/payments/click/prepare`
  - `POST /api/payments/click/complete`
- App-created orders lock the username, plan, and price before checkout. Catalog callbacks can use a case-insensitive username in `merchant_trans_id`; the matching plan is selected by the configured service ID.
- Click signatures are checked with a timing-safe comparison. Only a verified Complete callback with `error = 0` can activate a subscription.
- The public [Click documentation](https://docs.click.uz/) landing page confirms Shop API Prepare/Complete. Its detailed pages were not retrievable in this task, so the exact signature formula, error mapping, username catalog behavior, and four-service setup must be confirmed with Click and a sandbox callback before enabling the flag.

## Payme

- Default endpoint: `POST /api/billing/payme`; set `PAYME_ENDPOINT_PATH` to the approved route if Payme requires another path. Legacy `/api/payments/payme` aliases remain.
- Methods: `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, and `GetStatement`.
- Authentication is HTTP Basic with username `Paycom` and the selected server-side key. Never send provider keys to the client.
- Amounts are compared in tiyin against the backend quote. Create locks the quote and transaction; Perform is idempotent and is the only method that activates a subscription.
- A created transaction times out after 12 hours with state `-1` and reason `4`. Cancelling a completed, fully delivered transaction returns `-31007`. Refunds are not automated; official Payme docs direct refunds through the merchant cabinet.
- **Confirm before onboarding:** official docs show generic account fields, but do not confirm this integration's custom `account.username` and `account.order_id` fields or the response's `jsonrpc` member. Ask Payme's technical representative to approve the exact account fields and validate them in the sandbox.

Official references:

- [Merchant API protocol](https://developer.help.paycom.uz/protokol-merchant-api/)
- [Common errors](https://developer.help.paycom.uz/protokol-merchant-api/obschie-oshibki/)
- [CreateTransaction](https://developer.help.paycom.uz/metody-merchant-api/createtransaction/)
- [CancelTransaction](https://developer.help.paycom.uz/metody-merchant-api/canceltransaction/)
- [GetStatement](https://developer.help.paycom.uz/metody-merchant-api/getstatement/)

## Price lock

| Plan | Base UZS | 30% discounted UZS |
|---|---:|---:|
| Pro monthly | 29,000 | 20,300 |
| Pro yearly | 348,000 | 243,600 |
| Max monthly | 56,000 | 39,200 |
| Max yearly | 672,000 | 470,400 |

## Operator checklist

- [ ] Confirm signed merchant agreements and approved service/merchant IDs.
- [ ] Confirm Click's four service mappings and run sandbox Prepare → Complete callbacks.
- [ ] Confirm Payme's account fields, endpoint, and Basic-auth key in the sandbox.
- [ ] Verify amount mismatch, duplicate callbacks, cancellation, and timeout behavior.
- [ ] Resolve the tracked migration-chain gap on a restored staging copy before targeting production.
- [ ] Keep provider flags off until the sandbox flow succeeds and the owner/operator approves.
- [ ] Enable one provider at a time; monitor callback events and billing transactions.

## Migration history mismatch and production-safe handling

The tracked migration chain is not currently deployable to a pristine database: the initial migration does not create the legacy `payments` and `announcements` tables, while a later migration attempts to alter them. This is a repository migration-history defect. It does **not** establish how the production schema was originally created. Since production was not inspected, whether it was initialized with `prisma db push` or has missing migration history is **unknown**.

Do not edit migrations that may already have been applied, run `db push` against production, or mark migrations applied based only on their names. Before any production migration:

1. Take a verified PostgreSQL backup and test restoring it to an isolated staging database.
2. On the restored copy, record `npx prisma migrate status` and inspect `_prisma_migrations`.
3. Compare the restored schema with the Prisma schema and each migration's expected objects. Confirm whether `payments` and `announcements` exist and whether their columns/indexes match the later migrations.
4. Rehearse the chosen repair on the restored copy. If the schema already contains a migration's complete effects, use `prisma migrate resolve --applied <migration>` only for that verified migration. If required objects are absent or only partly applied, use a reviewed forward-only migration/repair in staging; do not baseline or resolve unverified migrations.
5. Run `prisma migrate deploy` on the restored copy and verify the resulting schema and application smoke tests. Review any rollback SQL separately: it drops billing tables/data and is not an automatic Prisma rollback.
6. Only after owner approval and a successful rehearsal, schedule the equivalent change with a fresh backup and a recovery plan. Do not connect this procedure to production during sandbox work.

For a disposable empty database, the current clean deploy failure is expected until the migration chain is repaired in a separately reviewed change. Do not work around it by manually fabricating the legacy tables in production.

## Google Play Billing

### Current implementation and safeguards

- Google Play Billing is available only in the Android `play` flavor. The `standalone` flavor retains Click/Payme; neither provider secret is shipped to Flutter.
- Backend routes are mounted under `/api/subscriptions/google-play`: `GET /catalog`, `POST /intent`, `POST /verify`, `POST /restore`, `POST /sync`, and `POST /rtdn`.
- `PLAY_BILLING_ENABLED=false` and `PLAY_ALLOW_TEST_PURCHASES=false` are the defaults. Keep the billing flag off until the Play Console products, backend credentials, isolated database migration, and sandbox purchases have all been verified.
- Purchase entitlement is based on the authenticated user's obfuscated account identifier plus a server-side Google Play Developer API lookup. A client callback alone cannot activate a plan. The purchase row, audit event, subscription history, discount consumption, and entitlement projection are persisted in one database transaction.
- Purchase tokens are stored encrypted with AES-256-GCM; token lookup uses a separate keyed HMAC fingerprint. Do not log, export, or put raw purchase tokens in reports.
- The admin panel shows verified Play subscriptions separately from provider cash revenue. Google Play order/quote information is not a payout, net-revenue, or commission figure.
- Before checkout, Flutter requires the Play product/base-plan/offer to match the server catalog and the Play `ProductDetails` first price phase to be UZS and equal to the server quote. Configure offers without a free first phase unless that behavior has been separately implemented and tested.

### Backend-only environment

Configure these only in the backend deployment's secret/environment manager. Never add service-account JSON, encryption keys, or billing credentials to Flutter, `.env.example`, or Git:

```text
PLAY_BILLING_ENABLED=false
PLAY_ALLOW_TEST_PURCHASES=false
GOOGLE_PLAY_PACKAGE_NAME=
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=
GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY=
GOOGLE_PLAY_TOKEN_HASH_KEY=
GOOGLE_PLAY_ACCOUNT_ID_KEY=
GOOGLE_PLAY_PUBSUB_AUDIENCE=
GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL=
GOOGLE_PLAY_PRODUCT_PRO_MONTHLY=
GOOGLE_PLAY_BASE_PLAN_PRO_MONTHLY=
GOOGLE_PLAY_OFFER_PRO_MONTHLY=
GOOGLE_PLAY_PRODUCT_PRO_YEARLY=
GOOGLE_PLAY_BASE_PLAN_PRO_YEARLY=
GOOGLE_PLAY_OFFER_PRO_YEARLY=
GOOGLE_PLAY_PRODUCT_MAX_MONTHLY=
GOOGLE_PLAY_BASE_PLAN_MAX_MONTHLY=
GOOGLE_PLAY_OFFER_MAX_MONTHLY=
GOOGLE_PLAY_PRODUCT_MAX_YEARLY=
GOOGLE_PLAY_BASE_PLAN_MAX_YEARLY=
GOOGLE_PLAY_OFFER_MAX_YEARLY=
```

Generate three independent 32-byte keys and encode each as base64 for the `*_KEY` variables. Do not reuse the HMAC keys for encryption. `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` must be a service account authorized for the Android Publisher API and the exact Play Console app. Product IDs, base-plan IDs, and offer IDs must be copied from the actual Play Console; this repository does not supply or verify them.

### Console, Pub/Sub, and Android operator steps

1. Confirm Play Console developer-account eligibility, the exact Android package name, subscriptions/products, base plans, regional UZS pricing, offer phases, and subscription acknowledgement settings. These account- and product-specific facts are **TASDIQLANMAGAN** until the owner checks the console.
2. Link the authorized Google Cloud service account to the Play Console app and grant only the Publisher API access needed for subscription read and acknowledge operations. Store its JSON only in the backend secret manager.
3. Configure RTDN from the Play Console to a Pub/Sub topic and an authenticated push subscription. The push audience and service-account email must exactly match `GOOGLE_PLAY_PUBSUB_AUDIENCE` and `GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL`; the endpoint is `POST /api/subscriptions/google-play/rtdn`. RTDN is a refresh signal, not entitlement proof.
4. Provide separate test encryption/HMAC keys and configure the product/base-plan/offer map in a staging backend. Set `PLAY_ALLOW_TEST_PURCHASES=true` only in this test environment.
5. Apply the new additive migration only to an isolated disposable/staging database first. Temporary PostgreSQL port `55439` migration deploy, Play migration rollback/redeploy, and 7 billing/Play DB tests passed. Production DB was not changed.
6. Build an Android package with `cd frontend && flutter build appbundle --flavor play --release`. Play release tasks require the existing local `frontend/android/key.properties` and a valid keystore; never substitute a debug key for a Play release. The other distribution build is `flutter build apk --flavor standalone --debug`.
7. Test a Play license-tester purchase, pending/declined states, restore, duplicate verification, acknowledgement retry, RTDN authentication/delivery, expiry, and account mismatch. Verify the Play localized price matches the configured server price. No live purchase was made for this work.
8. After isolated tests and owner approval, deploy the migration using the approved production migration procedure above, deploy the backend with the flag still off, verify health/configuration, then enable `PLAY_BILLING_ENABLED` separately. Monitor the Play events and Developer API reconciliation before broad rollout.

### Known limitations and confirmation

- Rasmiy Google Play hujjati: yangi app/app update uchun API 36 target talabi `2026-08-31` dan kuchga kirishi tasdiqlangan. Play app build uchun `targetSdk=36` konfiguratsiyasi mavjud.
- O‘zbekistonda Google Play to‘lovlari va UZS narxlash mavjudligi faqat Play Console merchant country/settlement/reporting sozlamalari bilan tasdiqlanishi kerak; ushbu ishda Play Console hisobiga ulanilmagan, shuning uchun bu **TASDIQLANMAGAN**.
- The Google Developer API validates package, product, base plan, offer, linked account, subscription state, and expiry. It does not provide a universal proof of the initial amount charged in every offer configuration. The app checks Play's first pricing phase against the server quote, but exact offer pricing and tax/localization must be confirmed against the real Play Console and license-tester flow. Do not treat the quoted price as verified cash revenue.
- Google Play availability for the merchant's country/account, the app's target-audience/Families policy declarations, Play review status, product configuration, and actual UZS regional prices are **TASDIQLANMAGAN**. The owner/operator must confirm each in Play Console before rollout.
- Google Cloud/Pub/Sub authentication, Developer API permissions, store purchase UI, and end-to-end subscription activation were not tested against a real Play Console account.
