# KUMA Karaoke Studio — Agent Guardrails

See [docs/PLAN.md](docs/PLAN.md) for the full implementation plan,
[docs/ARCHITECTURE_AMENDMENT.md](docs/ARCHITECTURE_AMENDMENT.md) for the
binding architecture requirements, and
[docs/REFERENCE_RESEARCH_BRIEF.md](docs/REFERENCE_RESEARCH_BRIEF.md) for
the reference-repo research brief.

Every worker ticket must follow these guardrails:

0. **Event server (since 2026-12-21):** the guest queue runs on Railway (project `kuma-karaoke`, service `queue`) at `https://karaoke.kumadesign.dev`, and the Mac mini is the event host (docs/RUNBOOK-event.md). Deploy with `railway up --service queue`; never print or commit `APP_KEY` or `YOUTUBE_API_KEY`. Avoid deploying while guests are using it (a deploy restarts the server for about a minute), and never send a second deploy while one is still starting.
   **`mhee-dev.rbru.ac.th`** (no longer used for the event) (the user's university server, hosting the Laravel backend) is authorized **only for this one New Year event** (see docs/adr/0001-stack.md and docs/adr/0005-supabase-isolation.md Updates 2026-12-05). Never start, stop, or widen the Cloudflare Tunnel that exposes it to the public internet without the user doing it themselves or explicitly asking for it in this chat, each time. Never assume standing authorization to deploy other things there or run it long-term.
1. **Never modify `/Volumes/DriveG/dev/workspace/github/watch_together`**:
   no edits, `npm install`, builds, `git` writes, or `next dev` (it
   rewrites that repo's AGENTS.md). Read only. Copy patterns with
   attribution. Never touch its Vercel project, Supabase project, or
   production services.
2. **No production migrations.** Supabase work runs only on the local CLI
   stack. No `supabase link`/`db push` without explicit user approval.
   Publishable/anonymous keys only — never a `service_role` key in client
   code or the repo, never commit secrets or `.env` files.
3. **Privacy.** Sync song *metadata* only. Never upload local MIDI, audio,
   video, SoundFonts, or microphone recordings to the remote server
   without explicit user authorization.
4. **YouTube.** Official IFrame API only. No ad skipping/blocking, no
   restriction bypass. No gapless/seamless claims for network media; show
   accurate status when it can't be guaranteed.
5. **SysKaraoke** is a functional/UI reference only. No decompiling,
   reverse engineering, or reuse of its assets.
6. **Licenses.** No GPL or AGPL code copied/linked (Mixxx, USDX,
   Performous, aubio, Essentia, JUCE-AGPL) unless `docs/LICENSES.md` and
   the user approve it. Every vendored file keeps its notice and gets an
   entry in `docs/LICENSES.md`.
7. **Real-time rule.** Nothing on the audio callback may allocate, lock,
   do I/O, or log. Heavy preparation happens on worker threads.
8. Do not commit media, SoundFonts, or model weights. Tests are offline
   and deterministic.
9. Never weaken vocal protection or Contest Mode finalization: transition
   and bridge audio is excluded from the automatic scoring timeline.
10. Next.js 16 differs from training data. Any worker who adds Next.js
    must read the installed `node_modules/next/dist/docs` first.
11. Touch only the paths your ticket names. Keep Thai text as UTF-8.
    Acceptance commands must pass from the repo root.
