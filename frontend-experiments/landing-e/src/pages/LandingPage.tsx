import { Alert, Flex, Typography } from "antd";
import { Link } from "react-router";
import { useData } from "@exp/shared/react";
import { LANDING_SECTIONS, getCurrentUser, hubQueries, paths, type EntityType } from "@exp/shared";
import { BrowseSection } from "../components/BrowseSection";

function CountLink({ type, label }: { type: EntityType; label: string }) {
  const { data } = useData(hubQueries.count(type));
  return (
    <Link to={paths.hubResults(type)}>
      {data ?? 0} {label}
    </Link>
  );
}

function Section({ index }: { index: number }) {
  const s = LANDING_SECTIONS[index];
  const uid = getCurrentUser()?.uid;
  // Both workflow sections use the same query key, so this is one request.
  const { data, isPending, error } = useData(hubQueries.tops(s.type, s.actions, uid));
  if (error) return <Alert style={{ margin: "8px 20px" }} type="error" showIcon title={`${s.title}: ${error.message}`} />;
  return <BrowseSection title={s.title} entries={data?.[s.action]} loading={isPending} currentUid={uid} />;
}

export function LandingPage() {
  return (
    <Flex vertical align="center" className="landing">
      <div style={{ width: "100%", maxWidth: 1400, marginTop: 20, padding: "20px 0" }}>
        <div style={{ maxWidth: 500 }}>
          <Typography.Title style={{ margin: 0, fontSize: 40, fontWeight: 700 }}>Texera Hub</Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 20, fontSize: 13, fontWeight: 300 }}>
            Join our community to explore public workflows, collaborate with others, and enhance your data analytics
            capabilities. Access <CountLink type="workflow" label="workflows" />,{" "}
            <CountLink type="dataset" label="datasets" /> and <CountLink type="model" label="models" /> provided by
            Texera and our community.
          </Typography.Paragraph>
        </div>
      </div>
      <div style={{ width: "100%", maxWidth: 1400 }}>
        {LANDING_SECTIONS.map((s, i) => (
          <Section key={s.title} index={i} />
        ))}
      </div>
    </Flex>
  );
}
