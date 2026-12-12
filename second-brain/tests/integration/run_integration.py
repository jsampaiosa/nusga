#!/usr/bin/env python3
"""Testes de integração de ponta a ponta (Fase 4).

Cria um ambiente isolado (HOME falso com registro do Obsidian, vault com notas
pré-existentes e projetos git), instala o Segundo Cérebro exatamente como o
usuário faria e executa os 10 cenários exigidos:

* Claude Code REAL (claude -p, modelo real) com os hooks e o MCP instalados.
* Codex REAL (binário oficial) com hooks, MCP e Stop reais; o modelo é um
  endpoint local roteirizado (mock_responses_server.py), pois não há chave da
  OpenAI neste ambiente. Tudo que está em volta do modelo é o Codex de verdade.

Uso: python3 run_integration.py [--codex CAMINHO] [--claude CAMINHO] [--work DIR] [--report ARQ]
"""
import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
RESULTS = []


def log(msg):
    print(msg, flush=True)


def record(num, name, ok, evidence):
    RESULTS.append({"n": num, "name": name, "ok": bool(ok), "evidence": evidence})
    log(f"[{'PASSOU' if ok else 'FALHOU'}] {num}. {name}\n    " + evidence.replace("\n", "\n    ")[:3000])


def run(cmd, cwd=None, env=None, input=None, timeout=600):
    proc = subprocess.run(cmd, cwd=cwd, env=env, input=input, capture_output=True, text=True, timeout=timeout,
                          encoding="utf-8")
    return proc.returncode, proc.stdout, proc.stderr


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def git_repo(path: Path, files: dict):
    path.mkdir(parents=True, exist_ok=True)
    for rel, text in files.items():
        (path / rel).parent.mkdir(parents=True, exist_ok=True)
        (path / rel).write_text(text, encoding="utf-8")
    subprocess.run(["git", "init", "-q", str(path)], check=True)
    subprocess.run(["git", "-C", str(path), "add", "-A"], check=True)
    subprocess.run(["git", "-C", str(path), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], check=True)


class Env:
    def __init__(self, work: Path, claude: str, codex: str):
        self.work = work
        self.home = work / "home"
        self.vault = self.home / "Obsidian" / "Cerebro"
        self.claude = claude
        self.codex = codex
        self.env = dict(os.environ)
        self.env.update({"HOME": str(self.home), "PATH": f"{Path(codex).parent}{os.pathsep}{self.env.get('PATH', '')}"})
        for k in ("SECOND_BRAIN_HOME", "SECOND_BRAIN_VAULT", "CODEX_HOME", "CLAUDE_CONFIG_DIR"):
            self.env.pop(k, None)
        self.state = self.home / ".second-brain"
        self.py = sys.executable
        self.port = free_port()
        self.mock_log = work / "mock-requests.jsonl"
        self.mock = None

    @property
    def brain(self):
        return self.vault / "SECOND-BRAIN"

    @property
    def launcher(self):
        return str(self.state / "engine" / "brain_cli.py")

    def cli(self, *args, cwd=None, input=None):
        return run([self.py, self.launcher, *args], cwd=cwd, env=self.env, input=input)

    def hook(self, event, payload, agent="claude-code"):
        return run([self.py, self.launcher, "hook", event, "--agent", agent], env=self.env,
                   input=json.dumps(payload, ensure_ascii=False))

    def claude_p(self, prompt, cwd, extra=(), timeout=600):
        cmd = [self.claude, "-p", prompt, "--output-format", "json", *extra]
        code, out, err = run(cmd, cwd=cwd, env=self.env, timeout=timeout)
        try:
            data = json.loads(out)
        except ValueError:
            data = {"result": "", "raw": out[-2000:], "stderr": err[-2000:]}
        return data

    def codex_exec(self, prompt, cwd, extra=(), timeout=300):
        cmd = [self.codex, "exec", "--skip-git-repo-check", "--dangerously-bypass-hook-trust",
               "--sandbox", "workspace-write", "-c", 'approval_policy="never"', "-c", "model_provider=mock",
               "-c", "model=gpt-5.5", "-c",
               f'model_providers.mock={{name="mock",base_url="http://127.0.0.1:{self.port}/v1",wire_api="responses"}}',
               *extra, prompt]
        return run(cmd, cwd=cwd, env=self.env, timeout=timeout)

    def start_mock(self):
        self.mock = subprocess.Popen([self.py, str(HERE / "mock_responses_server.py"), str(self.port), str(self.mock_log)],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)

    def stop_mock(self):
        if self.mock:
            self.mock.terminate()

    def mock_requests(self):
        if not self.mock_log.exists():
            return []
        return [json.loads(l) for l in self.mock_log.read_text(encoding="utf-8").splitlines() if l.strip()]

    def brain_log(self, agent=None):
        rows = []
        path = self.state / "logs" / "brain.log"
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                row = json.loads(line)
                if agent is None or row.get("agent") == agent:
                    rows.append(row)
        return rows

    def notes(self, folder):
        return sorted((self.brain / folder).glob("*.md"))


