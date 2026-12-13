# Changelog

All notable changes to Colosseum (`colo`) are documented in this file.

## [Unreleased]

### Added

- Native **Anthropic Messages API** (`x-api-key`, `anthropic-version`, SSE text/thinking deltas, ephemeral prompt caching, vision images, `/v1/models`) and **Google Gemini API** (`x-goog-api-key`, `streamGenerateContent?alt=sse`, `thinkingConfig`, `inlineData` images, `/v1beta/models`) support alongside OpenAI-compatible endpoints, with `--api openai|anthropic|google`, `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_API_KEY` env fallbacks, and `/connect` presets.
- Dedicated `/plan` command and scrollable Markdown modal (plus clickable `[Plan]` button in the sidebar and `P`/`T` switching between `/todo` and `/plan`).

### Changed

- Updated the system prompt so `&plan` is written as a detailed, actionable technical execution blueprint for the agent itself.
- Simplified `/connect` presets to standard API protocols (OpenAI, Anthropic, Google).

### Fixed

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

[Unreleased]: https://github.com/pka-human/Colosseum/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/pka-human/Colosseum/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/pka-human/Colosseum/compare/66116d1...v1.1.0
