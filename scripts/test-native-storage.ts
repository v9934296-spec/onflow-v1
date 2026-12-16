import { vi } from "vitest";

// Vitest runs in Node without the iOS native SQLite module.
vi.mock("expo-sqlite/kv-store", () => ({
  SQLiteStorage: class {
    private rows = new Map<string, string>();
    getItemSync(key: string) { return this.rows.get(key) ?? null; }
    setItemSync(key: string, value: string) { this.rows.set(key, value); }
    removeItemSync(key: string) { return this.rows.delete(key); }
  },
}));

vi.mock("react-native-mmkv", () => ({
  MMKV: class {
    private rows = new Map<string, string>();
    getString(key: string) { return this.rows.get(key); }
    set(key: string, value: string) { this.rows.set(key, value); }
    delete(key: string) { this.rows.delete(key); }
  },
}));