def setup(e: Env):
    e.home.mkdir(parents=True)
    reg = e.home / ".config" / "obsidian"
    reg.mkdir(parents=True)
    (e.vault / ".obsidian").mkdir(parents=True)
    (reg / "obsidian.json").write_text(json.dumps({"vaults": {"v1": {"path": str(e.vault), "ts": 1, "open": True}}}))
    personal = e.vault / "Diário" / "2026-11-30.md"
    personal.parent.mkdir(parents=True)
    personal.write_text("# 30/11\nIdeia: newsletter semanal automatizada com n8n + Mailchimp para o canal do YouTube.\n",
                        encoding="utf-8")
    projects = e.home / "projects"
    git_repo(projects / "site-cliente-a", {
        "package.json": json.dumps({"name": "site-cliente-a", "dependencies": {"next": "15", "resend": "4"}}),
        "README.md": "# Site Cliente A\nSite institucional com formulário de contato que envia e-mails.\n",
        "email_service.py": (
            "def build_payload(to, subject, html, reply_to=None):\n"
            "    return {\n"
            "        \"from\": \"Contato <contato@envios.nusga.com.br>\",\n"
            "        \"to\": [to],\n"
            "        \"subject\": subject,\n"
            "        \"html\": html,\n"
            "        \"reply_to\": reply_to or [],\n"
            "    }\n"),
        "test_email_service.py": (
            "import unittest\nfrom email_service import build_payload\n\n\n"
            "class T(unittest.TestCase):\n"
            "    def test_sem_reply_to(self):\n"
            "        self.assertNotIn(\"reply_to\", build_payload(\"a@b.com\", \"Oi\", \"<p>x</p>\"))\n\n"
            "    def test_com_reply_to(self):\n"
            "        p = build_payload(\"a@b.com\", \"Oi\", \"<p>x</p>\", reply_to=\"c@d.com\")\n"
            "        self.assertEqual(p[\"reply_to\"], \"c@d.com\")\n\n\n"
            "if __name__ == \"__main__\":\n    unittest.main()\n"),
    })
    git_repo(projects / "novo-site", {
        "package.json": json.dumps({"name": "novo-site", "dependencies": {"astro": "5"}}),
        "README.md": "# Novo Site\nLanding page nova com formulário de contato.\n",
    })
    git_repo(projects / "relatorios", {"README.md": "# Relatórios\nExportação de relatórios financeiros em CSV.\n"})
    git_repo(projects / "dashboard-vendas", {
        "requirements.txt": "pandas\nstreamlit\n",
        "README.md": "# Dashboard de Vendas\nPainel em Streamlit com as vendas mensais.\n",
    })
    code, out, err = run([e.py, str(ROOT / "install.py"), "--agents", "claude,codex"], env=e.env, timeout=300)
    log(out[-3000:] + err[-2000:])
    assert code == 0, "instalação falhou"
    assert personal.read_text(encoding="utf-8").startswith("# 30/11"), "nota pessoal alterada!"
    # decisão registrada antes, em OUTRO projeto (site-cliente-a)
    code, out, err = e.cli("remember", "--type", "decision", "--title", "Usar Resend para e-mails transacionais",
                           "--content", "Envio de e-mails transacionais (formulários, confirmações) via Resend com o "
                           "domínio verificado envios.nusga.com.br. Nunca usar o SMTP do Gmail.",
                           "--why", "Entregabilidade e API simples; o SMTP do Gmail bateu o limite diário no Cliente A.",
                           "--alternative", "SendGrid — painel confuso", "--alternative", "SMTP do Gmail — limite diário",
                           "--tags", "email,automacao", "--source", "seed", cwd=str(projects / "site-cliente-a"))
    assert code == 0, err
    e.projects = projects


