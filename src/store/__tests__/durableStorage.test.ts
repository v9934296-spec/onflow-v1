import { beforeEach, expect, it, vi } from "vitest";

const legacy = vi.hoisted(() => new Map<string, string>());
vi.mock("react-native-mmkv", () => ({
  MMKV: class {
    getString = (key: string) => legacy.get(key);
    set = (key: string, value: string) => legacy.set(key, value);
    delete = (key: string) => legacy.delete(key);
  },
}));

const db = vi.hoisted(() => new Map<string, string>());
const write = vi.hoisted(() => vi.fn((k: string, v: string) => db.set(k, v)));
vi.mock("expo-sqlite/kv-store", () => ({
  SQLiteStorage: class {
    getItemSync = (key: string) => db.get(key) ?? null;
    setItemSync = write;
    removeItemSync = (key: string) => db.delete(key);
  },
}));
import { kv, kvKeys, kvUserKeys } from "../kv";

beforeEach(() => {
  legacy.clear();
  db.clear();
  vi.clearAllMocks();
});

it("commits durable queues to SQLite and keeps preferences out", () => {
  for (const key of [kvKeys.outbox, kvUserKeys.pendingAttempts("a"), kvUserKeys.pendingSessionEnd("a")]) {
    kv.set(key, "saved");
    expect(db.get(key)).toBe("saved");
    kv.delete(key);
    expect(db.has(key)).toBe(false);
  }
  kv.set(kvKeys.trickCatalog, "cached");
  expect(db.size).toBe(0);
});

it("does not silently fall back to memory after a database write fails", () => {
  kv.set(kvKeys.outbox, "committed");
  write.mockImplementationOnce(() => { throw new Error("disk full"); });
  expect(() => kv.set(kvKeys.outbox, "next")).toThrow();
  expect(kv.get(kvKeys.outbox)).toBe("committed");
});

it("migrates a legacy queue only after a successful durable write", () => {
  legacy.set(kvKeys.outbox, "legacy");
  write.mockImplementationOnce(() => { throw new Error("disk full"); });
  expect(() => kv.get(kvKeys.outbox)).toThrow();
  expect(legacy.get(kvKeys.outbox)).toBe("legacy");
  expect(kv.get(kvKeys.outbox)).toBe("legacy");
  expect(legacy.has(kvKeys.outbox)).toBe(false);
  expect(db.get(kvKeys.outbox)).toBe("legacy");
});
