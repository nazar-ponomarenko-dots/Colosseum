# Web UI, Backend Server & Custom Packs

Colosseum (`colo`) ships with a built-in native C23 HTTP/1.1 + SSE server, a self-contained embedded Web UI (zero Node/Python runtime required), a zero-port NDJSON stdio backend, and a dynamic Custom Packs engine.

---

## Local Web UI

Launch the local web workspace and open it automatically in your browser:

```sh
colo web
# or explicitly:
colo serve --host 127.0.0.1 --port 4096 --open
```

On Windows, double-click **`Colosseum Web UI`** from the Start Menu (after running the Setup installer) or **`colo-web.cmd`** inside the portable ZIP.

### Highlights

- **30 bundled themes** (dark & light — including Aura, Colosseum, Colosseum Marble, OpenCode, Catppuccin / Macchiato / Latte, Dracula, Tokyo Night, Nord, Gruvbox / Light, One Dark, Rose Pine / Dawn, Kanagawa, Everforest, Monokai, Ayu Dark, Night Owl, Palenight, Cobalt2, Synthwave84, Vesper, GitHub Dark / Light, Solarized / Light, Zenburn, Matrix), saved to `$XDG_CONFIG_HOME/colosseum/theme` and shared 1:1 with the terminal TUI.
- **Streaming Chat + Inspector**: Real-time SSE streaming of `&say`, reasoning/thoughts, grouped tool execution cards, interactive `&ask` prompts, mid-turn steering queue, plus live `Todo`, `Plan`, `Diff`, `Agents`, and `Stats` (KV-cache hit rate & token accounting) tabs.
- **Packs Studio**: Toggle built-in packs (`core`, `fs`, `exec`, `web`, `vision`, `subagents`, `skills`), toggle individual `&` commands, create/edit/delete custom packs, and preview the live dynamically composed system prompt with token count.
- **Providers & Per-Role Routing**: Configure OpenAI, Anthropic, Google Gemini, or custom OpenAI-compatible endpoints and assign models per role (`Main`, `Explore`, `Work`, `Review`, `Title`).

---

## Headless Backend Modes

### 1. API-Only HTTP/SSE Server

Use Colosseum as an agentic backend for bots, IDE plugins, CI fixers, or custom frontends without serving the web UI:

```sh
colo serve --api-only --host 127.0.0.1 --port 4096 --token my-secret
```

When `--token` (or `COLOSSEUM_SERVER_TOKEN`) is set, every `/api/*` endpoint (except `/api/health`) requires `Authorization: Bearer <token>`.

#### Key Endpoints

| Method & Path | Description |
| --- | --- |
| `GET /api/health` | Server health, version, workspace root, uptime, connection state. |
| `GET /api/status` | Active provider, model slots, effort, theme, busy state, stats, pending `&ask`. |
| `GET /api/config` · `PATCH /api/config` | Read or update model slots, effort, thoughts & auto-title settings. |
| `GET /api/providers` · `POST /api/providers` | List, add/update, select (`POST /api/providers/:id/select`), or delete providers. |
| `GET /api/models` | Fetch available models from the active provider + recent models. |
| `GET /api/themes` · `POST /api/theme` | List all 30 themes with RGB hex palettes and switch active theme. |
| `GET /api/packs` · `POST /api/packs` | List built-in + custom packs; create or update custom packs (persisted to `.ini`). |
| `PATCH /api/packs/:name` · `DELETE /api/packs/:name` | Enable/disable a pack (or single `command`), or delete a custom pack. |
| `POST /api/packs/reload` | Reload `.ini` packs from global and workspace directories. |
| `GET /api/prompt` | Return the live composed system prompt, character count, and estimated tokens. |
| `GET /api/sessions` · `POST /api/sessions` | List or create workspace sessions (`GET/PATCH/DELETE /api/sessions/:id`). |
| `POST /api/sessions/:id/message` | Send a prompt (async via SSE, or `?wait=true` for synchronous JSON; queues mid-turn if busy). |
| `POST /api/sessions/:id/ask` | Answer a pending `&ask` question and resume the agent loop. |
| `POST /api/sessions/:id/cancel` · `compact` · `undo` | Abort active run, compact context, or undo last turn & restore files. |
| `GET /api/sessions/:id/export` · `diff` | Export Markdown transcript or read workspace `git diff`. |
| `GET /api/events` · `/api/sessions/:id/events` | Server-Sent Events stream (`status`, `say`, `reasoning`, `plan`, `todo`, `tool_start`, `tool_result`, `step_done`, `external_tool_call`, `done`). |
| `POST /api/tool-calls/:call_id` | Resolve an `external` custom-pack tool call (`{"ok": true, "output": "..."}`). |
| `POST /api/run` | Stateless one-shot execution with per-request `packs`, `model`, `effort`, `root`. |