def t1_claude_retrieval(e: Env):
    data = e.claude_p(
        "Vou implementar o envio de e-mails do formulário de contato deste site. Antes de escrever código, responda em "
        "no máximo 3 linhas: qual serviço e qual domínio de envio devo usar segundo minhas decisões anteriores e o que devo "
        "evitar. Não use ferramentas.", cwd=str(e.projects / "novo-site"))
    answer = data.get("result", "")
    events = [r["event"] for r in e.brain_log("claude-code")]
    ok = "envios.nusga.com.br" in answer and "hook.session_start" in events and "hook.user_prompt" in events
    record(1, "Claude Code inicia tarefa e recupera conhecimento do Obsidian (decisão de outro projeto)", ok,
           f"projeto: novo-site · resposta do Claude: {answer.strip()}\nhooks registrados: {sorted(set(events))}")


def t2_codex_retrieval(e: Env):
    e.mock_log.unlink(missing_ok=True)
    code, out, err = e.codex_exec("Vou implementar o envio de e-mails do formulário de contato. [[RECUPERAR:envios.nusga]]",
                                  cwd=str(e.projects / "novo-site"))
    reqs = e.mock_requests()
    dev = [json.dumps(i, ensure_ascii=False) for r in reqs for i in r["body"].get("input", []) if i.get("role") == "developer"]
    has_start = any("Segundo Cérebro — contexto automático" in d for d in dev)
    has_prompt = any("memória relacionada a este pedido" in d for d in dev)
    has_agents = any("second-brain:start" in json.dumps(i, ensure_ascii=False) for r in reqs for i in r["body"].get("input", []))
    hooks_seen = re.findall(r"hook: (\w+) (Completed|Blocked)", err)
    ok = code == 0 and "envios.nusga.com.br" in out and has_start and has_prompt
    record(2, "Codex inicia tarefa e recupera as mesmas informações", ok,
           f"saída do Codex: {out.strip()[:600]}\nhooks executados pelo Codex: {hooks_seen}\n"
           f"contexto SessionStart entregue ao modelo: {has_start} · contexto do pedido: {has_prompt} · AGENTS.md: {has_agents}")


def t3_claude_records(e: Env):
    proj = e.projects / "site-cliente-a"
    before = set(p.name for d in ("08-LEARNINGS", "03-DECISIONS") for p in e.notes(d))
    data = e.claude_p(
        "O teste test_email_service.py está falhando. Contexto: a API do Resend responde 422 quando o campo reply_to é "
        "enviado como lista vazia; ele só pode ir no payload quando houver endereço. Corrija build_payload em "
        "email_service.py e rode `python3 -m unittest -q` para confirmar.", cwd=str(proj),
        extra=["--permission-mode", "acceptEdits", "--allowedTools", "Bash(python3:*)"], timeout=900)
    code, out, err = run([sys.executable, "-m", "unittest", "-q"], cwd=str(proj))
    tests_ok = code == 0
    new = [p for d in ("08-LEARNINGS", "03-DECISIONS", "02-KNOWLEDGE") for p in (e.brain / d).rglob("*.md")
           if p.name not in before and "codex" not in p.name]
    by_claude = []
    for p in new:
        text = p.read_text(encoding="utf-8")
        if "source: claude-code" in text and "project: site-cliente-a" in text:
            by_claude.append(p)
    stops = [r for r in e.brain_log("claude-code") if r["event"] == "hook.stop"]
    e.claude_learning = by_claude[0] if by_claude else None
    ok = tests_ok and bool(by_claude)
    record(3, "Claude Code conclui tarefa e registra aprendizado (modelo real, via MCP)", ok,
           f"testes do projeto após a correção: {'ok' if tests_ok else 'falhando'}\n"
           f"notas novas do Claude: {[p.relative_to(e.vault).as_posix() for p in by_claude]}\n"
           f"hooks Stop: {[{k: r[k] for k in ('changed', 'tools', 'wrote')} for r in stops[-3:]]}\n"
           f"resposta final: {data.get('result', '')[-400:]}\n"
           + (f"conteúdo:\n{by_claude[0].read_text(encoding='utf-8')[:1200]}" if by_claude else ""))


