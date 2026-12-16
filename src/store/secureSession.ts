import * as SecureStore from "expo-secure-store";

const TOKEN = "onflow.session.token";
const APPLE = "onflow.session.apple";
const USER = "onflow.session.userId";

export async function saveSession(token: string, userId: string, appleUser?: string): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN);
  if (appleUser) await SecureStore.setItemAsync(APPLE, appleUser);
  else await SecureStore.deleteItemAsync(APPLE);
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
  await SecureStore.deleteItemAsync(TOKEN);
  await SecureStore.deleteItemAsync(USER);
  await SecureStore.deleteItemAsync(APPLE);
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
