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

  it.each(["http://example.com", "javascript:alert(1)", "mailto:a@b.com", "not a url", "word", ""])(
    "leaves %j alone",
    (input) => {
      expect(withHttpsScheme(input)).toBe(input);
    },
  );
});
