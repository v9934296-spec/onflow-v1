"""Read-only local checks for iOS release settings. No outbound requests."""
from __future__ import annotations

import re

from app.core.config import get_settings
from app.services.apple_revocation import AppleConfigurationError, validate_revocation_config


def check() -> list[str]:
    settings = get_settings()
    errors = []
    if settings.apple_bundle_id.strip() != "com.onflow.lite":
        errors.append("Expected ONFLOW_APPLE_BUNDLE_ID to match com.onflow.lite.")
    for name in ("apple_team_id", "apple_key_id"):
        if not re.fullmatch(r"[A-Z0-9]{10}", getattr(settings, name).strip()):
            errors.append(f"Check ONFLOW_{name.upper()}.")
    try:
        validate_revocation_config()
    except AppleConfigurationError:
        errors.append("Check the Sign in with Apple private key and the separate revocation encryption key.")
    if not settings.rc_webhook_secret.strip():
        errors.append("Missing ONFLOW_RC_WEBHOOK_SECRET.")
    allowed = {item.strip() for item in settings.rc_pro_product_ids.split(",")}
    for product in ("com.onflow.lite.monthly", "com.onflow.lite.yearly"):
        if product not in allowed:
            errors.append(f"Missing {product} in ONFLOW_RC_PRO_PRODUCT_IDS.")
    return errors


def main() -> int:
    try:
        errors = check()
    except Exception:
        # Parsing exceptions in third-party libraries may contain secret inputs.
        print("FAIL — service configuration could not be loaded. Check the protected environment.")
        return 1
    for error in errors:
        print("FAIL —", error)
    if not errors:
        print("PASS — local Apple and RevenueCat settings. Live provider access still needs testing.")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
