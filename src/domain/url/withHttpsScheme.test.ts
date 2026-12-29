import { describe, expect, it } from "vitest";
import { withHttpsScheme } from "./withHttpsScheme";

describe("withHttpsScheme", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["www.example.com/blog?x=1", "https://www.example.com/blog?x=1"],
    ["example.com:8080/feed", "https://example.com:8080/feed"],
    [" example.com ", "https://example.com"],
  ])("completes %s", (input, expected) => {
    expect(withHttpsScheme(input)).toBe(expected);
  });

  it("does not choke on a huge paste", () => {
    const start = performance.now();
    withHttpsScheme("a.".repeat(100_000) + "@");
    withHttpsScheme("a".repeat(200_000) + "@");
    expect(performance.now() - start).toBeLessThan(200);
  });

  it.each(["http://example.com", "javascript:alert(1)", "mailto:a@b.com", "not a url", "word", ""])(
    "leaves %j alone",
    (input) => {
      expect(withHttpsScheme(input)).toBe(input);
    },
  );
});
