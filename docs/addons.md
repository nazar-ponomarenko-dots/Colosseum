# Addons, Packs, Skills & Custom Vision Commands

Colosseum Harness is extensible through **Packs & Personas** (`.lua`, `.ini`, or folder addons) and **Skills** (`.md` or addon-bundled knowledge modules).

Pack search locations (loaded in order):
1. Global: `$XDG_CONFIG_HOME/colosseum/packs/` (Windows: `%LOCALAPPDATA%\colosseum\packs\` or `%APPDATA%\colosseum\packs\`)
2. Workspace: `<workspace>/.colosseum/packs/`

Install any addon with one command or drag-and-drop in **Web UI → Packs Studio → Install Lua / INI Addon**:
```bash
colo pack install ./my-addon.lua
colo pack install ./my-addon-folder/          # folder containing pack.lua or pack.ini
colo pack install https://example.com/bot.lua
colo pack install ./my-addon.lua --workspace  # scope to current project only
colo pack list
colo pack remove my-addon
```

---

## 1. Anatomy of a LuaJIT Addon (`.lua`)

A `.lua` addon returns a manifest table. Colosseum runs it inside an embedded **LuaJIT** sandbox with a per-command timeout watchdog and the built-in `colo` host library.

```lua
return {
  name = "mytools",
  description = "Short description shown in Packs Studio",
  enabled = true,
  instructions = "Optional guidance appended to the system prompt while enabled.",

  commands = {
    hello = {
      signature = "&hello <name>",
      description = "Greet someone by name.",
      header = true,
      body = false,
      timeout = 15,
      run = function(ctx)
        if ctx.arg == "" then
          return colo.err("missing <name>")
        end
        return colo.ok("Hello, " .. ctx.arg .. "!")
      end
    }
  }
}
```

### The `ctx` Table
Every `run(ctx)` handler receives:
- `ctx.command` — command name without `&`
- `ctx.pack` — parent pack name
- `ctx.arg` — header arguments after `&<cmd>`
- `ctx.body` — multiline body (empty string if none)
- `ctx.root` — active workspace directory

### The `colo.*` Host Library

| Function | Description |
| --- | --- |
| `colo.ok(msg)` | Return `{ ok = true, output = msg }` (`§out`) |
| `colo.err(msg)` | Return `{ ok = false, output = msg }` (`§err`) |
| `colo.http(method, url, body, headers)` | Perform HTTP(S) request (`libcurl`). Returns `{ ok, status, body, error }`. |
| `colo.json_encode(tbl)` / `colo.json_decode(str)` | Fast native JSON encode/decode. |
| `colo.state_get(key)` / `colo.state_set(key, val)` | Persistent per-addon JSON key/value store in user state dir (never pollutes workspace/Desktop). |
| `colo.attach_image(path_or_url, detail)` | Attach a PNG/JPEG/GIF/WebP file, `https://` URL, or `data:image/...` URI to the LLM's next visual turn! |
| `colo.attach_image_bytes(bytes, mime, detail)` | Attach raw binary image bytes (e.g. from `colo.http().body`) directly to the LLM's vision context with zero disk I/O! |
| `colo.read(path)` / `colo.write(path, data)` | Read/write files (relative to `ctx.root`, `~/`, or absolute). |
| `colo.exists(path)` / `colo.list_dir(path)` | Check existence or list directory entries. |
| `colo.exec(cmd)` | Run a local command; returns `{ ok, exit_code, output, stdout, stderr }`. |
| `colo.env(name)` | Read an environment variable (e.g. API keys like `BINANCE_API_KEY`). |

Folder addons (`<dir>/pack.lua`) automatically have `<dir>/?.lua` added to `package.path`, so you can `require("helpers")` cleanly.

---

## 2. Tutorial: Creating a Custom Vision Command (Like `&look`)

Want to build your own visual inspection command — for example `&chart BTCUSDT 15m` (fetches a live candlestick chart PNG), `&cam front-door` (grabs an IP camera JPEG), or `&ui_shot` (renders a screenshot and hands it to the multimodal model)?

Colosseum feeds any image attached during tool execution straight into the LLM's next multimodal message — **identical to built-in `&look`**. There are **four ways** to attach images from custom commands:

### Method A: Attach raw HTTP image bytes (zero temporary files!)
```lua
commands = {
  chart = {
    signature = "&chart <symbol> [interval]",
    description = "Fetch a live chart PNG and show it directly to the model for visual analysis.",
    header = true,
    body = false,
    run = function(ctx)
      local url = "https://example.com/charts/" .. ctx.arg .. ".png"
      local res = colo.http("GET", url)
      if not res.ok then
        return colo.err("chart fetch failed: HTTP " .. tostring(res.status))
      end
      local ok, err = colo.attach_image_bytes(res.body, "image/png", "high")
      if not ok then
        return colo.err(err or "failed to attach chart image")
      end
      return colo.ok("Attached chart image for " .. ctx.arg .. " (inspect visually).")
    end
  }
}
```

### Method B: Attach a local file path, `https://` URL, or `data:` URI
```lua
local ok, err = colo.attach_image("captures/frame.jpg", "high") -- or "low"
```

### Method C: Declarative `images` array in return table
```lua
return {
  ok = true,
  output = "Captured 2 frames for comparison.",
  images = {
    { path = "captures/before.png", detail = "high" },
    { url = "https://example.com/after.png", detail = "high" },
  }
}
```

### Method D: From an HTTP Webhook handler (Python / Node / Go / Rust)
A `webhook` command can return JSON with an `"images"` array:
```json
{
  "ok": true,
  "output": "Fetched live security camera frame.",
  "images": [
    { "url": "data:image/jpeg;base64,/9j/4AAQ...", "detail": "high" }
  ]
}
```

See the complete runnable example in [`examples/chart-vision.lua`](../examples/chart-vision.lua).

---

## 3. Scriptless / Declarative Commands (No Scripts Needed!)

Not every command needs Lua, shell, or a server. Sometimes you simply want structured actions logged into the session transcript and streamed over SSE (e.g. a trade journal entry, a news draft publication, or a structured signal):

**In Lua (just omit `run` or set `handler = "event"`):**
```lua
trade_journal = {
  signature = "&trade_journal <symbol> <bias>",
  description = "Body: concise thesis and invalidation level. Records structured entry.",
  handler = "event",
  reply = "Journal entry recorded.",
  header = true,
  body = true,
}
```

**In INI (`~/.config/colosseum/packs/journal.ini`):**
```ini
[pack]
name = journal
description = Structured note-taking without scripts
enabled = true

[command.note]
signature = &note <topic>
description = Body: structured note to record in the session log.
header = true
body = true
handler = event
reply = Note recorded.
```

You can also create scriptless `event` commands directly in **Web UI → Packs Studio → + New Custom Pack → Handler Type: `event (no script)`**.

---

## 4. All 5 Custom Command Handler Types

| Handler | When to use |
| --- | --- |
| **`lua`** | Fast, cross-platform embedded LuaJIT scripts (HTTP, JSON, state, vision images, zero external deps). |
| **`event`** | Scriptless declarative commands — records payload & returns immediate `ok` confirmation. |
| **`webhook`** | Delegate tool execution to any HTTP service (`POST` JSON `{command, pack, argument, body, root}`; accepts `{ok, output, images}`). |
| **`exec`** | Run any local shell command (`COLO_CMD`, `COLO_PACK`, `COLO_ARG`, `COLO_ROOT` env vars + body on stdin). |
| **`external`** | Pause tool execution and emit SSE `external_tool_call`; your host app resolves it via `POST /api/tool-calls/:id`. |

---

## 5. Building Personas (Reshaping the Entire Harness)

Any `.lua` or `.ini` addon can declare `persona = true` to become a first-class selectable Mode alongside `Agent Coding`, `Chat`, and `Custom`.

A Persona automatically manages:
- `agent_name` and `role`
- `system_prompt` and `replace_prompt = true` (replaces coding harness framing completely!)
- `packs` — exact list of built-in packs to keep ON (`{ "web", "skills" }` turns `fs`, `exec`, `subagents`, `vision`, `mcp` OFF automatically!)
- `enable` / `disable` — fine-grained command overrides (e.g. keep `&timer` + `&wait` ON while `exec` is OFF, and turn `&status`, `&ask`, `&plan`, `&todo` OFF!)
- `scratch = false` — removes `.colosseum/` scratch notes from the prompt
- `skills` — bundles domain skills directly inside the addon
- `wake_interval` / `wake_prompt` — default periodic schedule for `colo daemon` / `colo serve`
- `watch_interval` + `watch = function(ctx) ... end` — zero-token background event trigger!

> Note: Installing a `persona = true` addon does **not** hijack your default coding session — it registers as an available mode that you activate with `colo mode <name>`, `colo daemon --mode <name>`, `/mode <name>`, or clicking its card in **Packs Studio**.

See complete real-world personas in:
- [`examples/crypto-trader.lua`](../examples/crypto-trader.lua) — Autonomous crypto trading bot with price `watch()`, live chart vision (`&chart`), risk-management skill, and scriptless `&trade_journal`.
- [`examples/news-reporter.lua`](../examples/news-reporter.lua) — Autonomous news desk reporter with web research, editorial style skill, and scriptless `&publish_brief`.

---

## 6. Skills (Workspace & Addon-Bundled)

Skills are concise Markdown playbooks listed in `§env` and loaded on demand via `&skill <name>` (zero prompt bloat until needed).

### Workspace Skills
Drop any `.md` file into `<workspace>/.colosseum/skills/<name>.md`:
```markdown
# Deployment checklist
Always run `ctest` before building release artifacts...
```
The first line becomes the short summary shown in `§env`.

### Addon-Bundled Skills (Lua)
```lua
skills = {
  ["risk-management"] = {
    summary = "Position sizing, stop-loss placement, and max drawdown rules",
    body = "# Risk Management\n- Never risk more than 1.5% equity per trade.\n..."
  },
  -- Or load from a sibling file inside a folder addon:
  ["playbook"] = {
    summary = "Execution playbook",
    file = "skills/playbook.md"
  }
}
```

### Addon-Bundled Skills (INI)
```ini
[skill.editorial-style]
summary = Concise wire-service reporting guidelines
body = Lead with verified facts, cite primary sources, avoid speculation.
```
