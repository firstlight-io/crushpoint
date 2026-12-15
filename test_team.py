#!/usr/bin/env python3
"""Unit and Git-worktree integration tests for SolvEx team.py (no live LLM calls)."""

from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path

import team


class TestParsersAndCommands(unittest.TestCase):
    def setUp(self) -> None:
        self.cfg = json.loads((Path(__file__).resolve().parent / ".team" / "config.json").read_text(encoding="utf-8"))

    def test_parse_claude_output_noisy_json(self) -> None:
        raw = 'some debug line\n{"type":"result","session_id":"cc-123","result":"Hello from Claude"}\n'
        text, sid = team.parse_claude_output(raw)
        self.assertEqual(text, "Hello from Claude")
        self.assertEqual(sid, "cc-123")

    def test_parse_agy_output_json(self) -> None:
        raw = json.dumps({"conversation_id": "agy-456", "status": "SUCCESS", "response": "Skeptic critique"})
        text, cid = team.parse_agy_output(raw)
        self.assertEqual(text, "Skeptic critique")
        self.assertEqual(cid, "agy-456")

    def test_parse_codex_output_file_and_thread_id(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            last_msg = Path(td) / "last.md"
            last_msg.write_text("Built and tested MVP.", encoding="utf-8")
            stdout = "\n".join([
                json.dumps({"type": "thread.started", "thread_id": "codex-789"}),
                json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "fallback text"}}),
            ])
            text, tid = team.parse_codex_output(stdout, last_msg)
            self.assertEqual(text, "Built and tested MVP.")
            self.assertEqual(tid, "codex-789")

    def test_verdict_and_action_parsers(self) -> None:
        self.assertEqual(team.parse_verdict("Looks good.\n**VERDICT**: PASS\n"), "PASS")
        self.assertEqual(team.parse_verdict("VERDICT: PASS\nWait, blocker!\nVERDICT: CHANGES_REQUESTED"), "CHANGES_REQUESTED")
        self.assertEqual(team.parse_verdict("No verdict here"), "UNKNOWN")
        self.assertEqual(team.parse_orchestrator_action("Ship it.\nACTION: SHIP"), "SHIP")
        self.assertEqual(team.parse_orchestrator_action("**ACTION**: FIX"), "FIX")

    def test_codex_first_vs_resume_flags(self) -> None:
        wd = Path("C:/tmp/wt")
        pf = Path("C:/tmp/p.md")
        lm = Path("C:/tmp/last.md")

        cmd1, stdin1 = team.build_agent_command(
            "gpt", self.cfg, prompt="build it", prompt_file=pf, workdir=wd,
            access="build", session_id=None, unsafe=False, codex_last_msg=lm,
        )
        self.assertIn("--full-auto", cmd1)
        self.assertIn("-C", cmd1)
        self.assertEqual(cmd1[-1], "-")
        self.assertEqual(stdin1, "build it")

        cmd2, stdin2 = team.build_agent_command(
            "gpt", self.cfg, prompt="fix it", prompt_file=pf, workdir=wd,
            access="build", session_id="thread-abc", unsafe=False, codex_last_msg=lm,
        )
        self.assertIn("resume", cmd2)
        self.assertIn("thread-abc", cmd2)
        self.assertNotIn("--full-auto", cmd2)
        self.assertNotIn("-C", cmd2)
        self.assertEqual(cmd2[-1], "-")
        self.assertEqual(stdin2, "fix it")

    def test_agy_long_prompt_uses_file_pointer_and_print_last(self) -> None:
        wd = Path("C:/tmp/wt")
        pf = Path("C:/tmp/long-prompt.md")
        long_prompt = "x" * 3500
        cmd, stdin = team.build_agent_command(
            "gemini", self.cfg, prompt=long_prompt, prompt_file=pf, workdir=wd,
            access="read", session_id="conv-1", unsafe=False,
        )
        self.assertIsNone(stdin)
        self.assertEqual(cmd[-2], "--print")
        self.assertIn("long-prompt.md", cmd[-1])
        self.assertIn("--conversation", cmd)
        self.assertIn("--mode", cmd)
        self.assertEqual(cmd[cmd.index("--mode") + 1], "plan")


