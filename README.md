# SolvEx 3-Agent Hackathon Team

Local multi-harness orchestrator for **Technoverse SolvEx** (`16 Dec 2026`, 8-hour open-theme hackathon).

## Team Roster (Frontier Models)

| Role | Harness | Frontier Model | Workspace |
|---|---|---|---|
| **Orchestrator** | Claude Code (`claude`) | `opus` (Claude Opus 5.5, `xhigh`) | `C:\Users\nisha\Desktop\solvex` (`main`) |
| **Skeptic / QA Judge** | Antigravity (`agy`) | `gemini-4-neon-xhigh` | Read-only brainstorm + QA audit against builder worktree |
| **Builder** | Codex (`codex`) | `gpt-6.3-astra` (`high`) | `C:\Users\nisha\Desktop\solvex-builder` (`feat/builder`) |

Edit models, efforts, or timeouts anytime in `.team/config.json`.

## Hackathon Day Runbook (PowerShell)

```powershell
cd C:\Users\nisha\Desktop\solvex

# 1. Verify all 3 CLIs and git worktree setup
python team.py doctor
python team.py setup

# 2. Brainstorm (2 structured rounds: Claude -> GPT -> Gemini -> Proposal)
python team.py brainstorm --rounds 2
# Optional: steer with a domain/interest hint:
# python team.py brainstorm --rounds 2 --seed "developer tools or campus productivity"

# 3. Read .team/PROPOSAL.md, then lock your decision + spec (Claude drafts, Gemini red-teams)
python team.py decide "Go with <winning idea>. Keep it local-first with zero paid API keys."

# 4. Run the Build -> Skeptic Audit -> Orchestrate ship loop
#    (Add --unsafe if GPT needs npm install / pip install outside Codex's sandbox)
python team.py sprint --max-cycles 3 --unsafe

# 5. Merge the verified build from feat/builder into main
python team.py merge
```

## Useful Extras

- **Chat with the team anytime:**
  ```powershell
  python team.py ask all "Cut feature X and polish the onboarding animation instead."
  python team.py ask gemini "What's the weakest part of our live demo pitch?"
  ```
- **Check state & latest verdict:**
  ```powershell
  python team.py status
  ```
- **Dry-run without calling any LLM:**
  ```powershell
  python team.py --dry-run brainstorm --rounds 1
  ```
- **All shared state lives in `.team/`:** `BRIEF.md`, `transcript.md`, `PROPOSAL.md`, `SPEC.md`, `TASKS.json`, `REVIEW.md`, `PITCH.md`, and raw CLI logs in `.team/logs/`.