Example one-shot call:

```sh
curl -sS http://127.0.0.1:4096/api/run \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Summarize README.md", "packs": ["core", "fs"], "effort": "low"}'
```

### 2. Zero-Port Stdio Backend (`colo stdio`)

Embed Colosseum directly over stdin/stdout newline-delimited JSON without binding any TCP port:

```sh
colo stdio --root . --packs core,fs
```

Send JSON lines to stdin (`packs`, `pack_toggle`, `pack_load`, `prompt`, `run`, `compact`, `reset`, `quit`) and read structured JSON events from stdout (`ready`, `status`, `tool_start`, `tool_result`, `done`).

### 3. Scriptable One-Shot JSON CLI (`--json`)

```sh
colo --root . --memory --prompt "Run tests and fix failures" --json
```

Returns a single JSON object containing `ok`, `outcome`, `model`, `say`, `elapsed_ms`, and exact `stats` (`steps`, `prompt_tokens`, `cached_tokens`, `completion_tokens`, `reasoning_tokens`, `cache_hit_pct`).

---

## Custom Packs

Colosseum automatically loads `.ini` pack files from:

1. Global packs: `$XDG_CONFIG_HOME/colosseum/packs/*.ini` (Windows: `%LOCALAPPDATA%\colosseum\packs\*.ini`)
2. Workspace packs: `<workspace>/.colosseum/packs/*.ini`
3. Explicit CLI flags: `--pack-file <file.ini>` and `--pack-dir <dir>`

You can toggle built-in or custom packs anytime via:
- **Web UI**: Packs Studio
- **TUI**: `/packs`, `/packs enable <name>`, `/packs disable <name>`, `/packs toggle <name>`, `/packs reload`
- **CLI**: `--packs core,fs,my_pack`, `--enable-pack <csv>`, `--disable-pack <csv>`
- **HTTP API**: `PATCH /api/packs/<name>` / `POST /api/packs`

### Pack `.ini` Format

Each custom command supports three execution handlers:

1. **`exec`** — Runs a local shell command with `COLO_CMD`, `COLO_PACK`, `COLO_ARG`, `COLO_ROOT` environment variables and the block body on stdin.
2. **`webhook`** — Sends an HTTP `POST` with JSON `{"command", "pack", "argument", "body", "root"}` and parses `{"ok": true/false, "output": "..."}` (or raw text).
3. **`external`** — Emits an SSE `external_tool_call` event (or C callback) and waits for the host application to post `{"ok": true, "output": "..."}` to `POST /api/tool-calls/<call_id>`.

```ini
[pack]
name = devops
description = Custom deployment and diagnostics commands
enabled = true
instructions = Always verify service health before running deploy commands.

[command.service_health]
signature = &service_health <env>
description = Check service health for staging or prod.
header = true
body = false
exec = curl -fsS "https://status.example.internal/$COLO_ARG"
timeout = 20

[command.notify_ops]
signature = &notify_ops <channel>
description = Body: alert message to send via webhook.
header = true
body = true
webhook = http://127.0.0.1:9000/ops/notify

[command.approve_release]
signature = &approve_release <version>
description = Request release approval from the host application.
header = true
body = false
handler = external
timeout = 120
```
