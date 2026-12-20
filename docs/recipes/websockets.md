# WebSockets

This recipe adds real-time WebSocket communication using the `@repo/ws-protocol` package and [WS-Kit](https://github.com/kriasoft/ws-kit).

## 1. Define a message

Add a new message schema in `packages/ws-protocol/messages.ts`:

```ts
// packages/ws-protocol/messages.ts
import { message, z } from "@ws-kit/zod";

export const ChatMessage = message("CHAT_MESSAGE", {
  channelId: z.string(),
  text: z.string().min(1).max(2000),
  sentAt: z.number(),
});
```

Messages follow the envelope structure `{ type, meta, payload }` and are validated with Zod at runtime. For request/response patterns, use `rpc()` instead:

```ts
import { rpc, z } from "@ws-kit/zod";

export const GetMessages = rpc(
  "GET_MESSAGES",
  { channelId: z.string(), limit: z.number().default(50) },
  "MESSAGES",
  { messages: z.array(z.object({ id: z.string(), text: z.string() })) },
);
```

## 2. Add a handler

Register the message handler in `packages/ws-protocol/router.ts`:

```ts
// packages/ws-protocol/router.ts
import { ChatMessage } from "./messages";

export function createWsRouter(): Router<ConnectionData> {
  const router = createRouter<ConnectionData>()
    .plugin(withZod())
    // ... existing handlers
    .on(ChatMessage, (ctx) => {
      // Broadcast to all clients subscribed to this channel
      ctx.publish(`channel:${ctx.payload.channelId}`, ChatMessage, {
        channelId: ctx.payload.channelId,
        text: ctx.payload.text,
        sentAt: ctx.payload.sentAt,
      });
    });

  return router;
}
```

Publishing requires the pub/sub plugin – see step 3.

## 3. Start the server

`packages/ws-protocol/example.ts` is a runnable demo of the server, with pub/sub enabled:

```bash
bun --filter @repo/ws-protocol example
```

Connect with any WebSocket client (e.g., `wscat -c ws://localhost:3000/ws`) and send:

```json
{"type": "PING", "meta": {}, "payload": {}}
{"type": "ECHO", "meta": {}, "payload": {"text": "Hello"}}
```

A server you deploy is its own app, since `packages/` holds only what is [imported](/adr/0008-workspace-layout). Create `apps/ws` with three files, then run `bun install`:

`apps/ws/package.json`:

```json
{
  "name": "@repo/ws",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "bun run --watch index.ts",
    "typecheck": "tsc --build"
  },
  "dependencies": {
    "@repo/ws-protocol": "workspace:*",
    "@ws-kit/bun": "^0.10.1",
    "@ws-kit/memory": "^0.10.1",
    "@ws-kit/pubsub": "^0.10.2"
  },
  "devDependencies": {
    "@repo/typescript-config": "workspace:*",
    "@types/bun": "^1.5.0",
    "typescript": "~7.1.2"
  }
}
```

`apps/ws/tsconfig.json`:

```json
{
  "extends": "@repo/typescript-config/bun.json",
  "compilerOptions": {
    "noEmit": true,
    "tsBuildInfoFile": "../../.cache/tsconfig/ws.tsbuildinfo"
  },
  "include": ["**/*.ts"],
  "references": [{ "path": "../../packages/ws-protocol" }]
}
```

`apps/ws/index.ts`:

```ts
import { createWsRouter } from "@repo/ws-protocol/router";

import { createBunHandler } from "@ws-kit/bun";
import { memoryPubSub } from "@ws-kit/memory";
import { withPubSub } from "@ws-kit/pubsub";

const router = createWsRouter().plugin(withPubSub({ adapter: memoryPubSub() }));

const { fetch: handleWebSocket, websocket } = createBunHandler(router, {
  authenticate() {
    // Add a `req` parameter to validate the auth token; return connection data
    return { connectedAt: Date.now() };
  },
});

Bun.serve({
  port: 3000,
  fetch(req, server) {
    if (new URL(req.url).pathname === "/ws") {
      return handleWebSocket(req, server);
    }
    return new Response("WebSocket server");
  },
  websocket,
});
```

Add `{ "path": "./apps/ws" }` to `references` in the root `tsconfig.json`, stop the demo, which uses the same port, and start the app with `bun --filter @repo/ws dev`.

For Cloudflare Workers, use `@ws-kit/cloudflare` with Durable Objects instead of `@ws-kit/bun`.

## 4. Connect from the frontend

Add `"@repo/ws-protocol": "workspace:*"` to `dependencies` in `apps/app/package.json`, run `bun install`, and add `{ "path": "../../packages/ws-protocol" }` to `references` in `apps/app/tsconfig.json`.

```ts
import { Ping, Pong, ChatMessage } from "@repo/ws-protocol/messages";

const ws = new WebSocket("ws://localhost:3000/ws");

// Listen for messages
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.type === ChatMessage.type) {
    console.log("Chat:", msg.payload.text);
  }
});

// Send a message
ws.send(
  JSON.stringify({
    type: "CHAT_MESSAGE",
    meta: {},
    payload: {
      channelId: "general",
      text: "Hello!",
      sentAt: Date.now(),
    },
  }),
);
```

For a type-safe client with automatic reconnection, use `@ws-kit/client`:

```bash
bun add --filter @repo/app @ws-kit/client
```

```ts
import { wsClient } from "@ws-kit/client/zod";
import { ChatMessage, GetUser } from "@repo/ws-protocol/messages";

const client = wsClient({
  url: "ws://localhost:3000/ws",
  reconnect: { enabled: true },
});

client.on(ChatMessage, (msg) => {
  console.log("Chat:", msg.payload.text);
});

await client.connect();
client.send(ChatMessage, {
  channelId: "general",
  text: "Hello!",
  sentAt: Date.now(),
});
```

An `rpc()` message takes its response schema and resolves with the typed reply:

```ts
const user = await client.request(GetUser, { id: "123" }, GetUser.response);
console.log(user.payload.name);
```

## Reference

- [WS-Kit documentation](https://github.com/kriasoft/ws-kit) – message schemas, router API, pub/sub
- [Architecture Overview](/architecture/) – worker boundaries and service bindings
- [Add a tRPC Procedure](/recipes/new-procedure) – for HTTP-based API endpoints
