# frontend-v2-mockup (UX reference only)

> **Reference only.** Unwired UX mockup of the Texera v2 workspace. The real implementation lives in
> `../frontend-v2/`; use this folder for look, layout and interaction reference, not as a code base.

Unwired UX prototype for the Texera v2 collaborative canvas + group chat.
Spec and design rationale: `ideas/wip/texera-v2-collab-agent/` in the workspace repo
(see `10-ux-design.md`).

```sh
npm install
npm run dev      # http://localhost:5174 (5173 is kept free for the real frontend-v2)
```

One workspace layout (formerly "E · Channel": Slack channel + threads, Figma comments, Claude-style agent, Google-Docs-style suggestions). All data is mock
(`src/mock/data.ts`); the agent, collaborators and runs are simulated in `src/sim/agent.ts`.

URL helpers: `?theme=light|dark`, `&g2=0|1`, `&proposal`, `&select=<opId>`, `&ethread=op:<opId>`,
`&comment` (comment tool on), `&say=<text>` (post as you), `&accept` (accept the suggestion).

Operator icons in `public/operator_images/` are copied from `frontend/src/assets/operator_images/`
so nodes look like today's Texera. Some of those icons have unclear provenance
(apache/texera#8984); keep them local to the prototype until that is resolved.

## Assets copied from the Texera frontend (`frontend/src/assets/`)

| Prototype path | Source | Use |
|---|---|---|
| `public/brand/apache-texera-logo.svg`, `-white.svg`, `logo.png`, `full_logo_small.png` | `logos/` | wordmark (light / dark backgrounds) |
| `public/brand/texera-mark.svg` | derived from `apache-texera-logo.svg` (viewBox cropped to the peacock) | nav-rail logo |
| `public/brand/favicon*.png`, `favicon.ico`, `apple-touch-icon.png`, `android-chrome-*.png`, `site.webmanifest` | `logos/` | favicon, PWA manifest (theme color set to the dark canvas) |
| `public/icons/operator-view-result.svg`, `operator-reuse-cache-{valid,invalid}.svg` | `svg/` | Texera's "view result" and result-cache markers next to operators |
| `public/operator_images/*.png` (all 174) | `operator_images/` | operator icons for the catalog and nodes |

Not copied: tutorial GIFs, sample media, notebook-migration diagrams, ORCID/Apple login logos,
`card_background.svg`, screenshots.
