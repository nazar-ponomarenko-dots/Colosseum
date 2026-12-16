# Addons (Packs & Personas) — Complete Reference

An **addon** is one file (or folder) that adds commands (`&name ...`) the model can call, and optionally turns Colosseum into a different agent (a *persona*). Addons come in three formats:

| Format | File | Needs a script? | Best for |
| --- | --- | --- | --- |
| **INI** | `name.ini` | No | Shell one-liners, webhooks, fixed replies, small skills |
| **Lua** | `name.lua` | Yes (LuaJIT, built in, nothing to install) | HTTP APIs, JSON, state, images, watchers |
| **Folder** | `name/pack.lua` or `name/pack.ini` (+ helper `.lua` files) | Optional | Bigger addons split across files |

---

## 1. Where files go

`<config>` and `<state>` depend on your OS (the `XDG_CONFIG_HOME` / `XDG_STATE_HOME` environment variables override them on every OS):

| | Windows | Linux | macOS |
| --- | --- | --- | --- |
| `<config>` | `%LOCALAPPDATA%\colosseum` (e.g. `C:\Users\You\AppData\Local\colosseum`) | `~/.config/colosseum` | `~/.config/colosseum` |
| `<state>` | `%LOCALAPPDATA%\colosseum` | `~/.local/state/colosseum` | `~/.local/state/colosseum` |

| What | Global (all projects) | Per project (only this workspace) |
| --- | --- | --- |
| Addons (`.ini` / `.lua` / folder) | `<config>/packs/` | `<workspace>/.colosseum/packs/` |
| Themes (`.json` / `.ini`) | `<config>/themes/` | `<workspace>/.colosseum/themes/` |
| Skills (`.md`) | — (ship them inside an addon, see §6) | `<workspace>/.colosseum/skills/` |
| Settings (providers, mode, prompt) | `<config>/config.ini` | — |
| Addon state (`colo.state_get/set`) | `<state>/pack-state/<addon>.json` | — |
| Session history (SQLite) | `<state>/<hash>.sqlite3` | — |
| Undo snapshots | `<state>/undo/` | — |
| Temporary output / background jobs | OS temp dir (`colosseum-run`, `colosseum-out`) | — |

