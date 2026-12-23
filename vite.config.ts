// The whole toolchain, through Vite+ (`vp`):
//   vp build   the phone's page (app/ui/index.html and its script) → app/ui/dist/ (served by src/server.ts)
//   vp pack    the app, one file, its dependencies in → dist/app/virtaudio.mjs (all but koffi: a native library)
//   vp check   format (Oxfmt), lint (Oxlint) and type-check (TypeScript 7) — at commit (.vite-hooks/pre-commit)
//   vp lint    lint and type-check, no formatting: while editing
//   vp test    the tests (Vitest), tests/*.test.ts

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const ui = fileURLToPath(new URL("./app/ui/", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

export default defineConfig({
  root: ui,
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022", // the browser of a phone not updated lately
    modulePreload: false, // one script
  },
  pack: {
    entry: { virtaudio: "app/main.ts" },
    outDir: "dist/app",
    format: "esm",
    platform: "node",
    target: "node24",
    define: { __APP_VERSION__: JSON.stringify(version) },
    clean: true,
    dts: false,
    // dependencies bundled in; koffi finds its binary beside its own files, so it stays a package (the Flatpak
    // copies it: docs/packaging.md)
    deps: { alwaysBundle: [/^(?!koffi$|node:).*/], neverBundle: ["koffi"], onlyBundle: false },
  },
  fmt: {
    printWidth: 110,
    ignorePatterns: ["app/ui/dist/**", "dist/**", "distro/**", "pnpm-lock.yaml", "*.md"],
  },
  lint: {
    ignorePatterns: ["app/ui/dist/**", "dist/**"],
    options: { typeAware: true, typeCheck: true },
    rules: {
      "typescript/no-base-to-string": "off",
      "typescript/restrict-template-expressions": "off",
    },
    overrides: [{ files: ["tests/**"], rules: { "typescript/require-array-sort-compare": "off" } }],
  },
  // formatted, linted and type-checked when committed (.vite-hooks/pre-commit), not while editing
  staged: { "*": "vp check --fix" },
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["tests/*.test.ts"],
  },
});
