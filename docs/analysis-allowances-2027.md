# OnFlow 2027 allowances (draft rollout)

| Product | US target price | Included analyses |
| --- | ---: | ---: |
| Free | $0 | 3 per account, lifetime |
| Monthly Pro | $9.99 | 40 per paid billing period |
| Annual Pro | $39.99 | 480 per paid billing period |
| Credit pack | $2.99 | 6 |
| Credit pack | $4.99 | 12 |

Server counts queued and completed analysis jobs under the existing per-user transaction lock; refunded jobs are excluded. Included allowance is used before purchased credits. Existing credits remain. Manual session logging is not capped.

RevenueCat setup required before release: configure the actual Store product IDs via ONFLOW_RC_MONTHLY_PRODUCT_IDS, ONFLOW_RC_ANNUAL_PRODUCT_IDS, ONFLOW_RC_PRODUCT_REUP_6 and ONFLOW_RC_PRODUCT_REUP_12. Add both subscription IDs to ONFLOW_RC_PRO_PRODUCT_IDS. Configure current offering packages $rc_monthly, $rc_annual, reup_6 and reup_12. Use consumable products for packs, not Pro entitlements. Store prices are authoritative; the app displays store-localized pricing. Do not offer a lifetime subscription to new customers.

Founder confirms there are no existing paid subscribers. Deployed environments fail closed on missing or invalid authoritative cycle dates rather than granting a fallback paid allowance. Development retains a limited compatibility allowance for fixtures. No production pricing or stores have been edited. Production email-session sign-in is disabled; new free allowance requires verified identity in deployed environments. Confirm OAuth account linkage and abuse controls before public launch. Account deletion removes historical job counts. Verified identity and existing signup/upload throttles mitigate abuse, but retaining identity-derived anti-abuse records after deletion requires a separate retention-policy decision. Do not silently retain deleted account identifiers.

Run API and client CI, sandbox purchase/renewal/expiry/re-up tests and check all legacy tier UX before merge/deploy.
