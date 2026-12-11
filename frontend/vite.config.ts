import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import wasm from "vite-plugin-wasm";

const offChain = fileURLToPath(new URL("../off-chain", import.meta.url));

export default defineConfig({
  base: process.env.VITE_BASE ?? "/",
  plugins: [react(), wasm(), nodePolyfills({ include: ["crypto", "stream", "util"], globals: { Buffer: false, global: false, process: false } })],
  resolve: {
    // One copy of Mesh and the library: the one off-chain is pinned and tested with.
    alias: [
      { find: "pullpay-off-chain", replacement: `${offChain}/src/index.ts` },
      { find: /^@meshsdk\/core$/, replacement: `${offChain}/node_modules/@meshsdk/core` },
      { find: "@contracts-library/meshjs", replacement: `${offChain}/node_modules/@contracts-library/meshjs` },
    ],
  },
  define: { global: "globalThis" },
  server: { port: 5173, fs: { allow: [".."] } },
  // Mesh's CBOR package has circular CommonJS requires: evaluate every
  // require lazily and in order, as Node does.
  build: { target: "es2022", commonjsOptions: { strictRequires: true, transformMixedEsModules: true } },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
});
