import { WEB_MODE } from "./web/mode";
import React from "react";
import ReactDOM from "react-dom/client";
import { IS_STAGE_VIEW } from "./stage/bus";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// Loaded only once the page is ready for it: the console reads its settings as it loads.
async function render() {
  // The TV window shows only the stage; the main window is the console.
  if (new URLSearchParams(window.location.search).get("view") === "engine") {
    const { EngineWindow } = await import("./web/EngineWindow");
    root.render(<EngineWindow />);
  } else if (IS_STAGE_VIEW) {
    const { StageWindow } = await import("./stage/StageWindow");
    root.render(<React.StrictMode><StageWindow /></React.StrictMode>);
  } else {
    const { default: App } = await import("./App");
    root.render(<React.StrictMode><App /></React.StrictMode>);
  }
}

if (WEB_MODE) {
  void import("./web/boot").then(({ startInBrowser }) => startInBrowser(root));
} else if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  // In a plain browser during development, stand in for the Rust side.
  void import("./dev/mockTauri").then(render);
} else {
  void render();
}
