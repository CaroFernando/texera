import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { createChartRenderer } from "./chart";
const PROBE = `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=file:///etc/hostname"></head><body><script>location="file:///etc/hostname"</script><iframe src="file:///etc/hostname"></iframe></body></html>`;
it("dump", async () => {
  const r = createChartRenderer({ chromePath: "google-chrome", timeoutMs: 60000 });
  const p = await r.renderHtml(PROBE);
  const b = await r.renderHtml(`<!doctype html><html><body style="margin:0"></body></html>`);
  writeFileSync(
    "/tmp/claude-1000/-home-fcaro-Documents-code-texera-agent-dev/abc6c7b6-0648-4e22-ac1a-ec61d95bc79d/scratchpad/exp/probe-render.png",
    p!.png,
  );
  writeFileSync(
    "/tmp/claude-1000/-home-fcaro-Documents-code-texera-agent-dev/abc6c7b6-0648-4e22-ac1a-ec61d95bc79d/scratchpad/exp/blank-render.png",
    b!.png,
  );
});
