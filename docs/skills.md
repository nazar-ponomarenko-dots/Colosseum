# Skills

A **skill** is a markdown note the model can load on demand with `&skill <name>`. Use skills for long instructions that should *not* sit in the prompt all the time (coding conventions, a risk policy, a runbook, a style guide). The model only sees the skill's name and one-line description until it decides to load it, so skills cost nothing while unused.

## Where skills live

| Source | Location | Notes |
| --- | --- | --- |
| **Workspace skill** | `<workspace>/.colosseum/skills/<name>.md` | Plain markdown file. Create the folder yourself. Available in modes that have file access (Agent Coding, or any mode with the `fs` pack on). |
| **Addon-bundled skill** | Inside an addon: `skills = { ["name"] = "text" }` (Lua) or `[skill.name]` section (INI) | Ship it with a persona/pack, so it works in any workspace. |
| **Built-in** | `design-review` | Ships with Colosseum. |

If a workspace skill and an addon skill have the same name, the workspace file wins.

The `skills` pack must be enabled (it is by default) — it provides `&skill`, `&digest`, `&handover`.

## Creating a workspace skill (step by step)

1. In your project folder create `.colosseum/skills/` (`mkdir -p .colosseum/skills`, on Windows `mkdir .colosseum\skills`).
2. Create `.colosseum/skills/release-checklist.md`:
   ```markdown
   # Release checklist: steps to follow before tagging a release

   1. Run the full test suite.
   2. Update CHANGELOG.md.
   3. Bump the version in CMakeLists.txt.
   ```
   The **first line** (without the leading `#`) becomes the description the model sees in its environment listing.
3. Start `colo` in that project. The model sees `release-checklist` in its list of skills and can call:
   ```
   &skill release-checklist
   &end
   ```
   It receives the whole file as the tool result.

Ask it directly: *"Use the release-checklist skill and prepare the release."*

## Addon-bundled skills

Lua:
```lua
return {
  name = "trader", persona = true,
  skills = { ["risk-management"] = "Never risk more than 1% per trade.\nEvery order needs a stop-loss." },
}
```

INI:
```ini
[pack]
name = support-kit

[skill.refund-policy]
summary = Refund rules for support answers
body = Refunds are possible within 30 days. Always ask for the order number first.
```
(`body` is the text; alternatively `file = /absolute/path/to/policy.md` loads it from a file. `summary` is the one-line description.)

## Tips

- Keep each skill focused (under ~100 lines). Several small skills beat one large one.
- In your persona's `system_prompt`, tell the model *when* to load a skill ("Before opening any position, load `risk-management`").
- Loaded skills are remembered by the harness so the model is not re-sent unchanged skills needlessly.
