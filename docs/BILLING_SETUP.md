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
- [ ] Resolve the earlier migration-chain requirement for `payments` before targeting a pristine database.
- [ ] Keep provider flags off until the sandbox flow succeeds and the owner/operator approves.
- [ ] Enable one provider at a time; monitor callback events and billing transactions.
