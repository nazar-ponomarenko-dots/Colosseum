# Custom Themes Guide

Colosseum Harness ships with 30 built-in color palettes (**Vesper** is the default across both the Terminal TUI and Web UI) and supports user-defined custom themes in **JSON** or **INI** format. Selecting a theme writes its name to `<config>/theme` and syncs automatically between the **Terminal TUI** (`/theme`) and the **Web UI** (**Themes Gallery**).

---

## 1. Where Custom Themes Live & How to Install Them

Colosseum automatically scans two directories on startup and reload (and saves the active theme name to `<config>/theme`):

| Scope | Windows | Linux / macOS |
| --- | --- | --- |
| **Global user themes** | `%LOCALAPPDATA%\colosseum\themes\` | `~/.config/colosseum/themes/` (or `$XDG_CONFIG_HOME/colosseum/themes/`) |
| **Workspace themes** | `<workspace>\.colosseum\themes\` | `<workspace>/.colosseum/themes/` |
| **Active theme file** | `%LOCALAPPDATA%\colosseum\theme` | `~/.config/colosseum/theme` |

### Installing a Theme File Manually

```powershell
# Windows (PowerShell)
New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\colosseum\themes" | Out-Null
Copy-Item .\examples\midnight-amber.json "$env:LOCALAPPDATA\colosseum\themes\"
```

```sh
# Linux / macOS
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/colosseum/themes"
cp ./examples/midnight-amber.json "${XDG_CONFIG_HOME:-$HOME/.config}/colosseum/themes/"
```

Then run `/theme` in the TUI or open **Web UI → Themes** (no restart needed in Web UI; restart or `/theme` picks up new disk files). You can also create, visually edit, import, export, and delete custom themes directly in **Web UI → Themes → + Custom Theme / Import JSON**, or via the HTTP API (`GET /api/themes`, `POST /api/themes`, `GET /api/themes/:id/export`, `DELETE /api/themes/:id`).

---

## 2. JSON Theme Format

Save as `~/.config/colosseum/themes/midnight-amber.json` (see [`examples/midnight-amber.json`](../examples/midnight-amber.json)):

```json
{
  "name": "Midnight Amber",
  "id": "midnight-amber",
  "base": "vesper",
  "is_light": false,
  "colors": {
    "ink": "#0d0d0f",
    "panel": "#141418",
    "raised": "#1c1c22",
    "border": "#2a2a33",
    "muted": "#7d7d8a",
    "text": "#f4f2ee",
    "accent": "#f5b062",
    "added": "#6ee7b7",
    "removed": "#f87171",
    "comment": "#6e6e7d",
    "keyword": "#f5b062",
    "function": "#fcd34d",
    "string": "#6ee7b7",
    "number": "#c4b5fd",
    "type": "#93c5fd",
    "heading": "#f5b062",
    "link": "#7dd3fc",
    "code": "#6ee7b7",
    "emphasis": "#fbbf24"
  }
}
```

### Partial Themes & Inheritance
- Set `"base": "vesper"` (or `"tokyo-night"`, `"github-light"`, `"catppuccin"`, etc.) and override only the tokens you want to change!
- If you omit `"base"` and only specify core UI tokens (`ink`, `panel`, `raised`, `border`, `muted`, `text`, `accent`, `added`, `removed`), Colosseum automatically derives harmonious syntax highlighting colors for the remaining 10 tokens.
- If you omit `"is_light"`, Colosseum auto-detects light vs dark from the luminance of `ink`.

---

## 3. INI Theme Format

Prefer INI? Save as `~/.config/colosseum/themes/midnight-amber.ini`:

```ini
[theme]
name = Midnight Amber
id = midnight-amber
base = vesper
is_light = false

[colors]
ink = #0d0d0f
panel = #141418
raised = #1c1c22
border = #2a2a33
muted = #7d7d8a
text = #f4f2ee
accent = #f5b062
added = #6ee7b7
removed = #f87171
```

---

## 4. Reference: All 19 Color Tokens

| Token | Role in TUI & Web UI |
| --- | --- |
| `ink` | Primary canvas / window background |
| `panel` | Sidebar, cards, and modal surfaces |
| `raised` | Hover states, raised controls, and badges |
| `border` | Hairlines and control borders |
| `muted` | Secondary labels, timestamps, placeholders |
| `text` | Primary foreground text |
| `accent` | Brand highlights, active tabs, spinners, focus rings |
| `added` | Success states, diff additions, positive indicators |
| `removed` | Errors, diff deletions, danger actions |
| `comment` | Syntax: code comments |
| `keyword` | Syntax: language keywords |
| `function` | Syntax: function / method identifiers |
| `string` | Syntax: string literals |
| `number` | Syntax: numeric literals |
| `type` | Syntax: types, classes, structs |
| `heading` | Markdown headings (`#`, `##`, `###`) |
| `link` | Markdown & UI hyperlinks |
| `code` | Inline `code` spans |
| `emphasis` | Bold / italic emphasis accents |

---

## 5. Applying & Exporting Themes

- **TUI:** Run `/theme` to preview and select any built-in or custom theme.
- **Web UI:** Open **Themes** in the left sidebar, click any card to apply, click **+ Custom Theme** for the live visual color picker, or click **Export** on any theme card to download its JSON.
- **HTTP API:**
  ```bash
  # Import a custom theme JSON file and activate it immediately
  curl -X POST http://127.0.0.1:4096/api/themes \
    -H "Content-Type: application/json" \
    --data-binary @examples/midnight-amber.json
  ```
