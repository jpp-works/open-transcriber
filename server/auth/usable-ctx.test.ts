import { describe, expect, it } from "vitest";
import { usableCtx, type SessionCtx } from "./context";

const ctx = (mustChangePassword: boolean) => ({ mustChangePassword }) as SessionCtx;

describe("anyone who must change their password", () => {
  it("cannot use the app's actions or routes until they change it", () => {
    expect(usableCtx(ctx(true))).toBeNull();
  });

  it("after changing it, uses them normally", () => {
    const ok = ctx(false);
    expect(usableCtx(ok)).toBe(ok);
  });

  it("without a session stays without a session", () => {
    expect(usableCtx(null)).toBeNull();
  });
});
