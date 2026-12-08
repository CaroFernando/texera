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
