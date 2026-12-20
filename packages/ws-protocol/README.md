# WebSocket Protocol

Type-safe WebSocket protocol definitions using [WS-Kit](https://github.com/kriasoft/ws-kit).

[Documentation](https://reactstarter.com/recipes/websockets)

## Usage

```typescript
import { Ping } from "@repo/ws-protocol/messages";
import { createWsRouter } from "@repo/ws-protocol/router";

const router = createWsRouter(); // server: pass to a WS-Kit adapter
client.send(Ping, {}); // client: the same schemas
```

Run the demo server with `bun --filter @repo/ws-protocol example`.

## Structure

```bash
messages.ts   # Message schema definitions
router.ts     # Router factory with handlers
example.ts    # Example server
```
