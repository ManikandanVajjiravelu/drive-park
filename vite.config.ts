import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";

// Load all env vars (including non-VITE_ ones) into process.env for server routes.
Object.assign(process.env, loadEnv(process.env.NODE_ENV ?? "development", process.cwd(), ""));

export default defineConfig(({ command, mode }) => {
  // Inline VITE_* vars into the bundle. Vite's default `envPrefix` is "VITE_", so
  // `import.meta.env.VITE_*` works in client and server code without extra config.
  const envDefine: Record<string, string> = {};
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), "VITE_"))) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  // `vite build --mode development` ships a debuggable build; keep function names.
  const isDevBuild = command === "build" && mode === "development";

  return {
    define: envDefine,
    ...(isDevBuild
      ? {
          environments: {
            client: { define: { "process.env.NODE_ENV": JSON.stringify("development") } },
          },
          esbuild: { keepNames: true },
        }
      : {}),
    // Native CSS pipeline (nesting, color-mix) â€” keep parity with the previous config.
    css: { transformer: "lightningcss" },
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "src"),
        "entities/lib/decode.js": path.resolve(
          import.meta.dirname,
          "node_modules/entities/lib/decode.js",
        ),
        "entities/lib/encode.js": path.resolve(
          import.meta.dirname,
          "node_modules/entities/lib/encode.js",
        ),
        entities: path.resolve(import.meta.dirname, "node_modules/entities"),
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      ignoreOutdatedRequests: true,
    },
    plugins: [
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        importProtection: {
          behavior: "error",
          client: { files: ["**/server/**"], specifiers: ["server-only"] },
        },
        // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
        server: { entry: "server" },
      }),
      // Build only: bundle the SSR server for Cloudflare Workers (matches the
      // deployment target â€” wrangler.json with the ASSETS binding for .output/public).
      ...(command === "build"
        ? [
            nitro({
              preset: "cloudflare-module",
              // process.env is populated from Worker vars/secrets only when nodejs_compat
              // is enabled AND the compatibility date is on/after 2025-04-01.
              compatibilityDate: "2025-04-01",
              cloudflare: {
                nodeCompat: true,
                deployConfig: true,
                // Nitro's generated config otherwise replaces the deployed version's
                // bindings; keep the dashboard vars/secrets the Worker relies on.
                wrangler: { keep_vars: true },
              },
            }),
          ]
        : []),
      viteReact(),
    ],
    server: {
      host: "::",
      port: 8080,
      // Editors write through temp files; debounce reloads so dev does not thrash.
      watch: { awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 100 } },
    },
  };
});