class TestEndToEndFlowWithRealGit(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="solvex-test-"))
        self.repo = self.tmp / "solvex"
        self.repo.mkdir()
        src = Path(__file__).resolve().parent
        (self.repo / ".team").mkdir()
        shutil.copy2(src / ".team" / "config.json", self.repo / ".team" / "config.json")
        shutil.copy2(src / ".team" / "BRIEF.md", self.repo / ".team" / "BRIEF.md")
        shutil.copy2(src / ".gitignore", self.repo / ".gitignore")
        self.cfg = team.load_config(self.repo)

    def tearDown(self) -> None:
        # Remove worktree cleanly before rmtree on Windows.
        wt = team.builder_worktree_path(self.cfg, self.repo)
        if wt.exists() and (self.repo / ".git").exists():
            team.run_git(["worktree", "remove", "--force", str(wt)], cwd=self.repo, check=False)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_brainstorm_decide_sprint_guardrail_and_merge(self) -> None:
        calls: list[tuple[str, str]] = []
        wt = team.builder_worktree_path(self.cfg, self.repo)

        def fake_runner(*, agent, prompt, cmd, stdin_text, workdir, phase, session_key, access):
            calls.append((agent, phase))
            if phase.startswith("brainstorm"):
                return team.AgentTurnResult(agent, f"{agent} brainstorm output ({phase})", f"sid-{agent}-b", 0, cmd)

            if phase == "decide-spec-draft":
                (self.repo / ".team" / "SPEC.md").write_text("# Draft Spec\nBuild app.py\n", encoding="utf-8")
                (self.repo / ".team" / "TASKS.json").write_text(
                    json.dumps([{"id": "T1", "title": "Core", "scope": "app.py", "acceptance": "runs", "status": "todo"}]),
                    encoding="utf-8",
                )
                return team.AgentTurnResult(agent, "Drafted spec.", "sid-claude-s", 0, cmd)

            if phase == "decide-spec-audit":
                return team.AgentTurnResult(agent, "Missing error handling.\nVERDICT: CHANGES_REQUESTED", "sid-gemini-s", 0, cmd)

            if phase == "decide-spec-lock":
                (self.repo / ".team" / "SPEC.md").write_text("# Locked Spec\nBuild app.py with error handling.\n", encoding="utf-8")
                return team.AgentTurnResult(agent, "Tightened spec.", "sid-claude-s", 0, cmd)

            if phase == "build-c1":
                (wt / "app.py").write_text("print('v1')\n", encoding="utf-8")
                team.run_git(["add", "app.py"], cwd=wt)
                team.run_git(["commit", "-m", "feat: v1"], cwd=wt)
                return team.AgentTurnResult(agent, "Built v1.", "sid-gpt-s", 0, cmd)

            if phase == "review-c1":
                return team.AgentTurnResult(agent, "Found bug in v1.\nVERDICT: CHANGES_REQUESTED", "sid-gemini-s", 0, cmd)

            if phase == "orchestrate-c1":
                # Deliberately try to SHIP despite CHANGES_REQUESTED -> guardrail MUST block and force cycle 2!
                return team.AgentTurnResult(agent, "Trying to ship early.\nACTION: SHIP", "sid-claude-s", 0, cmd)

            if phase == "build-c2":
                (wt / "app.py").write_text("print('v2 fixed')\n", encoding="utf-8")
                team.run_git(["add", "app.py"], cwd=wt)
                team.run_git(["commit", "-m", "fix: v2"], cwd=wt)
                return team.AgentTurnResult(agent, "Fixed bug in v2.", "sid-gpt-s", 0, cmd)

            if phase == "review-c2":
                return team.AgentTurnResult(agent, "All checks pass.\nVERDICT: PASS", "sid-gemini-s", 0, cmd)

            if phase == "orchestrate-c2":
                return team.AgentTurnResult(agent, "Ready to demo!\nACTION: SHIP", "sid-claude-s", 0, cmd)

            return team.AgentTurnResult(agent, "ok", None, 0, cmd)

        # 1. Brainstorm (1 round)
        rc = team.cmd_brainstorm(self.cfg, root=self.repo, rounds=1, runner=fake_runner)
        self.assertEqual(rc, 0)
        self.assertTrue((self.repo / ".team" / "PROPOSAL.md").exists())
        self.assertEqual(calls[:4], [
            ("claude", "brainstorm-r1"),
            ("gpt", "brainstorm-r1"),
            ("gemini", "brainstorm-r1"),
            ("claude", "brainstorm-proposal"),
        ])

        # 2. Decide (triggers Gemini red-team -> Claude lock -> sync into builder worktree)
        rc = team.cmd_decide(self.cfg, "Go with Idea 1", root=self.repo, runner=fake_runner)
        self.assertEqual(rc, 0)
        self.assertTrue((wt / ".team" / "SPEC.md").exists())
        self.assertIn("Locked Spec", (wt / ".team" / "SPEC.md").read_text(encoding="utf-8"))

        # 3. Sprint (verifies guardrail blocks cycle-1 premature SHIP and completes on cycle 2)
        rc = team.cmd_sprint(self.cfg, root=self.repo, max_cycles=3, runner=fake_runner)
        self.assertEqual(rc, 0)
        self.assertIn(("gpt", "build-c2"), calls)
        self.assertIn(("gemini", "review-c2"), calls)
        self.assertIn(("claude", "orchestrate-c2"), calls)
        self.assertEqual(team.parse_verdict((self.repo / ".team" / "REVIEW.md").read_text(encoding="utf-8")), "PASS")

        # 4. Merge feat/builder -> main
        rc = team.cmd_merge(self.cfg, root=self.repo)
        self.assertEqual(rc, 0)
        self.assertTrue((self.repo / "app.py").exists())
        self.assertIn("v2 fixed", (self.repo / "app.py").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
