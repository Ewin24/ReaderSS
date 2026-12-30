import { afterEach, describe, expect, test, vi } from "vitest";
import worker from "../index";

const ORIGIN = "https://readerss.example";
const env = { ASSETS: { fetch: vi.fn() } };

function ask(url: string, headers: Record<string, string> = { Origin: ORIGIN }) {
  return worker.fetch(
    new Request(`${ORIGIN}/api/article?url=${encodeURIComponent(url)}`, { headers }),
    env,
  );
}

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function page(body: BodyInit, type = "text/html; charset=iso-8859-1") {
  return new Response(body, { headers: { "Content-Type": type, "Set-Cookie": "a=1" } });
}

async function code(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/article", () => {
  test("hands over the page as bytes no browser would run, with its type and final address", async () => {
    stubFetch(
      new Response(null, { status: 302, headers: { Location: "/final" } }),
      page("<script>alert(1)</script>"),
    );
    const response = await ask("https://blog.example.com/a");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<script>alert(1)</script>");
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toBe("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-page-type")).toBe("text/html; charset=iso-8859-1");
    expect(response.headers.get("x-page-url")).toBe("https://blog.example.com/final");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("forwards nothing of the reader's request to the site", async () => {
    const fetchMock = stubFetch(page("<p>x</p>"));
    await ask("https://blog.example.com/a", {
      Origin: ORIGIN,
      Cookie: "secret=1",
      "If-None-Match": '"x"',
    });
    const sent = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect([...sent.keys()].sort()).toEqual(["accept", "user-agent"]);
  });

  test.each([
    ["http://127.0.0.1/", "BLOCKED_TARGET"],
    ["http://169.254.169.254/latest/meta-data", "BLOCKED_TARGET"],
    ["file:///etc/passwd", "INVALID_URL"],
  ])("refuses %s without fetching it", async (url, expected) => {
    const fetchMock = stubFetch();
    expect(await code(await ask(url))).toBe(expected);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("refuses a redirect to a private address", async () => {
    const fetchMock = stubFetch(
      new Response(null, { status: 302, headers: { Location: "http://10.0.0.1/" } }),
    );
    expect(await code(await ask("https://blog.example.com/a"))).toBe("BLOCKED_TARGET");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("refuses another site's page, and an address typed in the browser", async () => {
    const fetchMock = stubFetch();
    const other = await ask("https://blog.example.com/a", { Origin: "https://evil.example" });
    const typed = await ask("https://blog.example.com/a", { "Sec-Fetch-Site": "none" });
    expect([await code(other), await code(typed)]).toEqual([
      "FORBIDDEN_ORIGIN",
      "FORBIDDEN_ORIGIN",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("refuses what is not a web page", async () => {
    stubFetch(page("{}", "application/json"));
    expect(await code(await ask("https://blog.example.com/a"))).toBe("UNSUPPORTED_CONTENT_TYPE");
  });

  test("refuses a page over 2 MiB", async () => {
    stubFetch(page(new Uint8Array(2 * 1024 * 1024 + 1)));
    expect(await code(await ask("https://blog.example.com/a"))).toBe("PAYLOAD_TOO_LARGE");
  });

  test("a 304 nobody asked for is an error, not an empty article", async () => {
    stubFetch(new Response(null, { status: 304 }));
    expect(await code(await ask("https://blog.example.com/a"))).toBe("UPSTREAM_ERROR");
  });
});
