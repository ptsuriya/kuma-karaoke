import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";

function App() {
  const [pingResult, setPingResult] = useState("");

  async function ping() {
    setPingResult(await invoke("ping"));
  }

  return (
    <main className="container">
      <h1>KUMA Karaoke Studio - Desktop Host (D01 scaffold)</h1>
      <button type="button" onClick={ping}>
        Ping
      </button>
      <p>{pingResult}</p>
    </main>
  );
}

export default App;
