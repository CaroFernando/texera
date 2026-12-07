import { useState, type ReactNode } from "react";
import { useData } from "@exp/shared/react";
import { Avatar, Button, Flex, Input, Layout, Menu, type MenuProps } from "antd";
import {
  DatabaseOutlined,
  ExperimentOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  ProjectOutlined,
  SearchOutlined,
  UsergroupAddOutlined,
} from "@ant-design/icons";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import {
  BUILD_LABEL,
  NAV_HEIGHT,
  SIDER_COLLAPSED_WIDTH,
  SIDER_WIDTH,
  abbreviate,
  getCurrentUser,
  paths,
  shellLayout,
  shellQueries,
  type HubIcon,
  type HubTab,
} from "@exp/shared";

// Same structure as DashboardComponent: nz-sider (light, collapsible to 45px) with an
// inline nz-menu, then a 70px nav bar with the search box and Sign in. antd's Sider and
// Menu are the React counterparts of ng-zorro's, so this is close to a straight port.

const ICONS: Record<HubIcon, ReactNode> = {
  home: <HomeOutlined />,
  project: <ProjectOutlined />,
  database: <DatabaseOutlined />,
  model: <ExperimentOutlined />,
};

const tabPath = (t: HubTab) => (t.type ? paths.hubResults(t.type) : paths.home);

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  // Below md the sider hides completely, like F's offcanvas sidebar on mobile.
  const [mobile, setMobile] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: settings } = useData(shellQueries.publicSettings());
  const shell = shellLayout(settings);
  const user = getCurrentUser();

  const items: MenuProps["items"] = [
    ...(shell.hubEnabled
      ? [
          {
            key: "hub",
            icon: <UsergroupAddOutlined />,
            label: "Hub",
            children: shell.hubTabs.map(t => ({
              key: tabPath(t),
              icon: ICONS[t.icon],
              title: t.tooltip,
              label: <Link to={tabPath(t)}>{t.label}</Link>,
            })),
          },
        ]
      : []),
    ...(shell.aboutEnabled
      ? [{ key: paths.about, icon: <InfoCircleOutlined />, label: <Link to={paths.about}>About</Link> }]
      : []),
  ];
  // nzMatchRouter: highlight the item whose route is active.
  const selected = [paths.home, paths.about, ...shell.hubTabs.map(tabPath)].filter(p =>
    p === paths.home ? pathname === p : pathname.startsWith(p)
  );

  return (
    <Layout style={{ height: "100vh" }}>
      <Layout.Sider
        theme="light"
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint="md"
        onBreakpoint={setMobile}
        width={SIDER_WIDTH}
        collapsedWidth={mobile ? 0 : SIDER_COLLAPSED_WIDTH}>
        <Flex align="center" justify="center" style={{ height: NAV_HEIGHT }}>
          {collapsed ? (
            <img alt="mini-logo" src={shell.miniLogo} style={{ width: 32, height: 32, objectFit: "contain" }} />
          ) : (
            <img alt="logo" src={shell.logo} style={{ height: 50 }} />
          )}
        </Flex>
        <Menu
          mode="inline"
          items={items}
          selectedKeys={selected}
          defaultOpenKeys={["hub"]}
          style={{ height: `calc(100vh - ${NAV_HEIGHT}px - 48px)`, overflowX: "hidden", overflowY: "auto", border: "none" }}
        />
        <span style={{ pointerEvents: "none", position: "absolute", bottom: 5, left: 5, zIndex: 5, fontSize: "0.4em", color: "#6b7280" }}>
          {BUILD_LABEL} · variant E
        </span>
      </Layout.Sider>

      <Layout style={{ minWidth: 0, borderLeft: "1px solid #f0f0f0" }}>
        <Flex align="center" justify="space-between" style={{ height: NAV_HEIGHT, padding: "10px 15px", background: "#fff" }}>
          <Input
            size="large"
            placeholder="Search"
            prefix={<SearchOutlined style={{ color: "#888" }} />}
            style={{ flex: 1, marginRight: 10 }}
            onPressEnter={e => {
              const q = e.currentTarget.value.trim();
              navigate(q ? `${paths.search}?q=${encodeURIComponent(q)}` : paths.search);
            }}
          />
          {user ? (
            <Avatar style={{ margin: "0 24px", backgroundColor: "#6b7280" }}>{abbreviate(user.name)}</Avatar>
          ) : (
            <Link to={paths.login}>
              <Button type="primary" size="large" style={{ margin: "0 8px", borderRadius: 4, padding: "0 36px" }}>
                Sign in
              </Button>
            </Link>
          )}
        </Flex>
        <Layout.Content style={{ position: "relative", minHeight: 0, flex: 1, overflowY: "auto", background: "#fff" }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