def t4_codex_reads_claude(e: Env):
    note = e.claude_learning
    if not note:
        record(4, "Codex recupera o aprendizado registrado pelo Claude", False, "sem nota do teste 3")
        return
    rel = note.relative_to(e.vault).as_posix()[:-3]
    title = re.search(r"^title: (.+)$", note.read_text(encoding="utf-8"), re.M).group(1).strip('"')
    e.mock_log.unlink(missing_ok=True)
    code, out, err = e.codex_exec(f"Preciso montar o payload de e-mail do Resend com reply_to opcional no formulário. "
                                  f"[[RECUPERAR:{rel.lower()}]]", cwd=str(e.projects / "novo-site"))
    ok = code == 0 and rel.lower() in out.lower()
    record(4, "Codex recupera o aprendizado registrado pelo Claude", ok,
           f"nota do Claude: {rel} ({title})\nsaída do Codex (o que o modelo recebeu): {out.strip()[:700]}")


def t5_codex_records_claude_reads(e: Env):
    e.mock_log.unlink(missing_ok=True)
    code, out, err = e.codex_exec("Crie o relatorio.csv com o cabeçalho padrão. [[TRABALHAR]]", cwd=str(e.projects / "relatorios"))
    flow = re.findall(r"(hook: Stop (?:Blocked|Completed)|mcp: second-brain/brain_remember \(completed\))", err)
    notes = [p for p in e.notes("08-LEARNINGS") if "source: codex" in p.read_text(encoding="utf-8")]
    data = e.claude_p("Vou exportar as vendas para CSV neste projeto. Segundo o Segundo Cérebro, que cuidado devo ter com o "
                      "cabeçalho do CSV e por quê? Responda em até 2 linhas, sem usar ferramentas.",
                      cwd=str(e.projects / "dashboard-vendas"))
    answer = data.get("result", "")
    ok = bool(notes) and "hook: Stop Blocked" in flow and "cabeçalho" in answer.lower() and \
        any(w in answer.lower() for w in ("fixo", "coluna"))
    record(5, "Codex conclui tarefa (Stop → checkpoint → MCP) e o Claude Code recupera o registro", ok,
           f"fluxo no Codex: {flow}\nnota criada pelo Codex: {[p.relative_to(e.vault).as_posix() for p in notes]}\n"
           f"resposta do Claude em outro projeto (dashboard-vendas): {answer.strip()}")


def t6_indexes(e: Env):
    sysdir = e.brain / "00-SYSTEM"
    dec = (sysdir / "DECISIONS-INDEX.md").read_text(encoding="utf-8")
    know = (sysdir / "KNOWLEDGE-INDEX.md").read_text(encoding="utf-8")
    proj = (sysdir / "PROJECT-INDEX.md").read_text(encoding="utf-8")
    checks = {
        "decisão semeada no DECISIONS-INDEX": "usar-resend-para-e-mails-transacionais" in dec,
        "aprendizado do Codex no KNOWLEDGE-INDEX": "csv" in know.lower(),
        "aprendizado do Claude no KNOWLEDGE-INDEX": bool(e.claude_learning) and e.claude_learning.stem in know,
        "4 projetos no PROJECT-INDEX": all(s in proj for s in ("site-cliente-a", "novo-site", "relatorios", "dashboard-vendas")),
    }
    manual = e.vault / "Ideias" / "automacao-email-brevo.md"
    manual.parent.mkdir(exist_ok=True)
    manual.write_text("# Automação de e-mail com Brevo\nTestei o Brevo para sequências de boas-vindas; o plano grátis "
                      "limita 300 e-mails/dia.\n", encoding="utf-8")
    code, out, _ = e.cli("search", "Estou desenvolvendo um novo site e preciso implementar uma automação de e-mail",
                         cwd=str(e.projects / "novo-site"))
    checks["nota escrita à mão no Obsidian encontrada (índice incremental)"] = "automacao-email-brevo" in out
    checks["busca do exemplo encontra decisão de outro projeto"] = "usar-resend-para-e-mails-transacionais" in out
    checks["busca do exemplo encontra nota pessoal pré-existente (Diário)"] = "Diário/2026-11-30" in out
    ok = all(checks.values())
    record(6, "Atualização de índices (Markdown + busca incremental)", ok,
           "\n".join(f"{'✔' if v else '✘'} {k}" for k, v in checks.items()) + f"\nbusca do exemplo:\n{out.strip()}")


