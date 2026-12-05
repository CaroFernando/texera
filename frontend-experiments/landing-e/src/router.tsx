import { createBrowserRouter } from "react-router";
import { prefetch } from "@exp/shared/react";
import { ENTITY_TYPES, LANDING_SECTIONS, getCurrentUser, hubQueries } from "@exp/shared";
import { AppShell } from "./components/AppShell";
import { LandingPage } from "./pages/LandingPage";
import { HubResultsPage } from "./pages/HubResultsPage";
import { EntityPage } from "./pages/EntityPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { AboutPage, LoginPage, SearchPage } from "./pages/StubPages";

// Loaders only start the fetches (no await), so navigation is instant and the
// page shows its own loading state, like the Angular page does. Data is read in
// components with useData against the same cache.
export function createAppRouter() {
  return createBrowserRouter([
    {
      element: <AppShell />,
      errorElement: <NotFoundPage />,
      children: [
        {
          index: true,
          element: <LandingPage />,
          loader: () => {
            const uid = getCurrentUser()?.uid;
            for (const type of ENTITY_TYPES) prefetch(hubQueries.count(type));
            for (const s of LANDING_SECTIONS) prefetch(hubQueries.tops(s.type, s.actions, uid));
            return null;
          },
        },
        { path: "about", element: <AboutPage /> },
        { path: "login", element: <LoginPage /> },
        { path: "search", element: <SearchPage /> },
        { path: "hub/:type/result", element: <HubResultsPage /> },
        { path: "hub/:type/result/detail/:id", element: <EntityPage scope="hub" /> },
        { path: "user/:type/:id", element: <EntityPage scope="user" /> },
        { path: "*", element: <NotFoundPage /> },
      ],
    },
  ]);
}
