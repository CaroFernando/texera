import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { RouterProvider } from "react-router/dom";
import { PRIMARY } from "@exp/shared";
import { createAppRouter } from "./router";
import "./app.css";

const router = createAppRouter();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfigProvider theme={{ token: { colorPrimary: PRIMARY } }}>
      <RouterProvider router={router} />
    </ConfigProvider>
  </StrictMode>
);
