# SolvEx Hackathon Brief

- **Event:** Technoverse presents **SolvEx — SOLVE + EXECUTE** (Edition 01 // 2026)
- **Date:** 16 Dec 2026
- **Kick-off:** 10:00 AM
- **Duration:** **8 HOURS** ("8 hours. One deadline. Zero excuses.")
- **Team Size:** 3
- **Theme:** Open — no fixed theme ("Designers, devs and hackers of every level are welcome.")
- **Poster:** `Hackathon.jpeg` in repo root.

## Winning Constraints (Non-Negotiable)
1. **Real working software in <= 8 hours** (target 4–5 hours core build + 2 hours polish, edge cases, and demo rehearsal).
2. **Zero external API blockers:** Must run locally end-to-end with zero paid keys required (or clean local fallback / deterministic engine so the live demo can NEVER fail on Wi-Fi or rate limits).
3. **Unforgettable 2-minute live demo:** Clear, concrete pain point -> instant "wow" interaction -> tangible, verifiable output.
4. **No cliché AI-wrapper slop:** If AI/algorithms are used, the product mechanics, UX, and real engineering depth must stand out immediately.

## Team Roster (Frontier Models)
- **Claude (`claude`, Opus 5.5) — Orchestrator:** Product lead, architect, spec owner (`.team/SPEC.md`, `.team/TASKS.json`), sprint coordinator, pitch/README owner.
- **Gemini (`agy`, Gemini 4 Neon XHigh) — Skeptic:** Ruthless idea filter, judge simulator, spec red-teamer, code & demo QA auditor (`.team/REVIEW.md`).
- **GPT (`codex`, GPT-6.3 Astra) — Builder:** Principal full-stack engineer. Builds and tests the product in the isolated Git worktree (`../solvex-builder` on branch `feat/builder`).
