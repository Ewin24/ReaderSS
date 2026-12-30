import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SECURITY_HEADERS } from "../../worker/headers/security";

test("public/_headers gives the static files the same headers as the Worker's", () => {
  const lines = readFileSync("public/_headers", "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !line.startsWith("#"));
  const swIndex = lines.indexOf("/sw.js");
  expect(lines[0]).toBe("/*");
  expect(lines.slice(swIndex)).toEqual(["/sw.js", "  ! Content-Security-Policy"]);
  const headers = lines.slice(1, swIndex).map((line) => {
    const colon = line.indexOf(":");
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  });
  expect(Object.fromEntries(headers)).toEqual(SECURITY_HEADERS);
});
