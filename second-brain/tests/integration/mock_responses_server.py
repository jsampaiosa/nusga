"""Servidor local que fala a Responses API (SSE) para dirigir o Codex REAL em testes.

O "modelo" é determinístico (roteiro): ele não tem inteligência, mas tudo o que
está em volta é o Codex de verdade — hooks, injeção de contexto, bloqueio do Stop,
roteamento de ferramentas MCP e execução de comandos. Cada requisição recebida é
gravada em JSONL para inspeção (prova de que o contexto do Segundo Cérebro chegou
ao modelo).

Cenários (marcados no prompt do usuário):
  [[RECUPERAR]]  responde com as linhas do input que contêm o termo procurado
  [[TRABALHAR]]  executa um comando que cria um arquivo; depois o hook Stop deve
                 pedir o checkpoint e o "modelo" registra um aprendizado via MCP
  [[REGISTRAR]]  chama brain_remember diretamente
"""
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[2] if len(sys.argv) > 2 else "requests.jsonl"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 18765
_lock = threading.Lock()
_counter = [0]


def _next(prefix):
    with _lock:
        _counter[0] += 1
        return f"{prefix}_{_counter[0]}"


def _text_of(item):
    if isinstance(item, str):
        return item
    out = []
    for part in item.get("content") or []:
        if isinstance(part, dict):
            out.append(part.get("text") or "")
    if item.get("output"):
        out.append(item["output"] if isinstance(item["output"], str) else json.dumps(item["output"], ensure_ascii=False))
    return "\n".join(out)


def _find_tool(body, needle):
    """Procura a ferramenta na lista de tools ou em resultados de tool_search já devolvidos pelo Codex."""
    def walk(tools, prefix=""):
        for t in tools or []:
            if not isinstance(t, dict):
                continue
            if t.get("type") == "namespace":
                yield from walk(t.get("tools"), t.get("name", ""))
            name = t.get("name") or (t.get("function") or {}).get("name")
            if name:
                yield name, prefix, t
    sources = [body.get("tools")]
    sources += [i.get("tools") for i in body.get("input") or [] if isinstance(i, dict) and i.get("type") == "tool_search_output"]
    for tools in sources:
        for name, ns, t in walk(tools):
            if needle in name or needle in (ns + name):
                return name, ns, t
    return None, None, None


CHECKPOINT_PAYLOAD = {
    "type": "learning",
    "title": "Codex: gerar relatório CSV com cabeçalho fixo evita colunas trocadas",
    "content": "No projeto, o script de exportação passou a escrever o cabeçalho fixo (data,valor,cliente) "
               "antes das linhas; sem isso a planilha importava colunas trocadas. Reutilizar em exportações CSV.",
    "tags": ["csv", "exportacao"], "status": "confirmed", "confidence": "high"}
DECISION_PAYLOAD = {"type": "decision", "title": "Codex: usar CSV com separador vírgula nas exportações",
                    "content": "Decidido usar vírgula como separador e UTF-8 nas exportações CSV do projeto.",
                    "why": "Compatível com Google Sheets.", "status": "active"}


def decide(body):
    items = [i for i in body.get("input") or [] if isinstance(i, dict)]
    all_text = "\n".join(_text_of(i) for i in items)
    first_user = next((_text_of(m) for m in items if m.get("role") == "user" and "[[" in _text_of(m)), "")
    last = items[-1] if items else {}
    calls = {i.get("call_id"): i for i in items if i.get("type") in ("function_call", "custom_tool_call")}
    outputs = [i for i in items if i.get("type") in ("function_call_output", "custom_tool_call_output")]
    remember_done = any("brain_remember" in (calls.get(o.get("call_id")) or {}).get("name", "") for o in outputs)
    shell_done = any((calls.get(o.get("call_id")) or {}).get("name") in ("exec_command", "shell") for o in outputs)
    searched = any(i.get("type") == "tool_search_output" for i in items)

    payload = None
    if "Checkpoint automático do Segundo Cérebro" in all_text:
        payload = CHECKPOINT_PAYLOAD
    elif "[[REGISTRAR]]" in first_user:
        payload = DECISION_PAYLOAD
    if payload and not remember_done:
        name, ns, _ = _find_tool(body, "brain_remember")
        if name:
            return [("call", (name, ns, payload))]
        if searched:
            return [("message", "ERRO: brain_remember não foi encontrado pelo tool_search")]
        return [("tool_search", {"query": "brain_remember segundo cérebro memória", "limit": 8})]
    if payload and remember_done:
        return [("message", "🧠 Memória: aprendizado registrado no Segundo Cérebro.")]

    m = re.search(r"\[\[RECUPERAR:([^\]]+)\]\]", first_user)
    if m:
        term = m.group(1).strip().lower()
        hits = [l.strip() for l in all_text.splitlines() if term in l.lower() and "[[RECUPERAR" not in l]
        found = "\n".join(dict.fromkeys(hits)) or "NADA ENCONTRADO"
        return [("message", f"CONTEXTO RECEBIDO PELO MODELO ({len(hits)} linha(s) com '{term}'):\n{found}")]

    if "[[TRABALHAR]]" in first_user:
        if not shell_done:
            return [("shell", "printf 'data,valor,cliente\\n' > relatorio.csv && echo ok")]
        return [("message", "Tarefa concluída: relatorio.csv criado com cabeçalho fixo.")]
    return [("message", "OK")]


def _sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        body = json.dumps({"object": "list", "data": [], "models": []}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        length = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw or b"{}")
        except ValueError:
            body = {}
        with _lock, open(LOG, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"path": self.path, "body": body}, ensure_ascii=False) + "\n")
        actions = decide(body)
        resp_id = _next("resp")
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("cache-control", "no-cache")
        self.end_headers()
        out = _sse("response.created", {"type": "response.created", "response": {"id": resp_id}})
        output = []
        for kind, payload in actions:
            if kind == "message":
                item = {"type": "message", "role": "assistant", "id": _next("msg"), "status": "completed",
                        "content": [{"type": "output_text", "text": payload, "annotations": []}]}
            elif kind == "tool_search":
                item = {"type": "tool_search_call", "id": _next("ts"), "call_id": _next("call"),
                        "status": "completed", "execution": "client", "arguments": payload}
            elif kind == "call":
                name, ns, args = payload
                item = {"type": "function_call", "id": _next("fc"), "call_id": _next("call"),
                        "name": name, "arguments": json.dumps(args, ensure_ascii=False)}
                if ns:
                    item["namespace"] = ns
            else:  # shell
                name, ns, tool = _find_tool(body, "exec_command")
                args = {"cmd": payload}
                if not name:
                    name, ns, tool = _find_tool(body, "shell")
                    args = {"command": ["bash", "-lc", payload]}
                item = {"type": "function_call", "id": _next("fc"), "call_id": _next("call"),
                        "name": name or "shell", "arguments": json.dumps(args)}
                if ns:
                    item["namespace"] = ns
            output.append(item)
            out += _sse("response.output_item.added", {"type": "response.output_item.added", "item": item})
            out += _sse("response.output_item.done", {"type": "response.output_item.done", "item": item})
        usage = {"input_tokens": 10, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 5,
                 "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 15}
        out += _sse("response.completed", {"type": "response.completed",
                                           "response": {"id": resp_id, "output": output, "usage": usage}})
        self.wfile.write(out)
        self.wfile.flush()


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
