import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

function render() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

// In a plain browser during development, stand in for the Rust side.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  void import("./dev/mockTauri").then(render);
} else {
  render();
}
