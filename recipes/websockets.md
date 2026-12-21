---
url: /recipes/websockets.md
---
# WebSockets

This recipe adds real-time WebSocket communication using the `@repo/ws-protocol` package and [WS-Kit](https://github.com/kriasoft/ws-kit).

## 1. Define the messages

Add two messages to `packages/ws-protocol/messages.ts`, one to join a channel and one to post in it:

```ts
// packages/ws-protocol/messages.ts
export const JoinChannel = message("JOIN_CHANNEL", { channelId: z.string() });

export const ChatMessage = message("CHAT_MESSAGE", {
  channelId: z.string(),
  text: z.string().min(1).max(2000),
  sentAt: z.number(),
});
```

On the wire each message is `{ type, meta, payload }`, validated with Zod at runtime. For request/response patterns use `rpc()`, as `GetUser` in the same file does.

## 2. Create the server

A server you deploy is its own app, since `packages/` holds only what is [imported](/adr/0008-workspace-layout). Create `apps/ws` with three files.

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
import { ChatMessage, JoinChannel } from "@repo/ws-protocol/messages";
import { createWsRouter } from "@repo/ws-protocol/router";
import { createBunHandler } from "@ws-kit/bun";
import { memoryPubSub } from "@ws-kit/memory";
import { withPubSub } from "@ws-kit/pubsub";

// Handlers added after withPubSub() get `ctx.topics` and `ctx.publish`.
const router = createWsRouter()
  .plugin(withPubSub({ adapter: memoryPubSub() }))
  .on(JoinChannel, async (ctx) => {
    // Check here that this user may read the channel.
    await ctx.topics.subscribe(`channel:${ctx.payload.channelId}`);
  })
  .on(ChatMessage, async (ctx) => {
    // Check here that this user may post in the channel.
    await ctx.publish(
      `channel:${ctx.payload.channelId}`,
      ChatMessage,
      ctx.payload,
    );
  });

// Accepts every connection. To require sign-in, pass `authenticate(req)`:
// return `{ userId }` for a valid session, or undefined to reject with 401.
const { fetch: handleWebSocket, websocket } = createBunHandler(router);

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

Add `{ "path": "./apps/ws" }` to `references` in the root `tsconfig.json`, then install and start it:

```bash
bun install
bun --filter @repo/ws dev
```

`memoryPubSub()` reaches only clients connected to the same process. For Cloudflare Workers, use `@ws-kit/cloudflare` with Durable Objects instead of `@ws-kit/bun`.

## 3. Connect from the frontend

Add `"@repo/ws-protocol": "workspace:*"` to `dependencies` in `apps/app/package.json` and `{ "path": "../../packages/ws-protocol" }` to `references` in `apps/app/tsconfig.json`, then install the client:

```bash
bun add --filter @repo/app @ws-kit/client
```

```ts
// apps/app/lib/chat.ts
import { ChatMessage, JoinChannel } from "@repo/ws-protocol/messages";
import { wsClient } from "@ws-kit/client/zod";

const client = wsClient({ url: "ws://localhost:3000/ws" });

client.on(ChatMessage, (msg) => {
  console.log("Chat:", msg.payload.text);
});

// The client reconnects on its own, but a subscription ends with its
// connection, so join again each time it opens.
client.onState((state) => {
  if (state === "open") client.send(JoinChannel, { channelId: "general" });
});

await client.connect();

client.send(ChatMessage, {
  channelId: "general",
  text: "Hello!",
  sentAt: Date.now(),
});
```

To try it, add `void import("#lib/chat");` to `apps/app/index.tsx` and open the browser console; a dynamic import keeps the top-level `await` from delaying the app. Everyone in the channel receives the message, the sender included. To leave the sender out, pass `{ excludeSelf: true }` as the last argument of `ctx.publish()`.

An `rpc()` message takes its response schema and resolves with the typed reply. In the same file, with `GetUser` added to the first import:

```ts
const user = await client.request(GetUser, { id: "123" }, GetUser.response);
console.log(user.payload.name);
```

## Reference

* [WS-Kit documentation](https://github.com/kriasoft/ws-kit) – message schemas, router API, pub/sub
* [Architecture Overview](/architecture/) – worker boundaries and service bindings
* [Add a tRPC Procedure](/recipes/new-procedure) – for HTTP-based API endpoints
