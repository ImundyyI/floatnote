import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

export default defineConfig({
  plugins: [react()],
  // Shown in the sidebar footer. The release workflow stamps the real version first.
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Tauri loads this exact port, so fail instead of silently moving to another one.
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // WebKitGTK on Linux and Safari on iPhone set the lower bound.
  build: { target: ["es2022", "safari16.4"] },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    setupFiles: ["src/test-setup.ts"],
  },
});
