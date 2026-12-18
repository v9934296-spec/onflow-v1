import { describe, expect, it } from "vitest";
import { scrubCrashText } from "../crashScrub";
import { newUuid } from "../ids";

describe("crash scrubbing", () => {
  it("removes emails, bearer tokens, and file URIs", () => {
    const scrubbed = scrubCrashText(
      "user a@b.com Bearer abc.def file:///var/clip.mov failed",
      200,
    );
    expect(scrubbed).not.toContain("a@b.com");
    expect(scrubbed).not.toContain("abc.def");
    expect(scrubbed).not.toContain("file:///var/clip.mov");
  });
});

describe("offline session ids", () => {
  it("mints a UUID the server can accept", () => {
    expect(newUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
