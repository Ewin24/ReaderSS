import { describe, expect, it } from "vitest";
import { isFullerThan, looksLikeSummary } from "./fullArticle";

const text = (length: number) => `<p class="${"x".repeat(3000)}">${"a".repeat(length)}</p>`;

describe("looksLikeSummary", () => {
  it.each([
    [null, true],
    [text(200), true],
    [text(1600), false],
  ])("counts the text, not the markup (%#)", (html, expected) => {
    expect(looksLikeSummary(html)).toBe(expected);
  });
});

describe("isFullerThan", () => {
  it.each([
    ["a real article", text(3000), text(200), true],
    ["an article for a feed with no text", text(600), null, true],
    ["a cookie wall", text(120), null, false],
    ["the same short post again", text(900), text(850), false],
  ])("%s", (_name, article, feed, expected) => {
    expect(isFullerThan(article, feed)).toBe(expected);
  });
});
