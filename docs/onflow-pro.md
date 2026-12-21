# OnFlow Pro for iPhone

The [onflow.skate iOS app](https://app.revenuecat.com/projects/10cc92b2/apps/app5e5cbac404) and [App Store Connect record](https://appstoreconnect.apple.com/apps/6790089198/distribution/info) must both use `com.onflow.lite`. The project ID is `10cc92b2`. Check it before editing billing settings. This document describes the intended setup. It does not certify that the store has approved the subscriptions.

## Products and access

Use one App Store auto-renewable subscription group named OnFlow Pro with both durations at the same service level. Check existing products before creating anything. Configure the US price and review storefront equivalents, availability, localization and App Review details in App Store Connect. Verify that the Paid Apps agreement, tax and banking details are active. Keep initial subscriptions ready for review with the first build until release approval.

| Duration | Apple product ID | RevenueCat package in the current offering |
| --- | --- | --- |
| One month | `com.onflow.lite.monthly` | `$rc_monthly` |
| One year | `com.onflow.lite.yearly` | `$rc_annual` |

1. Check the In-App Purchase and App Store Connect key statuses in the linked RevenueCat app. Use the Apple Team Key for catalog access and the In-App Purchase key for transaction verification.
2. Import both App Store subscriptions into [Products](https://app.revenuecat.com/projects/10cc92b2/product-catalog/products). Attach both to the [entitlement](https://app.revenuecat.com/projects/10cc92b2/product-catalog/entitlements) with the exact identifier `onflow-lite Pro`.
3. In [Offerings](https://app.revenuecat.com/projects/10cc92b2/product-catalog/offerings), bind each iOS product to its package in `default`. Verify the current offering includes exactly one matching Apple product per row. Keep Test Store products separate from the Apple assignments.
4. Use the RevenueCat Apple notification URL in the Production and Sandbox fields in App Store Connect, Version 2. Check any existing destination before replacing it. Keep the URL private.
5. Verify the [RevenueCat webhook](https://app.revenuecat.com/projects/10cc92b2/integrations/webhooks) for OnFlow against the intended environment's `/api/v1/webhooks/revenuecat`. The Authorization header must match `Bearer <ONFLOW_RC_WEBHOOK_SECRET>` and both product IDs must be in `ONFLOW_RC_PRO_PRODUCT_IDS`. Apple notifications and this webhook are separate. See the [rollout and isolation checks](apple-release.md#deployment-and-rollback) before enabling live deliveries.

## Paywall

The app's custom screen in `app/paywall.tsx` opens from Profile and the review limit. It renders localized SDK prices and uses RevenueCat's purchase and restore APIs. Publishing a dashboard template alone will not replace this screen. Use only one checkout at a time.

### Draft for RevenueCat's paywall builder

> Design a dismissible iPhone paywall for OnFlow Pro, a skateboarding clip review app. Use a near-black #080808 background, condensed white display type, a small skateboard deck outline, and #54FF00 for the purchase button. Show an immediately visible Close control. Use the headline “Keep skating.” and the benefit “Review your trick clips without a monthly limit. Get feedback on each attempt and see what to work on next.” Offer Monthly and Annual as selectable rows with a radio indicator and a high-contrast outline on the selection. Start on Monthly. Use the current offering's monthly and annual packages. Show the full localized price and billing period in each row. The yearly total must be more prominent than the approximate price per month. Bind the button to the selected package and show the actual billing total. Show Apple's automatic renewal and cancellation terms. Include Restore purchases, Terms of Service (https://onflow-legal.pages.dev/terms) and Privacy Policy (https://onflow-legal.pages.dev/privacy). Keep controls legible at large text sizes. Do not add trials, lifetime offers, fixed prices or countdowns.

## Verify before launch

- Run `npm run verify:all`. In a clean iOS export built with the intended EAS public variables, verify the correct app receives both packages. An SDK key check alone cannot confirm the products are available to the device.
- On a signed iPhone in sandbox, check both local prices against Apple's sheet. Selecting a plan must never start a purchase. Cancel, retry, purchase each duration on separate test accounts, and verify a second tap cannot initiate another checkout.
- Validate the active entitlement and the API's Pro tier independently. Check that a delayed webhook shows a recoverable sync state. Reinstall, sign back in and restore. Test renewal, cancellation, expiration and account switching. Confirm an expired plan reverts to the free quota and no other account receives access.
- Check close, legal links and subscription management with VoiceOver and enlarged text. Verify a real clip receives a usable review before offering paid access.
