# Click and Payme Billing Setup

## Production defaults
- `BILLING_CLICK_ENABLED=false`
- `BILLING_PAYME_ENABLED=false`
- Keep both disabled until merchant credentials and sandbox callbacks are verified.
- Never put merchant keys in Flutter or Git.

## Backend environment
Set these in Render:

```text
BILLING_CLICK_ENABLED=true
CLICK_MERCHANT_ID=<approved merchant ID>
CLICK_SERVICE_ID_PRO_MONTHLY=<approved service ID>
CLICK_SERVICE_ID_PRO_YEARLY=<approved service ID>
CLICK_SERVICE_ID_MAX_MONTHLY=<approved service ID>
CLICK_SERVICE_ID_MAX_YEARLY=<approved service ID>
CLICK_SECRET_KEY=<approved secret>
CLICK_MERCHANT_USER_ID=<approved merchant user ID>

BILLING_PAYME_ENABLED=true
PAYME_MERCHANT_ID=<approved merchant ID>
PAYME_KEY=<approved production key>
PAYME_TEST_KEY=<approved test key>
PAYME_ENDPOINT_PATH=/api/payments/payme
```

Use `PAYME_TEST_KEY` for sandbox callback authentication and `PAYME_KEY` for production. Provider callbacks are rejected when the corresponding feature flag is false.

## Click Business
1. Open the approved merchant account in Click Business.
2. Configure one of four catalog services or have each plan approved. Available plan IDs are `pro_monthly`, `pro_yearly`, `max_monthly`, and `max_yearly`.
3. Configure the username field supplied from MathCity AI as `merchant_trans_id` or as an order identifier mapped back to the user.
4. Configure callbacks:
   - Prepare: `https://mathcity-ai-api.onrender.com/api/payments/click/prepare`
   - Complete: `https://mathcity-ai-api.onrender.com/api/payments/click/complete`
5. Verify Prepare/Complete signatures and the exact locked order amount.
6. Dynamic 30% discounts require provider catalog support. If the cabinet cannot supply dynamic prices, expose fixed catalog options only after owner approval and keep this integration disabled.

## Payme Business
1. Open the approved merchant account in Payme Business.
2. Configure a merchant account field for MathCity username, such as `account.username` or `account.order_id`.
3. Configure the Merchant API endpoint:
   `https://mathcity-ai-api.onrender.com/api/payments/payme`
4. Implement Basic authentication with the merchant key.
5. Supported methods: `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, and `GetStatement`.
6. Confirm whether dynamic prices and fiscal/detail fields are supported by the merchant cabinet. Unconfirmed catalog behavior remains disabled.

## Payment activation
Subscriptions activate only after a provider callback:
- Click: valid signed Action `1` Complete callback.
- Payme: valid authenticated `PerformTransaction`.

The `/confirm-order` endpoint is status-only and never activates a plan. `/create-order` is disabled when its provider flag is false.

## Price lock
| Plan | Base UZS | 30% discounted UZS |
|---|---:|---:|
| Pro monthly | 29000 | 20300 |
| Pro yearly | 348000 | 243600 |
| Max monthly | 56000 | 39200 |
| Max yearly | 672000 | 470400 |

Payme tiyin values are UZS multiplied by 100.

## Sandbox and production
1. Run local database migrations.
2. Run Jest pricing/provider tests.
3. Configure sandbox credentials and callback URLs.
4. Make a real sandbox payment for every plan.
5. Verify idempotent repeat callbacks and cancellation/refund behavior.
6. Set the provider flag only after real callback verification.
7. Set production keys only in Render environment variables.

## Operator checklist
- [ ] Signed provider contract or approved merchant account.
- [ ] Click/Payme catalog moderation complete.
- [ ] Username field confirmed.
- [ ] Four plan mappings confirmed.
- [ ] Sandbox callback account approved.
- [ ] Test payments completed.
- [ ] Render environment values set.
- [ ] Production flags enabled one provider at a time.
