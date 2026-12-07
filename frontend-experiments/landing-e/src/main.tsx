import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { RouterProvider } from "react-router/dom";
import { PRIMARY } from "@exp/shared";
import { createAppRouter } from "./router";
import "./app.css";

const router = createAppRouter();

// antd's sm/lg breakpoints (576/992) moved to Tailwind's (640/1024) so the card grid
// switches columns at the same widths as F.
const BREAKPOINTS = {
  screenXSMax: 639,
  screenSM: 640,
  screenSMMin: 640,
  screenMDMax: 1023,
  screenLG: 1024,
  screenLGMin: 1024,
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfigProvider theme={{ token: { colorPrimary: PRIMARY, ...BREAKPOINTS } }}>
      <RouterProvider router={router} />
    </ConfigProvider>
  </StrictMode>
);
