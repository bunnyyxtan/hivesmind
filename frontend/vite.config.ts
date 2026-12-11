import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

import { cloudflare } from "@cloudflare/vite-plugin";

// The Cloudflare plugin starts workerd, which the static dev server does not need (and some machines block it).
export default defineConfig(({ command }) => ({
  plugins: [react(), command === "build" && cloudflare()],
  server: {
    // the rules module lives one level up, shared with the contract tests
    fs: { allow: [".."] },
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
}));
