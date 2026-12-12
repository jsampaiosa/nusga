"""Testes unitários/funcionais (biblioteca padrão). Rode: python3 -m unittest discover -s tests -v"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from brain import frontmatter, hooks, installer, maintenance, mdindex, memory, projects, safety, search  # noqa: E402
from brain.config import load_config, save_config  # noqa: E402
from brain.index import Index  # noqa: E402
from brain.vault import Vault  # noqa: E402


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="brain-test-"))
        self.env = {k: os.environ.get(k) for k in ("SECOND_BRAIN_HOME", "HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR")}
        os.environ["SECOND_BRAIN_HOME"] = str(self.tmp / "state")
        os.environ["HOME"] = str(self.tmp / "home")
        os.environ.pop("CODEX_HOME", None)
        os.environ.pop("CLAUDE_CONFIG_DIR", None)
        (self.tmp / "home").mkdir()
        self.vault_path = self.tmp / "vault"
        save_config({"vault_path": str(self.vault_path), "brain_root": "", "backup": {"daily_snapshot": False}})
        self.cfg = load_config()
        self.vault = Vault(self.cfg)
        self.vault.scaffold()
        self.index = Index(self.cfg, self.vault)
        self.index.refresh()

    def tearDown(self):
        self.index.close()
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.tmp, ignore_errors=True)

    def remember(self, **kw):
        kw.setdefault("source", "test")
        return memory.remember(self.cfg, self.index, **kw)

    def make_repo(self, name, files=None):
        root = self.tmp / "projects" / name
        root.mkdir(parents=True)
        for rel, text in (files or {}).items():
            (root / rel).write_text(text, encoding="utf-8")
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
        subprocess.run(["git", "-C", str(root), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "i",
                        "--allow-empty"], check=True)
        return root


class FrontmatterTests(unittest.TestCase):
    def test_roundtrip(self):
        data = {"id": "x", "title": "Usar: algo, com vírgula", "tags": ["a", "b c"], "evidence": 2, "flag": True,
                "empty": None}
        text = frontmatter.compose(data, "# T\n\ncorpo\n")
        back, body, safe = frontmatter.read(text)
        self.assertTrue(safe)
        self.assertEqual(back["title"], data["title"])
        self.assertEqual(back["tags"], ["a", "b c"])
        self.assertEqual(back["evidence"], 2)
        self.assertIs(back["flag"], True)
        self.assertIn("corpo", body)

    def test_complex_yaml_marked_unsafe(self):
        text = "---\ntitle: X\nnested:\n  a: 1\n# comentário\n---\ncorpo"
        data, body, safe = frontmatter.read(text)
        self.assertFalse(safe)
        self.assertEqual(data["title"], "X")

    def test_block_list(self):
        data, _, safe = frontmatter.read("---\ntags:\n  - um\n  - dois\n---\n")
        self.assertEqual(data["tags"], ["um", "dois"])


class RedactionTests(unittest.TestCase):
    def test_secrets_removed(self):
        samples = [
            "sk-ant-api03-" + "a" * 40, "sk-proj-" + "b" * 40, "ghp_" + "c" * 36, "AKIA" + "ABCDEFGHIJKLMNOP",
            "xoxb-1234567890-abcdefghij", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz",
            "password=SuperSecreta123", "API_KEY: 'abcd1234efgh5678'", "postgres://admin:s3nh4@db.local/app",
            "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----",
        ]
        for s in samples:
            clean, found = safety.redact(f"texto {s} fim")
            self.assertTrue(found, s)
            self.assertNotIn(s.split("=")[-1].split(": ")[-1].strip("'"), clean, s)

    def test_placeholders_kept(self):
        clean, found = safety.redact("Defina API_KEY=${RESEND_API_KEY} e password=<sua-senha>")
        self.assertEqual(found, [])
        self.assertIn("${RESEND_API_KEY}", clean)


class MemoryTests(Base):
    def test_create_and_dedup_merge(self):
        r1 = self.remember(type="decision", title="Usar Resend para e-mails transacionais",
                           content="Envio transacional via Resend com domínio verificado.", project="site-a")
        r2 = self.remember(type="decision", title="Usar Resend para emails transacionais",
                           content="Resend para e-mails transacionais.", project="site-a", source="codex")
        self.assertEqual(r1["action"], "created")
        self.assertEqual(r2["action"], "merged")
        self.assertEqual(r1["path"], r2["path"])
        self.assertEqual(len(list((self.vault.brain / "03-DECISIONS").glob("*.md"))), 1)
        data, body, _ = self.vault.read(self.vault.root / r1["path"])
        self.assertEqual(data["evidence"], 2)
        self.assertIn("codex", body)

    def test_decisions_of_other_projects_not_merged(self):
        self.remember(type="decision", title="Usar Tailwind", content="Tailwind no site A por produtividade.", project="a")
        r = self.remember(type="decision", title="Usar Tailwind", content="Tailwind no site B por produtividade.", project="b")
        self.assertEqual(r["action"], "created")

    def test_preference_promotion_needs_evidence(self):
        r1 = self.remember(type="preference", title="Prefiro TypeScript estrito", content="Usar strict true sempre em projetos web.")
        self.assertEqual(r1["status"], "candidate")
        r2 = self.remember(type="preference", title="TypeScript estrito", content="Usuário pediu strict de novo.",
                           project="outro", source="codex")
        self.assertEqual(r2["action"], "merged")
        self.assertTrue(r2["promoted"])
        self.assertEqual(r2["status"], "confirmed")

    def test_explicit_preference_confirmed(self):
        r = self.remember(type="preference", title="Commits em português", content="Mensagens de commit sempre em português.",
                          user_confirmed=True)
        self.assertEqual(r["status"], "confirmed")

    def test_supersede_keeps_history(self):
        old = self.remember(type="decision", title="Usar SendGrid", content="SendGrid para e-mails do site.", project="s")
        new = self.remember(type="decision", title="Migrar e-mails para Resend", content="Resend substitui o SendGrid.",
                            project="s", supersedes=old["path"])
        data, body, _ = self.vault.read(self.vault.root / old["path"])
        self.assertEqual(data["status"], "superseded")
        self.assertIn("superseded_by", data)
        self.assertTrue((self.vault.root / old["path"]).exists())
        self.assertEqual(new["superseded"], old["path"])
        results = search.search(self.cfg, self.index, "sendgrid e-mails site")
        self.assertNotIn(old["path"], [r["path"] for r in results])

    def test_secret_only_content_rejected(self):
        with self.assertRaises(memory.MemoryError_):
            self.remember(type="learning", title="chave", content="sk-ant-api03-" + "x" * 40)

    def test_secrets_redacted_in_note(self):
        r = self.remember(type="learning", title="Configurar Resend", content="A chave RESEND_API_KEY=re_live_abcdef123456 fica no .env do servidor.")
        text = (self.vault.root / r["path"]).read_text(encoding="utf-8")
        self.assertNotIn("re_live_abcdef123456", text)
        self.assertIn("[REDACTED]", text)
        self.assertIn("credential_assignment", r["redacted"])

    def test_invalid_type_and_status(self):
        with self.assertRaises(memory.MemoryError_):
            self.remember(type="banana", title="x", content="conteúdo suficiente aqui")
        with self.assertRaises(memory.MemoryError_):
            self.remember(type="decision", title="x", content="conteúdo suficiente aqui", status="talvez")


class SearchAndIndexTests(Base):
    def test_cross_project_retrieval(self):
        self.remember(type="decision", title="Usar Resend para e-mails transacionais",
                      content="Formulário de contato envia e-mail via Resend.", project="site-cliente-a")
        self.remember(type="learning", title="Timeout no build do Next.js", content="Imagens grandes estouravam memória.",
                      project="outro")
        ctx, paths = search.prompt_context(self.cfg, self.index, "Preciso implementar uma automação de email no novo site",
                                           project="novo-site")
        self.assertTrue(any("resend" in p for p in paths), ctx)
        self.assertFalse(any("timeout" in p for p in paths))

    def test_prompt_context_shows_why_and_discarded_alternatives(self):
        self.remember(type="decision", title="Usar Resend para e-mails transacionais",
                      content="Envio via Resend com o domínio envios.exemplo.com. Nunca usar o SMTP do Gmail.",
                      why="Entregabilidade melhor.", alternatives=["SendGrid — painel confuso"], project="a")
        ctx, _ = search.prompt_context(self.cfg, self.index, "Como configurar o envio de e-mail transacional?", project="b")
        self.assertIn("Nunca usar o SMTP do Gmail", ctx)
        self.assertIn("descartado: SendGrid", ctx)
        self.assertIn("por quê: Entregabilidade", ctx)

    def test_summary_keeps_identifiers(self):
        r = self.remember(type="learning", title="Resend recusa reply_to vazio",
                          content="O campo reply_to vazio gera 422 no Resend; **omitir** quando vazio.")
        data, _, _ = frontmatter.read((self.cfg.vault / r["path"]).read_text(encoding="utf-8"))
        self.assertIn("reply_to", data["summary"])
        self.assertNotIn("**", data["summary"])

    def test_trivial_prompt_injects_nothing(self):
        self.assertEqual(search.prompt_context(self.cfg, self.index, "ok, continue")[0], "")

    def test_incremental_index_sees_manual_edits(self):
        note = self.vault.root / "Minhas notas" / "ideia.md"
        note.parent.mkdir()
        note.write_text("# Ideia\nUsar webhooks do Stripe para liberar acesso ao curso.", encoding="utf-8")
        stats = self.index.refresh()
        self.assertEqual(stats["added"], 1)
        self.assertTrue(search.search(self.cfg, self.index, "liberar acesso curso stripe"))
        time.sleep(0.01)
        note.write_text("# Ideia\nUsar Hotmart para liberar acesso ao curso.", encoding="utf-8")
        os.utime(note, (time.time() + 5, time.time() + 5))
        self.assertEqual(self.index.refresh()["updated"], 1)
        note.unlink()
        self.assertEqual(self.index.refresh()["removed"], 1)

    def test_markdown_indexes_preserve_user_text(self):
        r = self.remember(type="decision", title="Usar Astro em landing pages", content="Astro gera HTML estático rápido.",
                          project="lp")
        mdindex.regenerate(self.cfg, self.index)
        path = self.vault.system / "DECISIONS-INDEX.md"
        text = path.read_text(encoding="utf-8")
        self.assertIn(r["path"][:-3], text)
        path.write_text(text + "\nMinha anotação pessoal.\n", encoding="utf-8")
        self.remember(type="decision", title="Usar Vercel para deploy", content="Deploy de previews automático.", project="lp")
        mdindex.regenerate(self.cfg, self.index)
        text = path.read_text(encoding="utf-8")
        self.assertIn("Minha anotação pessoal.", text)
        self.assertIn("Usar Vercel para deploy", text)

    def test_corrupt_index_is_rebuilt(self):
        self.remember(type="learning", title="Cache do pip", content="Limpar cache do pip resolve wheel corrompida.")
        self.index.close()
        db = self.cfg.index_db
        for suffix in ("-wal", "-shm"):
            Path(str(db) + suffix).unlink(missing_ok=True)
        db.write_bytes(b"isto nao e um banco sqlite" * 100)
        idx = Index(self.cfg, self.vault)
        idx.refresh()
        self.assertTrue(search.search(self.cfg, idx, "cache pip wheel corrompida"))
        self.assertTrue(list(db.parent.glob("index.sqlite.corrupt-*")))
        self.index = idx


class SafetyTests(Base):
    def test_atomic_write_keeps_version_and_restore(self):
        path = self.vault.root / "nota.md"
        self.vault.write_text(path, "versão 1\n")
        self.vault.write_text(path, "versão 2 (acidente)\n")
        self.assertEqual(path.read_text(encoding="utf-8"), "versão 2 (acidente)\n")
        versions = maintenance.list_versions(self.cfg, "nota.md")
        self.assertEqual(len(versions), 1)
        maintenance.restore(self.cfg, "nota.md")
        self.assertEqual(path.read_text(encoding="utf-8"), "versão 1\n")

    def test_stale_lock_recovered(self):
        lock_path = self.cfg.locks_dir / "vault.lock"
        proc = subprocess.Popen([sys.executable, "-c", "pass"])
        proc.wait()
        lock_path.write_text(json.dumps({"pid": proc.pid, "ts": time.time()}))
        start = time.time()
        with safety.FileLock(lock_path, timeout=5):
            pass
        self.assertLess(time.time() - start, 2)
        self.assertFalse(lock_path.exists())

    def test_live_lock_times_out(self):
        lock_path = self.cfg.locks_dir / "busy.lock"
        lock_path.write_text(json.dumps({"pid": os.getpid(), "ts": time.time()}))
        with self.assertRaises(safety.LockTimeout):
            safety.FileLock(lock_path, timeout=0.3).acquire()

    def test_doctor_fix_cleans_and_detects_secret(self):
        (self.vault.root / ".x.md.abc.brain-tmp").write_text("parcial")
        (self.vault.root / "vazou.md").write_text("token ghp_" + "z" * 36, encoding="utf-8")
        report = maintenance.doctor(self.cfg, fix=True)
        text = "\n".join(f"{a} {b}" for a, b in report)
        self.assertIn("temporário", text)
        self.assertIn("possíveis segredos", text)
        self.assertFalse((self.vault.root / ".x.md.abc.brain-tmp").exists())

    def test_snapshot(self):
        snap = maintenance.snapshot(self.cfg)
        self.assertTrue(snap.exists())
        self.assertIsNone(maintenance.snapshot(self.cfg, if_due=True))


class ProjectTests(Base):
    def test_detect_register_and_update(self):
        root = self.make_repo("Meu-Site", {"package.json": json.dumps({"dependencies": {"next": "1", "resend": "1"}}),
                                           "README.md": "# Meu Site\nSite da empresa com blog e formulário."})
        info = projects.detect(self.cfg, root)
        self.assertEqual(info["slug"], "meu-site")
        slug, created = projects.ensure_registered(self.cfg, self.index, info)
        self.assertTrue(created)
        data, body, _ = self.vault.read(self.vault.project_readme(slug))
        self.assertIn("nextjs", data["stack"])
        self.assertIn("resend", data["stack"])
        self.assertEqual(projects.ensure_registered(self.cfg, self.index, info)[1], False)
        projects.update_project(self.cfg, self.index, slug, status="active", next_steps=["Publicar blog", "Publicar blog"],
                                issues=["Formulário sem captcha"])
        tasks = (self.vault.project_dir(slug) / "TASKS.md").read_text(encoding="utf-8")
        self.assertEqual(tasks.count("Publicar blog"), 1)
        projects.update_project(self.cfg, self.index, slug, done=["Publicar blog"])
        self.assertIn("- [x] Publicar blog", (self.vault.project_dir(slug) / "TASKS.md").read_text(encoding="utf-8"))

    def test_home_and_state_not_projects(self):
        self.assertIsNone(projects.detect(self.cfg, Path.home()))
        self.assertIsNone(projects.detect(self.cfg, self.cfg.home))


class HookTests(Base):
    def run_hook(self, event, payload, agent="claude-code"):
        out = hooks.run(event, agent, json.dumps(payload))
        return json.loads(out) if out else None

    def test_session_start_and_prompt(self):
        root = self.make_repo("site-x", {"README.md": "# Site X\nLanding page."})
        self.remember(type="decision", title="Usar Resend para e-mails", content="E-mails via Resend.", project="outro")
        out = self.run_hook("SessionStart", {"session_id": "s1", "cwd": str(root), "source": "startup"})
        ctx = out["hookSpecificOutput"]["additionalContext"]
        self.assertIn("Projeto atual", ctx)
        self.assertTrue(self.vault.project_readme("site-x").exists())
        out = self.run_hook("UserPromptSubmit", {"session_id": "s1", "cwd": str(root),
                                                 "prompt": "configurar envio de e-mail do formulário"})
        self.assertIn("Resend", out["hookSpecificOutput"]["additionalContext"])
        again = self.run_hook("UserPromptSubmit", {"session_id": "s1", "cwd": str(root),
                                                   "prompt": "configurar envio de e-mail do formulário"})
        self.assertIsNone(again)  # já injetado nesta sessão

    def test_preference_hint(self):
        root = self.make_repo("p")
        self.run_hook("SessionStart", {"session_id": "s2", "cwd": str(root), "source": "startup"})
        out = self.run_hook("UserPromptSubmit", {"session_id": "s2", "cwd": str(root),
                                                 "prompt": "a partir de agora sempre use pnpm em vez de npm"})
        self.assertIn("preferência", out["hookSpecificOutput"]["additionalContext"])

    def test_stop_checkpoint_flow(self):
        root = self.make_repo("app")
        base = {"session_id": "s3", "cwd": str(root)}
        self.run_hook("SessionStart", {**base, "source": "startup"})
        self.assertIsNone(self.run_hook("Stop", {**base, "stop_hook_active": False}))  # sem trabalho
        (root / "novo.py").write_text("print(1)\n")
        out = self.run_hook("Stop", {**base, "stop_hook_active": False})
        self.assertEqual(out["decision"], "block")
        self.assertIn("brain_remember", out["reason"])
        self.assertIsNone(self.run_hook("Stop", {**base, "stop_hook_active": True}))  # sem loop
        self.assertIsNone(self.run_hook("Stop", {**base, "stop_hook_active": False}))  # mesmo bloco de trabalho
        (root / "novo.py").write_text("print(2)\n")
        self.remember(type="learning", title="Print de teste", content="Aprendizado registrado durante a sessão.",
                      project="app", cwd=str(root))
        self.assertIsNone(self.run_hook("Stop", {**base, "stop_hook_active": False}))  # já registrou

    def test_transcript_tool_counting(self):
        t = self.tmp / "t.jsonl"
        lines = [
            {"type": "attachment", "attachment": {"systemPrompt": '"name": "Bash" "name": "Edit"'}},
            {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "1", "name": "Edit", "input": {}}]}},
            {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "2", "name": "Read", "input": {}}]}},
            {"type": "response_item", "payload": {"type": "function_call", "name": "exec_command", "arguments": "{}"}},
            {"type": "response_item", "payload": {"type": "custom_tool_call", "name": "apply_patch", "input": ""}},
        ]
        t.write_text("\n".join(json.dumps(l) for l in lines) + "\n")
        self.assertEqual(hooks.count_mutating_tools({"transcript_path": str(t)}, 0), 3)

    def test_hook_never_breaks(self):
        self.assertEqual(hooks.run("SessionStart", "x", "{nao json"), "")
        self.assertEqual(hooks.run("SessionStart", "x", "[1,2]"), "")
        os.environ["SECOND_BRAIN_HOME"] = str(self.tmp / "inexistente")
        self.assertEqual(hooks.run("SessionStart", "x", json.dumps({"session_id": "z", "cwd": "/"})), "")


class McpTests(Base):
    def test_protocol_and_tools(self):
        from brain.selftest import mcp_roundtrip

        root = self.make_repo("mcp-proj")
        calls = [
            ("brain_remember", {"type": "learning", "title": "Vite precisa de base em subpasta",
                                "content": "Ao publicar em subpasta, configurar base no vite.config para os assets carregarem."}),
            ("brain_remember", {"type": "learning", "title": "Vite precisa de base em subpasta",
                                "content": "Mesmo aprendizado de novo."}),
            ("brain_search", {"query": "vite assets subpasta"}),
            ("brain_remember", {"type": "nada", "title": "x", "content": "y"}),
            ("brain_project_update", {"next_steps": ["Configurar CI"]}),
        ]
        env = {"SECOND_BRAIN_AGENT": "codex", "SECOND_BRAIN_HOME": os.environ["SECOND_BRAIN_HOME"]}
        replies = {r["id"]: r for r in mcp_roundtrip(sys.executable, ROOT / "brain_cli.py", calls, env=env, cwd=str(root))}
        self.assertEqual(replies[1]["result"]["serverInfo"]["name"], "second-brain")
        self.assertEqual(len(replies[2]["result"]["tools"]), 7)
        first = json.loads(replies[10]["result"]["content"][0]["text"])
        second = json.loads(replies[11]["result"]["content"][0]["text"])
        self.assertEqual((first["action"], second["action"]), ("created", "merged"))
        self.assertIn("vite", replies[12]["result"]["content"][0]["text"].lower())
        self.assertTrue(replies[13]["result"]["isError"])
        self.assertFalse(replies[14]["result"]["isError"])
        data, _, _ = self.vault.read(self.vault.root / first["path"])
        self.assertEqual(data["source"], "codex")
        self.assertEqual(data["project"], "mcp-proj")


class InstallerTests(Base):
    def test_dry_run_writes_nothing(self):
        home = Path(os.environ["HOME"])
        vault = home / "VaultNovo"
        (vault / "Notas").mkdir(parents=True)
        (vault / "Notas" / "minha.md").write_text("# minha nota\n")
        before = sorted(p.as_posix() for p in home.rglob("*"))
        state_before = sorted(p.as_posix() for p in Path(os.environ["SECOND_BRAIN_HOME"]).rglob("*"))
        log = installer.install(vault=str(vault), agents="claude,codex", dry_run=True)
        self.assertEqual(sorted(p.as_posix() for p in home.rglob("*")), before)
        self.assertEqual(sorted(p.as_posix() for p in Path(os.environ["SECOND_BRAIN_HOME"]).rglob("*")), state_before)
        text = "\n".join(log)
        self.assertIn("SECOND-BRAIN/00-SYSTEM/RULES.md", text)
        self.assertIn("settings.json", text)
        self.assertIn("config.toml", text)
        self.assertIn("simulação", text)

    def test_merge_preserves_user_config_and_uninstall(self):
        claude = Path(os.environ["HOME"]) / ".claude"
        codex = Path(os.environ["HOME"]) / ".codex"
        claude.mkdir()
        codex.mkdir()
        user_hook = {"hooks": [{"type": "command", "command": "echo meu-hook"}]}
        (claude / "settings.json").write_text(json.dumps({"model": "opus", "hooks": {"Stop": [user_hook]}}))
        (claude / "CLAUDE.md").write_text("# Minhas instruções\nSempre responder em português.\n")
        (codex / "config.toml").write_text('model = "gpt-5.5"\n\n[mcp_servers.outro]\ncommand = "x"\n')
        log = []
        py, launcher = sys.executable, str(ROOT / "brain_cli.py")
        for _ in range(2):  # idempotente
            installer.configure_claude(self.cfg, py, launcher, log, use_cli=False)
            installer.configure_codex(self.cfg, py, launcher, log)
        settings = json.loads((claude / "settings.json").read_text())
        self.assertEqual(settings["model"], "opus")
        stop_cmds = [h["command"] for g in settings["hooks"]["Stop"] for h in g["hooks"]]
        self.assertIn("echo meu-hook", stop_cmds)
        self.assertEqual(sum(installer.MARK in c for c in stop_cmds), 1)
        self.assertEqual(settings["permissions"]["allow"].count("mcp__second-brain"), 1)
        md = (claude / "CLAUDE.md").read_text()
        self.assertIn("Sempre responder em português.", md)
        self.assertEqual(md.count(installer.MD_START), 1)
        toml = (codex / "config.toml").read_text()
        self.assertEqual(toml.count("[mcp_servers.second-brain]"), 1)
        self.assertIn("[mcp_servers.outro]", toml)
        if sys.version_info >= (3, 11):
            import tomllib

            parsed = tomllib.loads(toml)
            self.assertEqual(parsed["mcp_servers"]["second-brain"]["default_tools_approval_mode"], "approve")
        hooks_json = json.loads((codex / "hooks.json").read_text())
        self.assertEqual(set(hooks_json["hooks"]), {"SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"})
        installer.unconfigure_claude(log)
        installer.unconfigure_codex(log)
        settings = json.loads((claude / "settings.json").read_text())
        self.assertEqual([h["command"] for g in settings["hooks"]["Stop"] for h in g["hooks"]], ["echo meu-hook"])
        self.assertNotIn(installer.MD_START, (claude / "CLAUDE.md").read_text())
        self.assertNotIn("second-brain", (codex / "config.toml").read_text())
        self.assertIn("[mcp_servers.outro]", (codex / "config.toml").read_text())

    def test_brain_root_choice(self):
        empty = self.tmp / "vazio"
        empty.mkdir()
        self.assertEqual(installer.choose_brain_root(empty), "")
        full = self.tmp / "cheio"
        (full / "notas").mkdir(parents=True)
        (full / "notas" / "a.md").write_text("x")
        self.assertEqual(installer.choose_brain_root(full), "SECOND-BRAIN")


if __name__ == "__main__":
    unittest.main()
