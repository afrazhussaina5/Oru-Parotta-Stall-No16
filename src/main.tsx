import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "framer-motion";
import "@fontsource-variable/dm-sans/index.css";
import "@fontsource/lilita-one/400.css";
import "@fontsource/noto-sans-telugu";
import "./style.css";
import Store from "./Store";
const Staff = lazy(() => import("./Staff"));
const path = location.pathname;
if (/^\/kitchen\/?$/.test(path)) location.replace("/admin");
if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <Suspense fallback={<p className="loading">Loading LIVE PAROTTA…</p>}>
      {/^\/admin\/?$/.test(path) ? (
        <Staff />
      ) : (
        <Store />
      )}
    </Suspense>
  </MotionConfig>,
);
