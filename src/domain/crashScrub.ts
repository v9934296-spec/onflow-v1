const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER = /Bearer\s+\S+/gi;
const FILE = /file:\/\/\S+/g;

export function scrubCrashText(value: string, limit: number): string {
  return value
    .replace(BEARER, "Bearer [redacted]")
    .replace(EMAIL, "[email]")
    .replace(FILE, "[file]")
    .slice(0, limit);
}
