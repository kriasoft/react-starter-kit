/** @file Demo server: `bun --filter @repo/ws-protocol example`. */

import { createBunHandler } from "@ws-kit/bun";
import { memoryPubSub } from "@ws-kit/memory";
import { withPubSub } from "@ws-kit/pubsub";

import { NotificationMessage } from "./messages";
import { createWsRouter } from "./router";

const router = createWsRouter().plugin(withPubSub({ adapter: memoryPubSub() }));

const { fetch: handleWebSocket, websocket } = createBunHandler(router, {
  authenticate() {
    return { connectedAt: Date.now() };
  },
});

const server = Bun.serve({
  port: 3000,

  fetch(req, server) {
    const url = new URL(req.url);

    if (url.pathname === "/ws") {
      return handleWebSocket(req, server);
    }

    // Reaches only clients a handler has subscribed; this demo subscribes none.
    if (url.pathname === "/broadcast" && req.method === "POST") {
      router.publish("notifications", NotificationMessage, {
        level: "info",
        message: "Hello, subscribers!",
      });
      return new Response("Published");
    }

    return new Response(
      `
WebSocket Server Example

Connect to ws://localhost:3000/ws

Try sending:
- {"type": "PING", "meta": {}, "payload": {}}
- {"type": "ECHO", "meta": {}, "payload": {"text": "Hello"}}
- {"type": "GET_USER", "meta": {"correlationId": "1"}, "payload": {"id": "123"}}

Publish to the "notifications" topic:
- curl -X POST http://localhost:3000/broadcast
    `,
      {
        headers: { "content-type": "text/plain" },
      },
    );
  },

  websocket,
});

console.log(`
WebSocket server running at:
   HTTP: http://localhost:${server.port}
   WebSocket: ws://localhost:${server.port}/ws

Test with:
   wscat -c ws://localhost:${server.port}/ws
`);
