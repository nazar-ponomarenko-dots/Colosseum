# Changelog

All notable changes to Colosseum (`colo`) are documented in this file.

## [1.3.0] - 2026-12-15

### Added

- **Local Web Server & Calm Embedded Web UI (`colo serve` / `colo web`):**
  - Built-in native C23 HTTP/1.1 + SSE server (`src/server.{h,c}`) with zero extra dependencies and static web assets embedded directly into the `colo` binary at build time via `cmake/EmbedWebAssets.cmake`.
  - Clean, flat, neutral single-page workspace featuring real-time SSE streaming chat, collapsible reasoning/tool traces, interactive `&ask` prompts, mid-turn steering queue, right-hand inspector (`Todo`, `Plan`, `Diff`, `Agents`, `Stats`), **Packs Studio** (with live composed system prompt & token counter), **Providers & Per-Role Model Routing**, and a **Backend API Hub** with live `/api/run` playground.
- **30 Bundled Dark & Light Themes (`src/themes.{h,c}`):**
  - Expanded the shared palette registry from 8 to 30 themes (Aura, Colosseum, Colosseum Marble, OpenCode, Catppuccin / Macchiato / Latte, Dracula, Tokyo Night, Nord, Gruvbox / Light, One Dark, Rose Pine / Dawn, Kanagawa, Everforest, Monokai, Ayu Dark, Night Owl, Palenight, Cobalt2, Synthwave84, Vesper, GitHub Dark / Light, Solarized / Light, Zenburn, Matrix), synced 1:1 between TUI and Web UI.
- **Headless Backend Modes & Dynamic Custom Packs:**
  - `colo serve --api-only [--token SECRET] [--cors ORIGIN]`: run Colosseum strictly as an HTTP/SSE agent backend (`POST /api/run`, `/api/sessions/*`, `/api/packs/*`, `/api/tool-calls/:id`).
  - `colo stdio`: zero-port NDJSON stdin/stdout backend engine for embedding into editors, bots, or services.
  - `--json` structured output flag for headless `--prompt` runs (including exact token, KV-cache, step, and timing telemetry).
  - First-class **Custom Packs** loaded from `$XDG_CONFIG_HOME/colosseum/packs/*.ini`, `<workspace>/.colosseum/packs/*.ini`, `--pack-file`, `--pack-dir`, or created via `POST /api/packs` / Packs Studio, with three executable handler backends: `exec` (local shell command with `COLO_CMD`/`COLO_PACK`/`COLO_ARG`/`COLO_ROOT` + stdin body), `webhook` (HTTP POST JSON), and `external` (SSE `external_tool_call` + `POST /api/tool-calls/:id` host callback).
  - Dynamic enable/disable toggling for both built-in and custom packs across Web UI, REST API, CLI (`--enable-pack` / `--disable-pack`), and TUI (`/packs`), with default disabled packs persisted in `config.ini`.
- **Native Anthropic & Google Gemini APIs + `/plan` Modal:**
  - Native **Anthropic Messages API** (`x-api-key`, `anthropic-version`, SSE text/thinking deltas, ephemeral prompt caching, vision images, `/v1/models`) and **Google Gemini API** (`x-goog-api-key`, `streamGenerateContent?alt=sse`, `thinkingConfig`, `inlineData` images, `/v1beta/models`) support alongside OpenAI-compatible endpoints, with `--api openai|anthropic|google`, `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_API_KEY` env fallbacks, and `/connect` presets.
  - Dedicated `/plan` command and scrollable Markdown modal (plus clickable `[Plan]` button in the sidebar and `P`/`T` switching between `/todo` and `/plan`).
- **Colosseum vs OpenCode Benchmark Suite (`bench/`, `docs/benchmark.md`):**
  - Cross-platform 5-task C engineering benchmark (`bench/run_bench.py`) with independent hidden acceptance suites and manual per-run code & trajectory reviews comparing Colosseum 1.3.0 against OpenCode v2.4.3 on the identical `deepseek-v4.1-flash` endpoint: **5/5** vs **4/5** hidden suites passed, **31–38% lower cost per task** (**45–50% lower per passed task**), **2.54× fewer total prompt tokens**, **25.2% fewer output tokens**, and **19.4% faster** wall-clock completion.
