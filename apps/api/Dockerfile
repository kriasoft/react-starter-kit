# The API as a Bun server; see server.ts. Build from the repository root:
# bun api:build:docker

# Keep both stages in step with "packageManager" in the root package.json.
FROM oven/bun:1.5.0-slim AS build
WORKDIR /repo
COPY . .
# The root `postinstall` script gives Git worktrees their own ports; there is
# no Git checkout here.
RUN bun install --frozen-lockfile --ignore-scripts --filter @repo/api
RUN bun --cwd apps/api build

# The bundle needs no node_modules. Bun runs as PID 1 and handles the signals.
FROM oven/bun:1.5.0-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/apps/api/dist/server.js /repo/apps/api/dist/server.js.map ./
USER bun
EXPOSE 8080
CMD ["bun", "server.js"]
