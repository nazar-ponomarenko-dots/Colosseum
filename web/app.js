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
    liveTools: [],
    streamSay: "",
    streamReasoning: "",
    view: "chat",
    sse: null,
    snippetTab: "curl",
    editingPackName: null,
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
    let s = esc(text);
    s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return s;
  }

  function renderMarkdown(md) {
    if (!md) return "";
    const src = String(md).replace(/\r\n/g, "\n");
    const parts = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let last = 0;
    let m;
    while ((m = fenceRe.exec(src)) !== null) {
      if (m.index > last) {
        parts.push({ type: "text", val: src.slice(last, m.index) });
      }
      parts.push({ type: "code", lang: m[1] || "text", val: m[2] });
      last = fenceRe.lastIndex;
    }
    if (last < src.length) {
      parts.push({ type: "text", val: src.slice(last) });
    }

    return parts
      .map((p) => {
        if (p.type === "code") {
          const codeEsc = esc(p.val.replace(/\n$/, ""));
          const id = "cb-" + Math.random().toString(36).slice(2, 9);
          return `<div class="code-block-wrap"><div class="code-block-hdr"><span>${esc(p.lang)}</span><button type="button" class="chip-btn copy-code-btn" data-copy-id="${id}">Copy</button></div><pre><code id="${id}">${codeEsc}</code></pre></div>`;
        }
        const lines = p.val.split("\n");
        let html = "";
        let inUl = false;
        let inOl = false;
        const closeLists = () => {
          if (inUl) { html += "</ul>"; inUl = false; }
          if (inOl) { html += "</ol>"; inOl = false; }
        };
        for (const line of lines) {
          const h = line.match(/^(#{1,4})\s+(.*)$/);
          if (h) {
            closeLists();
            const lvl = h[1].length;
            html += `<h${lvl}>${renderInline(h[2])}</h${lvl}>`;
            continue;
          }
          const ul = line.match(/^\s*[-*]\s+(.*)$/);
          if (ul) {
            if (inOl) { html += "</ol>"; inOl = false; }
            if (!inUl) { html += "<ul>"; inUl = true; }
            html += `<li>${renderInline(ul[1])}</li>`;
            continue;
          }
          const ol = line.match(/^\s*\d+\.\s+(.*)$/);
          if (ol) {
            if (inUl) { html += "</ul>"; inUl = false; }
            if (!inOl) { html += "<ol>"; inOl = true; }
            html += `<li>${renderInline(ol[1])}</li>`;
            continue;
          }
          const bq = line.match(/^>\s?(.*)$/);
          if (bq) {
            closeLists();
            html += `<blockquote>${renderInline(bq[1])}</blockquote>`;
            continue;
          }
          if (!line.trim()) {
            closeLists();
            continue;
          }
          closeLists();
          html += `<p>${renderInline(line)}</p>`;
        }
        closeLists();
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
    root.dataset.themeMode = theme.is_light ? "light" : "dark";
    $("composer-theme-chip").textContent = `Theme: ${theme.name}`;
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
              <span class="theme-mode-tag">${active ? "active" : t.is_light ? "light" : "dark"}</span>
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

  function switchView(name) {
    state.view = name;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
    $("sidebar").classList.remove("open");
    if (name === "packs") loadPacks();
    if (name === "themes") renderThemesGallery();
    if (name === "providers") loadProviders();
    if (name === "backend") renderBackendView();
  }

  function renderSessionsList() {
    const q = $("session-search").value.trim().toLowerCase();
    const el = $("session-list");
    const items = state.sessions.filter((s) => !q || (s.title || `Session #${s.id}`).toLowerCase().includes(q));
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
              <button type="button" class="tiny-btn" data-act="rename" title="Rename">✎</button>
              <button type="button" class="tiny-btn danger" data-act="delete" title="Delete">✕</button>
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

  // ---------- Chat Rendering ----------

  function renderChat() {
    const sess = state.activeSession;
    const events = (sess && sess.events) || [];
    const hero = $("welcome-hero");
    const box = $("chat-messages");
    const showThoughts = !!(state.status && state.status.show_thoughts);

    const hasContent = events.length > 0 || state.streamSay || state.streamReasoning || state.liveTools.length > 0;
    hero.hidden = hasContent;

    // Group events by turn into user cards, assistant say cards, thoughts, and activity batches.
    let html = "";
    let i = 0;
    while (i < events.length) {
      const e = events[i];
      if (e.kind === "user") {
        html += `<article class="msg-card msg-user"><div class="msg-role-hdr"><span>You</span><span>Turn #${e.turn}</span></div><div class="msg-body">${renderMarkdown(e.body)}</div></article>`;
        i++;
        continue;
      }
      if (e.kind === "compact") {
        html += `<div class="thought-box"><div style="padding:8px 12px;font-size:12px;color:var(--accent)">⟳ Context compacted into warm handover epoch: ${esc(e.body)}</div></div>`;
        i++;
        continue;
      }
      // Collect consecutive non-user events of the same turn.
      const turn = e.turn;
      const turnEvs = [];
      while (i < events.length && events[i].turn === turn && events[i].kind !== "user") {
        turnEvs.push(events[i]);
        i++;
      }
      const thoughts = turnEvs.filter((x) => x.kind === "reasoning" || x.kind === "thoughts");
      const says = turnEvs.filter((x) => x.kind === "say");
      const tools = turnEvs.filter((x) => x.kind === "cmd" || x.kind === "out" || x.kind === "err" || x.kind === "aborted");

      if (showThoughts && thoughts.length) {
        const tText = thoughts.map((x) => x.body).join("\n\n");
        html += `<details class="thought-box"><summary><span>Reasoning</span><span class="muted-text">${tText.length} chars</span></summary><div class="thought-body">${esc(tText)}</div></details>`;
      }

      if (tools.length) {
        const cmds = tools.filter((x) => x.kind === "cmd");
        const errs = tools.filter((x) => x.kind === "err").length;
        const label = cmds.length ? `${cmds.length} command${cmds.length === 1 ? "" : "s"}` : `${tools.length} tool event${tools.length === 1 ? "" : "s"}`;
        const rows = [];
        for (let t = 0; t < tools.length; t++) {
          const ev = tools[t];
          if (ev.kind === "cmd") {
            const firstLine = ev.body.split("\n")[0];
            const next = tools[t + 1];
            let resHtml = "";
            let badgeCls = "ok";
            if (next && (next.kind === "out" || next.kind === "err" || next.kind === "aborted")) {
              badgeCls = next.kind === "out" ? "ok" : "err";
              resHtml = `<pre class="tool-out">${esc(next.body.slice(0, 4000))}</pre>`;
              t++;
            }
            rows.push(`<div class="tool-item"><div class="tool-item-hdr"><span class="tool-badge ${badgeCls}">${esc(firstLine.split(" ")[0])}</span><span>${esc(firstLine.slice(firstLine.indexOf(" ") + 1))}</span></div>${resHtml}</div>`);
          } else {
            rows.push(`<div class="tool-item"><div class="tool-item-hdr"><span class="tool-badge ${ev.kind === "out" ? "ok" : "err"}">§${esc(ev.kind)}</span></div><pre class="tool-out">${esc(ev.body.slice(0, 4000))}</pre></div>`);
          }
        }
        html += `<details class="activity-box"><summary><span>${label}</span>${errs ? `<span class="tool-badge err">${errs} err</span>` : `<span class="tool-badge ok">ok</span>`}</summary><div class="activity-list">${rows.join("")}</div></details>`;
      }

      for (const sy of says) {
        const ms = sy.elapsed_ms ? `${(sy.elapsed_ms / 1000).toFixed(1)}s` : "";
        html += `<article class="msg-card"><div class="msg-role-hdr"><span>Colosseum</span><span>${esc(ms)}</span></div><div class="msg-body">${renderMarkdown(sy.body)}</div></article>`;
      }
    }

    box.innerHTML = html;
    box.querySelectorAll(".copy-code-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = $(btn.dataset.copyId);
        if (target) {
          navigator.clipboard.writeText(target.textContent);
          btn.textContent = "Copied!";
          setTimeout(() => (btn.textContent = "Copy"), 1400);
        }
      });
    });

    renderLiveRegion();
    renderAskBanner();
  }

  function renderLiveRegion() {
    const el = $("live-region");
    const busy = !!(state.status && state.status.busy);
    if (!busy && !state.streamSay && !state.streamReasoning && !state.liveTools.length) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    let html = "";
    if (state.streamReasoning) {
      html += `<details class="thought-box" open><summary><span>Thinking...</span></summary><div class="thought-body">${esc(state.streamReasoning)}</div></details>`;
    }
    if (state.streamSay) {
      html += `<article class="msg-card"><div class="msg-role-hdr"><span>Colosseum</span></div><div class="msg-body">${renderMarkdown(state.streamSay)}</div></article>`;
    }
    if (state.liveTools.length) {
      const rows = state.liveTools
        .map(
          (t) =>
            `<div class="tool-item"><div class="tool-item-hdr"><span class="tool-badge ${t.kind === "err" ? "err" : t.kind === "out" ? "ok" : ""}">&amp;${esc(t.name)}</span><span>${esc(t.argument)}</span></div>${t.output ? `<pre class="tool-out">${esc(t.output)}</pre>` : ""}</div>`
        )
        .join("");
      html += `<details class="activity-box" open><summary><span>Running commands (${state.liveTools.length})</span></summary><div class="activity-list">${rows}</div></details>`;
    }
    el.innerHTML = html;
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

  function scrollChatBottom() {
    const sc = $("chat-scroll");
    sc.scrollTop = sc.scrollHeight;
  }

  // ---------- Inspector ----------

  function renderInspector() {
    const sess = state.activeSession;
    // Todo
    const todoRaw = (sess && sess.todo) || "";
    const todoEl = $("insp-todo");
    const todoLines = todoRaw.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!todoLines.length) {
      todoEl.innerHTML = `<p class="muted-text">No active checklist yet. Multi-step tasks appear here automatically via <code>&amp;todo</code>.</p>`;
    } else {
      const done = todoLines.filter((l) => l.startsWith("[x]")).length;
      const pct = Math.round((done * 100) / todoLines.length);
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

  async function loadProviders() {
    const res = await api("/api/providers");
    state.providers = res.providers || [];
    const list = $("providers-list");
    list.innerHTML = !state.providers.length
      ? `<p class="muted-text">No providers configured yet. Add one below.</p>`
      : state.providers
          .map(
            (p) => `
          <div class="provider-item ${p.active ? "active" : ""}">
            <div class="provider-meta">
              <div class="provider-title"><span>${esc(p.name)}</span><span class="pack-kind">${esc(p.kind)}</span>${p.active ? `<span class="tool-badge ok">active</span>` : ""}</div>
              <div class="provider-url">${esc(p.base_url)} &middot; ${esc(p.model || "no model")}</div>
            </div>
            <div style="display:flex;gap:6px">
              ${!p.active ? `<button type="button" class="chip-btn prov-sel" data-id="${esc(p.id)}">Use</button>` : ""}
              <button type="button" class="chip-btn prov-del" data-id="${esc(p.id)}" style="color:var(--removed)">Delete</button>
            </div>
          </div>`
          )
          .join("");

    list.querySelectorAll(".prov-sel").forEach((b) => {
      b.addEventListener("click", async () => {
        await api(`/api/providers/${encodeURIComponent(b.dataset.id)}/select`, { method: "POST" });
        await refreshStatus();
        await loadProviders();
        toast("Switched active provider");
      });
    });
    list.querySelectorAll(".prov-del").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm(`Delete provider '${b.dataset.id}'?`)) return;
        await api(`/api/providers/${encodeURIComponent(b.dataset.id)}`, { method: "DELETE" });
        await refreshStatus();
        await loadProviders();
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
    $("workspace-path").textContent = st.root || ".";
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

  async function loadSession(sid) {
    const s = await api(`/api/sessions/${sid}`);
    state.activeSession = s;
    state.streamSay = s.stream_say || "";
    state.streamReasoning = s.stream_reasoning || "";
    $("topbar-title").textContent = s.title || `Session #${s.id}`;
    const sl = await api("/api/sessions");
    state.sessions = sl.sessions || [];
    renderSessionsList();
    renderChat();
    renderInspector();
    scrollChatBottom();
  }

  async function refreshAll() {
    await refreshStatus();
    const [themesRes, sessRes] = await Promise.all([api("/api/themes"), api("/api/sessions")]);
    state.themes = themesRes.themes || [];
    state.activeThemeIdx = themesRes.active || 0;
    $("badge-themes").textContent = String(state.themes.length);
    if (state.themes[state.activeThemeIdx]) applyTheme(state.themes[state.activeThemeIdx]);
    state.sessions = sessRes.sessions || [];
    await loadPacks();
    await loadSession(sessRes.active_id || (state.sessions[0] && state.sessions[0].id) || 1);
  }

  function connectSSE() {
    if (state.sse) state.sse.close();
    const es = new EventSource("/api/events");
    state.sse = es;
    es.addEventListener("connected", () => {
      $("conn-dot").classList.remove("offline");
    });
    es.onerror = () => {
      $("conn-dot").classList.add("offline");
    };
    es.addEventListener("status", (e) => {
      const d = JSON.parse(e.data);
      updateBusyUI(true, d.status || "Working...");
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
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.addEventListener("click", () => switchView(b.dataset.view));
    });

    $("btn-sidebar-toggle").addEventListener("click", () => $("sidebar").classList.toggle("open"));
    $("btn-inspector-toggle").addEventListener("click", () => {
      const insp = $("inspector");
      if (window.innerWidth <= 1120) {
        insp.classList.toggle("open");
      } else {
        insp.classList.toggle("collapsed");
      }
    });
    $("topbar-model-pill").addEventListener("click", () => switchView("providers"));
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
        if (res.prompt) $("composer-input").value = res.prompt;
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
        $("composer-input").value = c.dataset.prompt;
        $("composer-form").requestSubmit();
      });
    });

    // Composer auto-resize & Enter submit
    const ta = $("composer-input");
    ta.addEventListener("input", () => {
      ta.style.height = "auto";
      ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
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
          updateBusyUI(true, "Thinking...");
          await loadSession(state.activeSession.id);
        }
      } catch (err) {
        ta.value = text;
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
    };
    document.querySelectorAll("[data-preset]").forEach((b) => {
      b.addEventListener("click", () => {
        const pr = presets[b.dataset.preset];
        $("prov-name").value = pr.name;
        $("prov-kind").value = pr.kind;
        $("prov-url").value = pr.url;
        $("prov-model").value = pr.model;
      });
    });

    $("provider-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/providers", {
          method: "POST",
          body: {
            name: $("prov-name").value.trim(),
            kind: $("prov-kind").value,
            base_url: $("prov-url").value.trim(),
            api_key: $("prov-key").value.trim(),
            model: $("prov-model").value.trim(),
          },
        });
        $("prov-key").value = "";
        await refreshStatus();
        await loadProviders();
        toast("Provider saved and selected");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    $("btn-fetch-models").addEventListener("click", async () => {
      try {
        const res = await api("/api/models");
        const dl = $("models-datalist");
        const ids = [...new Set([...(res.models || []).map((m) => m.id), ...(res.recent || [])])];
        dl.innerHTML = ids.map((id) => `<option value="${esc(id)}"></option>`).join("");
        toast(`Loaded ${ids.length} models`);
      } catch (err) {
        toast(err.message, "err");
      }
    });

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
