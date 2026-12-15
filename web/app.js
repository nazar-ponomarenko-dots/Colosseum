(() => {
  "use strict";

  const state = {
    status: null,
    sessions: [],
    activeSession: null,
    themes: [],
    activeThemeIdx: 0,
    themeFilter: "all",
    themeQuery: "",
    packs: [],
    packsMeta: { packs_dir: "", workspace_packs_dir: "" },
    providers: [],
    models: [],
    recentModels: [],
    modelsForProvider: "",
    liveTools: [],
    streamSay: "",
    streamReasoning: "",
    view: "chat",
    sse: null,
    snippetTab: "curl",
    editingPackName: null,
    openKeys: new Set(),
    activityCache: new Map(),
    activityLoading: new Set(),
    liveThinkOpen: false,
    stick: true,
    busySince: 0,
    busyTimer: null,
    wasOffline: false,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function toast(msg, kind = "ok") {
    const stack = $("toast-stack");
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(path, {
      method: opts.method || "GET",
      headers,
      body: opts.body ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined,
    });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = (data && data.error) || (typeof data === "string" && data) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data;
  }

  // ---------- Markdown Renderer (Zero-Dependency, Safe) ----------

  function renderInline(text) {
    const codes = [];
    let s = String(text).replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
    return s;
  }

  function renderTable(rows) {
    const cells = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const head = cells(rows[0]);
    const body = rows.slice(2).map(cells);
    return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${head.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead><tbody>${body
      .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`)
      .join("")}</tbody></table></div>`;
  }

  function renderMarkdown(md) {
    if (!md) return "";
    const src = String(md).replace(/\r\n/g, "\n");
    const parts = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let m;
    while ((m = fenceRe.exec(src)) !== null) {
      if (m.index > last) parts.push({ type: "text", val: src.slice(last, m.index) });
      parts.push({ type: "code", lang: m[1] || "text", val: m[2] });
      last = fenceRe.lastIndex;
      if (m[0].length === 0) break;
    }
    if (last < src.length) parts.push({ type: "text", val: src.slice(last) });

    return parts
      .map((p) => {
        if (p.type === "code") {
          const codeEsc = esc(p.val.replace(/\n$/, ""));
          return `<div class="code-block-wrap"><div class="code-block-hdr"><span>${esc(p.lang)}</span><button type="button" class="chip-btn copy-code-btn">Copy</button></div><pre><code>${codeEsc}</code></pre></div>`;
        }
        const lines = p.val.split("\n");
        let html = "";
        let list = null; // "ul" | "ol"
        let para = [];
        const closePara = () => {
          if (para.length) html += `<p>${para.map(renderInline).join("<br>")}</p>`;
          para = [];
        };
        const closeList = () => {
          if (list) html += `</${list}>`;
          list = null;
        };
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
            closePara();
            closeList();
            const rows = [line, lines[i + 1]];
            i += 2;
            while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
            i--;
            html += renderTable(rows);
            continue;
          }
          const h = line.match(/^(#{1,4})\s+(.*)$/);
          if (h) {
            closePara();
            closeList();
            html += `<h${h[1].length}>${renderInline(h[2])}</h${h[1].length}>`;
            continue;
          }
          if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            closePara();
            closeList();
            html += "<hr>";
            continue;
          }
          const ul = line.match(/^\s*[-*+]\s+(.*)$/);
          const ol = !ul && line.match(/^\s*\d+[.)]\s+(.*)$/);
          if (ul || ol) {
            closePara();
            const want = ul ? "ul" : "ol";
            if (list !== want) {
              closeList();
              html += `<${want}>`;
              list = want;
            }
            let item = (ul || ol)[1];
            const task = item.match(/^\[([ xX])\]\s+(.*)$/);
            if (task) {
              item = `<span class="md-task ${task[1] === " " ? "" : "done"}">${task[1] === " " ? "○" : "✓"}</span> ${renderInline(task[2])}`;
              html += `<li class="task">${item}</li>`;
            } else {
              html += `<li>${renderInline(item)}</li>`;
            }
            continue;
          }
          const bq = line.match(/^>\s?(.*)$/);
          if (bq) {
            closePara();
            closeList();
            html += `<blockquote>${renderInline(bq[1])}</blockquote>`;
            continue;
          }
          if (!line.trim()) {
            closePara();
            closeList();
            continue;
          }
          closeList();
          para.push(line);
        }
        closePara();
        closeList();
        return html;
      })
      .join("");
  }

  // ---------- Themes ----------

  function applyTheme(theme) {
    if (!theme || !theme.colors) return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(theme.colors)) {
      root.style.setProperty(`--${k}`, v);
    }
    const mode = theme.is_light ? "light" : "dark";
    root.dataset.themeMode = mode;
    root.style.colorScheme = mode;
    const nameEl = $("composer-theme-name");
    if (nameEl) nameEl.textContent = theme.name;
    const cyc = $("btn-cycle-theme");
    if (cyc) cyc.title = `Theme: ${theme.name} — click for next`;
  }

  function renderThemesGallery() {
    const grid = $("themes-grid");
    const q = state.themeQuery.trim().toLowerCase();
    const list = state.themes.filter((t) => {
      if (state.themeFilter === "dark" && t.is_light) return false;
      if (state.themeFilter === "light" && !t.is_light) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.id.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      grid.innerHTML = `<div class="card"><p class="muted-text" style="margin:0">No themes match "${esc(state.themeQuery)}".</p></div>`;
      return;
    }

    grid.innerHTML = list
      .map((t) => {
        const c = t.colors;
        const active = t.index === state.activeThemeIdx;
        return `
          <button type="button" class="theme-card ${active ? "active" : ""}" data-theme-idx="${t.index}">
            <div class="theme-preview" style="background:${c.ink};color:${c.text}">
              <div class="tp-lines">
                <div><span style="color:${c.keyword}">&amp;read</span> <span style="color:${c.string}">src/agent.c</span></div>
                <div style="color:${c.muted}">§out 128 lines &middot; 92% cache</div>
              </div>
              <div class="tp-swatches">
                <span class="tp-swatch" style="background:${c.panel}"></span>
                <span class="tp-swatch" style="background:${c.raised}"></span>
                <span class="tp-swatch" style="background:${c.accent}"></span>
                <span class="tp-swatch" style="background:${c.added}"></span>
                <span class="tp-swatch" style="background:${c.removed}"></span>
              </div>
            </div>
            <div class="theme-card-foot">
              <span class="theme-card-name">${esc(t.name)}</span>
              <span class="theme-mode-tag ${active ? "active" : ""}">${active ? "active" : t.is_light ? "light" : "dark"}</span>
            </div>
          </button>`;
      })
      .join("");

    grid.querySelectorAll(".theme-card").forEach((btn) => {
      btn.addEventListener("click", () => selectTheme(Number(btn.dataset.themeIdx)));
    });
  }

  async function selectTheme(idx) {
    try {
      const res = await api("/api/theme", { method: "POST", body: { index: idx } });
      state.activeThemeIdx = res.theme.index;
      applyTheme(res.theme);
      renderThemesGallery();
      toast(`Theme set to ${res.theme.name}`);
    } catch (e) {
      toast(e.message, "err");
    }
  }

  // ---------- Sessions & Navigation ----------

  function setSidebarOpen(open) {
    $("sidebar").classList.toggle("open", open);
    const bd = $("sidebar-backdrop");
    if (bd) bd.hidden = !open;
  }

  function switchView(name) {
    state.view = name;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
    setSidebarOpen(false);
    if (name === "chat") $("composer-input").focus();
    if (name === "packs") loadPacks();
    if (name === "themes") renderThemesGallery();
    if (name === "providers") loadProviders();
    if (name === "backend") renderBackendView();
  }

  function renderSessionsList() {
    const q = $("session-search").value.trim().toLowerCase();
    const el = $("session-list");
    const items = state.sessions.filter((s) => !q || (s.title || `Session #${s.id}`).toLowerCase().includes(q));
    if (!items.length) {
      el.innerHTML = `<div class="session-empty">${q ? "No matching sessions" : "No sessions yet"}</div>`;
      return;
    }
    el.innerHTML = items
      .map((s) => {
        const title = s.title || `Session #${s.id}`;
        return `
          <div class="session-row ${s.active ? "active" : ""}" data-sid="${s.id}">
            <div class="session-info">
              <span class="session-title">${esc(title)}</span>
              <span class="session-meta">#${s.id} &middot; ${s.turns} turn${s.turns === 1 ? "" : "s"}</span>
            </div>
            <div class="session-acts">
              <button type="button" class="tiny-btn" data-act="rename" title="Rename"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
              <button type="button" class="tiny-btn danger" data-act="delete" title="Delete"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
            </div>
          </div>`;
      })
      .join("");

    el.querySelectorAll(".session-row").forEach((row) => {
      const sid = Number(row.dataset.sid);
      row.addEventListener("click", async (ev) => {
        const actBtn = ev.target.closest("[data-act]");
        if (actBtn) {
          ev.stopPropagation();
          if (actBtn.dataset.act === "rename") {
            const cur = state.sessions.find((x) => x.id === sid);
            const next = prompt("Rename session:", (cur && cur.title) || "");
            if (next && next.trim()) {
              await api(`/api/sessions/${sid}`, { method: "PATCH", body: { title: next.trim() } });
              await refreshAll();
            }
          } else if (actBtn.dataset.act === "delete") {
            if (confirm(`Delete session #${sid}?`)) {
              try {
                await api(`/api/sessions/${sid}`, { method: "DELETE" });
                await refreshAll();
              } catch (e) {
                toast(e.message, "err");
              }
            }
          }
          return;
        }
        try {
          await loadSession(sid);
          switchView("chat");
        } catch (e) {
          toast(e.message, "err");
        }
      });
    });
  }

  // ---------- Chat Rendering (Terminal-Grade Status Blocks & Thoughts) ----------

  function countLines(s) {
    if (!s) return 0;
    const t = String(s).replace(/\n+$/, "");
    return t ? t.split("\n").length : 0;
  }

  function fmtChars(n) {
    return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
  }

  function fmtDuration(ms) {
    if (!ms || ms < 1) return "";
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const s = ms / 1000;
    if (s < 10) return `${s.toFixed(1)}s`;
    if (s < 60) return `${Math.round(s)}s`;
    return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
  }

  function shortPath(p, maxLen = 40) {
    if (!p) return "";
    const norm = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm.length <= maxLen) return norm;
    const parts = norm.split("/").filter(Boolean);
    return parts.length >= 2 ? parts.slice(-2).join("/") : norm.slice(-maxLen);
  }

  function lastNonEmptyLine(text) {
    const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : "";
  }

  function isProtocolErrorBody(body) {
    if (!body) return false;
    return /^(parse|cut|truncated|trailing):/.test(body);
  }

  function extractTokenAfter(s, prefix) {
    if (!s || !s.startsWith(prefix)) return "";
    let rest = s.slice(prefix.length).trimStart();
    if (!rest) return "";
    rest = rest.split(/\r?\n/)[0];
    const cut = rest.search(/(?::(?:\s|$)|\slines=|\s\()/);
    const tok = (cut >= 0 ? rest.slice(0, cut) : rest).trim();
    return tok ? shortPath(tok, 38) : "";
  }

  // Exact port of tui/chat.c derive_single_label()
  function deriveSingleLabel(ev) {
    const b = ev.body || "";
    if (ev.kind === "err") {
      if (b.startsWith("parse:")) return "Protocol parse error";
      if (b.startsWith("cut:")) return "Cut error (forged §)";
      if (b.startsWith("truncated:")) return "Truncated output";
      if (b.startsWith("wait cancelled")) return "Wait cancelled";
      const snip = b.split(/\r?\n/)[0].slice(0, 52);
      return `Error: ${snip}`;
    }
    if (b.startsWith("read ")) {
      const p = extractTokenAfter(b, "read ");
      return p ? `Read ${p}` : "Read file";
    }
    if (b.startsWith("write ")) {
      const p = extractTokenAfter(b, "write ");
      return p ? `Write ${p}` : "Write file";
    }
    if (b.startsWith("edit ")) {
      const p = extractTokenAfter(b, "edit ");
      return p ? `Edit ${p}` : "Edit file";
    }
    if (b.startsWith("patch ")) {
      const p = extractTokenAfter(b, "patch ");
      return p ? `Patch ${p}` : "Patch file";
    }
    if (b.startsWith("bash ")) return "Shell command";
    if (b.startsWith("bg ") || b.startsWith("bglog ") || b.startsWith("bgkill ")) return "Background job";
    if (b.startsWith("look attached:") || b.startsWith("look ")) {
      if (b.includes(",")) return "Inspected images";
      const img = extractTokenAfter(b, "look attached:") || extractTokenAfter(b, "look ");
      if (img) {
        const base = img.split("/").pop();
        return `Inspected ${base}`;
      }
      return "Inspected image";
    }
    if (b.startsWith("grep ")) return "Search workspace";
    if (b.startsWith("find ")) return "Find files";
    if (b.startsWith("sub ")) {
      const name = extractTokenAfter(b, "sub ");
      const rm = b.match(/role=([^,)\s]+)/);
      if (name && rm) return `Spawned ${rm[1]} subagent ${name}`;
      return name ? `Spawned subagent ${name}` : "Spawned subagent";
    }
    if (b.startsWith("submsg ")) {
      const name = extractTokenAfter(b, "submsg ");
      return name ? `Messaged subagent ${name}` : "Messaged subagent";
    }
    if (b.startsWith("subfree:")) return "Freed subagent";
    if (b.startsWith("wait:") || b.startsWith("wait ") || b.startsWith("§from ")) {
      const idx = b.startsWith("§from ") ? 0 : b.indexOf("§from ");
      if (idx >= 0) {
        const fr = b.slice(idx + 6);
        const name = (fr.match(/^(\S+)/) || [])[1];
        const verdict = (fr.match(/verdict=(\S+)/) || [])[1];
        const status = (fr.match(/status=(\S+)/) || [])[1];
        const turns = (fr.match(/turns=(\S+)/) || [])[1];
        if (name) {
          const badge = verdict || (status && status !== "done" ? status : "");
          if (badge && turns) return `Subagent ${name} finished (${badge} · ${turns} turns)`;
          if (badge) return `Subagent ${name} finished (${badge})`;
          if (turns) return `Subagent ${name} finished (${turns} turns)`;
          return `Subagent ${name} finished`;
        }
      }
      if (b.includes("interrupted")) return "Wait interrupted by message";
      if (b.includes("timeout")) return "Wait timed out";
      return "Waited for subagent";
    }
    if (b.startsWith("web ")) return "Web search";
    if (b.startsWith("fetch ")) return "Fetch page";
    if (b.startsWith("skill ")) {
      const sk = extractTokenAfter(b, "skill ");
      return sk ? `Load skill ${sk}` : "Load skill";
    }
    if (b.startsWith("digest ")) {
      const p = extractTokenAfter(b, "digest ");
      return p ? `Digest ${p}` : "Digest file";
    }
    if (b.startsWith("mv ")) return "Move file";
    if (b.startsWith("rm ")) return "Remove file";
    const firstWord = b.split(/[\s:\n]/)[0];
    if (firstWord && /^[A-Za-z_][\w-]{1,20}$/.test(firstWord)) {
      return `${firstWord.charAt(0).toUpperCase()}${firstWord.slice(1)}`;
    }
    return "Tool action";
  }

  // Exact port of tui/chat.c derive_activity_label()
  function deriveActivityLabel(evs) {
    let nAll = 0, nReads = 0, nWrites = 0, nBash = 0, nLook = 0, nSub = 0, nWait = 0, nErr = 0;
    let onlyEv = null, waitEv = null;
    for (const e of evs) {
      if (e.kind !== "out" && e.kind !== "err") continue;
      onlyEv = e;
      nAll++;
      if (e.kind === "err") nErr++;
      const b = e.body || "";
      if (b.startsWith("read ")) nReads++;
      else if (/^(write|edit|patch|mv|rm) /.test(b)) nWrites++;
      else if (/^(bash|bg) /.test(b)) nBash++;
      else if (b.startsWith("look ")) nLook++;
      else if (/^(sub |submsg |subfree:)/.test(b)) nSub++;
      else if (/^(wait:|wait |§from )/.test(b)) { nWait++; waitEv = e; }
    }
    const hasError = nErr > 0;
    if (nAll === 1 && onlyEv) return { label: deriveSingleLabel(onlyEv), hasError };
    if (nWait === 1 && waitEv && nErr === 0 && nAll === nSub + nWait) {
      return { label: deriveSingleLabel(waitEv), hasError };
    }
    if (nAll > 0 && nErr === nAll) return { label: "Tool errors", hasError: true };
    if (nReads === nAll) return { label: `Read ${nReads} files`, hasError };
    if (nWrites === nAll) return { label: `Edited ${nWrites} files`, hasError };
    if (nBash === nAll) return { label: `Ran ${nBash} commands`, hasError };
    if (nLook === nAll) return { label: "Inspected images", hasError };
    const parts = [];
    if (nWait) parts.push("wait");
    if (nSub) parts.push("subagent");
    if (nReads) parts.push("read");
    if (nWrites) parts.push("edit");
    if (nBash) parts.push("shell");
    if (nLook) parts.push("inspect");
    const label = parts.length
      ? parts.join(" & ").replace(/^./, (c) => c.toUpperCase())
      : "Tool actions";
    return { label, hasError };
  }

  // Exact port of src/session.c activity_summary(..., true)
  function activitySummary(evs) {
    let edits = 0, tools = 0, errors = 0;
    for (const e of evs) {
      const isOut = e.kind === "out";
      const isErr = e.kind === "err";
      if (!isOut && !isErr) continue;
      if (isErr) errors++;
      const b = e.body || "";
      if (/^(edit|write|patch|mv|rm) /.test(b)) edits++;
      else if (isOut) tools++;
    }
    const out = [];
    if (edits) out.push(`${edits} edit${edits === 1 ? "" : "s"}`);
    if (tools) out.push(`${tools} tool${tools === 1 ? "" : "s"}`);
    if (errors) out.push(`${errors} error${errors === 1 ? "" : "s"}`);
    return out.join(", ");
  }

  // Port of tui/chat.c chat_project(): groups raw session events into messages + terminal status blocks.
  function projectChat(events) {
    const entries = [];
    let group = null;

    for (let first = 0; first < events.length; ) {
      const head = events[first];
      let end = first;
      while (end < events.length && events[end].turn === head.turn) {
        const e = events[end];
        if (
          e.kind === "say" ||
          e.kind === "user" ||
          e.kind === "partial" ||
          e.kind === "compact" ||
          e.kind === "thoughts" ||
          e.kind === "reasoning"
        ) {
          entries.push({ type: "message", event: e });
          group = null;
        }
        end++;
      }

      let timedTurn = 0;
      for (let i = first; i < end; i++) {
        const e = events[i];
        const isStatus = e.kind === "status";
        if (e.kind === "ask") {
          entries.push({ type: "message", event: e });
          group = null;
          continue;
        }
        if (!isStatus && e.kind !== "out" && e.kind !== "err") continue;

        const protoErr = e.kind === "err" && isProtocolErrorBody(e.body);
        if (!group || protoErr || (isStatus && group.status !== e.body)) {
          group = {
            type: "status",
            key: `sb-${e.turn}-${e.id}`,
            status: isStatus ? e.body : "",
            explicitStatus: isStatus,
            events: [],
            turns: [],
            elapsedMs: 0,
            hasError: false,
          };
          entries.push(group);
        }
        group.events.push(e);
        if (!isStatus && !group.turns.includes(e.turn)) {
          group.turns.push(e.turn);
        }
        if (isStatus || timedTurn !== e.turn) {
          group.elapsedMs += e.elapsed_ms || 0;
          timedTurn = e.turn;
        }
        if (protoErr) group = null;
      }
      first = end;
    }

    for (const entry of entries) {
      if (entry.type !== "status") continue;
      const derived = deriveActivityLabel(entry.events);
      if (!entry.explicitStatus) {
        entry.label = derived.label;
        entry.hasError = derived.hasError;
      } else {
        entry.label = entry.status;
        entry.hasError = entry.events.some((ev) => ev.kind === "err");
      }
      entry.counts = activitySummary(entry.events);
    }
    return entries;
  }

  function renderDiffLines(text) {
    return String(text || "")
      .split("\n")
      .map((ln) => {
        const cls =
          ln.startsWith("+") && !ln.startsWith("+++")
            ? "diff-add"
            : ln.startsWith("-") && !ln.startsWith("---")
            ? "diff-del"
            : ln.startsWith("@@") || ln.startsWith("diff ")
            ? "diff-hunk"
            : "";
        return `<div class="diff-line ${cls}">${esc(ln)}</div>`;
      })
      .join("");
  }

  function renderEditBody(body) {
    // Parse &search / &replace pairs into a clean diff preview.
    const lines = String(body || "").split("\n");
    let mode = "";
    const out = [];
    for (const ln of lines) {
      if (ln.trim() === "&search") {
        mode = "del";
        continue;
      }
      if (ln.trim() === "&replace") {
        mode = "add";
        continue;
      }
      if (mode === "del") out.push(`<div class="diff-line diff-del">- ${esc(ln)}</div>`);
      else if (mode === "add") out.push(`<div class="diff-line diff-add">+ ${esc(ln)}</div>`);
      else out.push(`<div class="diff-line">${esc(ln)}</div>`);
    }
    return `<div class="act-diff">${out.join("")}</div>`;
  }

  function renderActivityDetails(sid, turns, fallbackEvents) {
    const missing = turns.filter((t) => !state.activityCache.has(`${sid}:${t}`));
    if (missing.length) {
      const loading = missing.some((t) => state.activityLoading.has(`${sid}:${t}`));
      if (loading) {
        return `<div class="sb-loading"><span class="spinner" aria-hidden="true"></span><span>Loading command details…</span></div>`;
      }
      // Show compact fallback rows until loaded
      return fallbackEvents
        .filter((e) => e.kind === "out" || e.kind === "err")
        .map((e) => {
          const head = (e.body || "").split("\n")[0];
          return `<div class="act-cmd"><div class="act-cmd-head"><span class="step-dot ${e.kind === "err" ? "err" : "ok"}"></span><span class="act-cmd-arg">${esc(head)}</span></div></div>`;
        })
        .join("");
    }

    const html = [];
    for (const turn of turns) {
      const evs = state.activityCache.get(`${sid}:${turn}`) || [];
      for (let i = 0; i < evs.length; i++) {
        const ev = evs[i];
        if (ev.kind === "command") {
          const nl = ev.body.indexOf("\n");
          const head = nl >= 0 ? ev.body.slice(0, nl) : ev.body;
          const cmdBody = nl >= 0 ? ev.body.slice(nl + 1) : "";
          const sp = head.indexOf(" ");
          const cmdName = sp >= 0 ? head.slice(0, sp) : head;
          const cmdArg = sp >= 0 ? head.slice(sp + 1).trim() : "";

          // Pair following out/err result if present
          let resEv = null;
          if (i + 1 < evs.length && (evs[i + 1].kind === "out" || evs[i + 1].kind === "err")) {
            resEv = evs[++i];
          }
          let diffEv = null;
          if (i + 1 < evs.length && evs[i + 1].kind === "diff") {
            diffEv = evs[++i];
          }

          const isErr = resEv && resEv.kind === "err";
          const resBody = resEv ? resEv.body || "" : "";
          const rnl = resBody.indexOf("\n");
          const resHead = rnl >= 0 ? resBody.slice(0, rnl) : resBody;
          const resRest = rnl >= 0 ? resBody.slice(rnl + 1) : "";
          const cmdKey = `cmd-${sid}-${turn}-${i}`;

          // Build subtle right-side result pill
          let badge = "";
          if (isErr) {
            badge = `<span class="step-meta err">error</span>`;
          } else if (cmdName === "&bash" || cmdName === "&bg") {
            const em = resHead.match(/exit\s+(-?\d+)(?:\s+\(([^)]+)\))?/);
            if (em) {
              const bad = em[1] !== "0";
              badge = `<span class="step-meta ${bad ? "err" : ""}">exit ${esc(em[1])}${em[2] ? ` · ${esc(em[2])}` : ""}</span>`;
            }
          } else if (resRest) {
            const lc = countLines(resRest);
            badge = `<span class="step-meta">${lc} line${lc === 1 ? "" : "s"}</span>`;
          } else if (cmdBody) {
            const lc = countLines(cmdBody);
            badge = `<span class="step-meta">${lc} line${lc === 1 ? "" : "s"}</span>`;
          }

          // Assemble inner body (command input + output)
          let inner = "";
          if (cmdName === "&edit" && cmdBody) {
            inner += renderEditBody(cmdBody);
          } else if (cmdName === "&patch" && cmdBody) {
            inner += `<div class="act-diff">${renderDiffLines(cmdBody)}</div>`;
          } else if (cmdName === "&bash" || cmdName === "&bg") {
            if (cmdBody) {
              inner += `<pre class="act-code cmd-in">${esc(cmdBody)}</pre>`;
            }
            if (resRest) {
              const trimmed = resRest.length > 16000 ? resRest.slice(0, 16000) + "\n… (truncated)" : resRest;
              inner += `<pre class="act-code${isErr ? " is-err" : ""}">${esc(trimmed)}</pre>`;
            } else if (isErr && resHead) {
              inner += `<pre class="act-code is-err">${esc(resHead)}</pre>`;
            }
          } else if (cmdName === "&write" || cmdName === "&append") {
            if (cmdBody) {
              const lc = countLines(cmdBody);
              const trimmed = cmdBody.length > 20000 ? cmdBody.slice(0, 20000) + "\n… (truncated)" : cmdBody;
              if (lc > 10) {
                const openCode = state.openKeys.has(`${cmdKey}-code`);
                inner += `<details class="act-fold" data-key="${cmdKey}-code"${openCode ? " open" : ""}><summary><span>${esc(resHead || "File content")}</span><span class="muted-text">${lc} lines</span></summary><pre class="act-code">${esc(trimmed)}</pre></details>`;
              } else {
                inner += `<pre class="act-code">${esc(trimmed)}</pre>`;
              }
            }
            if (isErr && resBody) inner += `<pre class="act-code is-err">${esc(resBody)}</pre>`;
          } else if (cmdName === "&read") {
            if (resRest) {
              const lc = countLines(resRest);
              const trimmed = resRest.length > 20000 ? resRest.slice(0, 20000) + "\n… (truncated)" : resRest;
              const isDiff = /\.diff lines=|\.patch lines=/.test(resHead);
              const bodyHtml = isDiff
                ? `<div class="act-diff">${renderDiffLines(trimmed)}</div>`
                : `<pre class="act-code">${esc(trimmed)}</pre>`;
              if (lc > 10) {
                const openCode = state.openKeys.has(`${cmdKey}-out`);
                inner += `<details class="act-fold" data-key="${cmdKey}-out"${openCode ? " open" : ""}><summary><span>${esc(resHead)}</span><span class="muted-text">${lc} lines</span></summary>${bodyHtml}</details>`;
              } else {
                inner += bodyHtml;
              }
            } else if (resHead) {
              inner += `<div class="act-note${isErr ? " is-err" : ""}">${esc(resHead)}</div>`;
            }
          } else {
            if (cmdBody) {
              inner += `<pre class="act-code cmd-in">${esc(cmdBody.slice(0, 8000))}</pre>`;
            }
            if (resBody) {
              const lc = countLines(resBody);
              const trimmed = resBody.length > 16000 ? resBody.slice(0, 16000) + "\n… (truncated)" : resBody;
              if (lc > 10) {
                const openCode = state.openKeys.has(`${cmdKey}-out`);
                inner += `<details class="act-fold" data-key="${cmdKey}-out"${openCode ? " open" : ""}><summary><span>${esc(resHead)}</span><span class="muted-text">${lc} lines</span></summary><pre class="act-code${isErr ? " is-err" : ""}">${esc(trimmed)}</pre></details>`;
              } else {
                inner += `<pre class="act-code${isErr ? " is-err" : ""}">${esc(trimmed)}</pre>`;
              }
            }
          }
          if (diffEv && diffEv.body) {
            inner += `<div class="act-diff">${renderDiffLines(diffEv.body)}</div>`;
          }

          html.push(`
            <div class="act-cmd">
              <div class="act-cmd-head">
                <span class="step-dot ${isErr ? "err" : "ok"}"></span>
                <span class="act-cmd-verb">${esc(cmdName)}</span>
                ${cmdArg ? `<span class="act-cmd-arg" title="${esc(cmdArg)}">${esc(cmdArg)}</span>` : ""}
                ${badge}
              </div>
              ${inner ? `<div class="act-cmd-body">${inner}</div>` : ""}
            </div>`);
        } else if (ev.kind === "diff") {
          html.push(`<div class="act-cmd"><div class="act-diff">${renderDiffLines(ev.body)}</div></div>`);
        } else if (ev.kind === "aborted") {
          html.push(`<div class="act-cmd"><div class="act-cmd-head"><span class="step-dot skip"></span><span class="act-cmd-verb">skipped</span><span class="act-cmd-arg">${esc(ev.body)}</span></div></div>`);
        } else {
          const isErr = ev.kind === "err";
          const body = ev.body || "";
          const nl = body.indexOf("\n");
          const head = nl >= 0 ? body.slice(0, nl) : body;
          const rest = nl >= 0 ? body.slice(nl + 1) : "";
          html.push(`
            <div class="act-cmd">
              <div class="act-cmd-head">
                <span class="step-dot ${isErr ? "err" : "ok"}"></span>
                <span class="act-cmd-arg">${esc(head)}</span>
              </div>
              ${rest ? `<div class="act-cmd-body"><pre class="act-code${isErr ? " is-err" : ""}">${esc(rest.slice(0, 12000))}</pre></div>` : ""}
            </div>`);
        }
      }
    }
    return html.length ? html.join("") : `<div class="act-note">No detailed command log for this block.</div>`;
  }

  async function ensureTurnsLoaded(sid, turns, blockEl) {
    const missing = turns.filter(
      (t) => !state.activityCache.has(`${sid}:${t}`) && !state.activityLoading.has(`${sid}:${t}`)
    );
    if (!missing.length) return;
    missing.forEach((t) => state.activityLoading.add(`${sid}:${t}`));
    const bodyEl = blockEl && blockEl.querySelector(".sb-body");
    if (bodyEl) {
      bodyEl.innerHTML = `<div class="sb-loading"><span class="spinner" aria-hidden="true"></span><span>Loading command details…</span></div>`;
    }
    try {
      const res = await api(`/api/sessions/${sid}/activity?turns=${missing.join(",")}`);
      for (const t of res.turns || []) {
        state.activityCache.set(`${sid}:${t.turn}`, t.events || []);
      }
      // Mark any missing turn IDs empty so we don't re-fetch endlessly
      for (const mt of missing) {
        if (!state.activityCache.has(`${sid}:${mt}`)) {
          state.activityCache.set(`${sid}:${mt}`, []);
        }
      }
    } catch (e) {
      if (bodyEl) bodyEl.innerHTML = `<div class="act-note is-err">${esc(e.message)}</div>`;
      return;
    } finally {
      missing.forEach((t) => state.activityLoading.delete(`${sid}:${t}`));
    }
    if (bodyEl && state.activeSession && state.activeSession.id === sid) {
      bodyEl.innerHTML = renderActivityDetails(sid, turns, []);
    }
  }

  function renderThoughtRow(ev) {
    const key = `th-${ev.id}`;
    const open = state.openKeys.has(key);
    const text = (ev.body || "").trim();
    const preview = lastNonEmptyLine(text);
    const heading = ev.kind === "thoughts" ? "Thoughts" : "Thought";
    return `
      <details class="think" data-key="${key}"${open ? " open" : ""}>
        <summary class="think-head">
          <span class="think-icon" aria-hidden="true">◇</span>
          <span class="think-title">${heading}</span>
          <span class="think-meta">${fmtChars(text.length)} chars</span>
          <span class="think-preview">${esc(preview)}</span>
          <span class="chev" aria-hidden="true"></span>
        </summary>
        <div class="think-body-wrap">
          <div class="think-body">${esc(text)}</div>
          <button type="button" class="tiny-copy-btn" data-copy-think title="Copy reasoning">Copy</button>
        </div>
      </details>`;
  }

  function renderStatusBlock(sid, entry) {
    const open = state.openKeys.has(entry.key);
    const dots =
      entry.explicitStatus && !/(\.\.\.|…)$/.test(entry.label) ? "..." : "";
    const dur = fmtDuration(entry.elapsedMs);
    const metaParts = [];
    if (entry.counts) metaParts.push(entry.counts);
    if (dur) metaParts.push(dur);
    const metaHtml = metaParts.length
      ? `<span class="sb-meta${entry.hasError ? " err" : ""}">${esc(metaParts.join(" · "))}</span>`
      : "";
    const hasTurns = entry.turns.length > 0;
    if (!hasTurns) {
      return `
        <div class="status-block static">
          <div class="sb-head">
            <span class="sb-dot">·</span>
            <span class="sb-label">${esc(entry.label + dots)}</span>
            ${metaHtml}
          </div>
        </div>`;
    }
    const bodyHtml = open ? renderActivityDetails(sid, entry.turns, entry.events) : "";
    return `
      <details class="status-block${entry.hasError ? " has-err" : ""}" data-key="${entry.key}" data-turns="${entry.turns.join(",")}"${open ? " open" : ""}>
        <summary class="sb-head">
          <span class="sb-chev" aria-hidden="true"></span>
          <span class="sb-label">${esc(entry.label + dots)}</span>
          ${metaHtml}
        </summary>
        <div class="sb-body">${bodyHtml}</div>
      </details>`;
  }

  function renderChat() {
    const sess = state.activeSession;
    const sid = sess ? sess.id : 0;
    const events = (sess && sess.events) || [];
    const hero = $("welcome-hero");
    const box = $("chat-messages");

    const hasContent =
      events.length > 0 || state.streamSay || state.streamReasoning || state.liveTools.length > 0;
    hero.hidden = hasContent;

    const entries = projectChat(events);
    let html = "";
    let railItems = [];
    const flushRail = () => {
      if (railItems.length) {
        html += `<div class="work-rail">${railItems.join("")}</div>`;
        railItems = [];
      }
    };

    for (const entry of entries) {
      if (entry.type === "status") {
        railItems.push(renderStatusBlock(sid, entry));
        continue;
      }
      const e = entry.event;
      if (e.kind === "reasoning" || e.kind === "thoughts") {
        if (e.body && e.body.trim()) {
          railItems.push(renderThoughtRow(e));
        }
        continue;
      }
      if (e.kind === "partial") {
        const body = e.body || "";
        const sp = body.indexOf(" ");
        const txt = sp >= 0 ? body.slice(sp + 1) : body;
        railItems.push(
          `<div class="status-block static"><div class="sb-head"><span class="sb-dot">◌</span><span class="sb-label">${esc(txt)} <span class="muted-text">(incomplete)</span></span></div></div>`
        );
        continue;
      }
      if (e.kind === "ask") {
        const nl = (e.body || "").indexOf("\n");
        const q = (nl >= 0 ? e.body.slice(0, nl) : e.body || "").replace(/ \[multi\]$/, "");
        railItems.push(
          `<div class="ask-line"><span class="ask-q">? ${esc(q)}</span>${e.answer ? `<span class="ask-a">↳ ${esc(e.answer)}</span>` : ""}</div>`
        );
        continue;
      }

      flushRail();
      if (e.kind === "user") {
        html += `
          <article class="msg-user" data-raw="${esc(e.body)}">
            <div class="msg-body">${renderMarkdown(e.body)}</div>
            <div class="msg-hover-bar">
              <span class="msg-turn-tag">#${e.turn}</span>
              <button type="button" class="tiny-copy-btn" data-copy-msg title="Copy message">Copy</button>
            </div>
          </article>`;
      } else if (e.kind === "compact") {
        const nl = (e.body || "").indexOf("\n");
        const first = nl >= 0 ? e.body.slice(0, nl) : e.body || "Context compacted";
        const rest = nl >= 0 ? e.body.slice(nl + 1).trim() : "";
        html += `<div class="divider-line"><span>${esc(first)}</span></div>`;
        if (rest) {
          const ck = `cp-${e.id}`;
          html += `
            <details class="think" data-key="${ck}"${state.openKeys.has(ck) ? " open" : ""}>
              <summary class="think-head">
                <span class="think-icon" aria-hidden="true">⟳</span>
                <span class="think-title">Handover summary</span>
                <span class="think-preview">${esc(lastNonEmptyLine(rest))}</span>
                <span class="chev" aria-hidden="true"></span>
              </summary>
              <div class="think-body-wrap"><div class="think-body">${esc(rest)}</div></div>
            </details>`;
        }
      } else if (e.kind === "say") {
        if (e.body && e.body.trim()) {
          const cycle = e.cycle_ms ? `Cycle · ${fmtDuration(e.cycle_ms)}` : e.elapsed_ms ? fmtDuration(e.elapsed_ms) : "";
          html += `
            <article class="msg-agent" data-raw="${esc(e.body)}">
              <span class="agent-dot" aria-hidden="true">●</span>
              <div class="msg-agent-inner">
                <div class="msg-body">${renderMarkdown(e.body)}</div>
                <div class="msg-foot-row">
                  ${cycle ? `<span class="msg-foot">${esc(cycle)}</span>` : `<span></span>`}
                  <button type="button" class="tiny-copy-btn" data-copy-msg title="Copy reply">Copy</button>
                </div>
              </div>
            </article>`;
        }
      }
    }
    flushRail();

    box.innerHTML = html;

    // Trigger lazy detail load for any status block that was kept open across re-render
    box.querySelectorAll("details.status-block[open]").forEach((d) => {
      const turns = (d.dataset.turns || "").split(",").map(Number).filter(Boolean);
      if (turns.length && sid) ensureTurnsLoaded(sid, turns, d);
    });

    renderLiveRegion();
    renderAskBanner();
  }

  function liveToolRowHtml(t, idx) {
    const key = `live-${idx}`;
    const open = state.openKeys.has(key);
    const out = t.output ? String(t.output).replace(/^[^\n]*\n?/, "") : "";
    const lines = countLines(out);
    const st = !t.kind ? "run" : t.kind === "err" ? "err" : "ok";
    const meta =
      st === "run"
        ? `<span class="step-meta running">running</span>`
        : st === "err"
        ? `<span class="step-meta err">error</span>`
        : lines
        ? `<span class="step-meta">${lines} line${lines === 1 ? "" : "s"}</span>`
        : "";
    const head = `<span class="step-dot ${st}"></span><span class="act-cmd-verb">&amp;${esc(t.name)}</span>${t.argument ? `<span class="act-cmd-arg" title="${esc(t.argument)}">${esc(t.argument)}</span>` : ""}${meta}`;
    if (!out) {
      return `<div class="act-cmd live"><div class="act-cmd-head">${head}</div></div>`;
    }
    return `
      <details class="act-cmd live" data-key="${key}"${open ? " open" : ""}>
        <summary class="act-cmd-head">${head}<span class="chev" aria-hidden="true"></span></summary>
        <div class="act-cmd-body"><pre class="act-code${st === "err" ? " is-err" : ""}">${esc(out.slice(0, 12000))}</pre></div>
      </details>`;
  }

  function liveSignature() {
    const statusTxt = (state.status && state.status.live_status) || "";
    return `${statusTxt}|${state.liveTools.map((t) => `${t.name}|${t.argument}|${t.kind}|${(t.output || "").length}`).join(";")}`;
  }

  function renderLiveRegion() {
    const el = $("live-region");
    const busy = !!(state.status && state.status.busy);
    if (!busy && !state.streamSay && !state.streamReasoning && !state.liveTools.length) {
      el.hidden = true;
      el.innerHTML = "";
      el.dataset.sig = "";
      return;
    }
    el.hidden = false;

    // Fast path: only live reasoning grew -> update text in place so ticker scrolls smoothly!
    const sig = `${state.streamReasoning ? 1 : 0}|${state.liveThinkOpen ? 1 : 0}|${liveSignature()}|${state.streamSay.length}`;
    const win = el.querySelector(".think-window");
    if (el.dataset.sig === sig && win) {
      win.textContent = state.streamReasoning;
      const meta = el.querySelector(".think-live .think-meta");
      if (meta) meta.textContent = `${fmtChars(state.streamReasoning.length)} chars`;
      if (!state.liveThinkOpen) {
        win.scrollTop = win.scrollHeight;
      }
      scrollChatBottom();
      return;
    }
    el.dataset.sig = sig;

    let rail = "";
    if (state.streamReasoning) {
      rail += `
        <div class="think think-live${state.liveThinkOpen ? " open" : ""}">
          <button type="button" class="think-head" data-live-think>
            <span class="think-icon spin" aria-hidden="true">✻</span>
            <span class="think-title shimmer">Thinking</span>
            <span class="think-meta">${fmtChars(state.streamReasoning.length)} chars</span>
            <span class="think-mode-hint">${state.liveThinkOpen ? "fold" : "expand"}</span>
            <span class="chev" aria-hidden="true"></span>
          </button>
          <div class="think-window">${esc(state.streamReasoning)}</div>
        </div>`;
    }
    if (state.liveTools.length) {
      rail += `<div class="live-tools">${state.liveTools.map(liveToolRowHtml).join("")}</div>`;
    }
    if (busy && !state.streamReasoning && !state.liveTools.length) {
      const lbl = (state.status && state.status.live_status) || "Working";
      const dots = /(\.\.\.|…)$/.test(lbl) ? "" : "...";
      rail += `
        <div class="status-block live">
          <div class="sb-head">
            <span class="spinner accent" aria-hidden="true"></span>
            <span class="sb-label shimmer">${esc(lbl + dots)}</span>
          </div>
        </div>`;
    }

    let html = "";
    if (rail) html += `<div class="work-rail live">${rail}</div>`;
    if (state.streamSay) {
      html += `
        <article class="msg-agent streaming">
          <span class="agent-dot live" aria-hidden="true">●</span>
          <div class="msg-agent-inner"><div class="msg-body">${renderMarkdown(state.streamSay)}</div></div>
        </article>`;
    }

    el.innerHTML = html;
    const w = el.querySelector(".think-window");
    if (w && !state.liveThinkOpen) w.scrollTop = w.scrollHeight;
    scrollChatBottom();
  }

  function renderAskBanner() {
    const banner = $("ask-banner");
    const ask = (state.activeSession && state.activeSession.pending_ask) || (state.status && state.status.pending_ask);
    if (!ask || !ask.question) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    const opts = (ask.body || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    banner.innerHTML = `
      <div><strong>Agent Question:</strong> ${esc(ask.question)}</div>
      <div class="ask-options">
        ${opts
          .map((line) => {
            const [lbl, desc] = line.split("|").map((x) => x.trim());
            return `<button type="button" class="ask-opt-btn" data-ans="${esc(lbl)}"><strong>${esc(lbl)}</strong>${desc ? ` <span class="muted-text">— ${esc(desc)}</span>` : ""}</button>`;
          })
          .join("")}
      </div>`;
    banner.querySelectorAll(".ask-opt-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/sessions/${state.activeSession.id}/ask`, {
            method: "POST",
            body: { answer: b.dataset.ans },
          });
          banner.hidden = true;
          updateBusyUI(true, "Resuming after answer...");
        } catch (e) {
          toast(e.message, "err");
        }
      });
    });
  }

  function scrollChatBottom(force = false) {
    const sc = $("chat-scroll");
    if (force) state.stick = true;
    if (!state.stick) return;
    sc.scrollTop = sc.scrollHeight;
  }

  function initChatInteractions() {
    const sc = $("chat-scroll");
    const jump = $("btn-jump-bottom");
    sc.addEventListener("scroll", () => {
      const gap = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
      state.stick = gap < 80;
      jump.hidden = state.stick;
    });
    jump.addEventListener("click", () => {
      scrollChatBottom(true);
      jump.hidden = true;
    });

    // Remember which blocks the user expanded, and lazy-load full turn commands on status-block open.
    sc.addEventListener(
      "toggle",
      (ev) => {
        const d = ev.target;
        if (!(d instanceof HTMLDetailsElement) || !d.dataset.key) return;
        if (d.open) {
          state.openKeys.add(d.dataset.key);
          if (d.classList.contains("status-block") && d.dataset.turns && state.activeSession) {
            const turns = d.dataset.turns.split(",").map(Number).filter(Boolean);
            if (turns.length) ensureTurnsLoaded(state.activeSession.id, turns, d);
          }
        } else {
          state.openKeys.delete(d.dataset.key);
        }
      },
      true
    );

    sc.addEventListener("click", (ev) => {
      const copyCode = ev.target.closest(".copy-code-btn");
      if (copyCode) {
        const code = copyCode.closest(".code-block-wrap").querySelector("code");
        navigator.clipboard.writeText(code ? code.textContent : "");
        copyCode.textContent = "Copied";
        setTimeout(() => (copyCode.textContent = "Copy"), 1400);
        return;
      }
      const copyMsg = ev.target.closest("[data-copy-msg]");
      if (copyMsg) {
        const card = copyMsg.closest("[data-raw]");
        navigator.clipboard.writeText((card && card.dataset.raw) || "");
        copyMsg.textContent = "Copied";
        setTimeout(() => (copyMsg.textContent = "Copy"), 1400);
        return;
      }
      const copyThink = ev.target.closest("[data-copy-think]");
      if (copyThink) {
        const body = copyThink.closest(".think-body-wrap").querySelector(".think-body");
        navigator.clipboard.writeText(body ? body.textContent : "");
        copyThink.textContent = "Copied";
        setTimeout(() => (copyThink.textContent = "Copy"), 1400);
        return;
      }
      if (ev.target.closest("[data-live-think]")) {
        state.liveThinkOpen = !state.liveThinkOpen;
        $("live-region").dataset.sig = "";
        renderLiveRegion();
      }
    });
  }

  function tickBusyTimer() {
    const el = $("status-elapsed");
    if (!state.busySince) {
      el.textContent = "";
      return;
    }
    const s = Math.floor((Date.now() - state.busySince) / 1000);
    el.textContent = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  }

  // ---------- Inspector ----------

  function renderInspector() {
    const sess = state.activeSession;
    // Todo
    const todoRaw = (sess && sess.todo) || "";
    const todoEl = $("insp-todo");
    const todoLines = todoRaw.split("\n").map((l) => l.trim()).filter(Boolean);
    const todoCnt = $("tab-cnt-todo");
    if (!todoLines.length) {
      if (todoCnt) todoCnt.textContent = "";
      todoEl.innerHTML = `<p class="muted-text">No active checklist yet. Multi-step tasks appear here automatically via <code>&amp;todo</code>.</p>`;
    } else {
      const done = todoLines.filter((l) => l.startsWith("[x]")).length;
      const pct = Math.round((done * 100) / todoLines.length);
      if (todoCnt) todoCnt.textContent = `${done}/${todoLines.length}`;
      todoEl.innerHTML = `
        <div class="section-row"><strong>Progress</strong><span class="muted-text">${done}/${todoLines.length} (${pct}%)</span></div>
        <div class="todo-progress"><div class="todo-progress-fill" style="width:${pct}%"></div></div>
        ${todoLines
          .map((l) => {
            const isDone = l.startsWith("[x]");
            const isAct = l.startsWith("[~]");
            const mark = isDone ? "✓" : isAct ? "▶" : "○";
            const txt = l.replace(/^\[[ x~]\]\s*/, "");
            return `<div class="todo-row ${isDone ? "done" : isAct ? "active" : ""}"><span class="todo-mark">${mark}</span><span>${esc(txt)}</span></div>`;
          })
          .join("")}`;
    }

    // Plan
    const planRaw = (sess && sess.plan) || "";
    $("insp-plan").innerHTML = planRaw
      ? `<div class="msg-body">${renderMarkdown(planRaw)}</div>`
      : `<p class="muted-text">No active plan yet. Non-trivial tasks record their technical blueprint here via <code>&amp;plan</code>.</p>`;

    // Subagents
    const subs = (sess && sess.subagents) || [];
    const agCnt = $("tab-cnt-agents");
    if (agCnt) agCnt.textContent = subs.length ? String(subs.length) : "";
    $("insp-agents").innerHTML = !subs.length
      ? `<p class="muted-text">No subagents spawned in this session.</p>`
      : subs
          .map(
            (s) => `
        <div class="stat-tile" style="margin-bottom:8px">
          <div class="section-row"><strong>${esc(s.name)}</strong><span class="tool-badge ${s.state === "working" ? "" : "ok"}">${esc(s.role)} &middot; ${esc(s.state)}</span></div>
          <div class="muted-text" style="margin-top:4px">${esc(s.model)} &middot; ${s.turns} turns &middot; ${s.total_tokens} tok</div>
          ${s.live_status ? `<div style="font-size:11.5px;margin-top:4px">${esc(s.live_status)}</div>` : ""}
        </div>`
          )
          .join("");

    // Stats
    const st = (sess && sess.stats) || (state.status && state.status.stats) || {};
    const totalTok = (st.total_prompt_tokens || 0) + (st.total_completion_tokens || 0);
    $("composer-tokens").textContent = `${totalTok.toLocaleString()} tokens`;
    $("topbar-cache-text").textContent = `${st.cache_hit_pct || 0}% cache`;
    $("insp-stats").innerHTML = `
      <div class="stat-grid">
        <div class="stat-tile"><div class="stat-label">KV Cache Hit</div><div class="stat-val">${st.cache_hit_pct || 0}%</div></div>
        <div class="stat-tile"><div class="stat-label">Epoch / Steps</div><div class="stat-val">${st.epoch || 1} / ${st.steps || 0}</div></div>
        <div class="stat-tile"><div class="stat-label">Prompt Tokens</div><div class="stat-val">${(st.total_prompt_tokens || 0).toLocaleString()}</div></div>
        <div class="stat-tile"><div class="stat-label">Cached Tokens</div><div class="stat-val">${(st.total_cached_tokens || 0).toLocaleString()}</div></div>
        <div class="stat-tile"><div class="stat-label">Output Tokens</div><div class="stat-val">${(st.total_completion_tokens || 0).toLocaleString()}</div></div>
        <div class="stat-tile"><div class="stat-label">Reasoning Tok</div><div class="stat-val">${(st.total_reasoning_tokens || 0).toLocaleString()}</div></div>
      </div>`;
  }

  async function refreshDiff() {
    if (!state.activeSession) return;
    try {
      const res = await api(`/api/sessions/${state.activeSession.id}/diff`);
      const el = $("diff-content");
      if (!res.diff && !res.status) {
        el.innerHTML = `<p class="muted-text">Working tree clean (or not a git repository).</p>`;
        return;
      }
      const lines = (res.diff || res.status || "").split("\n");
      el.innerHTML = `<div class="diff-view">${lines
        .map((ln) => {
          const cls = ln.startsWith("+") && !ln.startsWith("+++")
            ? "diff-add"
            : ln.startsWith("-") && !ln.startsWith("---")
            ? "diff-del"
            : ln.startsWith("@@") || ln.startsWith("diff ")
            ? "diff-hunk"
            : "";
          return `<div class="diff-line ${cls}">${esc(ln)}</div>`;
        })
        .join("")}</div>`;
    } catch (e) {
      $("diff-content").innerHTML = `<p class="muted-text">${esc(e.message)}</p>`;
    }
  }

  // ---------- Packs Studio ----------

  async function loadPacks() {
    const res = await api("/api/packs");
    state.packs = res.packs || [];
    state.packsMeta = {
      packs_dir: res.packs_dir || "",
      workspace_packs_dir: res.workspace_packs_dir || "",
    };
    const enabledCount = state.packs.filter((p) => p.enabled).length;
    $("badge-packs").textContent = `${enabledCount}/${state.packs.length}`;
    $("composer-packs-chip").textContent = `Packs: ${enabledCount}/${state.packs.length}`;

    // Hero pills
    $("hero-packs-row").innerHTML = state.packs
      .map((p) => `<span class="pack-pill ${p.builtin ? "" : "custom"} ${p.enabled ? "" : "off"}">${esc(p.name)}</span>`)
      .join("");

    // Packs Studio view
    $("packs-paths").innerHTML = `
      <span class="path-tag">Global packs: ${esc(state.packsMeta.packs_dir)}</span>
      <span class="path-tag">Workspace packs: ${esc(state.packsMeta.workspace_packs_dir)}</span>`;

    const builtins = state.packs.filter((p) => p.builtin);
    const customs = state.packs.filter((p) => !p.builtin);
    $("custom-packs-count").textContent = `${customs.length} custom pack${customs.length === 1 ? "" : "s"}`;

    const renderCard = (pk) => `
      <div class="pack-card ${pk.enabled ? "enabled" : "disabled"}">
        <div class="pack-card-hdr">
          <div class="pack-title-row">
            <span class="pack-name">${esc(pk.name)}</span>
            <span class="pack-kind ${pk.builtin ? "" : "custom"}">${pk.builtin ? "built-in" : "custom"}</span>
          </div>
          <label class="switch" title="Toggle ${esc(pk.name)} pack">
            <input type="checkbox" class="pack-toggle" data-pack="${esc(pk.name)}" ${pk.enabled ? "checked" : ""}>
            <span class="slider"></span>
          </label>
        </div>
        <p class="pack-desc">${esc(pk.description || "No description")}</p>
        <div class="cmd-chips">
          ${(pk.commands || [])
            .map(
              (c) => `<button type="button" class="cmd-chip ${c.enabled ? "" : "off"}" data-pack="${esc(pk.name)}" data-cmd="${esc(c.name)}" title="${esc(c.signature)} — ${esc(c.description)}${c.custom ? ` [${c.handler}]` : ""}">&amp;${esc(c.name)}${c.custom ? `·${esc(c.handler)}` : ""}</button>`
            )
            .join("")}
        </div>
        ${
          !pk.builtin
            ? `<div class="pack-card-foot">
                <span class="muted-text" style="font-size:11px;font-family:var(--font-mono);overflow:hidden;text-overflow:ellipsis">${esc(pk.source_path || "in-memory")}</span>
                <div style="display:flex;gap:6px">
                  <button type="button" class="chip-btn edit-pack-btn" data-pack="${esc(pk.name)}">Edit</button>
                  <button type="button" class="chip-btn del-pack-btn" data-pack="${esc(pk.name)}" style="color:var(--removed)">Delete</button>
                </div>
              </div>`
            : ""
        }
      </div>`;

    $("builtin-packs-grid").innerHTML = builtins.map(renderCard).join("");
    $("custom-packs-grid").innerHTML = customs.length
      ? customs.map(renderCard).join("")
      : `<div class="card"><p class="muted-text" style="margin:0">No custom packs yet. Click <strong>+ New Custom Pack</strong> to add your own <code>&amp;</code> commands backed by local scripts (<code>exec</code>), HTTP webhooks, or external client callbacks.</p></div>`;

    document.querySelectorAll(".pack-toggle").forEach((inp) => {
      inp.addEventListener("change", async () => {
        try {
          await api(`/api/packs/${encodeURIComponent(inp.dataset.pack)}`, {
            method: "PATCH",
            body: { enabled: inp.checked },
          });
          await loadPacks();
          if (!$("prompt-preview-card").hidden) await loadPromptPreview();
          toast(`Pack '${inp.dataset.pack}' ${inp.checked ? "enabled" : "disabled"}`);
        } catch (e) {
          toast(e.message, "err");
          await loadPacks();
        }
      });
    });

    document.querySelectorAll(".cmd-chip").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextEn = btn.classList.contains("off");
        try {
          await api(`/api/packs/${encodeURIComponent(btn.dataset.pack)}`, {
            method: "PATCH",
            body: { command: btn.dataset.cmd, enabled: nextEn },
          });
          await loadPacks();
          if (!$("prompt-preview-card").hidden) await loadPromptPreview();
        } catch (e) {
          toast(e.message, "err");
        }
      });
    });

    document.querySelectorAll(".edit-pack-btn").forEach((b) => {
      b.addEventListener("click", () => openPackModal(state.packs.find((x) => x.name === b.dataset.pack)));
    });
    document.querySelectorAll(".del-pack-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm(`Delete custom pack '${b.dataset.pack}'?`)) return;
        try {
          await api(`/api/packs/${encodeURIComponent(b.dataset.pack)}`, { method: "DELETE" });
          await loadPacks();
          toast(`Deleted pack '${b.dataset.pack}'`);
        } catch (e) {
          toast(e.message, "err");
        }
      });
    });

    renderPlaygroundPacks();
  }

  async function loadPromptPreview() {
    const res = await api("/api/prompt");
    $("prompt-preview-card").hidden = false;
    $("prompt-code").textContent = res.prompt || "";
    $("prompt-meta").textContent = `${(res.chars || 0).toLocaleString()} chars · ~${(res.approx_tokens || 0).toLocaleString()} tokens`;
  }

  function addCmdEditorRow(cmd = {}) {
    const row = document.createElement("div");
    row.className = "cmd-editor-row";
    row.innerHTML = `
      <div class="form-row">
        <label>Command Name (no &amp;)<input class="field-input cmd-name" value="${esc(cmd.name || "")}" placeholder="lookup_ticket" required></label>
        <label>Signature<input class="field-input cmd-sig" value="${esc(cmd.signature || "")}" placeholder="&amp;lookup_ticket <id>"></label>
      </div>
      <label>Description<input class="field-input cmd-desc" value="${esc(cmd.description || "")}" placeholder="Fetch ticket details from backend"></label>
      <div class="form-row">
        <label>Handler Type
          <select class="field-input cmd-handler">
            <option value="exec" ${cmd.handler === "exec" ? "selected" : ""}>exec (shell command)</option>
            <option value="webhook" ${cmd.handler === "webhook" ? "selected" : ""}>webhook (HTTP POST JSON)</option>
            <option value="external" ${!cmd.handler || cmd.handler === "external" ? "selected" : ""}>external (SSE + /api/tool-calls)</option>
          </select>
        </label>
        <label>Target (shell command or URL)<input class="field-input cmd-target" value="${esc(cmd.target || "")}" placeholder="echo $COLO_ARG  OR  http://127.0.0.1:9000/hook"></label>
      </div>
      <div class="section-row">
        <div style="display:flex;gap:14px">
          <label class="check-row"><input type="checkbox" class="cmd-hdr" ${cmd.takes_header !== false ? "checked" : ""}><span>Takes header args</span></label>
          <label class="check-row"><input type="checkbox" class="cmd-body" ${cmd.takes_body ? "checked" : ""}><span>Takes multiline body</span></label>
        </div>
        <button type="button" class="chip-btn rm-cmd-row" style="color:var(--removed)">Remove</button>
      </div>`;
    row.querySelector(".rm-cmd-row").addEventListener("click", () => row.remove());
    $("pk-commands-list").appendChild(row);
  }

  function openPackModal(existing = null) {
    state.editingPackName = existing ? existing.name : null;
    $("pack-modal-title").textContent = existing ? `Edit Pack: ${existing.name}` : "Create Custom Pack";
    $("pk-name").value = existing ? existing.name : "";
    $("pk-name").readOnly = !!existing;
    $("pk-desc").value = existing ? existing.description || "" : "";
    $("pk-instr").value = existing ? existing.instructions || "" : "";
    $("pk-enabled").checked = existing ? !!existing.enabled : true;
    $("pk-scope").value = existing && existing.source_path && existing.source_path.includes(".colosseum") ? "workspace" : "global";
    $("pk-commands-list").innerHTML = "";
    const cmds = (existing && existing.commands) || [];
    if (cmds.length) {
      cmds.forEach(addCmdEditorRow);
    } else {
      addCmdEditorRow({ name: "ping_service", signature: "&ping_service <name>", description: "Check service status", handler: "exec", target: "echo \"Service $COLO_ARG is OK\"", takes_header: true, takes_body: false });
    }
    $("pack-modal").hidden = false;
  }

  // ---------- Providers & Models ----------

  function providerEndpointLabel(p) {
    if (!p) return "";
    if (p.kind === "gladius" && !p.base_url) return "managed local gladius";
    return (p.base_url || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  }

  function resetProviderForm() {
    $("prov-id").value = "";
    $("prov-name").value = "";
    $("prov-kind").value = "openai";
    $("prov-url").value = "";
    $("prov-key").value = "";
    $("prov-model").value = "";
    $("prov-form-title").textContent = "Add Provider";
    $("btn-prov-submit").textContent = "Save & Select Provider";
    $("btn-prov-cancel-edit").hidden = true;
    syncProviderKindPlaceholder();
  }

  function syncProviderKindPlaceholder() {
    const isGladius = $("prov-kind").value === "gladius";
    $("prov-url").placeholder = isGladius
      ? "Optional — blank uses managed local gladius serve"
      : "https://api.openai.com/v1";
  }

  function editProviderInForm(p) {
    if (!p) return;
    $("prov-id").value = p.id || "";
    $("prov-name").value = p.name || "";
    $("prov-kind").value = p.kind || "openai";
    $("prov-url").value = p.base_url || "";
    $("prov-key").value = "";
    $("prov-model").value = p.model || "";
    $("prov-form-title").textContent = `Edit Provider: ${p.name || p.id}`;
    $("btn-prov-submit").textContent = "Update Provider";
    $("btn-prov-cancel-edit").hidden = false;
    syncProviderKindPlaceholder();
    $("prov-name").focus();
  }

  async function selectProviderById(pid) {
    try {
      await api(`/api/providers/${encodeURIComponent(pid)}/select`, { method: "POST" });
      state.models = [];
      state.modelsForProvider = "";
      await Promise.all([refreshStatus(), loadProviders(), loadPacks()]);
      renderProviderPopover();
      const sel = state.providers.find((x) => x.id === pid);
      toast(`Switched provider to ${(sel && sel.name) || pid}`);
    } catch (e) {
      toast(e.message, "err");
    }
  }

  async function selectModelById(modelId) {
    const clean = String(modelId || "").trim();
    if (!clean) return;
    try {
      await api("/api/config", { method: "PATCH", body: { model: clean } });
      await Promise.all([refreshStatus(), loadProviders()]);
      renderProviderPopover();
      toast(`Model set to ${clean}`);
    } catch (e) {
      toast(e.message, "err");
    }
  }

  async function fetchModelsForActive(silent = false) {
    try {
      const res = await api("/api/models");
      const fetched = (res.models || []).map((m) => m.id).filter(Boolean);
      const recent = (res.recent || []).filter(Boolean);
      state.models = [...new Set([...fetched, ...recent])];
      state.recentModels = recent;
      state.modelsForProvider = (state.status && state.status.provider_id) || "";
      const dl = $("models-datalist");
      if (dl) dl.innerHTML = state.models.map((id) => `<option value="${esc(id)}"></option>`).join("");
      renderProviderPopover();
      if (!silent) toast(`Loaded ${state.models.length} model${state.models.length === 1 ? "" : "s"}`);
    } catch (err) {
      if (!silent) toast(err.message, "err");
    }
  }

  function renderProviderPopover() {
    const pop = $("provider-popover");
    if (!pop || pop.hidden) return;

    const pList = $("popover-providers");
    if (!state.providers.length) {
      pList.innerHTML = `<div class="popover-empty">No providers configured yet. Click <strong>Manage &rarr;</strong> to connect one.</div>`;
    } else {
      pList.innerHTML = state.providers
        .map((p) => {
          const ep = providerEndpointLabel(p);
          return `
            <button type="button" class="pop-provider ${p.active ? "active" : ""}" data-pid="${esc(p.id)}">
              <span class="pop-radio" aria-hidden="true">${p.active ? "✓" : ""}</span>
              <span class="pop-prov-body">
                <span class="pop-prov-top">
                  <span class="pop-prov-name">${esc(p.name)}</span>
                  <span class="pack-kind">${esc(p.kind)}</span>
                </span>
                <span class="pop-prov-sub">${esc(p.model || "no model")}${ep ? ` · ${esc(ep)}` : ""}</span>
              </span>
            </button>`;
        })
        .join("");
      pList.querySelectorAll(".pop-provider").forEach((btn) => {
        btn.addEventListener("click", () => selectProviderById(btn.dataset.pid));
      });
    }

    const mBox = $("popover-models");
    const q = ($("popover-model-input").value || "").trim().toLowerCase();
    const curModel = (state.status && state.status.model) || "";
    const curProv = state.providers.find((x) => x.active);
    const pool = [...new Set([curModel, curProv && curProv.model, ...state.models, ...state.recentModels].filter(Boolean))];
    const filtered = pool.filter((id) => !q || id.toLowerCase().includes(q)).slice(0, 40);
    if (!filtered.length) {
      mBox.innerHTML = q
        ? `<button type="button" class="pop-model" data-mid="${esc($("popover-model-input").value.trim())}">Use "${esc($("popover-model-input").value.trim())}"</button>`
        : `<div class="popover-empty">Click <strong>Fetch models</strong> or type a model ID above.</div>`;
    } else {
      mBox.innerHTML = filtered
        .map(
          (id) =>
            `<button type="button" class="pop-model ${id === curModel ? "active" : ""}" data-mid="${esc(id)}"><span class="pop-model-id">${esc(id)}</span>${id === curModel ? `<span class="pop-model-check">✓</span>` : ""}</button>`
        )
        .join("");
    }
    mBox.querySelectorAll(".pop-model").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await selectModelById(btn.dataset.mid);
        closeProviderPopover();
      });
    });
  }

  function closeProviderPopover() {
    const pop = $("provider-popover");
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    $("topbar-model-pill").setAttribute("aria-expanded", "false");
  }

  async function toggleProviderPopover() {
    const pop = $("provider-popover");
    if (!pop) return;
    if (!pop.hidden) {
      closeProviderPopover();
      return;
    }
    if (!state.providers.length) {
      try { await loadProviders(); } catch (_) {}
    }
    $("popover-model-input").value = "";
    pop.hidden = false;
    $("topbar-model-pill").setAttribute("aria-expanded", "true");
    // Position under the model pill, clamped inside main-column
    const pillRect = $("topbar-model-pill").getBoundingClientRect();
    const colRect = document.querySelector(".main-column").getBoundingClientRect();
    const popW = Math.min(340, colRect.width - 16);
    const left = Math.max(8, Math.min(pillRect.left - colRect.left, colRect.width - popW - 8));
    pop.style.left = `${left}px`;
    pop.style.width = `${popW}px`;
    renderProviderPopover();
    const curPid = (state.status && state.status.provider_id) || "";
    if (curPid && state.modelsForProvider !== curPid) {
      fetchModelsForActive(true);
    }
  }

  async function loadProviders() {
    const res = await api("/api/providers");
    state.providers = res.providers || [];
    const list = $("providers-list");
    list.innerHTML = !state.providers.length
      ? `<p class="muted-text">No providers configured yet. Add one below.</p>`
      : state.providers
          .map((p) => {
            const ep = providerEndpointLabel(p);
            const keyTag = p.has_key ? "key set" : p.kind === "gladius" ? "local" : "no key";
            return `
              <div class="provider-item selectable ${p.active ? "active" : ""}" data-id="${esc(p.id)}" role="button" tabindex="0">
                <span class="pop-radio" aria-hidden="true">${p.active ? "✓" : ""}</span>
                <div class="provider-meta">
                  <div class="provider-title">
                    <span>${esc(p.name)}</span>
                    <span class="pack-kind">${esc(p.kind)}</span>
                    <span class="pack-kind">${keyTag}</span>
                    ${p.active ? `<span class="tool-badge ok">active</span>` : ""}
                  </div>
                  <div class="provider-url">${esc(ep || "local")} &middot; ${esc(p.model || "no model")}</div>
                </div>
                <div class="provider-acts">
                  <button type="button" class="chip-btn prov-edit" data-id="${esc(p.id)}">Edit</button>
                  <button type="button" class="chip-btn prov-del" data-id="${esc(p.id)}" style="color:var(--removed)">Delete</button>
                </div>
              </div>`;
          })
          .join("");

    list.querySelectorAll(".provider-item").forEach((card) => {
      const pid = card.dataset.id;
      const activate = () => {
        if (!card.classList.contains("active")) selectProviderById(pid);
      };
      card.addEventListener("click", (ev) => {
        if (ev.target.closest(".provider-acts")) return;
        activate();
      });
      card.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          activate();
        }
      });
    });
    list.querySelectorAll(".prov-edit").forEach((b) => {
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        editProviderInForm(state.providers.find((x) => x.id === b.dataset.id));
      });
    });
    list.querySelectorAll(".prov-del").forEach((b) => {
      b.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (!confirm(`Delete provider '${b.dataset.id}'?`)) return;
        await api(`/api/providers/${encodeURIComponent(b.dataset.id)}`, { method: "DELETE" });
        await Promise.all([refreshStatus(), loadProviders(), loadPacks()]);
        toast("Provider deleted");
      });
    });

    if (state.status) {
      $("slot-main").value = state.status.model || "";
      $("slot-explore").value = state.status.model_explore || "";
      $("slot-work").value = state.status.model_work || "";
      $("slot-review").value = state.status.model_review || "";
      $("slot-title").value = state.status.model_title || "";
      $("cfg-effort").value = state.status.effort || "low";
      $("cfg-show-thoughts").checked = !!state.status.show_thoughts;
      $("cfg-thoughts-proto").checked = !!state.status.thoughts_protocol;
      $("cfg-auto-title").checked = !!state.status.auto_title;
    }
  }

  // ---------- Backend Hub ----------

  function renderBackendView() {
    const base = window.location.origin;
    $("api-base-badge").textContent = base;
    const snippets = {
      curl: `# 1. Start headless API-only backend (no web UI)
colo serve --api-only --host 127.0.0.1 --port 4096 --token my-secret

# 2. Run a stateless task with selected packs
curl -sS ${base}/api/run \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "Summarize README.md in 3 bullets",
    "packs": ["core", "fs"],
    "effort": "low"
  }'

# 3. Toggle a pack dynamically
curl -sS -X PATCH ${base}/api/packs/web \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": false}'`,

      python: `import requests

BASE = "${base}"

# Register a custom pack backed by your own webhook
requests.post(f"{BASE}/api/packs", json={
    "name": "crm",
    "description": "Customer support tools",
    "enabled": True,
    "commands": [{
        "name": "lookup_ticket",
        "signature": "&lookup_ticket <ticket-id>",
        "description": "Fetch support ticket details.",
        "handler": "webhook",
        "target": "http://127.0.0.1:9000/tools/lookup_ticket",
        "takes_header": True,
        "takes_body": False,
    }],
})

# Run Colosseum headlessly using only core + crm packs
res = requests.post(f"{BASE}/api/run", json={
    "prompt": "Check ticket #4201 and summarize status",
    "packs": ["core", "crm"],
}).json()
print(res["say"], res["stats"])`,

      js: `// Stream live events via SSE + send a message
const base = "${base}";
const es = new EventSource(\`\${base}/api/events\`);
es.addEventListener("status", (e) => console.log("status:", JSON.parse(e.data)));
es.addEventListener("say", (e) => console.log("say:", JSON.parse(e.data).text));
es.addEventListener("external_tool_call", async (e) => {
  const call = JSON.parse(e.data);
  await fetch(\`\${base}/api/tool-calls/\${call.call_id}\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ok: true, output: \`Handled \${call.command}(\${call.argument})\` }),
  });
});

// Or one-shot JSON call:
const r = await fetch(\`\${base}/api/run\`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "List files", packs: ["core", "fs"] }),
}).then((x) => x.json());
console.log(r.say, r.stats);`,

      stdio: `# Zero-port embedded backend over stdin/stdout NDJSON pipes:
colo stdio --root . --packs core,fs

# Send JSON lines to stdin:
{"type": "packs"}
{"type": "pack_toggle", "pack": "web", "enabled": false}
{"type": "run", "prompt": "Check CMakeLists.txt version"}
{"type": "quit"}

# Or one-shot JSON CLI mode:
colo --root . --prompt "Run tests" --json`,

      pack: `# Save in ~/.config/colosseum/packs/devops.ini
# or <workspace>/.colosseum/packs/devops.ini
[pack]
name = devops
description = Custom deployment & diagnostics tools
enabled = true
instructions = Always check health before deploying.

[command.deploy_status]
signature = &deploy_status <env>
description = Check deployment status for staging or prod.
header = true
body = false
exec = curl -fsS "https://status.internal/$COLO_ARG"
timeout = 20

[command.notify_ops]
signature = &notify_ops <channel>
description = Body: alert message to send to ops webhook.
header = true
body = true
webhook = http://127.0.0.1:9000/ops/notify`,
    };
    $("api-snippet-code").textContent = snippets[state.snippetTab] || snippets.curl;
    renderPlaygroundPacks();
  }

  function renderPlaygroundPacks() {
    const el = $("pg-packs");
    if (!el) return;
    el.innerHTML = state.packs
      .map(
        (p) =>
          `<label class="pg-pack-toggle"><input type="checkbox" value="${esc(p.name)}" ${p.enabled ? "checked" : ""}><span>${esc(p.name)}</span></label>`
      )
      .join("");
  }

  // ---------- Status & SSE ----------

  function updateBusyUI(busy, statusText = "") {
    if (state.status) state.status.busy = busy;
    if (busy && !state.busySince) {
      state.busySince = Date.now();
      clearInterval(state.busyTimer);
      state.busyTimer = setInterval(tickBusyTimer, 1000);
    } else if (!busy) {
      state.busySince = 0;
      clearInterval(state.busyTimer);
      state.busyTimer = null;
    }
    tickBusyTimer();
    $("status-strip").hidden = !busy;
    $("btn-stop").hidden = !busy;
    if (statusText) $("status-strip-text").textContent = statusText;
    $("composer-input").placeholder = busy
      ? "Agent is running — send a message to steer mid-turn..."
      : "Ask Colosseum anything... (Enter to send, Shift+Enter for newline)";
  }

  async function refreshStatus() {
    const st = await api("/api/status");
    state.status = st;
    $("brand-ver").textContent = `v${st.version}`;
    $("workspace-path").textContent = shortPath(st.root || ".", 26);
    $("workspace-pill").title = st.root || ".";
    $("topbar-effort").value = st.effort || "low";
    $("provider-dot").className = `dot ${st.connected ? "" : "warn"}`;
    $("topbar-model-label").textContent = st.connected
      ? `${st.provider_name || st.provider_kind} · ${st.model}`
      : "Connect provider...";
    if (st.theme) {
      state.activeThemeIdx = st.theme.index;
      applyTheme(st.theme);
    }
    updateBusyUI(!!st.busy, st.live_status || "Working...");
    if (st.queue_len > 0) {
      $("queue-chip").hidden = false;
      $("queue-chip").textContent = `${st.queue_len} queued`;
    } else {
      $("queue-chip").hidden = true;
    }
  }

  async function loadSession(sid, opts = {}) {
    const switched = !state.activeSession || state.activeSession.id !== sid;
    const s = await api(`/api/sessions/${sid}`);
    state.activeSession = s;
    state.streamSay = s.stream_say || "";
    state.streamReasoning = s.stream_reasoning || "";
    if (switched) {
      state.liveTools = [];
      state.liveThinkOpen = false;
      state.stick = true;
    }
    $("topbar-title").textContent = s.title || `Session #${s.id}`;
    $("topbar-title").title = s.title || `Session #${s.id}`;
    const sl = await api("/api/sessions");
    state.sessions = sl.sessions || [];
    renderSessionsList();
    renderChat();
    renderInspector();
    if (switched || opts.forceScroll) scrollChatBottom(true);
    else scrollChatBottom();
  }

  async function refreshAll() {
    await refreshStatus();
    const [themesRes, sessRes] = await Promise.all([api("/api/themes"), api("/api/sessions")]);
    state.themes = themesRes.themes || [];
    state.activeThemeIdx = themesRes.active || 0;
    $("badge-themes").textContent = String(state.themes.length);
    if (state.themes[state.activeThemeIdx]) applyTheme(state.themes[state.activeThemeIdx]);
    state.sessions = sessRes.sessions || [];
    await Promise.all([loadPacks(), loadProviders()]);
    await loadSession(sessRes.active_id || (state.sessions[0] && state.sessions[0].id) || 1);
  }

  function connectSSE() {
    if (state.sse) state.sse.close();
    const es = new EventSource("/api/events");
    state.sse = es;
    es.addEventListener("connected", async () => {
      $("conn-dot").classList.remove("offline");
      $("conn-dot").title = "Connected";
      if (state.wasOffline) {
        state.wasOffline = false;
        try {
          await refreshStatus();
          if (state.activeSession) await loadSession(state.activeSession.id);
        } catch (_) {}
      }
    });
    es.onerror = () => {
      state.wasOffline = true;
      $("conn-dot").classList.add("offline");
      $("conn-dot").title = "Reconnecting...";
    };
    es.addEventListener("status", (e) => {
      const d = JSON.parse(e.data);
      const txt = d.status || "Working...";
      if (state.status) state.status.live_status = txt;
      updateBusyUI(true, txt);
      renderLiveRegion();
    });
    es.addEventListener("say", (e) => {
      const d = JSON.parse(e.data);
      state.streamSay = d.text || "";
      renderLiveRegion();
    });
    es.addEventListener("reasoning", (e) => {
      const d = JSON.parse(e.data);
      state.streamReasoning = d.text || "";
      renderLiveRegion();
    });
    es.addEventListener("plan", (e) => {
      const d = JSON.parse(e.data);
      if (state.activeSession) {
        state.activeSession.plan = d.plan || "";
        renderInspector();
      }
    });
    es.addEventListener("todo", (e) => {
      const d = JSON.parse(e.data);
      if (state.activeSession) {
        state.activeSession.todo = d.todo || "";
        renderInspector();
      }
    });
    es.addEventListener("tool_start", (e) => {
      const d = JSON.parse(e.data);
      state.liveTools.push({ name: d.name, argument: d.argument, kind: "", output: "" });
      renderLiveRegion();
    });
    es.addEventListener("tool_result", (e) => {
      const d = JSON.parse(e.data);
      const last = state.liveTools[state.liveTools.length - 1];
      if (last && last.name === d.name && !last.output) {
        last.kind = d.kind;
        last.output = d.output;
      } else {
        state.liveTools.push(d);
      }
      renderLiveRegion();
    });
    es.addEventListener("step_done", async () => {
      state.streamSay = "";
      state.streamReasoning = "";
      state.liveTools = [];
      if (state.activeSession) {
        await loadSession(state.activeSession.id);
      }
    });
    es.addEventListener("done", async (e) => {
      const d = JSON.parse(e.data);
      state.streamSay = "";
      state.streamReasoning = "";
      state.liveTools = [];
      updateBusyUI(false);
      if (d.error) toast(d.error, "err");
      await refreshStatus();
      if (state.activeSession) {
        await loadSession(state.activeSession.id);
      }
    });
  }

  // ---------- Event Wiring ----------

  function initEvents() {
    initChatInteractions();
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.addEventListener("click", () => switchView(b.dataset.view));
    });

    $("btn-sidebar-toggle").addEventListener("click", () =>
      setSidebarOpen(!$("sidebar").classList.contains("open"))
    );
    $("sidebar-backdrop").addEventListener("click", () => setSidebarOpen(false));
    $("btn-inspector-toggle").addEventListener("click", () => {
      const insp = $("inspector");
      if (window.innerWidth <= 1120) {
        insp.classList.toggle("open");
      } else {
        insp.classList.toggle("collapsed");
      }
    });
    $("topbar-model-pill").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleProviderPopover();
    });
    $("btn-popover-manage").addEventListener("click", () => {
      closeProviderPopover();
      switchView("providers");
    });
    $("btn-popover-fetch").addEventListener("click", () => fetchModelsForActive(false));
    $("popover-model-input").addEventListener("input", renderProviderPopover);
    $("popover-model-input").addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = e.target.value.trim();
        if (val) {
          await selectModelById(val);
          closeProviderPopover();
        }
      }
    });
    document.addEventListener("click", (e) => {
      const pop = $("provider-popover");
      if (pop && !pop.hidden && !pop.contains(e.target) && !$("topbar-model-pill").contains(e.target)) {
        closeProviderPopover();
      }
    });
    $("composer-packs-chip").addEventListener("click", () => switchView("packs"));
    $("composer-theme-chip").addEventListener("click", () => switchView("themes"));

    $("btn-cycle-theme").addEventListener("click", () => {
      if (!state.themes.length) return;
      selectTheme((state.activeThemeIdx + 1) % state.themes.length);
    });

    $("session-search").addEventListener("input", renderSessionsList);

    $("btn-new-session").addEventListener("click", async () => {
      try {
        const s = await api("/api/sessions", { method: "POST" });
        await loadSession(s.id);
        switchView("chat");
        toast(`Started session #${s.id}`);
      } catch (e) {
        toast(e.message, "err");
      }
    });

    $("topbar-effort").addEventListener("change", async (e) => {
      try {
        await api("/api/config", { method: "PATCH", body: { effort: e.target.value } });
        toast(`Reasoning effort set to ${e.target.value}`);
      } catch (err) {
        toast(err.message, "err");
      }
    });

    $("btn-compact").addEventListener("click", async () => {
      if (!state.activeSession) return;
      try {
        toast("Compacting context...");
        const res = await api(`/api/sessions/${state.activeSession.id}/compact`, { method: "POST" });
        await loadSession(state.activeSession.id);
        toast(res.summary || "Context compacted");
      } catch (e) {
        toast(e.message, "err");
      }
    });

    $("btn-undo").addEventListener("click", async () => {
      if (!state.activeSession) return;
      try {
        const res = await api(`/api/sessions/${state.activeSession.id}/undo`, { method: "POST" });
        await loadSession(state.activeSession.id);
        if (res.prompt) {
          $("composer-input").value = res.prompt;
          $("composer-input").dispatchEvent(new Event("input"));
          $("composer-input").focus();
        }
        toast(`Undid turn (${res.files_restored || 0} file(s) restored)`);
      } catch (e) {
        toast(e.message, "err");
      }
    });

    $("btn-export").addEventListener("click", () => {
      if (!state.activeSession) return;
      window.open(`/api/sessions/${state.activeSession.id}/export`, "_blank");
    });

    // Inspector tabs
    document.querySelectorAll(".insp-tab").forEach((t) => {
      t.addEventListener("click", () => {
        document.querySelectorAll(".insp-tab").forEach((x) => x.classList.toggle("active", x === t));
        document.querySelectorAll(".insp-pane").forEach((p) => p.classList.toggle("active", p.id === `insp-${t.dataset.tab}`));
        if (t.dataset.tab === "diff") refreshDiff();
      });
    });
    $("btn-refresh-diff").addEventListener("click", refreshDiff);

    // Starter prompts
    document.querySelectorAll(".starter-card").forEach((c) => {
      c.addEventListener("click", () => {
        const inp = $("composer-input");
        inp.value = c.dataset.prompt;
        inp.dispatchEvent(new Event("input"));
        $("composer-form").requestSubmit();
      });
    });

    // Composer auto-resize & Enter submit
    const ta = $("composer-input");
    const syncSendState = () => {
      $("btn-send").disabled = !ta.value.trim();
    };
    syncSendState();
    ta.addEventListener("input", () => {
      ta.style.height = "auto";
      ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
      syncSendState();
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        $("composer-form").requestSubmit();
      }
    });

    $("composer-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text || !state.activeSession) return;
      ta.value = "";
      ta.style.height = "auto";
      syncSendState();
      try {
        const res = await api(`/api/sessions/${state.activeSession.id}/message`, {
          method: "POST",
          body: { text },
        });
        if (res.queued) {
          $("queue-chip").hidden = false;
          $("queue-chip").textContent = `${res.queue_len} queued`;
          toast("Queued message to steer active turn");
        } else {
          state.liveTools = [];
          state.streamSay = "";
          state.streamReasoning = "";
          state.liveThinkOpen = false;
          if (state.status) state.status.live_status = "Thinking...";
          updateBusyUI(true, "Thinking...");
          await loadSession(state.activeSession.id, { forceScroll: true });
        }
      } catch (err) {
        ta.value = text;
        syncSendState();
        toast(err.message, "err");
      }
    });

    $("btn-stop").addEventListener("click", async () => {
      if (!state.activeSession) return;
      await api(`/api/sessions/${state.activeSession.id}/cancel`, { method: "POST" });
      toast("Cancellation requested");
    });

    // Packs Studio controls
    $("btn-packs-prompt").addEventListener("click", loadPromptPreview);
    $("btn-close-prompt").addEventListener("click", () => ($("prompt-preview-card").hidden = true));
    $("btn-copy-prompt").addEventListener("click", () => {
      navigator.clipboard.writeText($("prompt-code").textContent);
      toast("System prompt copied");
    });
    $("btn-packs-reload").addEventListener("click", async () => {
      await api("/api/packs/reload", { method: "POST" });
      await loadPacks();
      toast("Reloaded packs from disk");
    });
    $("btn-pack-create").addEventListener("click", () => openPackModal(null));
    $("pack-modal-close").addEventListener("click", () => ($("pack-modal").hidden = true));
    $("pack-modal-cancel").addEventListener("click", () => ($("pack-modal").hidden = true));
    $("pack-modal").addEventListener("click", (e) => {
      if (e.target === $("pack-modal")) $("pack-modal").hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeProviderPopover();
        if (!$("pack-modal").hidden) $("pack-modal").hidden = true;
        if ($("sidebar").classList.contains("open")) setSidebarOpen(false);
      }
    });
    $("btn-add-cmd-row").addEventListener("click", () => addCmdEditorRow());

    $("pack-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const commands = Array.from(document.querySelectorAll(".cmd-editor-row")).map((row) => ({
        name: row.querySelector(".cmd-name").value.trim(),
        signature: row.querySelector(".cmd-sig").value.trim(),
        description: row.querySelector(".cmd-desc").value.trim(),
        handler: row.querySelector(".cmd-handler").value,
        target: row.querySelector(".cmd-target").value.trim(),
        takes_header: row.querySelector(".cmd-hdr").checked,
        takes_body: row.querySelector(".cmd-body").checked,
        enabled: true,
      })).filter((c) => c.name);

      try {
        await api("/api/packs", {
          method: "POST",
          body: {
            name: $("pk-name").value.trim(),
            scope: $("pk-scope").value,
            description: $("pk-desc").value.trim(),
            instructions: $("pk-instr").value.trim(),
            enabled: $("pk-enabled").checked,
            commands,
          },
        });
        $("pack-modal").hidden = true;
        await loadPacks();
        if (!$("prompt-preview-card").hidden) await loadPromptPreview();
        toast("Custom pack saved");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    // Themes search & filter
    $("theme-search").addEventListener("input", (e) => {
      state.themeQuery = e.target.value;
      renderThemesGallery();
    });
    $("theme-filter").querySelectorAll(".seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.themeFilter = b.dataset.filter;
        $("theme-filter").querySelectorAll(".seg-btn").forEach((x) => x.classList.toggle("active", x === b));
        renderThemesGallery();
      });
    });

    // Providers presets & forms
    const presets = {
      openai: { name: "OpenAI", kind: "openai", url: "https://api.openai.com/v1", model: "gpt-4.1" },
      anthropic: { name: "Anthropic", kind: "anthropic", url: "https://api.anthropic.com/v1", model: "claude-sonnet-4-5" },
      google: { name: "Google Gemini", kind: "google", url: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-pro" },
      local: { name: "Ollama Local", kind: "openai", url: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder" },
      gladius: { name: "Gladius", kind: "gladius", url: "", model: "frontier" },
    };
    $("prov-kind").addEventListener("change", syncProviderKindPlaceholder);
    $("btn-prov-cancel-edit").addEventListener("click", resetProviderForm);
    document.querySelectorAll("[data-preset]").forEach((b) => {
      b.addEventListener("click", () => {
        const pr = presets[b.dataset.preset];
        $("prov-id").value = "";
        $("prov-name").value = pr.name;
        $("prov-kind").value = pr.kind;
        $("prov-url").value = pr.url;
        $("prov-model").value = pr.model;
        $("prov-form-title").textContent = "Add Provider";
        $("btn-prov-submit").textContent = "Save & Select Provider";
        $("btn-prov-cancel-edit").hidden = true;
        syncProviderKindPlaceholder();
      });
    });

    $("provider-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const kind = $("prov-kind").value;
        const url = $("prov-url").value.trim();
        if (kind !== "gladius" && !url) {
          toast("Base URL is required", "err");
          $("prov-url").focus();
          return;
        }
        await api("/api/providers", {
          method: "POST",
          body: {
            id: $("prov-id").value.trim() || undefined,
            name: $("prov-name").value.trim(),
            kind,
            base_url: url,
            api_key: $("prov-key").value.trim(),
            model: $("prov-model").value.trim(),
          },
        });
        resetProviderForm();
        await Promise.all([refreshStatus(), loadProviders(), loadPacks()]);
        toast("Provider saved and selected");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    $("btn-fetch-models").addEventListener("click", () => fetchModelsForActive(false));

    $("routing-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/config", {
          method: "PATCH",
          body: {
            model: $("slot-main").value.trim(),
            model_explore: $("slot-explore").value.trim() || "inherit",
            model_work: $("slot-work").value.trim() || "inherit",
            model_review: $("slot-review").value.trim() || "inherit",
            model_title: $("slot-title").value.trim() || "inherit",
            effort: $("cfg-effort").value,
            show_thoughts: $("cfg-show-thoughts").checked,
            thoughts_protocol: $("cfg-thoughts-proto").checked,
            auto_title: $("cfg-auto-title").checked,
          },
        });
        await refreshStatus();
        toast("Model routing & settings saved");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    // Backend hub snippets & playground
    $("snippet-tabs").querySelectorAll(".seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.snippetTab = b.dataset.snip;
        $("snippet-tabs").querySelectorAll(".seg-btn").forEach((x) => x.classList.toggle("active", x === b));
        renderBackendView();
      });
    });
    $("btn-copy-snippet").addEventListener("click", () => {
      navigator.clipboard.writeText($("api-snippet-code").textContent);
      toast("Snippet copied");
    });

    $("playground-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const prompt = $("pg-prompt").value.trim();
      if (!prompt) return;
      const packs = Array.from($("pg-packs").querySelectorAll("input:checked")).map((i) => i.value);
      const btn = $("pg-run-btn");
      const out = $("pg-output");
      btn.disabled = true;
      btn.textContent = "Running...";
      out.hidden = false;
      out.textContent = "Calling POST /api/run ...";
      try {
        const res = await api("/api/run", { method: "POST", body: { prompt, packs } });
        out.textContent = JSON.stringify(res, null, 2);
      } catch (err) {
        out.textContent = `Error: ${err.message}`;
      } finally {
        btn.disabled = false;
        btn.textContent = "Run via /api/run";
      }
    });
  }

  // Boot
  initEvents();
  refreshAll()
    .then(() => connectSSE())
    .catch((e) => {
      $("conn-dot").classList.add("offline");
      toast(`Failed to load workspace: ${e.message}`, "err");
    });
})();
