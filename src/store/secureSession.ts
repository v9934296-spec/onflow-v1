import * as SecureStore from "expo-secure-store";

const TOKEN = "onflow.session.token";
const APPLE = "onflow.session.apple";
const USER = "onflow.session.userId";

// expo-secure-store 14 on iOS discards the SecItemDelete return status.
// A resolved delete alone cannot confirm sign-out or a safe change of owner.
async function removeCredential(key: string): Promise<void> {
  await SecureStore.deleteItemAsync(key);
  if (await SecureStore.getItemAsync(key) !== null) {
    throw new Error("Secure session removal was not confirmed");
  }
}

export async function saveSession(token: string, userId: string, appleUser?: string): Promise<void> {
  await removeCredential(TOKEN);
  if (appleUser) await SecureStore.setItemAsync(APPLE, appleUser);
  else await removeCredential(APPLE);
  await SecureStore.setItemAsync(USER, userId);
  await SecureStore.setItemAsync(TOKEN, token);
}

export async function loadSession(): Promise<{ token: string; userId: string } | null> {
  const token = await SecureStore.getItemAsync(TOKEN);
  const userId = await SecureStore.getItemAsync(USER);
  if (!token || !userId) return null;
  return { token, userId };
}

export async function clearSession(): Promise<void> {
  await removeCredential(TOKEN);
  await removeCredential(USER);
  await removeCredential(APPLE);
}

export async function appleCredentialRevoked(): Promise<boolean> {
  const appleUser = await SecureStore.getItemAsync(APPLE);
  if (!appleUser) return false;
  const apple = await import("expo-apple-authentication");
  try {
    const state = await apple.getCredentialStateAsync(appleUser);
    return state === apple.AppleAuthenticationCredentialState.REVOKED ||
      state === apple.AppleAuthenticationCredentialState.NOT_FOUND;
  } catch {
    // Offline and simulator errors do not establish revocation.
    return false;
  }
}
