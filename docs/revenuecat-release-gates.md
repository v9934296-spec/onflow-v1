# RevenueCat release gates

Production and sandbox transactions must never share a billing database. RevenueCat
webhooks include the Store environment; the backend now accepts `PRODUCTION` only
when `ONFLOW_ENV=production` or `prod`, and `SANDBOX` only in staging. An explicitly
wrong environment is acknowledged without applying or deduplicating the event.
Missing/invalid environment on a paid transaction is rejected and remains replayable.
Local development accepts older test fixtures without environment.

Before any production deployment:
1. Back up the database. On a copy, run `alembic upgrade head`. The RevenueCat identity
   migration intentionally aborts if duplicate non-null `rc_customer_id` values or
   cross-account claims exist. Reconcile ownership against authoritative RevenueCat
   customer records; do not delete accounts or arbitrarily choose a claimant.
2. Inspect existing tiers/credits that were granted before sandbox isolation. The
   migration cannot determine which prior events were sandbox because previously
   stored state lacks environment. Reconcile them against store-authoritative records.
3. Configure RevenueCat webhook integrations for the intended app and environment,
   with distinct secrets and destinations for production and staging. Staging must
   use its own database, Redis, object storage, and API URL. TestFlight purchases
   are sandbox transactions; **do not test paid purchases against production**.
4. Keep the authenticated OnFlow ID as the native SDK's custom app user ID.
   Client sync accepts only that ID, never anonymous or other arbitrary identifiers.
   A webhook can resolve an anonymous-to-identified transition only when its
   current/original ID or aliases identify exactly one real OnFlow account.
   Historical client-set IDs are not trusted for account selection. Legacy stored
   mappings remain intact until a canonical link is established.
5. In the isolated staging environment using sandbox purchases, verify initial
   purchase, renewal, cancellation retaining access until expiration, expiration,
   one-time purchases, duplicate delivery, restore, account switch, and wrong
   environment events. Confirm SDK/backend/customer record identities and actual
   server quotas match.
6. No automatic transfer or consumable refund reconciliation is implemented. Transfers
   and Re-Up cancellations return a retryable 503 instead of acknowledging an
   unprocessed change or guessing which pooled credits to deduct. Monitor such
   events, preserve their payloads, resolve them using authoritative customer
   state/purchase history, and document replay/compensation. Before a broad paid
   release, implement the authoritative transfer/reconciliation path and purchase
   ledger with an explicit refunded/consumed-credit policy, or document a staffed
   operator process. Do not assume a 503 alone reverses any entitlement or credits.

References: [RevenueCat webhook payload fields](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields),
[Webhook integrations and sandbox separation](https://www.revenuecat.com/docs/integrations/webhooks),
[Customer identity](https://www.revenuecat.com/docs/customers/identifying-customers).

Optional isolated PostgreSQL migration check (from `services/api`):
`ONFLOW_MIGRATION_TEST_POSTGRES_URL=<disposable-test-db-url> python -m pytest -q tests/test_rc_identity_migration.py`.
The tests create and roll back an isolated random schema per test; never point this
at the production database. Without the test URL, the PostgreSQL cases are skipped
and SQLite cases still run.
