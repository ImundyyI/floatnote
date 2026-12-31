import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

/**
 * Adds the service worker, which keeps the web version working offline, with the list of files to keep.
 * @returns The plugin.
 */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    apply: "build",
    writeBundle({ dir }, bundle) {
      const files = [...Object.keys(bundle), ...readdirSync("public")]
        // Every browser that runs the app reads WOFF2, so the older font formats are not needed.
        .filter((file) => !/\.(woff|ttf|map)$/.test(file) && file !== "sw.js")
        .sort();
      const code = readFileSync("scripts/service-worker.js", "utf8");
      const hash = createHash("sha256").update(code);
      for (const file of files) hash.update(file).update(readFileSync(join(dir!, file)));
      // Servers send "/index.html" on to "/", and a service worker may not answer with that.
      const paths = files.map((file) => (file === "index.html" ? "/" : `/${file}`));
      writeFileSync(
        join(dir!, "sw.js"),
        code.replace('["__FILES__"]', JSON.stringify(paths)).replace("__VERSION__", hash.digest("hex").slice(0, 16)),
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Shown in the sidebar footer. The release workflow stamps the real version first.
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Tauri loads this exact port, so fail instead of silently moving to another one.
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // WebKitGTK on Linux and Safari on iPhone set the lower bound.
  build: {
    target: ["es2022", "safari16.4"],
    // The sync server, which also hands out the web version, already uses "/assets" for images.
    assetsDir: "static",
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "app",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
          setupFiles: ["src/test-setup.ts"],
        },
      },
      // Runs the sync server in Cloudflare's local runtime, which needs Node rather than a pretend browser.
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["server/**/*.test.ts"],
          // These start a server and send hundreds of requests, which takes a busy machine longer than the usual 5 seconds.
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
