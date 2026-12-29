import { execFileSync } from "node:child_process";
import { TLSSocket } from "node:tls";
import { URL, fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { loadEnv, type ProxyOptions } from "vite";
import { defineProject } from "vitest/config";

// Inlined into the client bundle, so nothing secret belongs here. Each entry is
// a hard build requirement – add one only once something reads it.
const publicEnvVars = ["APP_NAME"];

/**
 * Vite configuration.
 * https://vitejs.dev/config/
 */
export default defineProject(({ mode, command, isPreview }) => {
  const envDir = fileURLToPath(new URL("../..", import.meta.url));
  // Checked here, not in the package script, because Vite re-evaluates the
  // config, and rereads the env files, on every restart. Vite runs under Node.
  if (command === "serve" && !isPreview && !process.env.VITEST) {
    execFileSync("bun", ["--no-env-file", "scripts/worktree.ts", "--strict"], {
      cwd: envDir,
      stdio: "inherit",
    });
  }
  const env = loadEnv(mode, envDir, "");

  publicEnvVars.forEach((key) => {
    if (!env[key]) throw new Error(`Missing environment variable: ${key}`);
    process.env[`VITE_${key}`] = env[key];
  });

  return {
    cacheDir: fileURLToPath(new URL("../../.cache/vite-app", import.meta.url)),

    build: {
      // `/_app/` is also in `worker.ts`, `public/_headers` and the site's `APP_PATHS`
      assetsDir: "_app/assets",
      rolldownOptions: {
        output: {
          // Rolldown matches modules by resolved path, not package name.
          // Groups are evaluated in order, so keep them mutually exclusive.
          codeSplitting: {
            groups: [
              {
                name: "react",
                test: /node_modules\/(react|react-dom|scheduler)\//,
              },
              { name: "tanstack", test: /node_modules\/@tanstack\// },
              {
                // Not "ui": Rolldown also names source chunks after their
                // directory, and packages/ui would collide.
                name: "vendor-ui",
                test: /node_modules\/(@radix-ui|class-variance-authority|clsx|tailwind-merge|lucide-react)\//,
              },
            ],
          },
        },
      },
    },

    plugins: [
      tailwindcss(),
      tanstackRouter({
        routesDirectory: "./routes",
        generatedRouteTree: "./lib/routeTree.gen.ts",
        autoCodeSplitting: true,
        // By default, `errorComponent` gets a file of its own too, which cannot load
        // when the connection or a deploy is what failed
        codeSplittingOptions: { defaultBehavior: [["component"]] },
      }),
      // Oxc-based; Vite 8 recommends it over plugin-react-swc when no SWC
      // plugins are in use (one less toolchain in the build).
      react(),
    ],

    server: {
      // Fail when the port is taken: on the next free one, the app would not be
      // at APP_ORIGIN. A deployed origin has no port, so the default applies.
      port: Number(new URL(env.APP_ORIGIN).port) || undefined,
      strictPort: true,
      // The paths the site worker forwards in production. A plain "/api" is a
      // prefix and would also claim an app route such as /api-docs.
      proxy: Object.fromEntries(
        [
          "^/api(/|\\?|$)",
          "^/mcp(\\?|$)",
          "^/\\.well-known/oauth-(protected-resource/mcp|authorization-server/api/auth)(\\?|$)",
        ].map((path) => [
          path,
          {
            target: env.API_ORIGIN,
            changeOrigin: true,
            configure(proxy) {
              proxy.on("proxyReq", (proxyReq, req) => {
                // Forward the frontend's origin to the API server
                // This allows the API to know the actual client origin for:
                // - CORS configuration
                // - Better Auth baseURL and trustedOrigins
                // - Redirect URLs and callbacks
                const proto =
                  req.socket instanceof TLSSocket ? "https" : "http";
                const host = req.headers.host || "";
                const origin = req.headers.origin || `${proto}://${host}`;
                proxyReq.setHeader("x-forwarded-origin", origin);
              });
            },
          } satisfies ProxyOptions,
        ]),
      ),
    },

    test: {
      environment: "happy-dom",
      setupFiles: ["./vitest.setup.ts"],
    },
  };
});
