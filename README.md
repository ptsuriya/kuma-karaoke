# KUMA Karaoke Studio

KUMA Karaoke Studio is a karaoke host application built around a Tauri desktop host, React/Vite user and admin panels, and a Supabase-backed remote server that keeps song requests and session events durable and replayable. The repository is a pnpm + Cargo monorepo spanning the Rust audio engine, the shared protocol and sync packages, the LAN server, and the web surfaces; see [docs/PLAN.md](docs/PLAN.md) for the full implementation plan, guardrails, and ticket breakdown.
