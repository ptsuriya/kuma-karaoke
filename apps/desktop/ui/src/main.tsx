import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { IS_STAGE_VIEW } from "./stage/bus";
import { StageWindow } from "./stage/StageWindow";

function render() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      {/* The TV window shows only the stage; the main window is the console. */}
      {IS_STAGE_VIEW ? <StageWindow /> : <App />}
    </React.StrictMode>,
  );
}

// In a plain browser during development, stand in for the Rust side.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  void import("./dev/mockTauri").then(render);
} else {
  render();
}
