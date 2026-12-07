import { Avatar, Card, Col, Flex, Row, Skeleton, Typography } from "antd";
import { Link } from "react-router";
import { useData } from "@exp/shared/react";
import { abbreviate, defaultCover, entryLink, formatDate, hubQueries, type HubEntry } from "@exp/shared";

const GREY = { backgroundColor: "#6b7280" };
// 1 / 2 / 4 columns, like F's grid-cols-1 sm:grid-cols-2 lg:grid-cols-4.
const CARD_SPAN = { xs: 24, sm: 12, lg: 6 };

function Cover({ entry }: { entry: HubEntry }) {
  const { data } = useData(hubQueries.cover(entry));
  return (
    <div style={{ position: "relative", height: 150, overflow: "hidden" }}>
      <img
        alt=""
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
        src={data ?? defaultCover}
        onError={e => (e.currentTarget.src = defaultCover)}
      />
      <Avatar style={{ ...GREY, position: "absolute", bottom: 10, left: 10 }} gap={4}>
        {entry.id}
      </Avatar>
    </div>
  );
}

function EntityCard({ entry, currentUid }: { entry: HubEntry; currentUid?: number }) {
  return (
    <Link to={entryLink(entry, currentUid)} className="card-link">
      <Card
        hoverable
        cover={<Cover entry={entry} />}
        className="entity-card"
        styles={{ body: { padding: 0, display: "flex", flexDirection: "column", flex: 1 } }}>
        <Typography.Title level={5} ellipsis style={{ margin: "10px 0", padding: "0 16px", textAlign: "center", fontWeight: 400 }}>
          {entry.name}
        </Typography.Title>
        <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ margin: 0, padding: "0 16px" }}>
          {entry.description || "No description available"}
        </Typography.Paragraph>
        <Flex justify="space-between" align="center" style={{ marginTop: "auto", padding: "10px 16px", borderTop: "1px solid #f3f4f6" }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Edited: {formatDate(entry.lastModifiedTime)}
          </Typography.Text>
          <Avatar
            style={GREY}
            src={entry.ownerAvatar ? <img src={entry.ownerAvatar} referrerPolicy="no-referrer" alt="" /> : undefined}>
            {abbreviate(entry.ownerName)}
          </Avatar>
        </Flex>
      </Card>
    </Link>
  );
}

export function BrowseSection(props: { title: string; entries?: HubEntry[]; loading: boolean; currentUid?: number }) {
  const { title, entries, loading, currentUid } = props;
  // Like the Angular section: render nothing for an empty bucket.
  if (!loading && !entries?.length) return null;
  return (
    <Flex vertical align="flex-start" style={{ width: "100%", padding: 20 }}>
      <Typography.Title level={3} style={{ width: "100%", margin: "0 0 20px", paddingLeft: 10, fontWeight: 400 }}>
        {title}
      </Typography.Title>
      {/* stretch so the gutter's -5px margins widen the row instead of shrinking the cards */}
      <Row gutter={[10, 10]} style={{ alignSelf: "stretch", maxWidth: 1360 }}>
        {loading
          ? Array.from({ length: 4 }, (_, i) => (
              <Col key={i} {...CARD_SPAN}>
                <Card style={{ margin: 10 }} cover={<Skeleton.Node active style={{ height: 150, width: "100%" }} />}>
                  <Skeleton active paragraph={{ rows: 2 }} />
                </Card>
              </Col>
            ))
          : entries!.map(e => (
              <Col key={`${e.type}:${e.id}`} {...CARD_SPAN} style={{ display: "flex" }}>
                <EntityCard entry={e} currentUid={currentUid} />
              </Col>
            ))}
      </Row>
    </Flex>
  );
}