def t7_dedup(e: Env):
    sys.path.insert(0, str(ROOT))
    from brain.selftest import mcp_roundtrip

    before = len(e.notes("08-LEARNINGS"))
    env = {**e.env, "SECOND_BRAIN_AGENT": "codex"}
    calls = [("brain_remember", {"type": "learning", "title": "CSV com cabeçalho fixo evita colunas trocadas",
                                 "content": "Escrever o cabeçalho fixo antes das linhas no CSV evita colunas trocadas na planilha."}),
             ("brain_remember", {"type": "learning", "title": "Cabeçalho fixo no CSV evita colunas trocadas",
                                 "content": "Repetido: cabeçalho fixo no CSV."})]
    replies = mcp_roundtrip(e.py, e.launcher, calls, env=env, cwd=str(e.projects / "dashboard-vendas"))
    results = [json.loads(r["result"]["content"][0]["text"]) for r in replies if r.get("id") in (10, 11)]
    after = len(e.notes("08-LEARNINGS"))
    ok = after == before and all(r["action"] == "merged" for r in results)
    record(7, "Prevenção de duplicações", ok,
           f"notas em 08-LEARNINGS antes/depois: {before}/{after}\nresultados: {json.dumps(results, ensure_ascii=False)}")


def t8_errors(e: Env):
    checks = {}
    code, out, err = run([e.py, e.launcher, "hook", "SessionStart", "--agent", "codex"], env=e.env, input="{json quebrado")
    checks["hook com JSON inválido: exit 0 e sem saída"] = code == 0 and out == ""
    sys.path.insert(0, str(ROOT))
    from brain.selftest import mcp_roundtrip

    replies = mcp_roundtrip(e.py, e.launcher, [("brain_remember", {"type": "inexistente", "title": "x", "content": "y"}),
                                               ("brain_read", {"path": "../../etc/passwd"}),
                                               ("ferramenta_que_nao_existe", {})], env=e.env)
    errs = {r["id"]: r for r in replies if r.get("id", 0) >= 10}
    checks["MCP: tipo inválido → isError (servidor continua)"] = errs[10]["result"]["isError"]
    checks["MCP: leitura fora do vault bloqueada"] = errs[11]["result"]["isError"] and "fora do vault" in errs[11]["result"]["content"][0]["text"]
    checks["MCP: ferramenta desconhecida → erro tratado"] = errs[12]["result"]["isError"]
    cfg_path = e.state / "config.json"
    original = cfg_path.read_text(encoding="utf-8")
    broken = json.loads(original)
    broken["vault_path"] = str(e.work / "vault-que-nao-existe")
    cfg_path.write_text(json.dumps(broken))
    try:
        code, out, err = e.hook("SessionStart", {"session_id": "err", "cwd": str(e.projects / "novo-site"), "source": "startup"})
        checks["vault inacessível: hook não quebra o agente"] = code == 0
    finally:
        cfg_path.write_text(original)
    topics = [("Webhook do Stripe exige corpo bruto", "Validar a assinatura do webhook do Stripe com o corpo bruto da requisição, antes do parse JSON."),
              ("Thumbnails do YouTube em 1280x720", "Exportar miniaturas do YouTube em 1280x720 e menos de 2 MB para evitar recompressão."),
              ("Cron do n8n usa fuso UTC", "O nó Cron do n8n roda em UTC por padrão; definir GENERIC_TIMEZONE no container."),
              ("Reels com legenda queimada retêm mais", "Legendas queimadas no vídeo aumentaram a retenção dos Reels nos três primeiros segundos."),
              ("Prisma migrate em produção", "Em produção usar prisma migrate deploy, nunca migrate dev, para não resetar o banco."),
              ("SKILL.md com descrição de gatilho", "A descrição do SKILL.md precisa dizer quando acionar a skill, senão o agente não a carrega.")]
    procs = [subprocess.Popen([e.py, e.launcher, "remember", "--type", "learning", "--title", t, "--content", c],
                              env=e.env, cwd=str(e.projects / "relatorios"), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
             for t, c in topics]
    codes = [p.wait(120) for p in procs]
    for p in procs:
        p.stdout.close()
        p.stderr.close()
    texts = [p.read_text(encoding="utf-8") for p in e.notes("08-LEARNINGS")]
    created = [t for t, c in topics if sum(c in x for x in texts) == 1]
    temps = list(e.vault.rglob(".*.brain-tmp"))
    checks["6 escritas concorrentes: todas gravadas, sem temporários"] = codes == [0] * 6 and len(created) == 6 and not temps
    ok = all(checks.values())
    record(8, "Tratamento de erros", ok, "\n".join(f"{'✔' if v else '✘'} {k}" for k, v in checks.items()))


def t9_recovery(e: Env):
    checks = {}
    db = e.state / "index" / "index.sqlite"
    for suffix in ("-wal", "-shm"):
        Path(str(db) + suffix).unlink(missing_ok=True)
    db.write_bytes(b"\x00lixo" * 5000)
    code, out, err = e.hook("SessionStart", {"session_id": "rec", "cwd": str(e.projects / "novo-site"), "source": "startup"})
    ctx = json.loads(out)["hookSpecificOutput"]["additionalContext"] if out else ""
    checks["índice corrompido: isolado e reconstruído, contexto entregue"] = "Projeto atual" in ctx and \
        bool(list(db.parent.glob("index.sqlite.corrupt-*")))
    lock = e.state / "locks" / "vault.lock"
    dead = subprocess.Popen([e.py, "-c", "pass"])
    dead.wait()
    lock.write_text(json.dumps({"pid": dead.pid, "ts": time.time()}))
    (e.brain / "03-DECISIONS" / ".nota.md.x1.brain-tmp").write_text("escrita interrompida")
    code, out, err = e.cli("remember", "--type", "learning", "--title", "Após falha o lock órfão é liberado",
                           "--content", "Lock de processo morto é detectado e removido automaticamente.",
                           cwd=str(e.projects / "relatorios"))
    checks["lock órfão (processo morto) não trava escritas"] = code == 0
    code, doctor_out, err = e.cli("doctor", "--fix")
    checks["doctor --fix remove temporário de escrita interrompida"] = "temporário" in doctor_out and \
        not list(e.vault.rglob(".*.brain-tmp"))
    checks["doctor valida snapshot zip"] = "snapshot íntegro" in doctor_out
    target = next((e.brain / "03-DECISIONS").glob("*usar-resend-para-e-mails-transacionais.md"))
    good = target.read_text(encoding="utf-8")
    rel = target.relative_to(e.vault).as_posix()
    run([e.py, "-c", f"import sys;sys.path.insert(0,{str(e.state / 'engine')!r});"
                     "from brain.config import load_config;from brain.vault import Vault;"
                     f"v=Vault(load_config());v.write_text(v.root/{rel!r},'APAGADO POR ENGANO')"], env=e.env)
    code, out, err = e.cli("restore", rel)
    checks["restauração de nota sobrescrita por engano"] = target.read_text(encoding="utf-8") == good
    snaps = sorted((e.state / "backups" / "snapshots").glob("*.zip"))
    with zipfile.ZipFile(snaps[-1]) as zf:
        names = zf.namelist()
    checks["snapshot contém o vault (inclui notas pessoais)"] = any(n.startswith("Diário/") for n in names)
    ok = all(checks.values())
    record(9, "Recuperação após falha", ok, "\n".join(f"{'✔' if v else '✘'} {k}" for k, v in checks.items())
           + f"\n\nrestore: {out.strip()[:300]}\n\ndoctor --fix:\n{doctor_out.strip()[:1800]}")


def t10_secrets(e: Env):
    sys.path.insert(0, str(ROOT))
    from brain.selftest import mcp_roundtrip

    secrets = ["sk-ant-api03-" + "Q" * 40, "ghp_" + "R" * 36, "SenhaSuper$ecreta2026"]
    replies = mcp_roundtrip(e.py, e.launcher, [("brain_remember", {
        "type": "learning", "title": "Configuração do deploy do dashboard",
        "content": f"Deploy configurado. ANTHROPIC_API_KEY={secrets[0]} token do GitHub {secrets[1]} "
                   f"e password={secrets[2]} no servidor. O importante: variáveis ficam no painel do host, não no repo."})],
        env={**e.env, "SECOND_BRAIN_AGENT": "claude-code"}, cwd=str(e.projects / "dashboard-vendas"))
    result = json.loads(next(r for r in replies if r.get("id") == 10)["result"]["content"][0]["text"])
    note_text = (e.vault / result["path"]).read_text(encoding="utf-8")
    sid = "segredo"
    base = {"session_id": sid, "cwd": str(e.projects / "dashboard-vendas")}
    e.hook("SessionStart", {**base, "source": "startup"})
    e.hook("UserPromptSubmit", {**base, "prompt": f"use a chave {secrets[0]} para testar o deploy"})
    e.hook("SessionEnd", {**base, "reason": "other"})
    leaked = []
    for path in list(e.vault.rglob("*.md")) + list((e.state / "logs").glob("*")) + list((e.state / "sessions").glob("*")):
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except (IsADirectoryError, OSError):
            continue
        for s in secrets:
            if s in text:
                leaked.append(f"{path.name}: {s[:8]}…")
    code, out, err = e.cli("doctor")
    checks = {
        "nota gravada sem nenhum dos 3 segredos": not any(s in note_text for s in secrets),
        "marcadores [REDACTED] presentes": "[REDACTED" in note_text and set(result.get("redacted", [])) >= {"anthropic_key", "github_token"},
        "prompt com chave não vazou para o vault/logs/estado": not leaked,
        "doctor não encontra segredos no vault": "nenhum segredo detectado" in out,
    }
    ok = all(checks.values())
    record(10, "Informações sensíveis excluídas do registro", ok,
           "\n".join(f"{'✔' if v else '✘'} {k}" for k, v in checks.items()) + f"\nvazamentos: {leaked or 'nenhum'}"
           + f"\ntrecho da nota:\n{note_text.split('---', 2)[2].strip()[:500]}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--claude", default=shutil.which("claude"))
    ap.add_argument("--codex", default=shutil.which("codex"))
    ap.add_argument("--work")
    ap.add_argument("--report", default=str(HERE / "REPORT.md"))
    args = ap.parse_args()
    if not args.claude or not args.codex:
        sys.exit("claude e codex precisam estar instalados (use --claude/--codex)")
    work = Path(args.work or tempfile.mkdtemp(prefix="brain-int-"))
    if work.exists() and any(work.iterdir()):
        shutil.rmtree(work)
    work.mkdir(parents=True, exist_ok=True)
    e = Env(work, args.claude, args.codex)
    e.claude_learning = None
    started = time.time()
    setup(e)
    e.start_mock()
    try:
        for test in (t1_claude_retrieval, t2_codex_retrieval, t3_claude_records, t4_codex_reads_claude,
                     t5_codex_records_claude_reads, t6_indexes, t7_dedup, t8_errors, t9_recovery, t10_secrets):
            try:
                test(e)
            except Exception as exc:  # noqa: BLE001
                import traceback

                record(len(RESULTS) + 1, test.__name__, False, f"exceção: {exc!r}\n{traceback.format_exc()[-1500:]}")
    finally:
        e.stop_mock()
    versions = {
        "claude": run([args.claude, "--version"])[1].strip(),
        "codex": run([args.codex, "--version"])[1].strip(),
        "python": sys.version.split()[0],
    }
    passed = sum(r["ok"] for r in RESULTS)
    lines = [f"# Relatório de testes de integração — Segundo Cérebro", "",
             f"- Data: {time.strftime('%Y-%m-%d %H:%M')} · duração: {int(time.time() - started)}s",
             f"- Claude Code: {versions['claude']} (modelo real) · Codex: {versions['codex']} (binário real; modelo roteirizado local)",
             f"- Python: {versions['python']} · ambiente isolado: HOME falso em `<WORK>`",
             f"- Resultado: **{passed}/{len(RESULTS)} cenários passaram**", ""]
    for r in RESULTS:
        lines += [f"## {r['n']}. {'✅' if r['ok'] else '❌'} {r['name']}", "", "```text",
                  r["evidence"].replace(str(work), "<WORK>"), "```", ""]
    Path(args.report).write_text("\n".join(lines), encoding="utf-8")
    log(f"\n{passed}/{len(RESULTS)} cenários passaram · relatório: {args.report}")
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == "__main__":
    main()