Nothing is ever written to your Desktop or to a project folder unless **you** create a project-level `.colosseum/` yourself (or the agent's scratch/sketchpad feature does in the workspace).

Loading order: global first, then workspace. Keep addon names unique across both folders.

### Install, list, remove (CLI)

```sh
colo pack install ./weather.lua              # copy to <config>/packs/
colo pack install ./weather.ini
colo pack install ./my-addon-folder/         # folder that contains pack.lua or pack.ini
colo pack install https://example.com/bot.lua
colo pack install ./weather.lua --workspace  # copy to <workspace>/.colosseum/packs/ instead
colo pack list                               # built-in + custom packs and whether they are on
colo pack remove weather
```

You can also just **drop the file into the folder from the table above by hand** — it is picked up on the next start (WebUI: Packs Studio ? *Reload Disk*). Or use **Web UI → Packs Studio → Install Lua / INI Addon** (file upload) / **+ New Custom Pack** (form).

To try an addon without installing it: `colo --pack-file ./weather.lua --print-prompt` (prints the prompt the model would get) or `colo --pack-dir ./my-packs`.

---

## 2. How the model uses a command

1. The system prompt lists every enabled command with its `signature` and `description`.
2. The model writes a block, for example:
   ```
   &weather Berlin
   &end
   ```
   Line 1 is `&<name> <header argument>`. Lines after it, up to `&end`, are the **body** (only if the command has `body = true`).
3. Colosseum finds the command, runs its handler, and returns the result in the next message:
   - success → `§out` block with the text,
   - failure → `§err` block with the error text.
4. The model reads the result and continues.

Rules:
- **Command name**: lowercase letters, digits, `_` and `-` (a "slug"). Must not collide with a built-in command (`read`, `bash`, `say`, …).
- `header = true` means the first line may carry an argument (`ctx.arg` / `$COLO_ARG`). `body = true` means a multi-line body is allowed (`ctx.body` / stdin).
- If one command in a batch fails, later commands that could do damage on stale assumptions are skipped (e.g. after a failed `&edit` the following `&bash`/`&edit` are not run; read-only commands still run).
- Long output is shortened (about 200 lines / 32 000 characters) and the full text is saved to a temp file whose path the model gets.
- Result text is escaped so a command cannot forge `§out`/`§err` markers.

---

## 3. INI addon reference

File: `weather.ini`

```ini
[pack]
name = weather                       ; required, slug, must match the file's purpose
description = Weather lookup         ; shown in Packs Studio and `colo pack list`
enabled = true                       ; false = installed but off
instructions = Use &weather before answering weather questions.   ; appended to the system prompt while enabled

[command.weather]
signature = &weather <city>          ; what the model sees
description = Current weather for a city.
header = true                        ; first line carries an argument
body = false                         ; no multi-line body
timeout = 20                         ; seconds, 1..600, default 30
exec = curl -s "wttr.in/$COLO_ARG?format=3"

[command.ping]
signature = &ping
description = Check the service.
webhook = https://example.com/hook   ; POST JSON, see §4

[command.note]
signature = &note <topic>
description = Body: text to record.
header = true
body = true
handler = event                      ; no script, see §5
reply = Note recorded.
```

### `[pack]` keys

| Key | Meaning |
| --- | --- |
| `name`, `description`, `instructions`, `enabled` | As above. |
| `persona` | `true` makes this a persona (see §7). |
| `agent_name`, `role` | Identity written into the prompt (persona). |
| `system_prompt`, `replace_prompt` | Custom prompt text; `replace_prompt = true` replaces the coding intro instead of appending (persona). |
| `packs` | Comma list of built-in packs to keep on, e.g. `web,skills` (persona). |
| `enable`, `disable` | Comma lists of individual commands to force on/off, e.g. `disable = status,ask,plan,todo` (persona). |
| `scratch` | `true/false`: scratch/sketchpad feature (persona). |
| `wake_interval`, `wake_prompt` | Seconds between automatic wake-ups, and the message sent (persona; used by `colo daemon` and `colo serve`). |

### `[command.<name>]` keys

| Key | Meaning |
| --- | --- |
| `signature`, `description` | Shown to the model. Required. |
| `header`, `body` | Booleans, see §2. |
| `timeout` | Seconds, 1–600, default 30. |
| `exec` | Shell command. See below. |
| `webhook` | `http(s)://` URL. See §4. |
| `lua` | Inline Lua code. Globals: `ctx`, `colo`. Return `colo.ok(...)`/`colo.err(...)` or a string. |
| `lua_file` | **Absolute** path to a `.lua` script that returns `function(ctx) ... end` (or runs with the global `ctx`). |
| `handler` | Optional explicit kind: `exec`, `webhook`, `lua`, `event`. Inferred from the keys above when omitted. |
| `reply` | Fixed answer text for `handler = event`. |
| `enabled` | `false` hides just this command. |

### `exec` handlers — exactly what happens

- Runs through `bash -c "<your text>"` (on Windows: Git-for-Windows/MSYS bash if found, else `cmd.exe /C`). Working directory = the workspace.
- Body (if any) is sent on **stdin**.
- Environment: your normal environment **minus the LLM provider keys** (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `COLOSSEUM_API_KEY`). Your own variables (e.g. `BINANCE_API_KEY`) **are** passed through, plus `COLO_CMD` (command name), `COLO_PACK` (addon name), `COLO_ARG` (header argument), `COLO_ROOT` (workspace path), `CI=1`, `TERM=dumb`, `PAGER=cat`, `GIT_TERMINAL_PROMPT=0`.
- **Always quote `$COLO_ARG`** (`"$COLO_ARG"`): the model controls its value.
- stdout + stderr are captured together. Exit code `0` → `§out` (`<name>\n<output>`, or `<name> ok` when empty). Non-zero → `§err` (`<name> exit=N\n<output>`). Time limit exceeded → `§err <name> timeout: exceeded Ns`.

---

## 4. Webhook handlers

`webhook = https://host/path` makes Colosseum `POST` this JSON (`Content-Type: application/json`):

```json
{"command":"ping","pack":"weather","argument":"Berlin","body":"","root":"/path/to/workspace"}
```

Your server answers with either plain text (HTTP 2xx = success, other = error), or JSON:

```json
{"ok": true, "output": "text for the model", "images": ["https://…/chart.png", "data:image/png;base64,…", {"url": "https://…", "detail": "high"}]}
```

- `ok` (optional, overrides the HTTP status), `output` or `error` (text for the model).
- `images` (optional, max 4): attached to the model's **next** turn exactly like `&look` (see §8).

---

## 5. Scriptless `event` commands

`handler = event` runs **nothing**. Colosseum records the call (argument + body) in the session log and answers with `reply`. Use it for "notebook"-style commands: `&trade_journal`, `&publish_brief`, `&note`. Your external tools can read the session via the HTTP API. In Lua addons write `handler = 'event'` and `reply = '…'` inside the command table.

---

## 6. Lua addon reference

File: `weather.lua` — returns one table.

```lua
return {
  name = "weather",
  description = "Weather lookup",
  enabled = true,
  instructions = "Use &weather before answering weather questions.",

  commands = {
    weather = {
      signature = "&weather <city>",
      description = "Current weather for a city.",
      header = true, body = false, timeout = 20,
      run = function(ctx)
        if ctx.arg == "" then return colo.err("missing <city>") end
        local r = colo.http("GET", "https://wttr.in/" .. ctx.arg .. "?format=3")
        if not r.ok then return colo.err(r.error or ("HTTP " .. r.status)) end
        return colo.ok(r.body)
      end,
    },
  },
}
```

### `ctx` (argument of every `run`)

| Field | Meaning |
| --- | --- |
| `ctx.command` | Command name (no `&`). |
| `ctx.pack` | Addon name. |
| `ctx.arg` | Header argument (string, `""` if none). |
| `ctx.body` | Body text (`""` if none). |
| `ctx.root` | Workspace path. |

### What `run` may return

| Return | Result |
| --- | --- |
| `colo.ok("text")` | Success, `§out`. |
| `colo.err("text")` | Failure, `§err`. |
| a plain string | Success. |
| `{ ok = true, output = "…", images = { "path-or-url", … } }` | Success with images (see §8). |
| `nil` | Success with empty output. |
| A runtime error / timeout | `§err lua error: …` / `timeout`. Default timeout 30 s, set per command with `timeout` (1–600). |

### The `colo` library

| Function | Description |
| --- | --- |
| `colo.ok(s)`, `colo.err(s)` | Build a result. |
| `colo.http(method, url, body, headers)` | HTTP(S) request. Returns `{ ok=bool, status=int, body=string, error=string }`. `headers` is a table `{["Authorization"]="Bearer …"}`. 25 s limit. |
| `colo.json_encode(v)` / `colo.json_decode(s)` | Any Lua value ⇄ JSON (scalars, arrays, objects). |
| `colo.read(path)` | File contents, or `nil, err`. |
| `colo.write(path, data)` | Write file (creates parent folders), `true` or `nil, err`. |
| `colo.exists(path)`, `colo.list_dir(path)` | Check / list. |
| `colo.exec(cmd)` | Run a shell command; `{ ok, exit_code, output, stdout, stderr }`. |
| `colo.env(name)` | Environment variable or `nil`. Put API keys here, **not** in the addon file. |
| `colo.state_get(key)` / `colo.state_set(key, value)` | Persistent per-addon storage (any JSON value, `nil` deletes). Survives restarts. |
| `colo.attach_image(path_or_url, detail)` | Show an image to the model next turn (§8). |
| `colo.attach_image_bytes(bytes, mime, detail)` | Same with raw bytes (e.g. `colo.http(...).body`). |

Paths: relative → workspace; `~/` → home; absolute as is. Folder addons can `require("helper")` for `helper.lua` next to `pack.lua`.

### Bundled skills

```lua
skills = { ["risk-rules"] = "Never risk more than 1% per trade." }
```
The model sees the skill name in its environment and loads it with `&skill risk-rules`. (Workspace `.md` skills are covered in [skills.md](skills.md).)

---

## 7. Personas

A persona is an addon with `persona = true`. Selecting it (`colo --mode <name>`, `/mode <name>`, WebUI → Packs Studio → mode cards) **re-configures the whole harness**: identity, prompt, which built-in packs and commands are on.

```lua
return {
  name = "trader", persona = true,
  agent_name = "Trader", role = "autonomous trading assistant",
  system_prompt = "You are Trader. …",
  replace_prompt = true,                 -- replace the coding intro instead of appending
  packs = { "web", "skills" },           -- built-in packs to keep (everything else off)
  enable = { "timer", "wait", "say", "final" },
  disable = { "status", "ask", "plan", "todo" },
  scratch = false,
  wake_interval = 900,                   -- seconds; daemon/server wakes the agent
  wake_prompt = "Periodic check: …",
  watch_interval = 30,                   -- seconds between watch() runs (default 30)
  watch = function(ctx) … end,           -- zero-token check, see below
  skills = { … },
  commands = { … },
}
```

**`watch(ctx)`** runs on a timer **without calling the model** (zero tokens). Return a string to wake the agent with that text ("BTC moved 2%"); return `nil` to stay silent. `ctx` has `pack`, `root`, `now`. Use `colo.state_get/set` to remember values between runs. Only runs under `colo daemon` / `colo serve`.

Complete runnable personas: [`examples/crypto-trader.lua`](../examples/crypto-trader.lua), [`examples/news-reporter.lua`](../examples/news-reporter.lua).

---

## 8. Images: building your own `&look`

Any Lua command or webhook can hand images to the model:

```lua
-- examples/chart-vision.lua
return { name = "chart-vision", commands = { snapshot = {
  signature = "&snapshot <url-or-path>", description = "Show an image to the model.",
  header = true, run = function(ctx)
    colo.attach_image(ctx.arg, "auto")      -- file path, https:// URL or data:image/...;base64,…
    return colo.ok("image attached")
  end } } }
```

- Accepted: PNG, JPEG, GIF, WebP. Max 4 images per command. `detail`: `low`, `high`, `auto`.
- The image is added to the **next** model turn (so the model sees it right after the tool result).
- The model must support vision, and the vision pack should be on (it is in Agent Coding).

---

## 9. Enable / disable / troubleshoot

- `enabled = false` in the file, or toggle in **Packs Studio**, or `colo --disable-pack weather`.
- `colo --pack-file weather.lua --print-prompt` shows whether the command is in the prompt. If it is missing: bad `name`, `enabled=false`, a slug error in the command name, or a Lua syntax error (the error is printed on startup).
- Lua errors appear as `§err lua error: <file>:<line>: <message>` in the chat.
- Webhook failures: `§err <name> webhook network: …` (DNS/TLS/timeouts) or the HTTP status.
- Test an `exec` command directly in a terminal first with `COLO_ARG=test bash -c '<your command>'`.
