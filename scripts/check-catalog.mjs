/**
 * Checks every feed of the Explore catalog the way the app would read it:
 * through the relay's own handler and the app's own parser. Feeds die, so run
 * it now and then:
 *
 *   npm run catalog:check             reports the ones that fail
 *   npm run catalog:check -- --prune  also removes them from the catalog
 *   npm run catalog:check -- --relay=https://…  asks a deployed relay instead of
 *     this machine; some sites refuse Cloudflare and nobody else
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const CATALOG = new URL("../src/domain/catalog/catalog.json", import.meta.url);
const MAX_AGE_DAYS = 90;
const CONCURRENCY = 16;
/** More failures than this say something about the network, not the feeds. */
const MAX_PRUNED_SHARE = 0.2;

const load = async (path) =>
  (await runnerImport(fileURLToPath(new URL(path, import.meta.url)), { configFile: false })).module;
const { handleFeedRequest } = await load("../worker/routes/feed.ts");
const { feedParser } = await load("../src/adapters/feed/feedParser.ts");

const deployed = process.argv.find((arg) => arg.startsWith("--relay="))?.slice("--relay=".length);
const origin = deployed ? new URL(deployed).origin : "https://relay.example";

async function askRelay(url) {
  const relayUrl = `${origin}/api/feed?url=${encodeURIComponent(url)}`;
  const init = { headers: { Origin: origin } };
  const response = deployed
    ? await fetch(relayUrl, { ...init, signal: AbortSignal.timeout(20_000) })
    : await handleFeedRequest(new Request(relayUrl, init));
  return { status: response.status, body: await response.text() };
}

/** `{ title, siteUrl, latest }`, or `{ problem }`. */
export async function checkFeed(url) {
  const { status, body } = await askRelay(url).catch((error) => ({
    status: 0,
    body: String(error),
  }));
  if (status !== 200) return { problem: `${status} ${body.slice(0, 160)}` };

  const fetchedAt = new Date().toISOString();
  const parsed = feedParser.parse({ body, feedId: url, fetchedAt });
  if (parsed.status === "error") return { problem: parsed.message };
  // An entry without a date gets `fetchedAt`, which proves nothing.
  const dates = parsed.feed.entries.map((e) => e.publishedAt).filter((d) => d < fetchedAt);
  const latest = dates.sort().at(-1);
  if (latest === undefined) return { problem: "no dated articles" };
  if (Date.now() - Date.parse(latest) > MAX_AGE_DAYS * 86_400_000) {
    return { problem: `nothing new since ${latest.slice(0, 10)}` };
  }
  return { title: parsed.feed.title, siteUrl: parsed.feed.siteUrl, latest };
}

/** Runs `work` over `items`, a few at a time; results keep the order. */
export async function mapLimited(items, work) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const topics = JSON.parse(readFileSync(CATALOG, "utf8"));
  const feeds = topics.flatMap((topic) => topic.feeds);
  const results = await mapLimited(feeds, ({ url }) => checkFeed(url));
  const failed = new Set(feeds.filter((_, index) => results[index].problem));

  feeds.forEach((feed, index) => {
    if (failed.has(feed)) console.log(`${feed.title} <${feed.url}>\n  ${results[index].problem}`);
  });
  console.log(`${feeds.length - failed.size} of ${feeds.length} feeds work.`);

  const pruned = topics.map((topic) => ({
    ...topic,
    feeds: topic.feeds.filter((feed) => !failed.has(feed)),
  }));
  if (!process.argv.includes("--prune")) {
    process.exitCode = failed.size > 0 ? 1 : 0;
  } else if (
    failed.size > feeds.length * MAX_PRUNED_SHARE ||
    pruned.some((topic) => topic.feeds.length === 0)
  ) {
    console.error("Too many failures to prune safely; the catalog was not changed.");
    process.exitCode = 1;
  } else {
    writeFileSync(CATALOG, `${JSON.stringify(pruned, null, 2)}\n`);
  }
}
