#!/usr/bin/env python3
"""SolvEx 3-Agent Hackathon Orchestrator.

Coordinates three local frontier-model agentic harnesses as a 3-person dev team:
  - Claude (claude CLI, Opus 5.5)            -> Orchestrator
  - Gemini (agy CLI, Gemini 4 Neon XHigh)    -> Skeptic / Judge / QA Auditor
  - GPT    (codex CLI, GPT-6.3 Astra)        -> Builder (in isolated Git worktree)

Pure Python stdlib (3.11+). Zero external dependencies.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable


# Ensure UTF-8 printing on Windows terminals (avoid cp1252 crashes).
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


ROOT = Path(__file__).resolve().parent
TEAM_DIR = ROOT / ".team"
CONFIG_PATH = TEAM_DIR / "config.json"
BRIEF_PATH = TEAM_DIR / "BRIEF.md"
TRANSCRIPT_PATH = TEAM_DIR / "transcript.md"
MESSAGES_PATH = TEAM_DIR / "messages.jsonl"
SESSIONS_PATH = TEAM_DIR / "sessions.json"
PROPOSAL_PATH = TEAM_DIR / "PROPOSAL.md"
SPEC_PATH = TEAM_DIR / "SPEC.md"
TASKS_PATH = TEAM_DIR / "TASKS.json"
REVIEW_PATH = TEAM_DIR / "REVIEW.md"
PITCH_PATH = TEAM_DIR / "PITCH.md"
LOGS_DIR = TEAM_DIR / "logs"
PROMPTS_DIR = TEAM_DIR / "prompts"
TMP_DIR = TEAM_DIR / "tmp"

AGENT_ORDER = ("claude", "gpt", "gemini")

ANSI = {
    "claude": "\033[95m",  # magenta
    "gemini": "\033[96m",  # cyan
    "gpt": "\033[92m",     # green
    "human": "\033[93m",   # yellow
    "sys": "\033[90m",     # dim gray
    "err": "\033[91m",     # red
    "bold": "\033[1m",
    "reset": "\033[0m",
}


@dataclass
class AgentTurnResult:
    agent: str
    text: str
    session_id: str | None
    returncode: int
    cmd: list[str]
    log_prefix: Path | None = None


def now_iso() -> str:
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def use_color() -> bool:
    return sys.stdout.isatty() and os.environ.get("NO_COLOR") is None


def banner(who: str, title: str) -> None:
    if use_color():
        c = ANSI.get(who, "")
        b = ANSI["bold"]
        r = ANSI["reset"]
        print(f"\n{c}{b}=== [{who.upper()}] {title} ==={r}", flush=True)
    else:
        print(f"\n=== [{who.upper()}] {title} ===", flush=True)


def info(msg: str) -> None:
    if use_color():
        print(f"{ANSI['sys']}{msg}{ANSI['reset']}", flush=True)
    else:
        print(msg, flush=True)


def load_config(root: Path = ROOT) -> dict[str, Any]:
    cfg_path = root / ".team" / "config.json"
    if not cfg_path.exists():
        raise FileNotFoundError(f"Missing team config: {cfg_path}")
    return json.loads(cfg_path.read_text(encoding="utf-8"))


def builder_worktree_path(cfg: dict[str, Any], root: Path = ROOT) -> Path:
    return (root / cfg["builder_worktree"]).resolve()


def ensure_team_dirs(root: Path = ROOT) -> None:
    for d in (root / ".team", root / ".team" / "logs", root / ".team" / "prompts", root / ".team" / "tmp"):
        d.mkdir(parents=True, exist_ok=True)


def load_sessions(root: Path = ROOT) -> dict[str, str]:
    p = root / ".team" / "sessions.json"
    if not p.exists():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        return {}


def save_sessions(sessions: dict[str, str], root: Path = ROOT) -> None:
    p = root / ".team" / "sessions.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(sessions, indent=2) + "\n", encoding="utf-8")


def append_message(
    sender: str,
    phase: str,
    title: str,
    content: str,
    *,
    root: Path = ROOT,
    meta: dict[str, Any] | None = None,
) -> None:
    ensure_team_dirs(root)
    ts = now_iso()
    record = {
        "timestamp": ts,
        "sender": sender,
        "phase": phase,
        "title": title,
        "content": content,
        "meta": meta or {},
    }
    with (root / ".team" / "messages.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")

    transcript = root / ".team" / "transcript.md"
    if not transcript.exists():
        transcript.write_text("# SolvEx Team Transcript\n\n", encoding="utf-8")
    with transcript.open("a", encoding="utf-8") as f:
        f.write(f"## [{ts}] {sender.upper()} — {title} ({phase})\n\n{content.strip()}\n\n---\n\n")


def read_recent_transcript(root: Path = ROOT, max_chars: int = 18000) -> str:
    p = root / ".team" / "transcript.md"
    if not p.exists():
        return "(No messages yet.)"
    text = p.read_text(encoding="utf-8")
    if len(text) <= max_chars:
        return text
    return "...(earlier transcript truncated; full log in .team/transcript.md)...\n\n" + text[-max_chars:]


def read_optional_file(path: Path, max_chars: int = 16000) -> str:
    if not path.exists():
        return ""
    text = path.read_text(encoding="utf-8", errors="replace")
    if len(text) <= max_chars:
        return text
    return text[:max_chars] + f"\n...(truncated at {max_chars} chars; read {path.name} directly)..."


# ---------------------------------------------------------------------------
# Git helpers
# ---------------------------------------------------------------------------

def run_git(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"git {' '.join(args)} failed (code {proc.returncode}) in {cwd}:\n"
            f"STDOUT: {proc.stdout}\nSTDERR: {proc.stderr}"
        )
    return proc


def git_has_commits(cwd: Path) -> bool:
    return run_git(["rev-parse", "--verify", "HEAD"], cwd=cwd, check=False).returncode == 0


def git_status_short(cwd: Path) -> str:
    return run_git(["status", "--short"], cwd=cwd, check=False).stdout.strip()


def git_branch_exists(cwd: Path, branch: str) -> bool:
    return run_git(["show-ref", "--verify", "--quiet", f"refs/heads/{branch}"], cwd=cwd, check=False).returncode == 0


def ensure_git_setup(cfg: dict[str, Any], root: Path = ROOT) -> Path:
    """Ensure repo has an initial commit on main and the builder worktree exists."""
    main_branch = cfg.get("main_branch", "main")
    builder_branch = cfg.get("builder_branch", "feat/builder")
    wt_path = builder_worktree_path(cfg, root)

    if not (root / ".git").exists():
        run_git(["init", "-b", main_branch], cwd=root)

    if not git_has_commits(root):
        run_git(["add", "."], cwd=root)
        # Ensure local git identity exists so commit never fails on a fresh repo.
        name_check = run_git(["config", "user.name"], cwd=root, check=False)
        email_check = run_git(["config", "user.email"], cwd=root, check=False)
        if not name_check.stdout.strip():
            run_git(["config", "user.name", "SolvEx Team"], cwd=root)
        if not email_check.stdout.strip():
            run_git(["config", "user.email", "team@solvex.local"], cwd=root)
        run_git(["commit", "-m", "chore: initialize SolvEx 3-agent team scaffold"], cwd=root)

    if not wt_path.exists():
        if git_branch_exists(root, builder_branch):
            run_git(["worktree", "add", str(wt_path), builder_branch], cwd=root)
        else:
            run_git(["worktree", "add", str(wt_path), "-b", builder_branch, main_branch], cwd=root)

    return wt_path


def sync_main_into_builder(cfg: dict[str, Any], root: Path = ROOT) -> str:
    """Commit any tracked .team spec updates on main and fast-forward/merge into builder worktree."""
    main_branch = cfg.get("main_branch", "main")
    wt_path = ensure_git_setup(cfg, root)

    # Commit spec/brief updates on main if present.
    status_main = git_status_short(root)
    if status_main:
        sync_candidates = [
            ".team/BRIEF.md",
            ".team/PROPOSAL.md",
            ".team/SPEC.md",
            ".team/TASKS.json",
            ".team/REVIEW.md",
            ".team/PITCH.md",
            ".team/transcript.md",
            ".team/messages.jsonl",
        ]
        existing = [rel for rel in sync_candidates if (root / rel).exists()]
        if existing:
            run_git(["add", *existing], cwd=root)
        staged = run_git(["diff", "--cached", "--name-only"], cwd=root, check=False).stdout.strip()
        if staged:
            run_git(["commit", "-m", "chore(team): sync team spec and artifacts"], cwd=root)

    # Only merge main into builder if builder worktree is clean.
    if git_status_short(wt_path):
        return "Builder worktree has uncommitted changes; skipped auto-merge from main."

    res = run_git(["merge", "--no-edit", main_branch], cwd=wt_path, check=False)
    if res.returncode != 0:
        run_git(["merge", "--abort"], cwd=wt_path, check=False)
        return f"Warning: could not auto-merge {main_branch} into builder worktree ({res.stderr.strip()})."
    return f"Synced {main_branch} -> {cfg.get('builder_branch', 'feat/builder')}."


def builder_diff_summary(cfg: dict[str, Any], root: Path = ROOT) -> str:
    main_branch = cfg.get("main_branch", "main")
    builder_branch = cfg.get("builder_branch", "feat/builder")
    wt_path = builder_worktree_path(cfg, root)
    if not wt_path.exists():
        return "(Builder worktree not created yet.)"

    stat = run_git(["diff", "--stat", f"{main_branch}...{builder_branch}"], cwd=root, check=False).stdout.strip()
    uncommitted = git_status_short(wt_path)
    commits = run_git(["log", "--oneline", f"{main_branch}..{builder_branch}"], cwd=root, check=False).stdout.strip()
    parts = [
        f"Builder worktree: {wt_path}",
        f"Commits on {builder_branch} ahead of {main_branch}:\n{commits or '(none)'}",
        f"Diff stat ({main_branch}...{builder_branch}):\n{stat or '(no committed diff)'}",
        f"Uncommitted files in builder worktree:\n{uncommitted or '(clean)'}",
    ]
    return "\n\n".join(parts)


# ---------------------------------------------------------------------------
# Resilient JSON / CLI output parsers
# ---------------------------------------------------------------------------

def _extract_last_json_obj(raw: str) -> dict[str, Any] | None:
    """Parse a JSON object from stdout, tolerating leading/trailing non-JSON log lines."""
    text = raw.strip()
    if not text:
        return None
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass

    # Try scanning lines from the end for a standalone JSON object.
    for line in reversed(text.splitlines()):
        s = line.strip()
        if s.startswith("{") and s.endswith("}"):
            try:
                obj = json.loads(s)
                if isinstance(obj, dict):
                    return obj
            except json.JSONDecodeError:
                continue

    # Fallback: find the last balanced top-level {...} block.
    end = text.rfind("}")
    if end == -1:
        return None
    depth = 0
    for idx in range(end, -1, -1):
        ch = text[idx]
        if ch == "}":
            depth += 1
        elif ch == "{":
            depth -= 1
            if depth == 0:
                candidate = text[idx : end + 1]
                try:
                    obj = json.loads(candidate)
                    if isinstance(obj, dict):
                        return obj
                except json.JSONDecodeError:
                    break
    return None


def parse_claude_output(stdout: str) -> tuple[str, str | None]:
    obj = _extract_last_json_obj(stdout)
    if obj:
        text = obj.get("result") or obj.get("response") or obj.get("text") or ""
        sid = obj.get("session_id") or obj.get("sessionId")
        if isinstance(text, str) and text.strip():
            return text.strip(), str(sid) if sid else None
    return stdout.strip(), None


def parse_agy_output(stdout: str) -> tuple[str, str | None]:
    obj = _extract_last_json_obj(stdout)
    if obj:
        text = obj.get("response") or obj.get("result") or obj.get("text") or ""
        cid = obj.get("conversation_id") or obj.get("conversationId") or obj.get("session_id")
        if isinstance(text, str) and text.strip():
            return text.strip(), str(cid) if cid else None
    return stdout.strip(), None


def parse_codex_output(stdout: str, last_message_path: Path | None) -> tuple[str, str | None]:
    thread_id: str | None = None
    last_agent_text = ""

    for line in stdout.splitlines():
        s = line.strip()
        if not s.startswith("{"):
            continue
        try:
            ev = json.loads(s)
        except json.JSONDecodeError:
            continue
        if not isinstance(ev, dict):
            continue
        if not thread_id:
            tid = ev.get("thread_id") or ev.get("session_id")
            if tid:
                thread_id = str(tid)
        # Fallback extraction if -o file wasn't written.
        ev_type = str(ev.get("type", ""))
        item = ev.get("item")
        if isinstance(item, dict) and item.get("type") in ("agent_message", "assistant_message", "message"):
            txt = item.get("text") or item.get("content")
            if isinstance(txt, str) and txt.strip():
                last_agent_text = txt.strip()
        elif ev_type in ("agent_message", "message") and isinstance(ev.get("text"), str):
            last_agent_text = ev["text"].strip()

    if last_message_path and last_message_path.exists():
        file_text = last_message_path.read_text(encoding="utf-8", errors="replace").strip()
        if file_text:
            return file_text, thread_id

    if last_agent_text:
        return last_agent_text, thread_id
    return stdout.strip(), thread_id


# ---------------------------------------------------------------------------
# Verdict / action parsing
# ---------------------------------------------------------------------------

def parse_verdict(text: str) -> str:
    """Return 'PASS', 'CHANGES_REQUESTED', or 'UNKNOWN' from Skeptic review text."""
    matches = re.findall(r"(?im)^\s*(?:\*\*)?VERDICT(?:\*\*)?\s*:\s*(PASS|CHANGES_REQUESTED)\b", text)
    if matches:
        return matches[-1].upper()
    return "UNKNOWN"


def parse_orchestrator_action(text: str) -> str:
    """Return 'SHIP', 'FIX', or 'UNKNOWN' from Orchestrator sprint directive."""
    matches = re.findall(r"(?im)^\s*(?:\*\*)?ACTION(?:\*\*)?\s*:\s*(SHIP|FIX)\b", text)
    if matches:
        return matches[-1].upper()
    return "UNKNOWN"


# ---------------------------------------------------------------------------
# Command builders for all 3 harnesses
# ---------------------------------------------------------------------------

def resolve_cli(name: str) -> str:
    found = shutil.which(name)
    return found or name


def build_agent_command(
    agent: str,
    cfg: dict[str, Any],
    *,
    prompt: str,
    prompt_file: Path,
    workdir: Path,
    access: str,  # "read" | "edit" | "build"
    session_id: str | None,
    unsafe: bool,
    codex_last_msg: Path | None = None,
    extra_dirs: list[Path] | None = None,
) -> tuple[list[str], str | None]:
    """Build (argv, stdin_text) for claude, agy, or codex."""
    acfg = cfg["agents"][agent]
    cli = resolve_cli(acfg["cli"])
    model = acfg["model"]

    if agent == "claude":
        if access == "read":
            perm = "plan"
        elif unsafe:
            perm = "bypassPermissions"
        else:
            perm = "acceptEdits"

        cmd = [
            cli,
            "-p",
            "--model",
            model,
            "--output-format",
            "json",
            "--permission-mode",
            perm,
        ]
        if acfg.get("effort"):
            cmd += ["--effort", str(acfg["effort"])]
        if session_id:
            cmd += ["--resume", session_id]
        for d in extra_dirs or []:
            cmd += ["--add-dir", str(d)]
        # Pass prompt over stdin to avoid Windows command-line length/quoting limits.
        return cmd, prompt

    if agent == "gemini":
        if access == "read":
            mode = "plan"
        else:
            mode = "auto"

        cmd = [
            cli,
            "--model",
            model,
            "--output-format",
            "json",
            "--mode",
            mode,
        ]
        if acfg.get("effort"):
            cmd += ["--effort", str(acfg["effort"])]
        if unsafe and access != "read":
            cmd += ["--dangerously-skip-permissions"]
        if session_id:
            cmd += ["--conversation", session_id]
        for d in extra_dirs or []:
            cmd += ["--add-dir", str(d)]

        # Place --print last (agy consumes the following argument as the prompt).
        # If the prompt is long, reference the saved prompt file so Windows argv stays short.
        if len(prompt) > 3000:
            arg_prompt = (
                f"Read and follow ALL instructions in `{prompt_file}` completely. "
                "Respond directly with your full Markdown output."
            )
        else:
            arg_prompt = prompt
        cmd += ["--print", arg_prompt]
        return cmd, None

    if agent == "gpt":
        effort = acfg.get("reasoning_effort", "high")
        if session_id:
            cmd = [
                cli,
                "exec",
                "resume",
                session_id,
                "-m",
                model,
                "-c",
                f'model_reasoning_effort="{effort}"',
                "--json",
            ]
            if access == "read":
                cmd += ["-c", 'sandbox_mode="read-only"']
            elif unsafe:
                cmd += ["--dangerously-bypass-approvals-and-sandbox"]
            else:
                cmd += ["-c", 'sandbox_mode="workspace-write"', "-c", 'approval_policy="never"']
            if codex_last_msg:
                cmd += ["-o", str(codex_last_msg)]
            cmd += ["-"]
            return cmd, prompt

        cmd = [
            cli,
            "exec",
            "-m",
            model,
            "-c",
            f'model_reasoning_effort="{effort}"',
            "-C",
            str(workdir),
            "--json",
        ]
        if access == "read":
            cmd += ["-s", "read-only"]
        elif unsafe:
            cmd += ["--dangerously-bypass-approvals-and-sandbox"]
        else:
            cmd += ["--full-auto"]
        if codex_last_msg:
            cmd += ["-o", str(codex_last_msg)]
        cmd += ["-"]
        return cmd, prompt

    raise ValueError(f"Unknown agent: {agent}")


# ---------------------------------------------------------------------------
# Harness runner (injectable for tests and dry-run)
# ---------------------------------------------------------------------------

RunnerFn = Callable[..., AgentTurnResult]


def run_agent_turn(
    agent: str,
    prompt: str,
    *,
    cfg: dict[str, Any],
    root: Path,
    workdir: Path,
    phase: str,
    session_key: str,
    access: str,
    timeout: int,
    unsafe: bool = False,
    fresh_session: bool = False,
    dry_run: bool = False,
    extra_dirs: list[Path] | None = None,
    custom_runner: RunnerFn | None = None,
) -> AgentTurnResult:
    ensure_team_dirs(root)
    sessions = load_sessions(root)
    sid = None if fresh_session else sessions.get(session_key)

    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")[:19]
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", f"{stamp}-{phase}-{agent}")
    prompt_file = root / ".team" / "prompts" / f"{slug}.md"
    prompt_file.write_text(prompt, encoding="utf-8")

    codex_last_msg = (root / ".team" / "tmp" / f"{slug}-codex-last.md") if agent == "gpt" else None
    cmd, stdin_text = build_agent_command(
        agent,
        cfg,
        prompt=prompt,
        prompt_file=prompt_file,
        workdir=workdir,
        access=access,
        session_id=sid,
        unsafe=unsafe,
        codex_last_msg=codex_last_msg,
        extra_dirs=extra_dirs,
    )

    if custom_runner is not None:
        res = custom_runner(
            agent=agent,
            prompt=prompt,
            cmd=cmd,
            stdin_text=stdin_text,
            workdir=workdir,
            phase=phase,
            session_key=session_key,
            access=access,
        )
        if res.session_id:
            sessions[session_key] = res.session_id
            save_sessions(sessions, root)
        return res

    if dry_run:
        info(f"[dry-run] cwd={workdir}")
        info(f"[dry-run] cmd={' '.join(cmd)}")
        simulated = f"[DRY-RUN {agent.upper()} ({cfg['agents'][agent]['model']}) — phase={phase}, access={access}]"
        if agent == "gemini" and phase.startswith("review"):
            simulated += "\n\nVERDICT: PASS\n- Dry-run review passed."
        elif agent == "claude" and phase.startswith("orchestrate"):
            simulated += "\n\nACTION: SHIP\n- Dry-run ready to ship."
        return AgentTurnResult(agent=agent, text=simulated, session_id=sid or f"dry-{agent}", returncode=0, cmd=cmd)

    log_prefix = root / ".team" / "logs" / slug
    info(f"Running {agent.upper()} ({cfg['agents'][agent]['model']}) in {workdir} [access={access}, timeout={timeout}s]...")

    try:
        proc = subprocess.run(
            cmd,
            cwd=str(workdir),
            input=stdin_text,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        (log_prefix.with_suffix(".stdout.log")).write_text(str(exc.stdout or ""), encoding="utf-8")
        (log_prefix.with_suffix(".stderr.log")).write_text(str(exc.stderr or ""), encoding="utf-8")
        raise RuntimeError(f"{agent} timed out after {timeout}s. Logs: {log_prefix}.*.log") from exc

    log_prefix.with_suffix(".stdout.log").write_text(proc.stdout or "", encoding="utf-8")
    log_prefix.with_suffix(".stderr.log").write_text(proc.stderr or "", encoding="utf-8")

    if agent == "claude":
        text, new_sid = parse_claude_output(proc.stdout)
    elif agent == "gemini":
        text, new_sid = parse_agy_output(proc.stdout)
    else:
        text, new_sid = parse_codex_output(proc.stdout, codex_last_msg)

    if new_sid:
        sessions[session_key] = new_sid
        save_sessions(sessions, root)

    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        raise RuntimeError(
            f"{agent} exited with code {proc.returncode}.\n"
            f"Logs: {log_prefix}.stderr.log\nTail:\n{err_tail}"
        )

    return AgentTurnResult(
        agent=agent,
        text=text or "(empty response)",
        session_id=new_sid or sid,
        returncode=proc.returncode,
        cmd=cmd,
        log_prefix=log_prefix,
    )


# ---------------------------------------------------------------------------
# Prompt builders
# ---------------------------------------------------------------------------

def team_header(agent: str, root: Path) -> str:
    brief = read_optional_file(root / ".team" / "BRIEF.md", max_chars=4000)
    roles = {
        "claude": (
            "You are CLAUDE, the **Orchestrator** (Product Lead & System Architect) of a 3-person SolvEx hackathon team.\n"
            "Teammates: GEMINI (Skeptic / Red-Teamer / QA Judge) and GPT (Principal Builder).\n"
            "Do NOT spawn subagents or nested CLIs. Keep responses crisp, concrete, and biased toward shipping an unforgettable 8-hour demo."
        ),
        "gemini": (
            "You are GEMINI, the **Skeptic** (Ruthless Judge Simulator, Red-Teamer & QA Auditor) of a 3-person SolvEx hackathon team.\n"
            "Teammates: CLAUDE (Orchestrator) and GPT (Principal Builder).\n"
            "Your job is to kill weak/cliché ideas, expose hidden 8-hour scope traps, demand verifiable proof, and never rubber-stamp vaporware. "
            "Do NOT edit application source code; do NOT spawn subagents or nested CLIs."
        ),
        "gpt": (
            "You are GPT, the **Builder** (Principal Full-Stack Engineer) of a 3-person SolvEx hackathon team.\n"
            "Teammates: CLAUDE (Orchestrator) and GEMINI (Skeptic / QA Auditor).\n"
            "Your job is to ground ideas in real buildable engineering, ship clean working code fast, run real tests/builds, and never fake outputs. "
            "Do NOT spawn subagents or nested CLIs."
        ),
    }
    return f"{roles[agent]}\n\n---\n{brief}\n---\n"


# ---------------------------------------------------------------------------
# Subcommands
# ---------------------------------------------------------------------------

def cmd_doctor(cfg: dict[str, Any], root: Path = ROOT) -> int:
    banner("sys", "SolvEx Team Doctor")
    ok = True
    checks = [
        ("git", "git"),
        ("claude (Orchestrator)", cfg["agents"]["claude"]["cli"]),
        ("agy / Gemini (Skeptic)", cfg["agents"]["gemini"]["cli"]),
        ("codex / GPT (Builder)", cfg["agents"]["gpt"]["cli"]),
    ]
    for label, binary in checks:
        path = shutil.which(binary)
        if path:
            print(f"  [OK]   {label:26s} -> {path}")
        else:
            print(f"  [MISS] {label:26s} -> '{binary}' not found on PATH")
            ok = False

    print("\nModels configured (.team/config.json):")
    for a in ("claude", "gemini", "gpt"):
        ac = cfg["agents"][a]
        print(f"  - {a:7s} ({ac['role']:12s}): {ac['model']}")

    wt = builder_worktree_path(cfg, root)
    print(f"\nRepo root:        {root} (git={'yes' if (root / '.git').exists() else 'no'})")
    print(f"Builder worktree: {wt} (exists={'yes' if wt.exists() else 'no'})")
    print(f"Poster copied:    {'yes' if (root / 'Hackathon.jpeg').exists() else 'no'}")
    print(f"Spec locked:      {'yes' if (root / '.team' / 'SPEC.md').exists() else 'no'}")
    return 0 if ok else 1


def cmd_setup(cfg: dict[str, Any], root: Path = ROOT) -> int:
    banner("sys", "Initializing Git repo & isolated Builder worktree")
    wt = ensure_git_setup(cfg, root)
    print(f"Main repo:        {root} (branch: {cfg.get('main_branch', 'main')})")
    print(f"Builder worktree: {wt} (branch: {cfg.get('builder_branch', 'feat/builder')})")
    return 0


def cmd_brainstorm(
    cfg: dict[str, Any],
    *,
    root: Path = ROOT,
    rounds: int = 2,
    seed: str = "",
    reset: bool = False,
    dry_run: bool = False,
    fresh_sessions: bool = False,
    timeout_override: int | None = None,
    runner: RunnerFn | None = None,
) -> int:
    ensure_git_setup(cfg, root)
    if reset:
        for p in (root / ".team" / "transcript.md", root / ".team" / "messages.jsonl", root / ".team" / "PROPOSAL.md"):
            if p.exists():
                p.unlink()
        sessions = load_sessions(root)
        for k in list(sessions):
            if k.endswith(":brainstorm"):
                del sessions[k]
        save_sessions(sessions, root)

    timeout = timeout_override or int(cfg["timeouts"].get("brainstorm", 480))
    if seed:
        append_message("human", "brainstorm", "Seed Direction", seed, root=root)

    for r in range(1, rounds + 1):
        # 1. Claude opens / narrows
        transcript = read_recent_transcript(root)
        if r == 1:
            c_prompt = (
                team_header("claude", root)
                + f"PHASE: Brainstorm Round {r}/{rounds}.\n"
                + (f"Human seed/hint: {seed}\n\n" if seed else "No fixed theme — open SolvEx hackathon.\n\n")
                + "Propose 2 high-impact, judge-memorable, genuinely buildable-in-5-hours product ideas.\n"
                + "For each idea give: Name, 1-line hook, concrete user pain, the 2-minute live demo moment, and why it beats generic AI wrappers.\n"
                + "Keep it under 350 words."
            )
        else:
            c_prompt = (
                team_header("claude", root)
                + f"PHASE: Brainstorm Round {r}/{rounds}.\n\n"
                + f"TEAM TRANSCRIPT SO FAR:\n{transcript}\n\n"
                + "Absorb Gemini's skepticism and GPT's build reality. Kill weak ideas, narrow to the TOP 2 strongest concepts "
                + "(or refine the #1 concept sharply), define the brutal 5-hour MVP cutline, and ask Gemini & GPT the exact hard questions needed to lock the winner. Under 350 words."
            )

        banner("claude", f"Brainstorm Round {r}/{rounds} (Orchestrator)")
        c_res = run_agent_turn(
            "claude", c_prompt, cfg=cfg, root=root, workdir=root, phase=f"brainstorm-r{r}",
            session_key="claude:brainstorm", access="read", timeout=timeout,
            fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
        )
        print(c_res.text)
        append_message("claude", f"brainstorm-r{r}", f"Round {r} Orchestrator", c_res.text, root=root)

        # 2. GPT grounds in engineering reality + pitches its own bold builder idea in R1
        transcript = read_recent_transcript(root)
        if r == 1:
            g_prompt = (
                team_header("gpt", root)
                + f"PHASE: Brainstorm Round {r}/{rounds}.\n\n"
                + f"TEAM TRANSCRIPT SO FAR:\n{transcript}\n\n"
                + "1. Pitch 1 original, technically bold idea of your own that YOU can genuinely build end-to-end in 5 hours.\n"
                + "2. Give a brutally honest buildability & stack check on Claude's 2 ideas (exact stack, zero-paid-key feasibility, biggest technical risk).\n"
                + "Under 350 words."
            )
        else:
            g_prompt = (
                team_header("gpt", root)
                + f"PHASE: Brainstorm Round {r}/{rounds}.\n\n"
                + f"TEAM TRANSCRIPT SO FAR:\n{transcript}\n\n"
                + "Evaluate the surviving top idea(s): pick your #1 vote, propose the leanest stack & local architecture that guarantees a rock-solid live demo with zero flakiness, and call out anything we must cut right now. Under 300 words."
            )

        banner("gpt", f"Brainstorm Round {r}/{rounds} (Builder)")
        gpt_res = run_agent_turn(
            "gpt", g_prompt, cfg=cfg, root=root, workdir=root, phase=f"brainstorm-r{r}",
            session_key="gpt:brainstorm", access="read", timeout=timeout,
            fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
        )
        print(gpt_res.text)
        append_message("gpt", f"brainstorm-r{r}", f"Round {r} Builder", gpt_res.text, root=root)

        # 3. Gemini red-teams everything ruthlessly
        transcript = read_recent_transcript(root)
        gem_prompt = (
            team_header("gemini", root)
            + f"PHASE: Brainstorm Round {r}/{rounds} — Skeptic Red-Team.\n\n"
            + f"TEAM TRANSCRIPT SO FAR:\n{transcript}\n\n"
            + "Attack every proposed idea like a cynical hackathon judge:\n"
            + "- Which ideas are cliché, forgettable, or disguised wrappers?\n"
            + "- Where will the 8-hour clock or live demo break?\n"
            + "- What SINGLE idea survives your red-team (and what exact twist makes it unforgettable)?\n"
            + "Be sharp, specific, and rank the surviving ideas. Under 350 words."
        )
        banner("gemini", f"Brainstorm Round {r}/{rounds} (Skeptic)")
        gem_res = run_agent_turn(
            "gemini", gem_prompt, cfg=cfg, root=root, workdir=root, phase=f"brainstorm-r{r}",
            session_key="gemini:brainstorm", access="read", timeout=timeout,
            fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
        )
        print(gem_res.text)
        append_message("gemini", f"brainstorm-r{r}", f"Round {r} Skeptic", gem_res.text, root=root)

    # Final synthesis by Claude -> .team/PROPOSAL.md
    transcript = read_recent_transcript(root)
    synth_prompt = (
        team_header("claude", root)
        + "PHASE: Final Brainstorm Synthesis for Human Decision.\n\n"
        + f"FULL DISCUSSION:\n{transcript}\n\n"
        + "Write a crisp Decision Brief in Markdown for the human teammate:\n"
        + "1. **Recommended Winner** (name, 1-line pitch, why judges will love it, exact 5-hour MVP scope, 2-minute live demo script, stack, key risks neutralized from Gemini's critique)\n"
        + "2. **Runner-Up** (brief 5-line alternative in case the human prefers it)\n"
        + "3. **Open Decisions** (at most 3 quick questions, with your recommended default for each).\n"
        + "Output ONLY the clean Markdown document."
    )
    banner("claude", "Final Proposal Synthesis -> .team/PROPOSAL.md")
    synth_res = run_agent_turn(
        "claude", synth_prompt, cfg=cfg, root=root, workdir=root, phase="brainstorm-proposal",
        session_key="claude:brainstorm", access="read", timeout=timeout,
        fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
    )
    (root / ".team" / "PROPOSAL.md").write_text(synth_res.text.strip() + "\n", encoding="utf-8")
    print(synth_res.text)
    append_message("claude", "brainstorm-proposal", "Decision Brief (.team/PROPOSAL.md)", synth_res.text, root=root)

    info(f"\nSaved proposal to {root / '.team' / 'PROPOSAL.md'}")
    info('Next step: review .team/PROPOSAL.md, then run: python team.py decide "Go with <idea>, ..."')
    return 0


def cmd_decide(
    cfg: dict[str, Any],
    decision: str,
    *,
    root: Path = ROOT,
    dry_run: bool = False,
    fresh_sessions: bool = False,
    unsafe: bool = False,
    timeout_override: int | None = None,
    runner: RunnerFn | None = None,
) -> int:
    ensure_git_setup(cfg, root)
    timeout = timeout_override or int(cfg["timeouts"].get("decide", 600))
    append_message("human", "decide", "Human Decision", decision, root=root)

    proposal = read_optional_file(root / ".team" / "PROPOSAL.md", max_chars=8000)
    transcript = read_recent_transcript(root, max_chars=12000)

    # 1. Claude drafts SPEC.md and TASKS.json
    spec_prompt = (
        team_header("claude", root)
        + "PHASE: Spec Lock (Draft).\n\n"
        + f"HUMAN DECISION:\n{decision}\n\n"
        + f"PROPOSAL:\n{proposal}\n\n"
        + f"RECENT TRANSCRIPT:\n{transcript}\n\n"
        + "Write two files directly in the repo root:\n"
        + "1. `.team/SPEC.md` — concise, unambiguous engineering spec: problem, exact local tech stack (must run offline/without paid API keys), folder structure, data model / API contracts, UI screens, non-goals (explicitly cut), and exact 2-minute live demo script.\n"
        + "2. `.team/TASKS.json` — valid JSON array of 3 to 5 ordered milestones for GPT (Builder), each object having keys: "
        + "`id` (e.g. 'T1'), `title`, `scope` (exact files/modules), `acceptance` (concrete verifiable command or behavior), `status` ('todo').\n\n"
        + "In your final reply, summarize the locked spec and list the milestone IDs."
    )
    banner("claude", "Drafting .team/SPEC.md & .team/TASKS.json")
    c_draft = run_agent_turn(
        "claude", spec_prompt, cfg=cfg, root=root, workdir=root, phase="decide-spec-draft",
        session_key="claude:sprint", access="edit", timeout=timeout,
        unsafe=unsafe, fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
    )
    print(c_draft.text)
    append_message("claude", "decide-spec-draft", "Drafted SPEC & TASKS", c_draft.text, root=root)

    # In dry-run, materialize placeholder SPEC.md & TASKS.json if Claude didn't write them.
    if dry_run:
        if not (root / ".team" / "SPEC.md").exists():
            (root / ".team" / "SPEC.md").write_text(f"# SolvEx Spec (Dry-Run)\n\nDecision: {decision}\n", encoding="utf-8")
        if not (root / ".team" / "TASKS.json").exists():
            (root / ".team" / "TASKS.json").write_text(
                json.dumps([{"id": "T1", "title": "MVP scaffold", "scope": "src/", "acceptance": "tests pass", "status": "todo"}], indent=2) + "\n",
                encoding="utf-8",
            )

    # 2. Gemini red-teams the spec
    spec_text = read_optional_file(root / ".team" / "SPEC.md", max_chars=14000)
    tasks_text = read_optional_file(root / ".team" / "TASKS.json", max_chars=8000)
    audit_prompt = (
        team_header("gemini", root)
        + "PHASE: Spec Red-Team Audit (read-only).\n\n"
        + f"HUMAN DECISION:\n{decision}\n\n"
        + f".team/SPEC.md:\n{spec_text}\n\n"
        + f".team/TASKS.json:\n{tasks_text}\n\n"
        + "Audit this spec ruthlessly before GPT writes a single line of code:\n"
        + "- Flag any hidden complexity, missing contract detail, paid-API/network trap, Windows path/setup issue, or unbuildable scope for 8 hours.\n"
        + "- Flag any weak/unverifiable acceptance criteria in TASKS.json.\n"
        + "- Suggest exact cuts or clarifications.\n"
        + "End with `VERDICT: PASS` (if ready to build) or `VERDICT: CHANGES_REQUESTED` (if Claude must tighten the spec first)."
    )
    banner("gemini", "Red-Teaming .team/SPEC.md & .team/TASKS.json")
    gem_audit = run_agent_turn(
        "gemini", audit_prompt, cfg=cfg, root=root, workdir=root, phase="decide-spec-audit",
        session_key="gemini:sprint", access="read", timeout=timeout,
        fresh_session=fresh_sessions, dry_run=dry_run, custom_runner=runner,
    )
    print(gem_audit.text)
    append_message("gemini", "decide-spec-audit", "Spec Red-Team Audit", gem_audit.text, root=root)

    # 3. If Gemini requested spec changes, Claude tightens SPEC.md & TASKS.json once.
    if parse_verdict(gem_audit.text) != "PASS":
        tighten_prompt = (
            team_header("claude", root)
            + "PHASE: Tighten & Lock SPEC.md / TASKS.json.\n\n"
            + f"GEMINI'S SPEC AUDIT:\n{gem_audit.text}\n\n"
            + "Update `.team/SPEC.md` and `.team/TASKS.json` to resolve every valid blocker from Gemini's audit "
            + "(push back only if a suggestion hurts the core demo). Reply with a short summary of what changed."
        )
        banner("claude", "Tightening Spec After Skeptic Audit")
        c_lock = run_agent_turn(
            "claude", tighten_prompt, cfg=cfg, root=root, workdir=root, phase="decide-spec-lock",
            session_key="claude:sprint", access="edit", timeout=timeout,
            unsafe=unsafe, fresh_session=False, dry_run=dry_run, custom_runner=runner,
        )
        print(c_lock.text)
        append_message("claude", "decide-spec-lock", "Locked SPEC & TASKS", c_lock.text, root=root)

    sync_msg = sync_main_into_builder(cfg, root)
    info(sync_msg)
    info("Next step: run `python team.py sprint` (add `--unsafe` if GPT needs npm/pip install outside sandbox).")
    return 0


def cmd_sprint(
    cfg: dict[str, Any],
    *,
    root: Path = ROOT,
    max_cycles: int = 3,
    task_id: str | None = None,
    unsafe: bool = False,
    allow_unpassed_ship: bool = False,
    dry_run: bool = False,
    fresh_sessions: bool = False,
    timeout_override: int | None = None,
    runner: RunnerFn | None = None,
) -> int:
    wt_path = ensure_git_setup(cfg, root)
    sync_msg = sync_main_into_builder(cfg, root)
    info(sync_msg)

    if not (root / ".team" / "SPEC.md").exists():
        print("Error: .team/SPEC.md not found. Run `python team.py decide \"...\"` first.", file=sys.stderr)
        return 1

    build_timeout = timeout_override or int(cfg["timeouts"].get("build", 1200))
    review_timeout = timeout_override or int(cfg["timeouts"].get("review", 600))

    last_directive = ""
    for cycle in range(1, max_cycles + 1):
        spec_text = read_optional_file(root / ".team" / "SPEC.md", max_chars=14000)
        tasks_text = read_optional_file(root / ".team" / "TASKS.json", max_chars=8000)
        prev_review = read_optional_file(root / ".team" / "REVIEW.md", max_chars=8000)

        # 1. GPT (Builder) builds / fixes in isolated builder worktree
        focus = f"Focus specifically on task `{task_id}`." if task_id else "Build the full working MVP cleanly according to `.team/SPEC.md` and `.team/TASKS.json`."
        if cycle == 1 and not last_directive:
            gpt_prompt = (
                team_header("gpt", root)
                + f"PHASE: Build Sprint Cycle {cycle}/{max_cycles}.\n"
                + f"WORKING DIRECTORY (isolated Git worktree on branch `{cfg['builder_branch']}`): {wt_path}\n"
                + f"{focus}\n\n"
                + f".team/SPEC.md:\n{spec_text}\n\n"
                + f".team/TASKS.json:\n{tasks_text}\n\n"
                + "Requirements:\n"
                + "1. Implement real, working, locally runnable code (zero placeholders or fake hardcoded demo responses).\n"
                + "2. Run actual build/test/smoke commands and verify they pass.\n"
                + "3. Commit your changes cleanly on the current branch (`feat/builder`). Do NOT modify `.team/SPEC.md` or `.team/REVIEW.md`.\n"
                + "4. Report: exact files changed, commands run + results, and how to run the live demo."
            )
        else:
            gpt_prompt = (
                team_header("gpt", root)
                + f"PHASE: Fix Sprint Cycle {cycle}/{max_cycles}.\n"
                + f"WORKING DIRECTORY (branch `{cfg['builder_branch']}`): {wt_path}\n\n"
                + f"ORCHESTRATOR DIRECTIVE (Claude):\n{last_directive}\n\n"
                + f"SKEPTIC AUDIT (Gemini — .team/REVIEW.md):\n{prev_review}\n\n"
                + "Fix every blocking issue cleanly, re-run verification commands/tests, commit on `feat/builder`, and report exact proof of the fixes."
            )

        banner("gpt", f"Sprint Cycle {cycle}/{max_cycles} — Build/Fix ({wt_path.name})")
        gpt_res = run_agent_turn(
            "gpt", gpt_prompt, cfg=cfg, root=root, workdir=wt_path, phase=f"build-c{cycle}",
            session_key="gpt:sprint", access="build", timeout=build_timeout,
            unsafe=unsafe, fresh_session=(fresh_sessions and cycle == 1), dry_run=dry_run, custom_runner=runner,
        )
        print(gpt_res.text)
        append_message("gpt", f"build-c{cycle}", f"Cycle {cycle} Builder Report", gpt_res.text, root=root)

        # 2. Gemini (Skeptic) audits the actual diff & builder worktree
        diff_info = builder_diff_summary(cfg, root)
        gem_prompt = (
            team_header("gemini", root)
            + f"PHASE: Adversarial QA Review — Cycle {cycle}/{max_cycles}.\n\n"
            + f"SPEC (.team/SPEC.md):\n{spec_text}\n\n"
            + f"GIT STATE:\n{diff_info}\n\n"
            + f"GPT BUILDER REPORT:\n{gpt_res.text}\n\n"
            + f"Inspect the actual code in the builder worktree `{wt_path}` (you have read/command access; DO NOT edit source files!).\n"
            + "Check:\n"
            + "1. Does the implementation match `.team/SPEC.md` and the 2-minute live demo script?\n"
            + "2. Run the project's tests/build/smoke check (or identify missing verification) and test at least one failure/edge case.\n"
            + "3. Catch fake/hardcoded data, broken UX, missing error handling, or unshippable rough edges.\n\n"
            + "Output a crisp structured Markdown audit with sections: Summary, Evidence Checked, Blockers (must fix), Nice-to-haves, and end with an exact line:\n"
            + "`VERDICT: PASS` or `VERDICT: CHANGES_REQUESTED`"
        )
        banner("gemini", f"Sprint Cycle {cycle}/{max_cycles} — Skeptic QA Audit")
        gem_res = run_agent_turn(
            "gemini", gem_prompt, cfg=cfg, root=root, workdir=wt_path, phase=f"review-c{cycle}",
            session_key="gemini:sprint", access="edit", timeout=review_timeout,
            unsafe=unsafe, fresh_session=(fresh_sessions and cycle == 1), dry_run=dry_run,
            extra_dirs=[root], custom_runner=runner,
        )
        (root / ".team" / "REVIEW.md").write_text(gem_res.text.strip() + "\n", encoding="utf-8")
        print(gem_res.text)
        append_message("gemini", f"review-c{cycle}", f"Cycle {cycle} Skeptic Review", gem_res.text, root=root)

        verdict = parse_verdict(gem_res.text)
        info(f"Parsed Skeptic Verdict: {verdict}")

        # 3. Claude (Orchestrator) decides FIX vs SHIP
        claude_prompt = (
            team_header("claude", root)
            + f"PHASE: Sprint Orchestration Decision — Cycle {cycle}/{max_cycles}.\n\n"
            + f"GIT STATE:\n{diff_info}\n\n"
            + f"GPT REPORT:\n{gpt_res.text}\n\n"
            + f"GEMINI AUDIT (parsed verdict = {verdict}):\n{gem_res.text}\n\n"
            + "Decide next step:\n"
            + "- If Gemini's verdict is NOT `PASS` (or real blockers remain), output `ACTION: FIX` and give GPT a tight, prioritized, actionable fix list (cut scope rather than thrashing if time is tight).\n"
            + "- If Gemini's verdict is `PASS` and the demo is genuinely ready, update `.team/TASKS.json` statuses, write `.team/PITCH.md` (crisp 2-minute SolvEx live demo script + judge Q&A), and output `ACTION: SHIP`.\n"
            + "End your response with the exact line `ACTION: FIX` or `ACTION: SHIP`."
        )
        banner("claude", f"Sprint Cycle {cycle}/{max_cycles} — Orchestrator Decision")
        c_res = run_agent_turn(
            "claude", claude_prompt, cfg=cfg, root=root, workdir=root, phase=f"orchestrate-c{cycle}",
            session_key="claude:sprint", access="edit", timeout=review_timeout,
            unsafe=unsafe, fresh_session=False, dry_run=dry_run,
            extra_dirs=[wt_path], custom_runner=runner,
        )
        print(c_res.text)
        append_message("claude", f"orchestrate-c{cycle}", f"Cycle {cycle} Orchestrator Decision", c_res.text, root=root)

        action = parse_orchestrator_action(c_res.text)
        info(f"Parsed Orchestrator Action: {action}")

        if action == "SHIP":
            if verdict != "PASS" and not allow_unpassed_ship:
                info("Guardrail: Claude requested SHIP, but Gemini's verdict is not PASS. Continuing to next fix cycle.")
                last_directive = (
                    "Guardrail override: Gemini's verdict was not PASS. Resolve Gemini's remaining blockers below.\n\n"
                    + c_res.text
                )
                continue
            banner("sys", f"SHIP READY after cycle {cycle}! Run `python team.py merge` to merge feat/builder -> main.")
            return 0

        last_directive = c_res.text

    banner("sys", f"Reached max_cycles={max_cycles}. Review .team/REVIEW.md and re-run `python team.py sprint` if more fixes are needed.")
    return 0


def cmd_ask(
    cfg: dict[str, Any],
    target: str,
    message: str,
    *,
    root: Path = ROOT,
    access: str = "read",
    unsafe: bool = False,
    dry_run: bool = False,
    fresh_sessions: bool = False,
    timeout_override: int | None = None,
    runner: RunnerFn | None = None,
) -> int:
    wt_path = ensure_git_setup(cfg, root)
    timeout = timeout_override or int(cfg["timeouts"].get("ask", 480))
    append_message("human", "ask", f"Direct message to {target}", message, root=root)

    targets = list(AGENT_ORDER) if target == "all" else [target]
    for agent in targets:
        transcript = read_recent_transcript(root, max_chars=14000)
        workdir = wt_path if agent == "gpt" else root
        session_key = f"{agent}:sprint" if (root / ".team" / "SPEC.md").exists() else f"{agent}:brainstorm"
        prompt = (
            team_header(agent, root)
            + "PHASE: Direct Team Room Question.\n\n"
            + f"RECENT TRANSCRIPT:\n{transcript}\n\n"
            + f"HUMAN MESSAGE TO {target.upper()}:\n{message}\n\n"
            + "Respond concisely in your team role."
        )
        banner(agent, "Direct Reply")
        res = run_agent_turn(
            agent, prompt, cfg=cfg, root=root, workdir=workdir, phase="ask",
            session_key=session_key, access=access, timeout=timeout,
            unsafe=unsafe, fresh_session=fresh_sessions, dry_run=dry_run,
            extra_dirs=[wt_path] if agent != "gpt" else None,
            custom_runner=runner,
        )
        print(res.text)
        append_message(agent, "ask", f"Reply ({agent})", res.text, root=root)
    return 0


def cmd_merge(cfg: dict[str, Any], root: Path = ROOT) -> int:
    wt_path = ensure_git_setup(cfg, root)
    main_branch = cfg.get("main_branch", "main")
    builder_branch = cfg.get("builder_branch", "feat/builder")

    if git_status_short(wt_path):
        print(f"Error: Builder worktree {wt_path} has uncommitted changes:\n{git_status_short(wt_path)}", file=sys.stderr)
        print("Commit or stash them in the builder worktree first.", file=sys.stderr)
        return 1

    # Sync any team docs on main before merging builder branch.
    sync_main_into_builder(cfg, root)
    if git_status_short(root):
        print(f"Error: Main repo {root} has uncommitted changes:\n{git_status_short(root)}", file=sys.stderr)
        return 1

    banner("sys", f"Merging {builder_branch} -> {main_branch}")
    res = run_git(["merge", "--no-ff", "--no-edit", builder_branch], cwd=root, check=False)
    if res.returncode != 0:
        print(f"Merge failed:\n{res.stdout}\n{res.stderr}", file=sys.stderr)
        return 1
    print(res.stdout.strip())
    print("\nLatest commits on main:")
    print(run_git(["log", "-n", "5", "--oneline"], cwd=root).stdout.strip())
    return 0


def cmd_status(cfg: dict[str, Any], root: Path = ROOT) -> int:
    banner("sys", "SolvEx Team Status")
    wt_path = builder_worktree_path(cfg, root)
    sessions = load_sessions(root)
    print(f"Main repo:        {root}")
    print(f"Builder worktree: {wt_path} ({'ready' if wt_path.exists() else 'not initialized'})")
    print(f"Proposal:         {'yes' if (root / '.team' / 'PROPOSAL.md').exists() else 'no'}")
    print(f"Spec locked:      {'yes' if (root / '.team' / 'SPEC.md').exists() else 'no'}")
    review_path = root / ".team" / "REVIEW.md"
    if review_path.exists():
        print(f"Latest verdict:   {parse_verdict(review_path.read_text(encoding='utf-8', errors='replace'))}")
    else:
        print("Latest verdict:   (no review yet)")
    print(f"Saved sessions:   {json.dumps(sessions) if sessions else '(none)'}")
    if wt_path.exists():
        print("\n" + builder_diff_summary(cfg, root))
    return 0


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="team.py",
        description="SolvEx 3-Agent Hackathon Orchestrator (Claude Orchestrator | Gemini Skeptic | GPT Builder)",
    )
    p.add_argument("--dry-run", action="store_true", help="Print commands & simulate turns without invoking any LLM CLI.")
    p.add_argument("--fresh-sessions", action="store_true", help="Ignore saved session IDs and start fresh harness conversations.")
    p.add_argument("--timeout", type=int, default=None, help="Override per-turn timeout in seconds.")

    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="Check CLIs, models, repo, and worktree readiness.")
    sub.add_parser("setup", help="Initialize Git repo and isolated builder worktree.")
    sub.add_parser("status", help="Show team state, sessions, verdict, and git diff summary.")
    sub.add_parser("merge", help="Merge feat/builder from the builder worktree into main.")

    pb = sub.add_parser("brainstorm", help="Run multi-round brainstorming across Claude, GPT, and Gemini.")
    pb.add_argument("--rounds", type=int, default=2, help="Number of brainstorm rounds (default: 2).")
    pb.add_argument("--seed", type=str, default="", help="Optional direction, domain, or constraint to seed Round 1.")
    pb.add_argument("--reset", action="store_true", help="Clear prior brainstorm transcript/proposal before starting.")

    pd = sub.add_parser("decide", help="Lock the chosen idea into .team/SPEC.md & .team/TASKS.json with Skeptic audit.")
    pd.add_argument("decision", type=str, help="Your chosen idea and any constraints or twists.")
    pd.add_argument("--unsafe", action="store_true", help="Allow bypassPermissions for Claude during spec lock.")

    ps = sub.add_parser("sprint", help="Run GPT Build -> Gemini Skeptic Review -> Claude Orchestrate loop.")
    ps.add_argument("--max-cycles", type=int, default=3, help="Max build/review/fix cycles (default: 3).")
    ps.add_argument("--task", type=str, default=None, help="Optional milestone ID from .team/TASKS.json (e.g. T1).")
    ps.add_argument("--unsafe", action="store_true", help="Disable sandbox/permission prompts (needed if GPT installs packages via npm/pip).")
    ps.add_argument("--allow-unpassed-ship", action="store_true", help="Allow Claude to ship even if Gemini did not output VERDICT: PASS.")

    pa = sub.add_parser("ask", help="Send a direct message to claude, gemini, gpt, or all.")
    pa.add_argument("target", choices=("claude", "gemini", "gpt", "all"))
    pa.add_argument("message", type=str)
    pa.add_argument("--access", choices=("read", "edit", "build"), default="read", help="Access mode for the turn (default: read).")
    pa.add_argument("--unsafe", action="store_true", help="Bypass sandbox/permission checks if access != read.")

    return p


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    cfg = load_config(root)

    if args.command == "doctor":
        return cmd_doctor(cfg, root)
    if args.command == "setup":
        return cmd_setup(cfg, root)
    if args.command == "status":
        return cmd_status(cfg, root)
    if args.command == "merge":
        return cmd_merge(cfg, root)
    if args.command == "brainstorm":
        return cmd_brainstorm(
            cfg,
            root=root,
            rounds=args.rounds,
            seed=args.seed,
            reset=args.reset,
            dry_run=args.dry_run,
            fresh_sessions=args.fresh_sessions,
            timeout_override=args.timeout,
        )
    if args.command == "decide":
        return cmd_decide(
            cfg,
            args.decision,
            root=root,
            dry_run=args.dry_run,
            fresh_sessions=args.fresh_sessions,
            unsafe=args.unsafe,
            timeout_override=args.timeout,
        )
    if args.command == "sprint":
        return cmd_sprint(
            cfg,
            root=root,
            max_cycles=args.max_cycles,
            task_id=args.task,
            unsafe=args.unsafe,
            allow_unpassed_ship=args.allow_unpassed_ship,
            dry_run=args.dry_run,
            fresh_sessions=args.fresh_sessions,
            timeout_override=args.timeout,
        )
    if args.command == "ask":
        return cmd_ask(
            cfg,
            args.target,
            args.message,
            root=root,
            access=args.access,
            unsafe=args.unsafe,
            dry_run=args.dry_run,
            fresh_sessions=args.fresh_sessions,
            timeout_override=args.timeout,
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
