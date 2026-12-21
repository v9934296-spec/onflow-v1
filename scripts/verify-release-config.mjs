#!/usr/bin/env node
/** Static release gate: validate iPhone signing profile and embedded API route. */
import { readFileSync } from "node:fs";

function fail(message) {
  console.error("RELEASE CONFIG ERROR:", message);
  process.exitCode = 1;
}

const eas = JSON.parse(readFileSync("eas.json", "utf8"));
const app = JSON.parse(readFileSync("app.json", "utf8")).expo;
if (app.ios?.bundleIdentifier !== "com.onflow.lite") fail("iOS must use the existing OnFlow bundle ID.");
if (!app.ios?.usesAppleSignIn || !app.plugins?.some((p) =>
  (typeof p === "string" ? p : p[0]) === "expo-apple-authentication"
)) fail("Enable Sign in with Apple and the Expo Apple authentication plugin.");
if (app.extra?.eas?.projectId !== "9c235fcf-129c-4055-9d57-16db181688e2" ||
    app.owner !== "death2alionking" || app.slug !== "onflowv1") {
  fail("Verify the EAS project against the existing OnFlow app.");
}
if (eas.cli?.appVersionSource !== "remote" || !eas.build?.production?.autoIncrement) {
  fail("Use remote production build numbers with autoIncrement.");
}
const profiles = eas.build ?? {};
const simulator = profiles.preview;
const device = profiles["device-preview"];
const production = profiles.production;

if (!simulator || simulator.ios?.simulator !== true) fail("preview must build for iOS Simulator.");
if (!device || device.distribution !== "internal" || device.ios?.simulator !== false) {
  fail("device-preview must be an internal physical-iPhone build, not a simulator archive.");
}
if (!production || production.distribution !== "store") fail("TestFlight builds must use distribution=store.");

for (const [name, profile] of [["preview", simulator], ["device-preview", device], ["production", production]]) {
  if (profile?.ios?.image !== "macos-sequoia-15.6-xcode-26.2") {
    fail(`${name} must use the Xcode 26.2 image tested by iOS native compile.`);
  }
  const url = String(profile?.env?.EXPO_PUBLIC_API_URL ?? "");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") fail(`${name} EXPO_PUBLIC_API_URL must be HTTPS.`);
  } catch {
    fail(`${name} is missing a valid EXPO_PUBLIC_API_URL.`);
  }
  if (!profile?.env?.EXPO_PUBLIC_REVENUECAT_API_KEY?.startsWith("appl_")) {
    fail(`${name} needs an iOS RevenueCat public SDK key.`);
  }
  if (Object.keys(profile?.env ?? {}).some((key) => /APPLE_PRIVATE_KEY|APPLE_REVOCATION_KEY|RC_WEBHOOK_SECRET/.test(key))) {
    fail(`${name} includes a server-only credential. Remove it and rotate it privately.`);
  }
  if (profile?.env?.EXPO_PUBLIC_DEV_SKIP_SIGN_IN) {
    fail(`${name} contains forbidden dev sign-in bypass.`);
  }
}
if (process.exitCode) process.exit(process.exitCode);
console.log("PASS Release profiles: simulator, device-preview, TestFlight, API URL, Apple bundle, sign-in, RevenueCat key type.");
