/* ==========================================================================
   tree.sirmoe.com — Interactive Genealogy Atlas, Tree & Document Archive
   ========================================================================== */

(() => {
  "use strict";

  const QUADRANT_META = {
    core: {
      key: "core",
      short: "Core Household",
      label: "Core Household",
      color: "var(--q-core)",
      bg: "var(--q-core-bg)",
      xOrder: 2,
    },
    moe_paternal: {
      key: "moe_paternal",
      short: "Friedman & Goldman",
      label: "Moe Paternal — Friedman & Goldman",
      color: "var(--q-moe-pat)",
      bg: "var(--q-moe-pat-bg)",
      xOrder: 0,
    },
    moe_maternal: {
      key: "moe_maternal",
      short: "Lieberman, Angerman & Braun",
      label: "Moe Maternal — Lieberman, Angerman & Braun",
      color: "var(--q-moe-mat)",
      bg: "var(--q-moe-mat-bg)",
      xOrder: 1,
    },
    blima_paternal: {
      key: "blima_paternal",
      short: "Weinschneider & Meyers",
      label: "Blima Paternal — Weinschneider, Weingarten & Meyers",
      color: "var(--q-blima-pat)",
      bg: "var(--q-blima-pat-bg)",
      xOrder: 3,
    },
    blima_maternal: {
      key: "blima_maternal",
      short: "Yablonovich & Feldman",
      label: "Blima Maternal — Yablonovich & Feldman",
      color: "var(--q-blima-mat)",
      bg: "var(--q-blima-mat-bg)",
      xOrder: 4,
    },
  };

  const QUADRANT_ORDER = ["core", "moe_paternal", "moe_maternal", "blima_paternal", "blima_maternal"];

  // Global state
  let DATA = null;
  let PEOPLE_BY_ID = new Map();
  let SOURCES_BY_ID = new Map();
  let GAPS_BY_ID = new Map();
  let SEARCH_INDEX = new Map();

  const state = {
    view: "tree",
    search: "",
    quadrant: "all",
    gen: "all",
    living: "all",
    special: "all",
    treeScope: "direct", // "direct" | "connected" | "all"
    treeTraceId: null,
    dirSort: { col: "gen_order", dir: "desc" },
    archiveMode: "sources", // "sources" | "files"
    archiveFolder: "all",
    archiveType: "all",
    chronicleKey: "moe_paternal",
    memorialTab: "yahrzeits", // "yahrzeits" | "gaps" | "ruled_out"
    activePersonId: null,
    lightboxZoom: 1,
  };

  const treeCamera = { x: 40, y: 40, scale: 0.72, nodes: [], width: 1200, height: 900 };

  // ---------- Utility Helpers ----------
  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function getQ(qKey) {
    return QUADRANT_META[qKey] || QUADRANT_META.core;
  }

  function getSiblings(person) {
    const sibIds = new Set();
    for (const pid of [person.father_id, person.mother_id]) {
      if (!pid) continue;
      const parent = PEOPLE_BY_ID.get(pid);
      if (!parent) continue;
      for (const cid of parent.children_ids || []) {
        if (cid !== person.id) sibIds.add(cid);
      }
    }
    return [...sibIds].map((id) => PEOPLE_BY_ID.get(id)).filter(Boolean);
  }

  function hasStory(p) {
    return Boolean((p.stories && p.stories.length > 0) || (p.bio && p.bio.length > 20));
  }

  function hasLocalDocs(p) {
    return (p.source_ids || []).some((sid) => {
      const s = SOURCES_BY_ID.get(sid);
      return s && ((s.assets && s.assets.some((a) => a.asset_path)) || (s.external_urls && s.external_urls.length > 0));
    });
  }

  function linkifyFamIds(htmlText) {
    return htmlText.replace(/\bFAM-(\d{3,4})\b/g, (match) => {
      const p = PEOPLE_BY_ID.get(match);
      if (!p) return match;
      return `<button type="button" class="fam-inline-link" data-open-person="${esc(match)}" title="Open ${esc(p.full_name)}">${esc(match)}</button>`;
    });
  }

  function renderMarkdown(md) {
    if (!md) return "";
    const lines = md.split(/\r?\n/);
    let out = [];
    let inList = false;

    const inlineFmt = (raw) => {
      let s = esc(raw);
      // Markdown links [text](url)
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => {
        return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      });
      // Bold **text** (supports nested *italic*)
      s = s.replace(/\*\*((?:[^*]|\*(?!\*))+)\*\*/g, "<strong>$1</strong>");
      // Italic *text*
      s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
      // Inline code `text`
      s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
      // Make FAM-xxx clickable
      s = linkifyFamIds(s);
      return s;
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        const level = line.match(/^(#+)/)[1].length;
        const text = line.replace(/^#+\s+/, "");
        out.push(`<h${level}>${inlineFmt(text)}</h${level}>`);
      } else if (/^[-*•]\s+/.test(line)) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        out.push(`<li>${inlineFmt(line.replace(/^[-*•]\s+/, ""))}</li>`);
      } else if (/^---+$/.test(line)) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        out.push("<hr />");
      } else {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        out.push(`<p>${inlineFmt(line)}</p>`);
      }
    }
    if (inList) out.push("</ul>");
    return out.join("\n");
  }

  function compactDate(str) {
    if (!str) return "";
    const m = str.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    return m ? m[1] : str.slice(0, 18);
  }

  function lifespanLabel(p) {
    const b = compactDate(p.birth);
    const d = compactDate(p.passing);
    if (b && d) return `${b} – ${d}`;
    if (b) return p.living === "Living" ? `b. ${b}` : `b. ${b}`;
    if (d) return `d. ${d}`;
    return p.living === "Living" ? "Living" : "";
  }

  // ---------- Indexing & Filtering ----------
  function buildIndexes() {
    PEOPLE_BY_ID.clear();
    SOURCES_BY_ID.clear();
    GAPS_BY_ID.clear();
    SEARCH_INDEX.clear();

    for (const s of DATA.sources || []) SOURCES_BY_ID.set(s.id, s);
    for (const g of DATA.gaps || []) GAPS_BY_ID.set(g.id, g);
    for (const p of DATA.people || []) {
      PEOPLE_BY_ID.set(p.id, p);
      const storyText = (p.stories || []).map((st) => st.markdown).join(" ");
      const srcText = (p.source_ids || [])
        .map((sid) => {
          const s = SOURCES_BY_ID.get(sid);
          return s ? `${s.id} ${s.title} ${s.repo}` : "";
        })
        .join(" ");
      const blob = [
        p.id,
        p.full_name,
        p.display_name,
        p.hebrew_name,
        p.birth_surname,
        p.relationship,
        p.branch,
        p.quadrant,
        p.gen,
        p.birth,
        p.passing,
        p.location,
        p.resting_place,
        p.hebrew_yahrzeit,
        p.bio,
        storyText,
        srcText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      SEARCH_INDEX.set(p.id, blob);
    }
  }

  function matchesPersonFilters(p) {
    if (state.quadrant !== "all" && p.q_key !== state.quadrant) return false;
    if (state.gen !== "all" && p.gen !== state.gen) return false;
    if (state.living !== "all" && p.living !== state.living) return false;
    if (state.special === "direct" && !p.is_direct_ancestor && !p.is_root) return false;
    if (state.special === "has_story" && !hasStory(p)) return false;
    if (state.special === "has_docs" && !hasLocalDocs(p)) return false;
    if (state.special === "verified" && !/primary|verified/i.test(p.verification || "")) return false;
    if (state.special === "candidate" && !/candidate/i.test(p.verification || "")) return false;
    if (state.search.trim()) {
      const terms = state.search.trim().toLowerCase().split(/\s+/);
      const blob = SEARCH_INDEX.get(p.id) || "";
      for (const t of terms) {
        if (!blob.includes(t)) return false;
      }
    }
    return true;
  }

  function getFilteredPeople() {
    return (DATA.people || []).filter(matchesPersonFilters);
  }

  function hasActiveFilters() {
    return (
      state.quadrant !== "all" ||
      state.gen !== "all" ||
      state.living !== "all" ||
      state.special !== "all" ||
      Boolean(state.search.trim())
    );
  }

  // ---------- Hero & Toolbar Rendering ----------
  function renderChrome() {
    const m = DATA.meta;
    document.getElementById("heroTitle").textContent = m.title;
    document.getElementById("heroSubtitle").textContent = m.subtitle;
    document.getElementById("cnt-people").textContent = m.total_people;
    document.getElementById("cnt-docs").textContent = m.sources_count;

    document.getElementById("heroStats").innerHTML = `
      <div class="stat-pill"><span class="stat-num">${m.total_people}</span><span class="stat-label">People</span></div>
      <div class="stat-pill"><span class="stat-num">${m.generations_count}</span><span class="stat-label">Generations</span></div>
      <div class="stat-pill"><span class="stat-num">${m.sources_count}</span><span class="stat-label">Primary Sources</span></div>
      <div class="stat-pill"><span class="stat-num">${m.local_docs_count}</span><span class="stat-label">Archival Scans</span></div>
      <div class="stat-pill"><span class="stat-num">${m.yahrzeits_count}</span><span class="stat-label">Yahrzeits</span></div>
    `;

    // Populate generation select
    const genSel = document.getElementById("genFilter");
    genSel.innerHTML = `<option value="all">All ${m.generations_count} Generations</option>` +
      DATA.generations.map((g) => `<option value="${esc(g.gen_code)}">${esc(g.gen_code)} — ${esc(g.short_label)} (${g.count})</option>`).join("");

    // Populate quadrant chips
    const qWrap = document.getElementById("quadrantChips");
    const chipsHtml = [
      `<button type="button" class="chip ${state.quadrant === "all" ? "active" : ""}" data-quad="all">All Lines (${m.total_people})</button>`,
      ...QUADRANT_ORDER.map((qk) => {
        const q = QUADRANT_META[qk];
        const cnt = (m.quadrant_counts && m.quadrant_counts[qk]) || 0;
        return `<button type="button" class="chip ${state.quadrant === qk ? "active" : ""}" data-quad="${qk}">
          <span class="q-dot" style="background:${q.color}"></span>${esc(q.short)} (${cnt})
        </button>`;
      }),
    ];
    qWrap.innerHTML = chipsHtml.join("");

    const syncedDate = m.synced_at ? new Date(m.synced_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "";
    document.getElementById("siteFooter").innerHTML =
      `Moe &amp; Blima Family Genealogy Archive • <strong>tree.sirmoe.com</strong> • Synced from Master Genealogy Hub ${syncedDate ? `(${esc(syncedDate)})` : ""}`;
  }

  function updateFilterBar() {
    const showBar = ["tree", "atlas", "directory"].includes(state.view);
    document.getElementById("filterBar").style.display = showBar ? "" : "none";
    document.getElementById("heroSection").style.display = state.view === "tree" ? "none" : "";

    // Update active chip styling
    document.querySelectorAll("#quadrantChips .chip").forEach((el) => {
      el.classList.toggle("active", el.dataset.quad === state.quadrant);
    });
    document.getElementById("genFilter").value = state.gen;
    document.getElementById("livingFilter").value = state.living;
    document.getElementById("specialFilter").value = state.special;

    const filtered = getFilteredPeople();
    document.getElementById("filterCountLabel").textContent = `Showing ${filtered.length} of ${DATA.meta.total_people} people`;
    document.getElementById("resetFiltersBtn").hidden = !hasActiveFilters();
  }

  // ---------- VIEW 1: INTERACTIVE FAMILY TREE ----------
  function getTreePeople() {
    const filtered = getFilteredPeople();
    const filteredIds = new Set(filtered.map((p) => p.id));

    if (hasActiveFilters()) {
      // Include parents of matched people so tree edges stay readable
      const expanded = new Set(filteredIds);
      for (const p of filtered) {
        if (p.father_id && PEOPLE_BY_ID.has(p.father_id)) expanded.add(p.father_id);
        if (p.mother_id && PEOPLE_BY_ID.has(p.mother_id)) expanded.add(p.mother_id);
      }
      return [...expanded].map((id) => PEOPLE_BY_ID.get(id)).filter(Boolean);
    }

    if (state.treeScope === "direct") {
      // Direct ancestors + core children + spouses of direct ancestors
      const ids = new Set();
      for (const p of DATA.people) {
        if (p.is_root || p.is_direct_ancestor) {
          ids.add(p.id);
          for (const sp of p.spouse_ids || []) {
            if (PEOPLE_BY_ID.has(sp)) ids.add(sp);
          }
        }
      }
      return [...ids].map((id) => PEOPLE_BY_ID.get(id)).filter(Boolean);
    }

    if (state.treeScope === "connected") {
      // Everyone with at least one parent, child, or spouse link
      return DATA.people.filter(
        (p) => p.father_id || p.mother_id || (p.children_ids && p.children_ids.length) || (p.spouse_ids && p.spouse_ids.length)
      );
    }

    return DATA.people;
  }

  function computeTraceSet(startId) {
    if (!startId || !PEOPLE_BY_ID.has(startId)) return null;
    const ancestors = new Set();
    const descendants = new Set();

    const up = [startId];
    while (up.length) {
      const id = up.pop();
      const p = PEOPLE_BY_ID.get(id);
      if (!p) continue;
      for (const pid of [p.father_id, p.mother_id]) {
        if (pid && !ancestors.has(pid) && PEOPLE_BY_ID.has(pid)) {
          ancestors.add(pid);
          up.push(pid);
        }
      }
    }

    const down = [startId];
    while (down.length) {
      const id = down.pop();
      const p = PEOPLE_BY_ID.get(id);
      if (!p) continue;
      for (const cid of p.children_ids || []) {
        if (!descendants.has(cid) && PEOPLE_BY_ID.has(cid)) {
          descendants.add(cid);
          down.push(cid);
        }
      }
    }

    return { startId, ancestors, descendants };
  }

  function computeTreeLayout(peopleList) {
    const NODE_W = 214;
    const NODE_H = 88;
    const GAP_X = 28;
    const GAP_Y = 74;
    const PAD_X = 120;
    const PAD_Y = 64;

    const byGen = new Map();
    for (const p of peopleList) {
      if (!byGen.has(p.gen_order)) byGen.set(p.gen_order, []);
      byGen.get(p.gen_order).push(p);
    }

    const genOrders = [...byGen.keys()].sort((a, b) => a - b); // Oldest top -> newest bottom
    const pos = new Map();
    let maxRowWidth = 1000;

    // Group spouses next to each other within each generation row
    const rows = [];
    for (const gOrder of genOrders) {
      const list = byGen.get(gOrder);
      list.sort((a, b) => {
        const qa = getQ(a.q_key).xOrder;
        const qb = getQ(b.q_key).xOrder;
        if (qa !== qb) return qa - qb;
        if ((a.branch || "") !== (b.branch || "")) return (a.branch || "").localeCompare(b.branch || "");
        return a.id.localeCompare(b.id);
      });

      const placed = new Set();
      const ordered = [];
      const rowIdSet = new Set(list.map((x) => x.id));
      for (const p of list) {
        if (placed.has(p.id)) continue;
        placed.add(p.id);
        ordered.push(p);
        for (const spId of p.spouse_ids || []) {
          if (rowIdSet.has(spId) && !placed.has(spId)) {
            placed.add(spId);
            ordered.push(PEOPLE_BY_ID.get(spId));
          }
        }
      }

      const rowW = ordered.length * (NODE_W + GAP_X) - GAP_X;
      if (rowW > maxRowWidth) maxRowWidth = rowW;
      rows.push({ gOrder, genCode: ordered[0]?.gen || `Gen ${gOrder}`, ordered, rowW });
    }

    const canvasW = maxRowWidth + PAD_X * 2;
    const canvasH = rows.length * (NODE_H + GAP_Y) + PAD_Y * 2;
    const bands = [];

    rows.forEach((row, idx) => {
      const y = PAD_Y + idx * (NODE_H + GAP_Y);
      const startX = Math.max(PAD_X, (canvasW - row.rowW) / 2);
      bands.push({ y: y - 24, genCode: row.genCode, count: row.ordered.length });
      row.ordered.forEach((p, cIdx) => {
        pos.set(p.id, {
          p,
          x: startX + cIdx * (NODE_W + GAP_X),
          y,
          w: NODE_W,
          h: NODE_H,
        });
      });
    });

    // Parent-child edges & spouse edges
    const parentEdges = [];
    const spouseEdges = [];
    const seenSpouse = new Set();

    for (const node of pos.values()) {
      const p = node.p;
      for (const pid of [p.father_id, p.mother_id]) {
        if (pid && pos.has(pid)) {
          parentEdges.push({ from: pos.get(pid), to: node, q_key: p.q_key });
        }
      }
      for (const spId of p.spouse_ids || []) {
        if (pos.has(spId)) {
          const key = [p.id, spId].sort().join("|");
          if (!seenSpouse.has(key)) {
            seenSpouse.add(key);
            spouseEdges.push({ a: node, b: pos.get(spId) });
          }
        }
      }
    }

    return { pos, bands, parentEdges, spouseEdges, canvasW, canvasH };
  }

  function applyTreeTransform() {
    const stage = document.getElementById("treeStage");
    if (!stage) return;
    stage.style.transform = `translate(${treeCamera.x}px, ${treeCamera.y}px) scale(${treeCamera.scale})`;
    const zl = document.getElementById("treeZoomLabel");
    if (zl) zl.textContent = `${Math.round(treeCamera.scale * 100)}%`;
  }

  function focusTreeOnNode(personId, desiredScale = 0.95) {
    const vp = document.getElementById("treeViewport");
    const node = treeCamera.pos && treeCamera.pos.get(personId);
    if (!vp || !node) return;
    const rect = vp.getBoundingClientRect();
    treeCamera.scale = desiredScale;
    treeCamera.x = rect.width / 2 - (node.x + node.w / 2) * desiredScale;
    treeCamera.y = rect.height / 2 - (node.y + node.h / 2) * desiredScale;
    applyTreeTransform();
  }

  function fitTreeToView() {
    const vp = document.getElementById("treeViewport");
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const s = Math.min(0.92, Math.max(0.18, Math.min((rect.width - 60) / treeCamera.width, (rect.height - 60) / treeCamera.height)));
    treeCamera.scale = s;
    treeCamera.x = (rect.width - treeCamera.width * s) / 2;
    treeCamera.y = Math.max(20, (rect.height - treeCamera.height * s) / 2);
    applyTreeTransform();
  }

  function renderTreeView(preserveCamera = false) {
    const peopleList = getTreePeople();
    const main = document.getElementById("mainContent");

    if (!peopleList.length) {
      main.innerHTML = `<div class="empty-state"><h3>No matching people in the tree</h3><p>Try clearing your search or filters to view the family tree.</p></div>`;
      return;
    }

    const layout = computeTreeLayout(peopleList);
    treeCamera.pos = layout.pos;
    treeCamera.width = layout.canvasW;
    treeCamera.height = layout.canvasH;

    const trace = computeTraceSet(state.treeTraceId);
    const tracePerson = state.treeTraceId ? PEOPLE_BY_ID.get(state.treeTraceId) : null;

    // Build SVG edges
    const edgePaths = [];
    for (const e of layout.parentEdges) {
      const x1 = e.from.x + e.from.w / 2;
      const y1 = e.from.y + e.from.h;
      const x2 = e.to.x + e.to.w / 2;
      const y2 = e.to.y;
      const midY = (y1 + y2) / 2;

      let stroke = "var(--border-strong)";
      let opacity = 0.65;
      let width = 1.5;
      if (trace) {
        const bothInTrace =
          (e.from.p.id === trace.startId || trace.ancestors.has(e.from.p.id) || trace.descendants.has(e.from.p.id)) &&
          (e.to.p.id === trace.startId || trace.ancestors.has(e.to.p.id) || trace.descendants.has(e.to.p.id));
        if (bothInTrace) {
          stroke = "var(--accent)";
          opacity = 0.95;
          width = 2.6;
        } else {
          opacity = 0.1;
        }
      }
      edgePaths.push(`<path d="M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}" fill="none" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${width}" />`);
    }

    for (const s of layout.spouseEdges) {
      const left = s.a.x <= s.b.x ? s.a : s.b;
      const right = s.a.x <= s.b.x ? s.b : s.a;
      const sameRow = Math.abs(left.y - right.y) < 10;
      const x1 = sameRow ? left.x + left.w : left.x + left.w / 2;
      const y1 = left.y + left.h / 2;
      const x2 = sameRow ? right.x : right.x + right.w / 2;
      const y2 = right.y + right.h / 2;
      const op = trace ? 0.2 : 0.65;
      edgePaths.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--gold)" stroke-dasharray="4 3" stroke-width="1.6" stroke-opacity="${op}" />`);
    }

    const bandHtml = layout.bands
      .map(
        (b) => `<div class="tree-gen-band" style="top:${b.y}px; width:${layout.canvasW}px;">
          <span class="tree-gen-tag">${esc(b.genCode)} • ${b.count}</span>
        </div>`
      )
      .join("");

    const nodesHtml = [...layout.pos.values()]
      .map(({ p, x, y }) => {
        const q = getQ(p.q_key);
        const isSelected = state.activePersonId === p.id || state.treeTraceId === p.id;
        let cls = "tree-node";
        if (isSelected) cls += " selected";
        if (trace) {
          const inTrace = p.id === trace.startId || trace.ancestors.has(p.id) || trace.descendants.has(p.id);
          cls += inTrace ? " traced" : " dimmed";
        }
        const docCnt = (p.source_ids || []).length;
        const storyFlag = hasStory(p);
        return `<button type="button" class="${cls}" style="left:${x}px; top:${y}px;" data-open-person="${esc(p.id)}">
          <div class="tree-node-bar" style="background:${q.color}"></div>
          <div class="tree-node-name">${esc(p.display_name || p.full_name)}</div>
          ${p.hebrew_name ? `<div class="tree-node-hebrew hebrew">${esc(p.hebrew_name)}</div>` : ""}
          <div class="tree-node-meta">
            <span>${esc(lifespanLabel(p) || p.gen)}</span>
            <span class="tree-node-badges">
              ${storyFlag ? `<span class="mini-badge has-story" title="Has story">Story</span>` : ""}
              ${docCnt ? `<span class="mini-badge has-doc" title="${docCnt} linked source(s)">${docCnt} doc${docCnt > 1 ? "s" : ""}</span>` : ""}
            </span>
          </div>
        </button>`;
      })
      .join("");

    main.innerHTML = `
      <div class="tree-shell">
        <div class="tree-controls">
          <div class="tree-controls-left">
            <button type="button" class="btn-subtle ${state.treeScope === "direct" ? "active" : ""}" data-tree-scope="direct">Direct Ancestors</button>
            <button type="button" class="btn-subtle ${state.treeScope === "connected" ? "active" : ""}" data-tree-scope="connected">Full Connected Tree</button>
            <button type="button" class="btn-subtle ${state.treeScope === "all" ? "active" : ""}" data-tree-scope="all">All ${DATA.meta.total_people} People</button>
          </div>
          <div class="tree-controls-right">
            <button type="button" class="btn-subtle" id="treeFocusCoreBtn">Focus Moe &amp; Blima</button>
            <button type="button" class="btn-subtle" id="treeZoomOutBtn" aria-label="Zoom out">−</button>
            <span class="mono" id="treeZoomLabel" style="min-width:44px;text-align:center;">72%</span>
            <button type="button" class="btn-subtle" id="treeZoomInBtn" aria-label="Zoom in">+</button>
            <button type="button" class="btn-subtle" id="treeFitBtn">Fit All</button>
          </div>
        </div>
        <div class="tree-trace-banner ${trace ? "visible" : ""}" id="treeTraceBanner">
          ${
            trace && tracePerson
              ? `<div><strong>Tracing Lineage:</strong> ${esc(tracePerson.full_name)} — <strong>${trace.ancestors.size}</strong> direct ancestors &amp; <strong>${trace.descendants.size}</strong> descendants highlighted.</div>
                 <button type="button" class="btn-subtle" id="clearTraceBtn">Clear Trace</button>`
              : ""
          }
        </div>
        <div class="tree-viewport" id="treeViewport">
          <div class="tree-stage" id="treeStage" style="width:${layout.canvasW}px; height:${layout.canvasH}px;">
            ${bandHtml}
            <svg class="tree-edges-svg" width="${layout.canvasW}" height="${layout.canvasH}">${edgePaths.join("")}</svg>
            ${nodesHtml}
          </div>
          <div class="tree-legend">
            <span>Drag to pan • Scroll to zoom • Click any person for stories &amp; documents</span>
            <span>Showing <strong>${peopleList.length}</strong> people</span>
          </div>
        </div>
      </div>
    `;

    bindTreeInteractions();
    if (!preserveCamera) {
      if (state.treeTraceId && layout.pos.has(state.treeTraceId)) {
        focusTreeOnNode(state.treeTraceId, 0.9);
      } else if (layout.pos.has("FAM-004")) {
        focusTreeOnNode("FAM-004", 0.78);
      } else {
        fitTreeToView();
      }
    } else {
      applyTreeTransform();
    }
  }

  function bindTreeInteractions() {
    const vp = document.getElementById("treeViewport");
    if (!vp) return;

    let dragging = false;
    let moved = false;
    let sx = 0, sy = 0, ox = 0, oy = 0;

    vp.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest(".tree-node")) return; // let clicks on nodes fire cleanly
      dragging = true;
      moved = false;
      sx = e.clientX;
      sy = e.clientY;
      ox = treeCamera.x;
      oy = treeCamera.y;
      vp.classList.add("dragging");
      vp.setPointerCapture(e.pointerId);
    });

    vp.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      treeCamera.x = ox + dx;
      treeCamera.y = oy + dy;
      applyTreeTransform();
    });

    const endDrag = () => {
      dragging = false;
      vp.classList.remove("dragging");
    };
    vp.addEventListener("pointerup", endDrag);
    vp.addEventListener("pointercancel", endDrag);

    vp.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = vp.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const nextScale = Math.min(1.8, Math.max(0.16, treeCamera.scale * factor));
        const ratio = nextScale / treeCamera.scale;
        treeCamera.x = mx - (mx - treeCamera.x) * ratio;
        treeCamera.y = my - (my - treeCamera.y) * ratio;
        treeCamera.scale = nextScale;
        applyTreeTransform();
      },
      { passive: false }
    );

    document.querySelectorAll("[data-tree-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.treeScope = btn.dataset.treeScope;
        renderTreeView(false);
      });
    });

    document.getElementById("treeZoomInBtn")?.addEventListener("click", () => {
      treeCamera.scale = Math.min(1.8, treeCamera.scale * 1.2);
      applyTreeTransform();
    });
    document.getElementById("treeZoomOutBtn")?.addEventListener("click", () => {
      treeCamera.scale = Math.max(0.16, treeCamera.scale / 1.2);
      applyTreeTransform();
    });
    document.getElementById("treeFitBtn")?.addEventListener("click", fitTreeToView);
    document.getElementById("treeFocusCoreBtn")?.addEventListener("click", () => {
      if (treeCamera.pos.has("FAM-004")) focusTreeOnNode("FAM-004", 0.86);
      else fitTreeToView();
    });
    document.getElementById("clearTraceBtn")?.addEventListener("click", () => {
      state.treeTraceId = null;
      renderTreeView(true);
    });
  }

  // ---------- VIEW 2: GENERATIONAL ATLAS ----------
  function renderAtlasView() {
    const filtered = getFilteredPeople();
    const main = document.getElementById("mainContent");

    if (!filtered.length) {
      main.innerHTML = `<div class="empty-state"><h3>No matching relatives found</h3><p>Try adjusting your filters or search query.</p></div>`;
      return;
    }

    const byGen = new Map();
    for (const p of filtered) {
      if (!byGen.has(p.gen)) byGen.set(p.gen, []);
      byGen.get(p.gen).push(p);
    }

    const visibleGens = DATA.generations.filter((g) => byGen.has(g.gen_code));

    const jumpBar = `<div class="gen-jump-bar">${visibleGens
      .map(
        (g) => `<button type="button" class="gen-jump-pill" data-jump-gen="gen-sec-${esc(g.gen_code)}">${esc(g.gen_code)} (${byGen.get(g.gen_code).length})</button>`
      )
      .join("")}</div>`;

    const sections = visibleGens
      .map((g) => {
        const list = byGen.get(g.gen_code);
        list.sort((a, b) => getQ(a.q_key).xOrder - getQ(b.q_key).xOrder || a.full_name.localeCompare(b.full_name));

        const cards = list
          .map((p) => {
            const q = getQ(p.q_key);
            const docCnt = (p.source_ids || []).length;
            const snippet = p.bio || (p.stories && p.stories[0] ? p.stories[0].markdown.replace(/[*`\[\]]/g, "") : "");
            const isVerif = /primary|verified/i.test(p.verification || "");
            const isCand = /candidate/i.test(p.verification || "");

            return `<button type="button" class="person-card" id="atlas-card-${esc(p.id)}" data-open-person="${esc(p.id)}">
              <div class="pc-top">
                <div>
                  <div class="pc-name">${esc(p.full_name)}</div>
                  ${p.hebrew_name ? `<div class="pc-hebrew hebrew">${esc(p.hebrew_name)}</div>` : ""}
                </div>
                <span class="pc-id">${esc(p.id)}</span>
              </div>
              <div class="pc-rel">
                <span class="q-dot" style="background:${q.color};margin-right:5px;"></span>${esc(p.relationship || p.branch || q.short)}
              </div>
              <div class="pc-vitals">
                ${p.birth ? `<span><strong>Born:</strong> ${esc(p.birth)}</span>` : ""}
                ${p.passing ? `<span><strong>Passed:</strong> ${esc(p.passing)}</span>` : ""}
                ${p.location ? `<span><strong>Location:</strong> ${esc(p.location)}</span>` : ""}
              </div>
              ${snippet ? `<div class="pc-snippet">${esc(snippet.slice(0, 180))}</div>` : ""}
              <div class="pc-footer">
                <div class="tag-row">
                  ${isVerif ? `<span class="pill verified">Primary Verified</span>` : isCand ? `<span class="pill candidate">Candidate</span>` : `<span class="pill">${esc(p.verification || p.living)}</span>`}
                  ${p.is_direct_ancestor ? `<span class="pill gold">Direct Ancestor</span>` : ""}
                  ${docCnt ? `<span class="pill accent">${docCnt} Source${docCnt > 1 ? "s" : ""}</span>` : ""}
                </div>
              </div>
            </button>`;
          })
          .join("");

        return `<section class="gen-section" id="gen-sec-${esc(g.gen_code)}">
          <div class="gen-header">
            <h2 class="gen-title">${esc(g.label)}</h2>
            <span class="gen-meta">${esc(g.era)} • ${list.length} ${list.length === 1 ? "person" : "people"}</span>
          </div>
          <div class="people-grid">${cards}</div>
        </section>`;
      })
      .join("");

    main.innerHTML = jumpBar + sections;
    main.querySelectorAll("[data-jump-gen]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.jumpGen)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  // ---------- VIEW 3: PEOPLE DIRECTORY TABLE ----------
  function renderDirectoryView() {
    const filtered = getFilteredPeople();
    const main = document.getElementById("mainContent");

    if (!filtered.length) {
      main.innerHTML = `<div class="empty-state"><h3>No matching records in Directory</h3><p>Try clearing filters to browse all ${DATA.meta.total_people} people.</p></div>`;
      return;
    }

    const { col, dir } = state.dirSort;
    const mult = dir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let va = a[col];
      let vb = b[col];
      if (col === "sources") {
        va = (a.source_ids || []).length;
        vb = (b.source_ids || []).length;
      }
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * mult;
      return String(va || "").localeCompare(String(vb || "")) * mult;
    });

    const arrow = (c) => (col === c ? (dir === "asc" ? " ↑" : " ↓") : "");

    const rowsHtml = filtered
      .map((p) => {
        const q = getQ(p.q_key);
        const docCnt = (p.source_ids || []).length;
        return `<tr data-open-person="${esc(p.id)}">
          <td class="mono">${esc(p.id)}</td>
          <td>
            <div style="font-weight:600;">${esc(p.full_name)}</div>
            ${p.hebrew_name ? `<div class="hebrew" style="font-size:0.84rem;color:var(--ink-secondary);">${esc(p.hebrew_name)}</div>` : ""}
          </td>
          <td><span class="pill">${esc(p.gen)}</span></td>
          <td><span class="q-dot" style="background:${q.color};margin-right:6px;"></span>${esc(q.short)}</td>
          <td>${esc(p.birth || "—")}</td>
          <td>${esc(p.location || "—")}</td>
          <td>${esc(p.living)}</td>
          <td>${docCnt ? `<span class="pill accent">${docCnt}</span>` : "—"}</td>
        </tr>`;
      })
      .join("");

    main.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th data-sort="id">ID${arrow("id")}</th>
              <th data-sort="full_name">Name${arrow("full_name")}</th>
              <th data-sort="gen_order">Gen${arrow("gen_order")}</th>
              <th data-sort="quadrant">Lineage${arrow("quadrant")}</th>
              <th data-sort="birth">Birth${arrow("birth")}</th>
              <th data-sort="location">Origin / Location${arrow("location")}</th>
              <th data-sort="living">Status${arrow("living")}</th>
              <th data-sort="sources">Docs${arrow("sources")}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    main.querySelectorAll("th[data-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        const c = th.dataset.sort;
        if (state.dirSort.col === c) {
          state.dirSort.dir = state.dirSort.dir === "asc" ? "desc" : "asc";
        } else {
          state.dirSort = { col: c, dir: c === "gen_order" || c === "sources" ? "desc" : "asc" };
        }
        renderDirectoryView();
      });
    });
  }

  // ---------- VIEW 4: DOCUMENT ARCHIVE GALLERY ----------
  function renderArchiveView() {
    const main = document.getElementById("mainContent");
    const qTerm = state.search.trim().toLowerCase();

    const folders = [...new Set((DATA.archive_files || []).map((f) => f.folder))].sort();

    let itemsHtml = "";
    let countLabel = "";

    if (state.archiveMode === "sources") {
      let list = (DATA.sources || []).filter((s) => {
        if (state.archiveType === "image" && !s.assets.some((a) => a.asset_type === "image")) return false;
        if (state.archiveType === "pdf" && !s.assets.some((a) => a.asset_type === "pdf")) return false;
        if (state.archiveType === "doc" && !s.assets.some((a) => a.asset_type === "doc")) return false;
        if (state.archiveType === "external" && !(s.external_urls && s.external_urls.length)) return false;
        if (qTerm) {
          const blob = `${s.id} ${s.title} ${s.names} ${s.type} ${s.repo} ${s.summary} ${s.date}`.toLowerCase();
          if (!blob.includes(qTerm)) return false;
        }
        return true;
      });
      countLabel = `${list.length} Primary Source Citations`;

      itemsHtml = list
        .map((s) => {
          const firstAsset = s.assets && s.assets.find((a) => a.asset_path);
          const hasImg = firstAsset && firstAsset.thumb_path;
          const badge = firstAsset ? firstAsset.asset_type.toUpperCase() : s.external_urls.length ? "WEB LINK" : "CITATION";
          return `<div class="doc-card" data-open-source="${esc(s.id)}">
            <div class="doc-thumb-wrap">
              ${
                hasImg
                  ? `<img src="${esc(firstAsset.thumb_path)}" alt="${esc(s.title)}" loading="lazy" />`
                  : `<div class="doc-type-placeholder">
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      <span>${esc(s.type || "Archival Source")}</span>
                    </div>`
              }
              <span class="doc-type-badge">${esc(badge)}</span>
            </div>
            <div class="doc-card-body">
              <div class="mono" style="color:var(--accent);">${esc(s.id)} • ${esc(s.date || "Undated")}</div>
              <div class="doc-card-title">${esc(s.title)}</div>
              <div class="doc-card-summary">${esc(s.summary || s.repo)}</div>
              <div class="doc-card-meta">
                <span>${esc(s.person_ids.length)} linked ${s.person_ids.length === 1 ? "person" : "people"}</span>
                <span>${esc(s.confidence || "")}</span>
              </div>
            </div>
          </div>`;
        })
        .join("");
    } else {
      let files = (DATA.archive_files || []).filter((f) => {
        if (!f.asset_path) return false;
        if (state.archiveFolder !== "all" && f.folder !== state.archiveFolder) return false;
        if (state.archiveType !== "all" && f.asset_type !== state.archiveType) return false;
        if (qTerm) {
          const blob = `${f.name} ${f.folder} ${(f.source_ids || []).join(" ")} ${(f.person_ids || []).join(" ")}`.toLowerCase();
          if (!blob.includes(qTerm)) return false;
        }
        return true;
      });
      countLabel = `${files.length} Synced Archival Files`;

      itemsHtml = files
        .map((f) => {
          return `<div class="doc-card" data-open-file="${esc(f.drive_id)}">
            <div class="doc-thumb-wrap">
              ${
                f.thumb_path
                  ? `<img src="${esc(f.thumb_path)}" alt="${esc(f.name)}" loading="lazy" />`
                  : `<div class="doc-type-placeholder">
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      <span>${esc(f.asset_type.toUpperCase())}</span>
                    </div>`
              }
              <span class="doc-type-badge">${esc(f.asset_type.toUpperCase())}</span>
            </div>
            <div class="doc-card-body">
              <div class="mono" style="color:var(--ink-muted);">${esc(f.folder)}</div>
              <div class="doc-card-title">${esc(f.name.replace(/\.[^.]+$/, "").replace(/_/g, " "))}</div>
              <div class="doc-card-meta">
                <span>${f.source_ids.length ? esc(f.source_ids.join(", ")) : "Archival Scan"}</span>
                <span>${f.person_ids.length ? `${f.person_ids.length} linked` : ""}</span>
              </div>
            </div>
          </div>`;
        })
        .join("");
    }

    main.innerHTML = `
      <div class="archive-subbar">
        <div class="chip-group">
          <button type="button" class="btn-subtle ${state.archiveMode === "sources" ? "active" : ""}" data-arch-mode="sources">Primary Sources (${DATA.sources.length})</button>
          <button type="button" class="btn-subtle ${state.archiveMode === "files" ? "active" : ""}" data-arch-mode="files">All Archival Scans &amp; Files (${DATA.meta.local_docs_count})</button>
        </div>
        <div class="chip-group">
          ${
            state.archiveMode === "files"
              ? `<select id="archFolderSel" class="filter-select">
                  <option value="all">All Folders</option>
                  ${folders.map((fl) => `<option value="${esc(fl)}" ${state.archiveFolder === fl ? "selected" : ""}>${esc(fl)}</option>`).join("")}
                </select>`
              : ""
          }
          <select id="archTypeSel" class="filter-select">
            <option value="all" ${state.archiveType === "all" ? "selected" : ""}>All Types</option>
            <option value="image" ${state.archiveType === "image" ? "selected" : ""}>Archival Scans (Images)</option>
            <option value="doc" ${state.archiveType === "doc" ? "selected" : ""}>Transcripts &amp; Docs</option>
            <option value="pdf" ${state.archiveType === "pdf" ? "selected" : ""}>PDF Documents</option>
            ${state.archiveMode === "sources" ? `<option value="external" ${state.archiveType === "external" ? "selected" : ""}>External Archive Links</option>` : ""}
          </select>
          <span style="font-size:0.82rem;color:var(--ink-muted);">${esc(countLabel)}</span>
        </div>
      </div>
      ${itemsHtml ? `<div class="archive-grid">${itemsHtml}</div>` : `<div class="empty-state"><h3>No documents match this filter</h3><p>Try switching document type or clearing your search.</p></div>`}
    `;

    main.querySelectorAll("[data-arch-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.archiveMode = btn.dataset.archMode;
        state.archiveType = "all";
        renderArchiveView();
      });
    });
    document.getElementById("archFolderSel")?.addEventListener("change", (e) => {
      state.archiveFolder = e.target.value;
      renderArchiveView();
    });
    document.getElementById("archTypeSel")?.addEventListener("change", (e) => {
      state.archiveType = e.target.value;
      renderArchiveView();
    });
  }

  // ---------- VIEW 5: FAMILY CHRONICLES (STORIES) ----------
  function renderChroniclesView() {
    const main = document.getElementById("mainContent");
    const chronicles = DATA.chronicles || [];
    if (!chronicles.length) {
      main.innerHTML = `<div class="empty-state"><h3>No chronicles synced yet</h3></div>`;
      return;
    }

    const active = chronicles.find((c) => c.q_key === state.chronicleKey) || chronicles[0];
    state.chronicleKey = active.q_key;

    const sidebar = chronicles
      .map((c) => {
        const q = getQ(c.q_key);
        return `<button type="button" class="chronicle-nav-btn ${c.q_key === active.q_key ? "active" : ""}" data-chronicle="${esc(c.q_key)}">
          <div class="chronicle-nav-title"><span class="q-dot" style="background:${q.color};margin-right:7px;"></span>${esc(c.title)}</div>
          <div class="chronicle-nav-sub">${esc(c.subtitle)}</div>
          <div class="mono" style="margin-top:6px;color:var(--ink-muted);">${c.word_count.toLocaleString()} words</div>
        </button>`;
      })
      .join("");

    main.innerHTML = `
      <div class="chronicles-layout">
        <aside class="chronicle-sidebar">${sidebar}</aside>
        <article class="chronicle-article prose">
          ${renderMarkdown(active.markdown)}
        </article>
      </div>
    `;

    main.querySelectorAll("[data-chronicle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chronicleKey = btn.dataset.chronicle;
        renderChroniclesView();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  // ---------- VIEW 6: YAHRZEITS, GAPS & RULED-OUT RECORDS ----------
  function renderMemorialsView() {
    const main = document.getElementById("mainContent");
    const subtabs = `
      <div class="subtabs">
        <button type="button" class="btn-subtle ${state.memorialTab === "yahrzeits" ? "active" : ""}" data-mem-tab="yahrzeits">Yahrzeit Calendar (${DATA.yahrzeits.length})</button>
        <button type="button" class="btn-subtle ${state.memorialTab === "gaps" ? "active" : ""}" data-mem-tab="gaps">Open Research Gaps (${DATA.gaps.length})</button>
        <button type="button" class="btn-subtle ${state.memorialTab === "ruled_out" ? "active" : ""}" data-mem-tab="ruled_out">Ruled-Out Records (${DATA.ruled_out.length})</button>
      </div>
    `;

    let body = "";
    if (state.memorialTab === "yahrzeits") {
      body = `<div class="card-list">${DATA.yahrzeits
        .map(
          (y) => `<div class="info-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
              <div class="info-card-title">${esc(y.full_name)}</div>
              <span class="pill gold">${esc(y.hebrew_yahrzeit || y.english_date)}</span>
            </div>
            ${y.hebrew_name ? `<div class="hebrew" style="color:var(--ink-secondary);">${esc(y.hebrew_name)}</div>` : ""}
            <div style="font-size:0.83rem;color:var(--ink-secondary);">
              ${y.gregorian_passing ? `<div><strong>Passing:</strong> ${esc(y.gregorian_passing)}</div>` : ""}
              ${y.resting_place ? `<div><strong>Resting Place:</strong> ${esc(y.resting_place)}</div>` : ""}
              ${y.branch ? `<div><strong>Lineage:</strong> ${esc(y.branch)}</div>` : ""}
            </div>
            ${y.notes ? `<div style="font-size:0.8rem;color:var(--ink-muted);">${esc(y.notes)}</div>` : ""}
            ${
              y.person_id && PEOPLE_BY_ID.has(y.person_id)
                ? `<div style="margin-top:auto;padding-top:6px;"><button type="button" class="btn-subtle" data-open-person="${esc(y.person_id)}">Open Dossier (${esc(y.person_id)}) →</button></div>`
                : ""
            }
          </div>`
        )
        .join("")}</div>`;
    } else if (state.memorialTab === "gaps") {
      body = `<div class="card-list">${DATA.gaps
        .map(
          (g) => `<div class="info-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
              <span class="mono" style="color:var(--accent);">${esc(g.id)}</span>
              <span class="pill ${/high/i.test(g.priority) ? "candidate" : ""}">${esc(g.priority || "Open")} • ${esc(g.status)}</span>
            </div>
            <div class="info-card-title">${esc(g.full_name)}</div>
            <div style="font-size:0.85rem;">${esc(g.question)}</div>
            ${g.archives ? `<div style="font-size:0.8rem;color:var(--ink-muted);"><strong>Target Archives:</strong> ${esc(g.archives)}</div>` : ""}
            ${g.notes ? `<div style="font-size:0.8rem;color:var(--ink-secondary);">${esc(g.notes)}</div>` : ""}
            ${
              g.person_ids.length
                ? `<div class="tag-row" style="margin-top:auto;padding-top:6px;">${g.person_ids
                    .filter((id) => PEOPLE_BY_ID.has(id))
                    .map((id) => `<button type="button" class="fam-inline-link" data-open-person="${esc(id)}">${esc(id)}</button>`)
                    .join("")}</div>`
                : ""
            }
          </div>`
        )
        .join("")}</div>`;
    } else {
      body = `<div class="card-list">${DATA.ruled_out
        .map(
          (r) => `<div class="info-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
              <span class="mono" style="color:var(--danger);">${esc(r.id)}</span>
              <span class="pill">Ruled Out ${esc(r.date)}</span>
            </div>
            <div class="info-card-title">${esc(r.target)}</div>
            <div style="font-size:0.84rem;"><strong>Disproven Record:</strong> ${esc(r.disproven)}</div>
            <div style="font-size:0.83rem;color:var(--ink-secondary);"><strong>Why Ruled Out:</strong> ${esc(r.reason)}</div>
            ${r.alternative ? `<div style="font-size:0.82rem;color:var(--success);"><strong>Confirmed Alternative:</strong> ${esc(r.alternative)}</div>` : ""}
          </div>`
        )
        .join("")}</div>`;
    }

    main.innerHTML = subtabs + body;
    main.querySelectorAll("[data-mem-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.memorialTab = btn.dataset.memTab;
        renderMemorialsView();
      });
    });
  }

  // ---------- PERSON DOSSIER SLIDE-OVER DRAWER ----------
  function renderRelativeBtn(person, roleLabel) {
    return `<button type="button" class="rel-btn" data-open-person="${esc(person.id)}">
      <div>
        <div class="rel-role">${esc(roleLabel)}</div>
        <div class="rel-name">${esc(person.display_name || person.full_name)}</div>
      </div>
    </button>`;
  }

  function openDossier(personId, pushHash = true) {
    const p = PEOPLE_BY_ID.get(personId);
    if (!p) return;
    state.activePersonId = personId;
    if (pushHash) {
      history.replaceState(null, "", `#person/${personId}`);
    }

    const q = getQ(p.q_key);
    document.getElementById("dossierBadges").innerHTML = `
      <span class="pill" style="background:${q.bg};color:${q.color};">${esc(q.short)}</span>
      <span class="pill">${esc(p.gen)}</span>
      <span class="pill mono">${esc(p.id)}</span>
      ${p.is_direct_ancestor ? `<span class="pill gold">Direct Ancestor</span>` : ""}
      <span class="pill ${/primary|verified/i.test(p.verification) ? "verified" : /candidate/i.test(p.verification) ? "candidate" : ""}">${esc(p.verification || p.living)}</span>
    `;
    document.getElementById("dossierName").textContent = p.full_name;
    document.getElementById("dossierHebrew").textContent = p.hebrew_name || "";

    document.getElementById("dossierActions").innerHTML = `
      <button type="button" class="btn-primary" id="dossierTraceBtn">Trace Lineage in Tree</button>
      <button type="button" class="btn-subtle" id="dossierAtlasBtn">Locate in Atlas</button>
      <button type="button" class="btn-subtle" id="dossierCopyLinkBtn">Copy Shareable Link</button>
    `;

    // Vitals grid
    const vitals = [
      ["Relationship", p.relationship],
      ["Branch", p.branch],
      ["Birth", p.birth],
      ["Passing / Yahrzeit", p.passing || p.hebrew_yahrzeit],
      ["Hebrew Yahrzeit", p.hebrew_yahrzeit],
      ["Resting Place", p.resting_place],
      ["Origin & Locations", p.location],
      ["Birth Surname", p.birth_surname],
      ["Status", p.living],
      ["Life Archive ID", p.life_archive_id],
    ].filter(([, v]) => Boolean(v));

    // Family constellation
    const parents = [
      p.father_id && PEOPLE_BY_ID.get(p.father_id) ? renderRelativeBtn(PEOPLE_BY_ID.get(p.father_id), "Father") : "",
      p.mother_id && PEOPLE_BY_ID.get(p.mother_id) ? renderRelativeBtn(PEOPLE_BY_ID.get(p.mother_id), "Mother") : "",
    ].filter(Boolean);

    const spouses = (p.spouse_ids || [])
      .map((id) => PEOPLE_BY_ID.get(id))
      .filter(Boolean)
      .map((sp) => renderRelativeBtn(sp, "Spouse / Partner"));

    const siblings = getSiblings(p).map((sb) => renderRelativeBtn(sb, "Sibling"));
    const children = (p.children_ids || [])
      .map((id) => PEOPLE_BY_ID.get(id))
      .filter(Boolean)
      .map((ch) => renderRelativeBtn(ch, "Child"));

    // Stories
    const storyBlocks = [];
    if (p.bio) {
      storyBlocks.push(`<div class="story-box"><div class="story-source-tag">Biographical Summary</div><div>${linkifyFamIds(esc(p.bio))}</div></div>`);
    }
    for (const st of p.stories || []) {
      storyBlocks.push(`<div class="story-box">
        <div class="story-source-tag">${esc(st.source_doc)}${st.section ? ` — ${esc(st.section)}` : ""}</div>
        <div class="prose">${renderMarkdown(st.markdown)}</div>
      </div>`);
    }

    // Linked Primary Sources
    const sourcesHtml = (p.source_ids || [])
      .map((sid) => SOURCES_BY_ID.get(sid))
      .filter(Boolean)
      .map((s) => {
        const assetBtns = (s.assets || [])
          .filter((a) => a.asset_path)
          .map((a) => {
            if (a.thumb_path) {
              return `<button type="button" class="source-thumb-btn" data-open-file="${esc(a.drive_id)}" data-src-ctx="${esc(s.id)}">
                <img src="${esc(a.thumb_path)}" alt="${esc(a.name)}" />
                <span>View Scan</span>
              </button>`;
            }
            return `<button type="button" class="source-thumb-btn" data-open-file="${esc(a.drive_id)}" data-src-ctx="${esc(s.id)}">
              <span>Open ${esc(a.asset_type.toUpperCase())}</span>
            </button>`;
          })
          .join("");

        const extBtns = (s.external_urls || [])
          .map((u, idx) => {
            let host = "External Link";
            try {
              host = new URL(u).hostname.replace(/^www\./, "");
            } catch {}
            return `<a class="btn-subtle" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host)}${s.external_urls.length > 1 ? ` #${idx + 1}` : ""} ↗</a>`;
          })
          .join("");

        return `<div class="source-item">
          <div class="source-item-head">
            <div>
              <div class="source-item-title">${esc(s.title)}</div>
              <div class="source-item-meta"><span class="mono">${esc(s.id)}</span> • ${esc(s.type || "Record")} ${s.date ? `• ${esc(s.date)}` : ""} ${s.repo ? `• ${esc(s.repo)}` : ""}</div>
            </div>
            ${s.confidence ? `<span class="pill verified">${esc(s.confidence)}</span>` : ""}
          </div>
          ${s.summary ? `<div class="source-item-summary">${esc(s.summary)}</div>` : ""}
          ${assetBtns || extBtns ? `<div class="source-assets-row">${assetBtns}${extBtns}</div>` : ""}
        </div>`;
      })
      .join("");

    // Open Research Gaps
    const gapsHtml = (p.gap_ids || [])
      .map((gid) => GAPS_BY_ID.get(gid))
      .filter(Boolean)
      .map(
        (g) => `<div class="source-item">
          <div class="source-item-head">
            <span class="mono" style="color:var(--warn);">${esc(g.id)} • ${esc(g.status)}</span>
            <span class="pill candidate">${esc(g.priority)}</span>
          </div>
          <div class="source-item-summary">${esc(g.question)}</div>
        </div>`
      )
      .join("");

    document.getElementById("dossierBody").innerHTML = `
      <section>
        <h3 class="drawer-section-title">Vital Facts</h3>
        <div class="vitals-grid">
          ${vitals.map(([k, v]) => `<div class="vital-box"><div class="vital-label">${esc(k)}</div><div class="vital-val">${esc(v)}</div></div>`).join("")}
        </div>
      </section>

      ${
        storyBlocks.length
          ? `<section>
              <h3 class="drawer-section-title">Stories &amp; Family Narrative</h3>
              <div style="display:flex;flex-direction:column;gap:10px;">${storyBlocks.join("")}</div>
            </section>`
          : ""
      }

      ${
        parents.length || spouses.length || siblings.length || children.length
          ? `<section>
              <h3 class="drawer-section-title">Family Connections</h3>
              <div class="relatives-group">
                ${parents.length ? `<div class="rel-chips">${parents.join("")}</div>` : ""}
                ${spouses.length ? `<div class="rel-chips">${spouses.join("")}</div>` : ""}
                ${siblings.length ? `<div class="rel-chips">${siblings.join("")}</div>` : ""}
                ${children.length ? `<div class="rel-chips">${children.join("")}</div>` : ""}
              </div>
            </section>`
          : ""
      }

      <section>
        <h3 class="drawer-section-title"><span>Linked Archival Documents &amp; Sources</span><span>${(p.source_ids || []).length}</span></h3>
        ${
          sourcesHtml
            ? `<div class="dossier-sources-list">${sourcesHtml}</div>`
            : `<div style="font-size:0.85rem;color:var(--ink-muted);">No primary source citations linked yet.</div>`
        }
      </section>

      ${
        gapsHtml
          ? `<section>
              <h3 class="drawer-section-title">Active Research Questions</h3>
              <div class="dossier-sources-list">${gapsHtml}</div>
            </section>`
          : ""
      }
    `;

    document.getElementById("dossierTraceBtn").addEventListener("click", () => {
      state.treeTraceId = personId;
      // Ensure the person is visible in tree scope
      if (state.treeScope === "direct" && !p.is_direct_ancestor && !p.is_root) {
        state.treeScope = "connected";
      }
      closeDossier(false);
      switchView("tree");
      setTimeout(() => focusTreeOnNode(personId, 0.92), 30);
    });

    document.getElementById("dossierAtlasBtn").addEventListener("click", () => {
      closeDossier(false);
      resetFilters(false);
      switchView("atlas");
      setTimeout(() => {
        const card = document.getElementById(`atlas-card-${personId}`);
        if (card) {
          card.scrollIntoView({ behavior: "smooth", block: "center" });
          card.style.outline = "3px solid var(--accent)";
          setTimeout(() => (card.style.outline = ""), 2200);
        }
      }, 40);
    });

    document.getElementById("dossierCopyLinkBtn").addEventListener("click", () => {
      const url = `${window.location.origin}${window.location.pathname}#person/${personId}`;
      navigator.clipboard?.writeText(url).then(
        () => showToast(`Copied link for ${p.display_name || p.full_name}`),
        () => showToast(url)
      );
    });

    document.getElementById("dossierBackdrop").classList.add("open");
    document.getElementById("dossierBody").scrollTop = 0;
  }

  function closeDossier(clearHash = true) {
    document.getElementById("dossierBackdrop").classList.remove("open");
    state.activePersonId = null;
    if (clearHash && window.location.hash.startsWith("#person/")) {
      history.replaceState(null, "", `#${state.view}`);
    }
  }

  // ---------- ARCHIVAL DOCUMENT LIGHTBOX / READER ----------
  async function openLightboxForFile(driveId, srcContextId = null) {
    const file = (DATA.archive_files || []).find((f) => f.drive_id === driveId);
    const src = srcContextId ? SOURCES_BY_ID.get(srcContextId) : (file && file.source_ids[0] ? SOURCES_BY_ID.get(file.source_ids[0]) : null);

    if (!file && !src) return;

    const title = src ? `${src.id} — ${src.title}` : file.name.replace(/\.[^.]+$/, "").replace(/_/g, " ");
    const sub = [file?.folder, src?.date, src?.repo].filter(Boolean).join(" • ");

    document.getElementById("lightboxTitle").textContent = title;
    document.getElementById("lightboxSub").textContent = sub;

    const body = document.getElementById("lightboxBody");
    const ctrls = document.getElementById("lightboxControls");
    const foot = document.getElementById("lightboxFoot");
    state.lightboxZoom = 1;

    let ctrlHtml = "";
    if (file && file.asset_type === "image" && file.asset_path) {
      ctrlHtml += `
        <button type="button" class="btn-subtle" id="lbZoomOut">−</button>
        <button type="button" class="btn-subtle" id="lbZoomReset">Fit</button>
        <button type="button" class="btn-subtle" id="lbZoomIn">+</button>
        <a class="btn-subtle" href="${esc(file.asset_path)}" target="_blank" rel="noopener">Raw File ↗</a>
      `;
      body.innerHTML = `<div class="lightbox-img-stage"><img id="lbImage" src="${esc(file.asset_path)}" alt="${esc(title)}" /></div>`;
    } else if (file && file.asset_type === "pdf" && file.asset_path) {
      ctrlHtml += `<a class="btn-subtle" href="${esc(file.asset_path)}" target="_blank" rel="noopener">Open PDF in Tab ↗</a>`;
      body.innerHTML = `<iframe class="lightbox-pdf" src="${esc(file.asset_path)}" title="${esc(title)}"></iframe>`;
    } else if (file && file.asset_type === "doc" && file.asset_path) {
      body.innerHTML = `<div class="lightbox-doc-reader prose"><p>Loading archival transcript…</p></div>`;
      fetch(file.asset_path)
        .then((r) => r.text())
        .then((md) => {
          body.innerHTML = `<div class="lightbox-doc-reader prose">${renderMarkdown(md)}</div>`;
        })
        .catch(() => {
          body.innerHTML = `<div class="lightbox-doc-reader"><p>Could not load document transcript.</p></div>`;
        });
    } else if (src) {
      const links = (src.external_urls || [])
        .map((u) => `<a class="btn-primary" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Open External Archive ↗</a>`)
        .join(" ");
      body.innerHTML = `<div class="lightbox-doc-reader prose">
        <h2>${esc(src.title)}</h2>
        <p><strong>Repository:</strong> ${esc(src.repo || "—")} &nbsp;|&nbsp; <strong>Date:</strong> ${esc(src.date || "—")} &nbsp;|&nbsp; <strong>Confidence:</strong> ${esc(src.confidence || "—")}</p>
        <p>${esc(src.summary || "Archival source citation.")}</p>
        ${src.raw_citation ? `<p class="mono" style="word-break:break-all;">${esc(src.raw_citation)}</p>` : ""}
        <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap;">${links}</div>
      </div>`;
    }

    ctrlHtml += `<button type="button" class="icon-btn" id="lbCloseBtn" aria-label="Close document viewer">&times;</button>`;
    ctrls.innerHTML = ctrlHtml;

    // Footer: linked people chips
    const pids = [...new Set([...(src?.person_ids || []), ...(file?.person_ids || [])])].filter((id) => PEOPLE_BY_ID.has(id));
    foot.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span style="color:var(--ink-muted);font-weight:600;">Documented People:</span>
        ${
          pids.length
            ? pids
                .slice(0, 14)
                .map((id) => {
                  const person = PEOPLE_BY_ID.get(id);
                  return `<button type="button" class="fam-inline-link" data-lb-person="${esc(id)}">${esc(person.display_name || person.full_name)}</button>`;
                })
                .join("") + (pids.length > 14 ? `<span class="mono">+${pids.length - 14} more</span>` : "")
            : `<span style="color:var(--ink-muted);">Archival collection record</span>`
        }
      </div>
      ${src?.summary ? `<div style="color:var(--ink-secondary);max-width:520px;">${esc(src.summary.slice(0, 160))}${src.summary.length > 160 ? "…" : ""}</div>` : ""}
    `;

    document.getElementById("lightboxBackdrop").classList.add("open");

    // Wire lightbox zoom controls
    const img = document.getElementById("lbImage");
    const applyZoom = () => {
      if (!img) return;
      if (state.lightboxZoom <= 1) {
        img.classList.remove("zoomed");
        img.style.width = "";
      } else {
        img.classList.add("zoomed");
        img.style.width = `${Math.round(state.lightboxZoom * 100)}%`;
      }
    };
    img?.addEventListener("click", () => {
      state.lightboxZoom = state.lightboxZoom > 1 ? 1 : 1.85;
      applyZoom();
    });
    document.getElementById("lbZoomIn")?.addEventListener("click", () => {
      state.lightboxZoom = Math.min(3.5, state.lightboxZoom + 0.4);
      applyZoom();
    });
    document.getElementById("lbZoomOut")?.addEventListener("click", () => {
      state.lightboxZoom = Math.max(1, state.lightboxZoom - 0.4);
      applyZoom();
    });
    document.getElementById("lbZoomReset")?.addEventListener("click", () => {
      state.lightboxZoom = 1;
      applyZoom();
    });
    document.getElementById("lbCloseBtn")?.addEventListener("click", closeLightbox);
    foot.querySelectorAll("[data-lb-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeLightbox();
        openDossier(btn.dataset.lbPerson);
      });
    });
  }

  function openLightboxForSource(sourceId) {
    const src = SOURCES_BY_ID.get(sourceId);
    if (!src) return;
    const firstAsset = (src.assets || []).find((a) => a.asset_path);
    openLightboxForFile(firstAsset ? firstAsset.drive_id : null, sourceId);
  }

  function closeLightbox() {
    document.getElementById("lightboxBackdrop").classList.remove("open");
  }

  // ---------- GLOBAL INSTANT SEARCH DROPDOWN ----------
  function renderSearchDropdown() {
    const q = state.search.trim().toLowerCase();
    const dd = document.getElementById("searchDropdown");
    document.getElementById("searchClearBtn").hidden = !q;
    document.getElementById("searchKbd").hidden = Boolean(q);

    if (!q || q.length < 2) {
      dd.classList.remove("open");
      return;
    }

    const terms = q.split(/\s+/);
    const matchedPeople = [];
    for (const p of DATA.people) {
      const blob = SEARCH_INDEX.get(p.id) || "";
      if (terms.every((t) => blob.includes(t))) {
        // Prioritize name hits over body hits
        const nameHit = `${p.full_name} ${p.hebrew_name} ${p.id}`.toLowerCase().includes(q);
        matchedPeople.push({ p, score: nameHit ? 2 : 1 });
      }
    }
    matchedPeople.sort((a, b) => b.score - a.score || b.p.gen_order - a.p.gen_order);

    const matchedSources = (DATA.sources || []).filter((s) => {
      const blob = `${s.id} ${s.title} ${s.names} ${s.summary}`.toLowerCase();
      return terms.every((t) => blob.includes(t));
    });

    if (!matchedPeople.length && !matchedSources.length) {
      dd.innerHTML = `<div class="sd-empty">No people or archival records match “${esc(state.search)}”.</div>`;
      dd.classList.add("open");
      return;
    }

    let html = "";
    if (matchedPeople.length) {
      html += `<div class="sd-group-label">People (${matchedPeople.length})</div>`;
      html += matchedPeople
        .slice(0, 8)
        .map(
          ({ p }) => `<button type="button" class="sd-item" data-sd-person="${esc(p.id)}">
            <div>
              <div class="sd-item-title">${esc(p.full_name)} ${p.hebrew_name ? `<span class="hebrew" style="font-weight:400;color:var(--ink-secondary);margin-left:6px;">${esc(p.hebrew_name)}</span>` : ""}</div>
              <div class="sd-item-meta">${esc(p.gen)} • ${esc(p.relationship || p.branch)} ${p.location ? `• ${esc(p.location.slice(0, 42))}` : ""}</div>
            </div>
            <span class="mono" style="color:var(--ink-muted);">${esc(p.id)}</span>
          </button>`
        )
        .join("");
    }
    if (matchedSources.length) {
      html += `<div class="sd-group-label">Primary Sources (${matchedSources.length})</div>`;
      html += matchedSources
        .slice(0, 5)
        .map(
          (s) => `<button type="button" class="sd-item" data-sd-source="${esc(s.id)}">
            <div>
              <div class="sd-item-title">${esc(s.title)}</div>
              <div class="sd-item-meta">${esc(s.type || "Record")} ${s.date ? `• ${esc(s.date)}` : ""}</div>
            </div>
            <span class="mono" style="color:var(--accent);">${esc(s.id)}</span>
          </button>`
        )
        .join("");
    }

    dd.innerHTML = html;
    dd.classList.add("open");
  }

  // ---------- VIEW ROUTING & EVENTS ----------
  function switchView(nextView, pushHash = true) {
    state.view = nextView;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === nextView));
    if (pushHash && !state.activePersonId) {
      history.replaceState(null, "", `#${nextView}`);
    }
    updateFilterBar();
    renderActiveView();
  }

  function renderActiveView() {
    if (!DATA) return;
    if (state.view === "tree") renderTreeView(false);
    else if (state.view === "atlas") renderAtlasView();
    else if (state.view === "directory") renderDirectoryView();
    else if (state.view === "archive") renderArchiveView();
    else if (state.view === "chronicles") renderChroniclesView();
    else if (state.view === "memorials") renderMemorialsView();
  }

  function resetFilters(rerender = true) {
    state.quadrant = "all";
    state.gen = "all";
    state.living = "all";
    state.special = "all";
    state.search = "";
    document.getElementById("globalSearch").value = "";
    document.getElementById("searchClearBtn").hidden = true;
    document.getElementById("searchKbd").hidden = false;
    document.getElementById("searchDropdown").classList.remove("open");
    if (rerender) {
      updateFilterBar();
      renderActiveView();
    }
  }

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    const icon = document.getElementById("themeIcon");
    if (icon) {
      icon.innerHTML =
        mode === "dark"
          ? `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`
          : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
    }
    try {
      localStorage.setItem("sirmoe_theme", mode);
    } catch {}
  }

  function bindGlobalEvents() {
    // Nav tabs
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.getElementById("brandHomeLink").addEventListener("click", (e) => {
      e.preventDefault();
      switchView("tree");
    });

    // Theme toggle
    document.getElementById("themeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(cur);
    });

    // Global Search
    const searchInput = document.getElementById("globalSearch");
    let searchTimer = null;
    searchInput.addEventListener("input", () => {
      state.search = searchInput.value;
      renderSearchDropdown();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        updateFilterBar();
        if (["atlas", "directory", "archive", "tree"].includes(state.view)) renderActiveView();
      }, 140);
    });
    searchInput.addEventListener("focus", () => {
      if (state.search.trim().length >= 2) renderSearchDropdown();
    });
    document.getElementById("searchClearBtn").addEventListener("click", () => {
      state.search = "";
      searchInput.value = "";
      renderSearchDropdown();
      updateFilterBar();
      renderActiveView();
    });
    document.getElementById("searchDropdown").addEventListener("click", (e) => {
      const pBtn = e.target.closest("[data-sd-person]");
      if (pBtn) {
        document.getElementById("searchDropdown").classList.remove("open");
        openDossier(pBtn.dataset.sdPerson);
        return;
      }
      const sBtn = e.target.closest("[data-sd-source]");
      if (sBtn) {
        document.getElementById("searchDropdown").classList.remove("open");
        openLightboxForSource(sBtn.dataset.sdSource);
      }
    });

    // Close search dropdown on outside click
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".global-search-wrap")) {
        document.getElementById("searchDropdown").classList.remove("open");
      }
    });

    // Filter controls
    document.getElementById("quadrantChips").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-quad]");
      if (!btn) return;
      state.quadrant = btn.dataset.quad;
      updateFilterBar();
      renderActiveView();
    });
    document.getElementById("genFilter").addEventListener("change", (e) => {
      state.gen = e.target.value;
      updateFilterBar();
      renderActiveView();
    });
    document.getElementById("livingFilter").addEventListener("change", (e) => {
      state.living = e.target.value;
      updateFilterBar();
      renderActiveView();
    });
    document.getElementById("specialFilter").addEventListener("change", (e) => {
      state.special = e.target.value;
      updateFilterBar();
      renderActiveView();
    });
    document.getElementById("resetFiltersBtn").addEventListener("click", () => resetFilters(true));

    // Delegated clicks for opening people or archival documents anywhere in the app
    document.addEventListener("click", (e) => {
      const personEl = e.target.closest("[data-open-person]");
      if (personEl) {
        openDossier(personEl.dataset.openPerson);
        return;
      }
      const fileEl = e.target.closest("[data-open-file]");
      if (fileEl) {
        openLightboxForFile(fileEl.dataset.openFile, fileEl.dataset.srcCtx || null);
        return;
      }
      const srcEl = e.target.closest("[data-open-source]");
      if (srcEl) {
        openLightboxForSource(srcEl.dataset.openSource);
      }
    });

    // Drawer & Lightbox close handlers
    document.getElementById("dossierCloseBtn").addEventListener("click", () => closeDossier(true));
    document.getElementById("dossierBackdrop").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeDossier(true);
    });
    document.getElementById("lightboxBackdrop").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (document.getElementById("lightboxBackdrop").classList.contains("open")) closeLightbox();
        else if (document.getElementById("dossierBackdrop").classList.contains("open")) closeDossier(true);
        else document.getElementById("searchDropdown").classList.remove("open");
      } else if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
        e.preventDefault();
        searchInput.focus();
      }
    });

    // Handle hash navigation
    window.addEventListener("hashchange", handleHashRoute);
  }

  function handleHashRoute() {
    const h = window.location.hash.replace(/^#/, "");
    if (h.startsWith("person/")) {
      const pid = h.slice("person/".length);
      if (PEOPLE_BY_ID.has(pid)) openDossier(pid, false);
    } else if (["tree", "atlas", "directory", "archive", "chronicles", "memorials"].includes(h)) {
      if (state.view !== h) switchView(h, false);
    }
  }

  // ---------- Bootstrap ----------
  async function init() {
    // Saved theme
    try {
      const saved = localStorage.getItem("sirmoe_theme");
      if (saved === "dark" || saved === "light") applyTheme(saved);
    } catch {}

    bindGlobalEvents();

    try {
      const res = await fetch("assets/data/genealogy.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DATA = await res.json();
      buildIndexes();
      renderChrome();

      const h = window.location.hash.replace(/^#/, "");
      if (["tree", "atlas", "directory", "archive", "chronicles", "memorials"].includes(h)) {
        state.view = h;
      }
      switchView(state.view, false);
      if (h.startsWith("person/")) {
        const pid = h.slice("person/".length);
        if (PEOPLE_BY_ID.has(pid)) openDossier(pid, false);
      }
    } catch (err) {
      console.error(err);
      document.getElementById("mainContent").innerHTML = `
        <div class="empty-state">
          <h3>Could not load genealogy archive</h3>
          <p>${esc(err.message)}. Make sure you are serving this site over HTTP/HTTPS (not file://).</p>
        </div>
      `;
    }
  }

  init();
})();
