# agent-service-v2

Texera v2 agent service (prototype): realtime collaboration, group chat and agents. Spec:
`ideas/wip/texera-v2-collab-agent/` in the workspace repo. `protocol/` holds the zod schemas shared
with `../frontend-v2`.

```sh
npm install
npm run dev        # http://localhost:3002/api/v2/health
npm run typecheck
npm test
npm run lint
npm run db:generate   # drizzle-kit: SQL migration from src/db/schema.ts
npm run db:migrate    # apply migrations + seed to DATABASE_URL (schema texera_v2)
```

Defaults: `DATABASE_URL=postgres://texera:password@localhost:5432/texera_db`, `PORT=3002`.

## Collaboration (M1)

WebSocket `/api/v2/collab` (Hocuspocus), one room per workflow (`wf:<wid>`). Clients authenticate with
their Texera token; access and read-only status come from Texera (`GET /api/workflow/{wid}`). The
room's Yjs doc uses the Angular app's exact encoding and is persisted through Texera's
`/api/workflow/persist` (debounced), plus the Yjs state in `texera_v2.workflow_doc`. Edits are
recorded per author in `texera_v2.change_event` (`GET /api/v2/workflows/:wid/changes`).

Known demo limitations:

- Authorization is checked when a socket connects, not again while it stays open (token expiry,
  revoked shares).
- Saves use the token of the last writer in the room.
- A public-only viewer joining a room a writer already has open sees the live content, not
  Texera's pinned public copy.
- Presence (name/color) is set by the client.
- The Angular app and frontend-v2 don't live-sync with each other (different collaboration
  servers); editing the same workflow in both at once means the last save wins.
