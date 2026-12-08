# frontend-v2

The Texera v2 frontend (real implementation, in progress): a collaborative workflow canvas with a
group chat and agents. Spec: `ideas/wip/texera-v2-collab-agent/` in the workspace repo. UX
reference: `../frontend-v2-mockup/` (reference only).

```sh
npm install
npm run dev        # http://localhost:5173 (proxies /api to the Texera stack, /api/v2 to agent-service-v2 :3002)
npm run typecheck
npm test
npm run lint
```

Signing in needs the Texera backend (`texera-web` on :8080) running.
