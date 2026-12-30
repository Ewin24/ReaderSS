/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";
import { cloudflare } from "@cloudflare/vite-plugin";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // Runs the actual Worker (worker/index.ts, reading wrangler.toml) inside
    // Vite's own dev server via workerd, so `npm run dev` serves the app AND
    // `/api/*` on one origin/port with HMR intact. Without this, `vite` alone
    // has no `/api/feed` route — any request to it falls through to Vite's
    // own SPA history-fallback and returns `index.html` with a 200, which the
    // client then hands to the feed parser as if it were feed content (the
    // exact bug `RELAY_UNAVAILABLE` in `relayFeedSource.ts` now detects and
    // reports honestly instead of silently mis-parsing).
    //
    // Excluded under Vitest (`process.env.VITEST`): the plugin validates every
    // Vite "environment" at config-resolve time and rejects Vitest's own
    // `worker`/`domain` node-environment `resolve.external` node-builtins
    // list as incompatible with a Cloudflare Worker environment. Vitest never
    // needs the plugin anyway — `worker/**` tests call `handleFeedRequest`
    // directly with `new Request()` and stub `fetch`; no live Worker or dev
    // server is involved in the test run.
    ...(process.env.VITEST ? [] : [cloudflare()]),
    preact(),
    VitePWA({
      // A new version takes over on the next load. "prompt" needs a UI that asks
      // for it; without one, an old version stayed until every tab was closed.
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      injectRegister: "script",
      // Said here because the plugin only adds it for other `injectRegister`
      // values; without it a new version waits until every tab is closed.
      workbox: { skipWaiting: true },
      manifest: {
        name: "ReaderSS",
        short_name: "ReaderSS",
        description: "A lightweight, offline-capable RSS reader",
        // The identity of apps installed when the reader lived at "/".
        id: "/",
        start_url: "/app/",
        scope: "/",
        display: "standalone",
        theme_color: "#111111",
        background_color: "#111111",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  build: {
    outDir: "dist",
  },
  // Two pages: the landing at "/" and the reader at "/app/". Client only, the
  // Worker has its own entry.
  environments: {
    client: { build: { rollupOptions: { input: ["index.html", "app/index.html"] } } },
  },
  test: {
    // The coverage threshold is enforced here, not merely documented, so
    // `npm run test:coverage` actually FAILS below 70% rather than the
    // number being a claim nothing checks.
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 70,
        branches: 70,
        functions: 70,
        lines: 70,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "domain",
          environment: "node",
          include: ["src/domain/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "app",
          environment: "jsdom",
          setupFiles: ["src/test/setup.ts"],
          // Whole-app flows: on a slow CI machine 5 s is less than they take.
          testTimeout: 15_000,
          include: ["src/{adapters,services,ui,app,styles,landing}/**/*.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        test: {
          name: "worker",
          environment: "node",
          include: ["worker/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "shared",
          environment: "node",
          include: ["shared/**/*.test.ts"],
        },
      },
    ],
  },
});
