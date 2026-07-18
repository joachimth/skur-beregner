import { defineConfig } from "vite";

// Base path for GitHub Pages project site: https://joachimth.github.io/skur-beregner/
export default defineConfig({
  base: "/skur-beregner/",
  build: {
    outDir: "dist",
    sourcemap: false,
  },
  test: {
    globals: true,
    environment: "node",
  },
});