- **Native Windows Distribution (`packaging/windows/`, `scripts/package-windows.ps1`):**
  - Added NSIS Modern UI 2 per-user Windows Setup Installer (`colosseum-v1.3.0-windows-x64-setup.exe`, ~9.8 MB, no admin required, auto-configures user `PATH`, Start Menu & optional Desktop shortcuts, and Add/Remove Programs uninstaller).
  - Reorganized Windows portable ZIP with clean `bin/` runtime layout, `colo.cmd`, `colo-web.cmd`, `install.ps1` / `uninstall.ps1`, embedded `.ico` + Windows PE VersionInfo (`colosseum.rc`), and `ca-bundle.crt`.

### Changed

- Updated the system prompt so `&plan` is written as a detailed, actionable technical execution blueprint for the agent itself.
- Simplified `/connect` presets to standard API protocols (OpenAI, Anthropic, Google).
- Updated `.github/workflows/release.yml` to build and attach both the Windows NSIS Setup Installer (`.exe`) and the portable `.zip` alongside Linux and macOS archives.

### Fixed

- Fixed Windows standalone HTTPS TLS verification on machines without MSYS2 by enabling `CURLSSLOPT_NATIVE_CA` (Windows native system root certificate store) with a bundled sibling `ca-bundle.crt` fallback across all `libcurl` clients.
- Fixed Windows ConPTY startup crash (`OpenTUI error: -19` / `OT_INVALID_PHASE`) by deferring `ot_session_resize_renderer()` until `OT_TERMINAL_ACTIVE` and draining non-character key-up / modifier events before `ReadFile`.
- Fixed sidebar todo jitter during live updates by emitting `&todo` and `&plan` blocks atomically on block completion and keeping the sidebar heading offset stable.

## [1.2.0] - 2026-12-09

### Added

- **Cross-platform builds & GitHub Actions Releases (Linux, macOS, Windows)**:
  - Extended `cmake/OpenTUI.cmake`, `CMakeLists.txt`, workspace/process/terminal layers, and `core_tests` for Linux (`x64`/`arm64`), macOS (`arm64`/`x64`), and native Windows (`x64` via MSYS2 UCRT64).
  - Added `.github/workflows/ci.yml` (cross-platform build & test matrix) and `.github/workflows/release.yml` (automated self-contained `.tar.gz`/`.zip` archives + `SHA256SUMS.txt` attached to GitHub Releases on `v*` tags).
  - Added `--version` CLI flag (`colo --version`) and CMake `install()` targets with portable `$ORIGIN` / `@executable_path` RPATHs.
- Added `/clear` (alias for `/new`) and `/models` (alias for `/model`) slash commands.
- Streamed `&todo` updates live into the sidebar as soon as the model writes `&todo` (before long `&write` blocks finish).

### Changed

- Rendered streamed `&say` above live status/subagents so live streaming matches the committed chat order without a status block appearing above `&say`.
- Raised the `&write` single-message output budget hint in the system prompt to ~1000 lines.
- Renamed the top-bar collapsed thoughts indicator from `thoughts:off` to `thoughts:hidden` (and accepted `/thoughts hide|hidden|show`) so it is not confused with protocol `&thoughts` being disabled.
- Removed the redundant provider/model line from the welcome screen when connected (already displayed in the top-right header).
- Removed `effort:` from `§env` for all providers (only `model:` is passed to the model).

### Fixed

- Automatically drop `reasoning_effort` (and remember the model/endpoint pair for subsequent turns) when an endpoint rejects it with HTTP 400/422 mentioning `thinking`/`think`/`effort`.

## [1.1.0] - 2026-12-09

### Added

- **Per-role model selection for all providers**:
  - Independent `Main`, `Explore`, `Work`, `Review`, and `Title` model slots via `config.ini` (`model`, `model_explore`, `model_work`, `model_review`, `model_title`), `COLOSSEUM_MODEL_*` env vars, CLI flags (`--model-explore`, `--model-work`, `--model-review`, `--model-title`), `/model <role> <id|inherit>`, and clickable/`Alt+1..5` role tabs in the `/model` modal.
- **TUI & Agent enhancements since 1.0.0**:
  - Complete keyboard-only TUI navigation (including Russian `ЙЦУКЕН` layout shortcuts), native OpenTUI `&look` image thumbnails, copy-on-write `/undo` & `/redo`, Protocol v4.1 steering queue, spec LLM handover compaction, and subagent inspector UI.

## [1.0.0] - 2026-12-05

- Initial release of Colosseum (`colo`): C23 + OpenTUI v0.9.9 coding agent harness, OpenAI-compatible streaming client, SQLite workspace sessions, tools, subagents, compaction, and interactive setup.

[1.3.0]: https://github.com/pka-human/Colosseum/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/pka-human/Colosseum/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/pka-human/Colosseum/compare/66706d1...v1.1.0
