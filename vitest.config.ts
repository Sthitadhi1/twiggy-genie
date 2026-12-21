import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") } },
  test: { env: { PGLITE_MEMORY: "1", DATABASE_URL: "", GOOGLE_GENERATIVE_AI_API_KEY: "" }, testTimeout: 20_000, hookTimeout: 60_000 },
});
