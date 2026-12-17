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
  let PLACES_STORIES = { place_notes: {}, custom_pins: [] };
  let CAPSULES_DATA = null;
  let PEOPLE_BY_ID = new Map();
  let SOURCES_BY_ID = new Map();
  let GAPS_BY_ID = new Map();
  let SEARCH_INDEX = new Map();
  let SAFE_SEARCH_INDEX = new Map();
  let LEAFLET_MAP = null;
  let LEAFLET_TILE = null;
  let MAP_PLAY_TIMER = null;
  let MEDIA_RECORDER = null;
  let REC_CHUNKS = [];
  let REC_TIMER = null;
  let REC_SECONDS = 0;
  let REC_DATA_URL = "";

  const QUADRANT_HEX = {
    core: "#8a7033",
    moe_paternal: "#b55d30",
    moe_maternal: "#2b7867",
    blima_paternal: "#365f91",
    blima_maternal: "#9c4063",
  };

  const CHILD_ID_BY_PERSON = {
    "FAM-006": "daniel",
    "FAM-007": "sara",
    "FAM-008": "ariel",
  };

  const state = {
    view: "tree",
    search: "",
    quadrant: "all",
    gen: "all",
    living: "all",
    special: "all",
    privacyMode: false,
    treeScope: "direct", // "direct" | "connected" | "all"
    treeTraceId: null,
    dirSort: { col: "gen_order", dir: "desc" },
    mapShowArcs: true,
    mapSelectedPlace: null,
    mapMode: "all", // "all" | "ancestral" | "blocks" | "travels"
    mapMaxGenOrder: null, // null = all 16 generations
    mapPlaying: false,
    mapPickMode: false,
    capsuleChild: "all", // "all" | "daniel" | "sara" | "ariel"
    capsuleKind: "all", // "all" | "letter" | "open_when" | "quote" | "voice"
    capsuleParentPreview: false,
    archiveMode: "sources", // "sources" | "files"
    archiveFolder: "all",
    archiveType: "all",
    chronicleKey: "moe_paternal",
    memorialTab: "yahrzeits", // "yahrzeits" | "gaps" | "ruled_out"
    activePersonId: null,
    lightboxZoom: 1,
  };

  const treeCamera = { x: 40, y: 40, scale: 0.72, nodes: [], width: 1200, height: 900 };

  function isRedacted(p) {
    return Boolean(state.privacyMode && p && p.living === "Living");
  }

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
    if (isRedacted(p)) return "Living (Private)";
    const b = compactDate(p.birth);
    const d = compactDate(p.passing);
    if (b && d) return `${b} – ${d}`;
    if (b) return `b. ${b}`;
    if (d) return `d. ${d}`;
    return p.living === "Living" ? "Living" : "";
  }

  // ---------- Indexing & Filtering ----------
  function buildIndexes() {
    PEOPLE_BY_ID.clear();
    SOURCES_BY_ID.clear();
    GAPS_BY_ID.clear();
    SEARCH_INDEX.clear();
    SAFE_SEARCH_INDEX.clear();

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
      const fullBlob = [
        p.id, p.full_name, p.display_name, p.hebrew_name, p.birth_surname,
        p.relationship, p.branch, p.quadrant, p.gen, p.birth, p.passing,
        p.location, p.resting_place, p.hebrew_yahrzeit, p.bio, storyText, srcText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      SEARCH_INDEX.set(p.id, fullBlob);

      // Safe search blob excludes private birth dates, locations, bio & docs for living people
      const safeBlob =
        p.living === "Living"
          ? [p.id, p.full_name, p.display_name, p.hebrew_name, p.birth_surname, p.relationship, p.branch, p.quadrant, p.gen]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
          : fullBlob;
      SAFE_SEARCH_INDEX.set(p.id, safeBlob);
    }
  }

  function getSearchBlob(personId) {
    return (state.privacyMode ? SAFE_SEARCH_INDEX.get(personId) : SEARCH_INDEX.get(personId)) || "";
  }

  function matchesPersonFilters(p) {
    if (state.quadrant !== "all" && p.q_key !== state.quadrant) return false;
    if (state.gen !== "all" && p.gen !== state.gen) return false;
    if (state.living !== "all" && p.living !== state.living) return false;
    if (state.special === "direct" && !p.is_direct_ancestor && !p.is_root) return false;
    if (state.special === "has_story" && (!hasStory(p) || isRedacted(p))) return false;
    if (state.special === "has_docs" && (!hasLocalDocs(p) || isRedacted(p))) return false;
    if (state.special === "verified" && !/primary|verified/i.test(p.verification || "")) return false;
    if (state.special === "candidate" && !/candidate/i.test(p.verification || "")) return false;
    if (state.search.trim()) {
      const terms = state.search.trim().toLowerCase().split(/\s+/);
      const blob = getSearchBlob(p.id);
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
      <div class="stat-pill" title="${m.confirmed_count} confirmed / primary verified • ${m.candidate_count} candidates"><span class="stat-num">${m.total_people}</span><span class="stat-label">People (${m.confirmed_count} ver.)</span></div>
      <div class="stat-pill"><span class="stat-num">${m.generations_count}</span><span class="stat-label">Generations</span></div>
      <div class="stat-pill"><span class="stat-num">${m.yahrzeits_count}</span><span class="stat-label">Yahrzeits</span></div>
      <div class="stat-pill"><span class="stat-num">${m.sources_count}</span><span class="stat-label">Primary Sources</span></div>
      <div class="stat-pill"><span class="stat-num">${m.gaps_count}</span><span class="stat-label">Research Gaps</span></div>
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

    // Populate story form people datalist
    const dl = document.getElementById("sfPeopleList");
    if (dl) {
      dl.innerHTML = (DATA.people || [])
        .map((p) => `<option value="${esc(p.full_name)} (${esc(p.id)})"></option>`)
        .join("");
    }

    const syncedDate = m.synced_at ? new Date(m.synced_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "";
    document.getElementById("siteFooter").innerHTML =
      `Moe &amp; Blima Family Genealogy Archive • <strong>tree.sirmoe.com</strong> • Synced from Master Genealogy Hub ${syncedDate ? `(${esc(syncedDate)})` : ""}`;
  }

  function updateFilterBar() {
    const showBar = ["tree", "atlas", "directory", "map"].includes(state.view);
    document.getElementById("filterBar").style.display = showBar ? "" : "none";
    document.getElementById("heroSection").style.display = ["tree", "map", "capsules"].includes(state.view) ? "none" : "";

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
        const redacted = isRedacted(p);
        const docCnt = redacted ? 0 : (p.source_ids || []).length;
        const storyFlag = !redacted && hasStory(p);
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
            const redacted = isRedacted(p);
            const docCnt = redacted ? 0 : (p.source_ids || []).length;
            const snippet = redacted ? "" : p.bio || (p.stories && p.stories[0] ? p.stories[0].markdown.replace(/[*`\[\]]/g, "") : "");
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
                ${
                  redacted
                    ? `<span><strong>Status:</strong> Living (Details hidden by Privacy Shield)</span>`
                    : `${p.birth ? `<span><strong>Born:</strong> ${esc(p.birth)}</span>` : ""}
                       ${p.passing ? `<span><strong>Passed:</strong> ${esc(p.passing)}</span>` : ""}
                       ${p.location ? `<span><strong>Location:</strong> ${esc(p.location)}</span>` : ""}`
                }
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
        va = isRedacted(a) ? 0 : (a.source_ids || []).length;
        vb = isRedacted(b) ? 0 : (b.source_ids || []).length;
      }
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * mult;
      return String(va || "").localeCompare(String(vb || "")) * mult;
    });

    const arrow = (c) => (col === c ? (dir === "asc" ? " ↑" : " ↓") : "");

    const rowsHtml = filtered
      .map((p) => {
        const q = getQ(p.q_key);
        const redacted = isRedacted(p);
        const docCnt = redacted ? 0 : (p.source_ids || []).length;
        return `<tr data-open-person="${esc(p.id)}">
          <td class="mono">${esc(p.id)}</td>
          <td>
            <div style="font-weight:600;">${esc(p.full_name)}</div>
            ${p.hebrew_name ? `<div class="hebrew" style="font-size:0.84rem;color:var(--ink-secondary);">${esc(p.hebrew_name)}</div>` : ""}
          </td>
          <td><span class="pill">${esc(p.gen)}</span></td>
          <td><span class="q-dot" style="background:${q.color};margin-right:6px;"></span>${esc(q.short)}</td>
          <td>${redacted ? `<span style="color:var(--ink-muted);">Private</span>` : esc(p.birth || "—")}</td>
          <td>${redacted ? `<span style="color:var(--ink-muted);">Private</span>` : esc(p.location || "—")}</td>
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

  function downloadJsonFile(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function loadLocalArray(key) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalArray(key, arr) {
    try {
      localStorage.setItem(key, JSON.stringify(arr));
    } catch {}
  }

  function getMergedCustomPins() {
    const base = Array.isArray(PLACES_STORIES?.custom_pins) ? PLACES_STORIES.custom_pins : [];
    const local = loadLocalArray("sirmoe_custom_pins_v1").map((p) => ({ ...p, _local: true }));
    return [...base, ...local];
  }

  function getMergedCapsuleEntries() {
    const base = Array.isArray(CAPSULES_DATA?.entries) ? CAPSULES_DATA.entries : [];
    const local = loadLocalArray("sirmoe_capsule_drafts_v1").map((e) => ({ ...e, _local: true }));
    return [...local, ...base];
  }

  function stopMapPlayback() {
    if (MAP_PLAY_TIMER) {
      clearInterval(MAP_PLAY_TIMER);
      MAP_PLAY_TIMER = null;
    }
    state.mapPlaying = false;
  }

  // ---------- VIEW 3.5: WHERE WE LIVED & TRAVELED — GEOGRAPHIC FAMILY ATLAS ----------
  function computeCurvedArc(lat1, lng1, lat2, lng2, steps = 22) {
    const pts = [];
    const midLat = (lat1 + lat2) / 2;
    const midLng = (lng1 + lng2) / 2;
    const dx = lng2 - lng1;
    const dy = lat2 - lat1;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const lift = Math.min(14, dist * 0.18);
    // Curve slightly northward for clean readability across Atlantic/Europe
    const ctrlLat = midLat + lift;
    const ctrlLng = midLng;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const lat = omt * omt * lat1 + 2 * omt * t * ctrlLat + t * t * lat2;
      const lng = omt * omt * lng1 + 2 * omt * t * ctrlLng + t * t * lng2;
      pts.push([lat, lng]);
    }
    return pts;
  }

  function getLeafletTileUrl() {
    return "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  }

  function openPlacePinModal(prefillLat = null, prefillLng = null) {
    const form = document.getElementById("placePinForm");
    if (!form) return;
    form.reset();
    if (prefillLat != null && prefillLng != null) {
      document.getElementById("pfLat").value = Number(prefillLat).toFixed(4);
      document.getElementById("pfLng").value = Number(prefillLng).toFixed(4);
    }
    document.getElementById("placePinModalBackdrop").classList.add("open");
    document.getElementById("pfLabel")?.focus();
  }

  function closePlacePinModal() {
    document.getElementById("placePinModalBackdrop")?.classList.remove("open");
  }

  function openExternalPhotoLightbox(photoUrl, caption, subLabel) {
    document.getElementById("lightboxTitle").textContent = caption || "Historical Street / Family Photo";
    document.getElementById("lightboxSub").textContent = subLabel || "Where We Lived & Traveled Atlas";
    document.getElementById("lightboxControls").innerHTML = `
      <a class="btn-subtle" href="${esc(photoUrl)}" target="_blank" rel="noopener noreferrer">Open Original ↗</a>
      <button type="button" class="icon-btn" id="lbCloseBtn" aria-label="Close">&times;</button>
    `;
    document.getElementById("lightboxBody").innerHTML = `
      <div class="lightbox-img-wrap">
        <img src="${esc(photoUrl)}" alt="${esc(caption || "Family place photo")}" style="max-width:100%;max-height:74vh;border-radius:8px;" />
      </div>
    `;
    document.getElementById("lightboxFoot").innerHTML = `<span>${esc(caption || "")}</span>`;
    document.getElementById("lbCloseBtn")?.addEventListener("click", closeLightbox);
    document.getElementById("lightboxBackdrop").classList.add("open");
  }

  function renderMapView() {
    const main = document.getElementById("mainContent");
    const mig = DATA.migration || { places: [], routes: [] };
    const filteredSet = new Set(getFilteredPeople().map((p) => p.id));
    const notesMap = PLACES_STORIES?.place_notes || {};

    // Generations sorted oldest -> youngest for the 16-generation migration timeline
    const gensAsc = [...(DATA.generations || [])].sort((a, b) => a.order - b.order);
    const maxGenIdx =
      state.mapMaxGenOrder === null
        ? gensAsc.length - 1
        : Math.max(
            0,
            gensAsc.findIndex((g) => g.order === state.mapMaxGenOrder)
          );
    const activeEraGen = state.mapMaxGenOrder === null ? null : gensAsc[maxGenIdx] || null;

    // Build combined visible places (ancestral hubs + childhood blocks + custom travels)
    const placeMap = new Map();
    const visiblePlaces = [];

    // 1. Ancestral & genealogy places from genealogy.json
    for (const pl of mig.places) {
      const note = notesMap[pl.key] || null;
      const category = note?.category || (pl.region === "Holocaust Memorial" ? "memorial" : "ancestral_hub");
      const matchedIds = pl.person_ids.filter((id) => {
        if (!filteredSet.has(id)) return false;
        const p = PEOPLE_BY_ID.get(id);
        if (!p || isRedacted(p)) return false;
        if (state.mapMaxGenOrder !== null && p.gen_order > state.mapMaxGenOrder) return false;
        return true;
      });
      if (!matchedIds.length) continue;

      if (state.mapMode === "blocks" && !["childhood_block", "family_home"].includes(category)) continue;
      if (state.mapMode === "travels") continue;

      const qCounts = {};
      for (const id of matchedIds) {
        const qk = PEOPLE_BY_ID.get(id).q_key;
        qCounts[qk] = (qCounts[qk] || 0) + 1;
      }
      const topQ = Object.entries(qCounts).sort((a, b) => b[1] - a[1])[0][0];
      const item = {
        ...pl,
        category,
        era: note?.era || "",
        headline: note?.headline || "",
        story: note?.story || "",
        landmarks: note?.landmarks || [],
        custom_photos: note?.street_photos || [],
        visible_ids: matchedIds,
        visible_count: matchedIds.length,
        top_q: topQ,
        is_custom: false,
      };
      visiblePlaces.push(item);
      placeMap.set(pl.key, item);
    }

    // 2. Curated childhood blocks & custom family travel pins
    const customPins = getMergedCustomPins();
    for (const cp of customPins) {
      const cat = cp.category || "travel";
      if (state.privacyMode && (cat === "family_home" || cat === "travel")) continue;
      if (state.mapMode === "ancestral" && cat !== "ancestral_hub") continue;
      if (state.mapMode === "blocks" && !["childhood_block", "family_home"].includes(cat)) continue;
      if (state.mapMode === "travels" && cat !== "travel") continue;

      const rawIds = Array.isArray(cp.person_ids) ? cp.person_ids : [];
      const matchedIds = rawIds.filter((id) => {
        const p = PEOPLE_BY_ID.get(id);
        return p && !isRedacted(p);
      });

      const item = {
        key: cp.id,
        label: cp.label,
        region: cp.region || "Family Pin",
        lat: Number(cp.lat),
        lng: Number(cp.lng),
        category: cat,
        era: cp.era || "",
        headline: cp.label,
        story: cp.story || "",
        landmarks: cp.landmarks || [],
        custom_photos: cp.photos || [],
        linked_place_key: cp.linked_place_key || null,
        visible_ids: matchedIds,
        visible_count: matchedIds.length,
        top_q: "core",
        is_custom: true,
        _local: Boolean(cp._local),
      };
      if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        visiblePlaces.push(item);
        placeMap.set(item.key, item);
      }
    }

    visiblePlaces.sort((a, b) => {
      if (state.mapMode === "blocks" || state.mapMode === "travels") {
        if (a.is_custom !== b.is_custom) return a.is_custom ? -1 : 1;
      }
      return b.visible_count - a.visible_count || a.label.localeCompare(b.label);
    });

    // Filter migration routes
    const visibleRoutes = (mig.routes || []).filter((r) => {
      if (!placeMap.has(r.from_key) || !placeMap.has(r.to_key)) return false;
      if (state.quadrant !== "all" && r.q_key !== state.quadrant) return false;
      if (state.privacyMode && r.deceased_count === 0) return false;
      if (state.mapMode === "travels") return false;
      return true;
    });

    if (state.mapSelectedPlace && !placeMap.has(state.mapSelectedPlace)) {
      state.mapSelectedPlace = null;
    }

    const totalMappedShown = new Set(visiblePlaces.flatMap((pl) => pl.visible_ids)).size;
    const localPinCount = loadLocalArray("sirmoe_custom_pins_v1").length;

    const categoryBadge = (cat) => {
      if (cat === "childhood_block") return `<span class="pill gold">Childhood Block</span>`;
      if (cat === "family_home") return `<span class="pill verified">Family Home</span>`;
      if (cat === "travel") return `<span class="pill accent">Family Travel</span>`;
      if (cat === "memorial") return `<span class="pill candidate">Memorial</span>`;
      return `<span class="pill">Ancestral Hub</span>`;
    };

    main.innerHTML = `
      <div class="atlas-intro-bar">
        <div>
          <div class="atlas-eyebrow">atlas.sirmoe.com • Interactive Geographic Family Atlas</div>
          <h2 class="atlas-heading">Where We Lived &amp; Traveled — 16 Generations Across 4 Continents</h2>
        </div>
        <div class="atlas-intro-actions">
          <button type="button" class="btn-subtle ${state.mapPickMode ? "active" : ""}" id="mapPickCoordBtn">${state.mapPickMode ? "Click Map to Drop Pin…" : "+ Pick on Map"}</button>
          <button type="button" class="btn-primary" id="openPlacePinBtn">+ Pin Place / Trip</button>
          ${localPinCount ? `<button type="button" class="btn-subtle" id="exportPlacesBtn">Export places_stories.json (${localPinCount})</button>` : ""}
        </div>
      </div>

      <div class="map-shell">
        <div class="map-toolbar">
          <div class="tree-controls-left">
            <div class="segmented" role="tablist" aria-label="Map layer mode">
              <button type="button" class="${state.mapMode === "all" ? "active" : ""}" data-map-mode="all">All Places</button>
              <button type="button" class="${state.mapMode === "ancestral" ? "active" : ""}" data-map-mode="ancestral">Ancestral Roots</button>
              <button type="button" class="${state.mapMode === "blocks" ? "active" : ""}" data-map-mode="blocks">Childhood Blocks</button>
              <button type="button" class="${state.mapMode === "travels" ? "active" : ""}" data-map-mode="travels">Family Travels</button>
            </div>
            <button type="button" class="btn-subtle" data-map-focus="world">World</button>
            <button type="button" class="btn-subtle" data-map-focus="europe">Poland &amp; Europe</button>
            <button type="button" class="btn-subtle" data-map-focus="israel">Israel</button>
            <button type="button" class="btn-subtle" data-map-focus="nyc">Boro Park / NYC</button>
            <button type="button" class="btn-subtle" data-map-focus="americas">FL • Bogotá • Mexico</button>
          </div>
          <div class="tree-controls-right">
            <button type="button" class="btn-subtle ${state.mapShowArcs ? "active" : ""}" id="mapArcsToggle">Arcs: ${state.mapShowArcs ? "On" : "Off"}</button>
            <span style="font-size:0.8rem;color:var(--ink-muted);"><strong>${visiblePlaces.length}</strong> pins • <strong>${totalMappedShown}</strong> people</span>
          </div>
        </div>

        <div class="map-timeline-bar">
          <button type="button" class="btn-subtle map-play-btn ${state.mapPlaying ? "active" : ""}" id="mapPlayBtn">
            ${state.mapPlaying ? "❚❚ Pause Migration" : "▶ Play 16 Generations"}
          </button>
          <div class="map-slider-wrap">
            <input type="range" id="mapGenSlider" min="0" max="${Math.max(0, gensAsc.length - 1)}" value="${maxGenIdx}" aria-label="Scrub migration by generation" />
            <div class="map-era-readout">
              ${
                activeEraGen
                  ? `<strong>Through ${esc(activeEraGen.gen_code)}</strong> (${esc(activeEraGen.era)}) — ${esc(activeEraGen.short_label)}`
                  : `<strong>All 16 Generations</strong> (1520s Kraków &amp; Vilna → Present Day South Florida)`
              }
            </div>
          </div>
          ${
            state.mapMaxGenOrder !== null
              ? `<button type="button" class="link-reset" id="mapResetEraBtn">Show All Eras</button>`
              : ""
          }
        </div>

        <div class="map-grid">
          <div id="migrationMapCanvas" class="map-canvas ${state.mapPickMode ? "pick-cursor" : ""}"></div>
          <aside class="map-sidebar" id="mapSidebar"></aside>
        </div>
      </div>
    `;

    const getLinkedPhotosForPlace = (pl) => {
      const idSet = new Set(pl.visible_ids || []);
      // If a childhood block links to a parent city (e.g. Boro Park -> brooklyn), also include relevant archival photos
      if (pl.linked_place_key && placeMap.has(pl.linked_place_key)) {
        for (const id of placeMap.get(pl.linked_place_key).visible_ids || []) {
          if (idSet.size < 40) idSet.add(id);
        }
      }
      const archival = [];
      for (const f of DATA.archive_files || []) {
        if (f.asset_type !== "image" || !f.thumb_path) continue;
        const pIds = f.person_ids || [];
        const hasMatch = pIds.some((id) => idSet.has(id) && !isRedacted(PEOPLE_BY_ID.get(id)));
        if (hasMatch) archival.push(f);
        if (archival.length >= 12) break;
      }
      return archival;
    };

    const renderSidebar = () => {
      const sb = document.getElementById("mapSidebar");
      if (!sb) return;
      if (state.mapSelectedPlace && placeMap.has(state.mapSelectedPlace)) {
        const pl = placeMap.get(state.mapSelectedPlace);
        const peopleHere = pl.visible_ids
          .map((id) => PEOPLE_BY_ID.get(id))
          .filter(Boolean)
          .sort((a, b) => a.gen_order - b.gen_order || a.full_name.localeCompare(b.full_name));

        const linkedArchival = getLinkedPhotosForPlace(pl);
        const customPhotos = Array.isArray(pl.custom_photos) ? pl.custom_photos : [];

        // Migration connections for this place
        const incoming = visibleRoutes.filter((r) => r.to_key === pl.key && placeMap.has(r.from_key)).slice(0, 6);
        const outgoing = visibleRoutes.filter((r) => r.from_key === pl.key && placeMap.has(r.to_key)).slice(0, 6);

        sb.innerHTML = `
          <div class="map-sidebar-head">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
              <button type="button" class="link-reset" id="mapBackToPlaces">← All ${visiblePlaces.length} Pins</button>
              <button type="button" class="link-reset" id="mapCopyPlaceLink">Copy Link</button>
            </div>
            <div class="tag-row" style="margin-bottom:6px;">
              ${categoryBadge(pl.category)}
              ${pl.era ? `<span class="pill">${esc(pl.era)}</span>` : ""}
              ${pl._local ? `<span class="pill gold">Saved Locally</span>` : ""}
            </div>
            <h3 class="map-sidebar-title">${esc(pl.label)}</h3>
            <div class="map-sidebar-sub">${esc(pl.region)}${peopleHere.length ? ` • ${peopleHere.length} family member${peopleHere.length === 1 ? "" : "s"}` : ""}</div>
          </div>
          <div class="map-sidebar-list">
            ${
              pl.story
                ? `<div class="place-story-card">
                    ${pl.headline && pl.headline !== pl.label ? `<div class="place-story-head">${esc(pl.headline)}</div>` : ""}
                    <p>${esc(pl.story)}</p>
                    ${
                      pl.landmarks && pl.landmarks.length
                        ? `<div class="tag-row" style="margin-top:8px;">${pl.landmarks.map((l) => `<span class="pill">${esc(l)}</span>`).join("")}</div>`
                        : ""
                    }
                  </div>`
                : ""
            }

            ${
              linkedArchival.length || customPhotos.length
                ? `<div class="place-section-block">
                    <div class="place-section-label">Historical &amp; Archival Photos (${linkedArchival.length + customPhotos.length})</div>
                    <div class="place-photo-strip">
                      ${customPhotos
                        .map(
                          (ph, idx) => `<button type="button" class="place-photo-thumb" data-custom-photo="${esc(typeof ph === "string" ? ph : ph.url)}" data-custom-cap="${esc(typeof ph === "string" ? pl.label : ph.caption || pl.label)}" title="View street photo ${idx + 1}">
                            <img src="${esc(typeof ph === "string" ? ph : ph.url)}" alt="${esc(pl.label)}" loading="lazy" />
                          </button>`
                        )
                        .join("")}
                      ${linkedArchival
                        .map(
                          (f) => `<button type="button" class="place-photo-thumb" data-open-file="${esc(f.drive_id)}" title="${esc(f.name)}">
                            <img src="${esc(f.thumb_path)}" alt="${esc(f.name)}" loading="lazy" />
                          </button>`
                        )
                        .join("")}
                    </div>
                  </div>`
                : ""
            }

            ${
              incoming.length || outgoing.length
                ? `<div class="place-section-block">
                    <div class="place-section-label">Migration Pathways</div>
                    <div class="place-routes-list">
                      ${incoming
                        .map((r) => {
                          const srcPl = placeMap.get(r.from_key);
                          return `<button type="button" class="route-pill" data-jump-place="${esc(r.from_key)}">← From ${esc(srcPl.label)} (${r.count})</button>`;
                        })
                        .join("")}
                      ${outgoing
                        .map((r) => {
                          const dstPl = placeMap.get(r.to_key);
                          return `<button type="button" class="route-pill" data-jump-place="${esc(r.to_key)}">→ To ${esc(dstPl.label)} (${r.count})</button>`;
                        })
                        .join("")}
                    </div>
                  </div>`
                : ""
            }

            ${
              peopleHere.length
                ? `<div class="place-section-label" style="margin-top:4px;">Ancestors &amp; Family Connected Here</div>
                   ${peopleHere
                     .map((p) => {
                       const q = getQ(p.q_key);
                       return `<button type="button" class="map-person-btn" data-open-person="${esc(p.id)}">
                         <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                           <span style="font-weight:600;font-size:0.86rem;">${esc(p.full_name)}</span>
                           <span class="mono" style="color:var(--ink-muted);">${esc(p.gen)}</span>
                         </div>
                         <div style="font-size:0.76rem;color:var(--ink-secondary);">
                           <span class="q-dot" style="background:${q.color};margin-right:5px;"></span>${esc(p.relationship || q.short)} ${lifespanLabel(p) ? `• ${esc(lifespanLabel(p))}` : ""}
                         </div>
                       </button>`;
                     })
                     .join("")}`
                : `<div class="place-empty-note">No individual tree members linked yet — use "Share Street Photo / Memory" below to tag relatives or stories here.</div>`
            }

            <div style="margin-top:8px;padding-top:10px;border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn-subtle" id="mapShareMemoryBtn" style="flex:1;justify-content:center;">+ Share Street Photo / Memory</button>
              ${pl._local ? `<button type="button" class="btn-subtle" id="mapDeleteLocalPinBtn">Remove</button>` : ""}
            </div>
          </div>
        `;

        document.getElementById("mapBackToPlaces")?.addEventListener("click", () => {
          state.mapSelectedPlace = null;
          history.replaceState(null, "", "#map");
          renderSidebar();
        });
        document.getElementById("mapCopyPlaceLink")?.addEventListener("click", () => {
          const url = `${window.location.origin}${window.location.pathname}#map/${pl.key}`;
          navigator.clipboard?.writeText(url).then(
            () => showToast(`Copied map link for ${pl.label}`),
            () => showToast(url)
          );
        });
        document.getElementById("mapShareMemoryBtn")?.addEventListener("click", () => {
          openStoryModal(null);
          document.getElementById("sfType").value = "Photo or Archival Document";
          document.getElementById("sfBody").value = `Place: ${pl.label} (${pl.region})\n\n`;
        });
        document.getElementById("mapDeleteLocalPinBtn")?.addEventListener("click", () => {
          const next = loadLocalArray("sirmoe_custom_pins_v1").filter((x) => x.id !== pl.key);
          saveLocalArray("sirmoe_custom_pins_v1", next);
          state.mapSelectedPlace = null;
          showToast("Removed local pin");
          renderMapView();
        });
        sb.querySelectorAll("[data-jump-place]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const targetKey = btn.dataset.jumpPlace;
            const target = placeMap.get(targetKey);
            if (!target) return;
            state.mapSelectedPlace = targetKey;
            history.replaceState(null, "", `#map/${targetKey}`);
            if (LEAFLET_MAP) LEAFLET_MAP.flyTo([target.lat, target.lng], 7, { duration: 0.7 });
            renderSidebar();
          });
        });
        sb.querySelectorAll("[data-custom-photo]").forEach((btn) => {
          btn.addEventListener("click", () => {
            openExternalPhotoLightbox(btn.dataset.customPhoto, btn.dataset.customCap, pl.region);
          });
        });
      } else {
        sb.innerHTML = `
          <div class="map-sidebar-head">
            <h3 class="map-sidebar-title">Places We Lived &amp; Traveled</h3>
            <div class="map-sidebar-sub">Click any pin or city to view stories, historical photos &amp; ancestors</div>
          </div>
          <div class="map-sidebar-list">
            ${
              visiblePlaces.length
                ? visiblePlaces
                    .map((pl) => {
                      const col =
                        pl.category === "travel"
                          ? "#1c4e5e"
                          : pl.category === "childhood_block" || pl.category === "family_home"
                            ? "#8a6d3b"
                            : QUADRANT_HEX[pl.top_q] || "#1c4e5e";
                      const tagText =
                        pl.category === "travel"
                          ? "Trip"
                          : pl.category === "childhood_block"
                            ? "Block"
                            : pl.category === "family_home"
                              ? "Home"
                              : String(pl.visible_count);
                      return `<button type="button" class="place-row-btn" data-select-place="${esc(pl.key)}">
                        <div>
                          <div class="place-row-name"><span class="q-dot" style="background:${col};margin-right:6px;"></span>${esc(pl.label)}</div>
                          <div class="place-row-reg">${esc(pl.region)}${pl.era ? ` • ${esc(pl.era)}` : ""}</div>
                        </div>
                        <span class="pill ${pl.is_custom ? "gold" : "accent"}">${esc(tagText)}</span>
                      </button>`;
                    })
                    .join("")
                : `<div class="place-empty-note" style="padding:18px;">No pins in this category yet. Click <strong>+ Pin Place / Trip</strong> above to add your first family vacation, childhood block, or travel memory!</div>`
            }
          </div>
        `;
        sb.querySelectorAll("[data-select-place]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const pk = btn.dataset.selectPlace;
            state.mapSelectedPlace = pk;
            history.replaceState(null, "", `#map/${pk}`);
            const pl = placeMap.get(pk);
            if (pl && LEAFLET_MAP) {
              LEAFLET_MAP.flyTo([pl.lat, pl.lng], pl.is_custom ? 11 : 7, { duration: 0.7 });
            }
            renderSidebar();
          });
        });
      }
    };

    renderSidebar();

    // Initialize Leaflet Map
    if (LEAFLET_MAP) {
      LEAFLET_MAP.remove();
      LEAFLET_MAP = null;
      LEAFLET_TILE = null;
    }

    if (typeof window.L === "undefined") {
      document.getElementById("migrationMapCanvas").innerHTML =
        `<div class="empty-state" style="margin:24px;"><h3>Map tiles unavailable offline</h3><p>Use the place directory on the right to browse all ${visiblePlaces.length} places.</p></div>`;
    } else {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const selectedObj = state.mapSelectedPlace ? placeMap.get(state.mapSelectedPlace) : null;
      const initialCenter = selectedObj ? [selectedObj.lat, selectedObj.lng] : [34, -18];
      const initialZoom = selectedObj ? (selectedObj.is_custom ? 11 : 6.5) : 2.6;

      LEAFLET_MAP = window.L.map("migrationMapCanvas", {
        center: initialCenter,
        zoom: initialZoom,
        minZoom: 2,
        maxZoom: 15,
        worldCopyJump: true,
      });

      LEAFLET_TILE = window.L.tileLayer(getLeafletTileUrl(), {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 18,
      }).addTo(LEAFLET_MAP);

      // Click map to pick coordinates when pick mode is enabled
      LEAFLET_MAP.on("click", (ev) => {
        if (!state.mapPickMode) return;
        state.mapPickMode = false;
        const pickBtn = document.getElementById("mapPickCoordBtn");
        if (pickBtn) {
          pickBtn.classList.remove("active");
          pickBtn.textContent = "+ Pick on Map";
        }
        document.getElementById("migrationMapCanvas")?.classList.remove("pick-cursor");
        openPlacePinModal(ev.latlng.lat, ev.latlng.lng);
      });

      // Draw migration arcs
      if (state.mapShowArcs) {
        for (const r of visibleRoutes.slice(0, 140)) {
          const a = placeMap.get(r.from_key);
          const b = placeMap.get(r.to_key);
          if (!a || !b) continue;
          const pts = computeCurvedArc(a.lat, a.lng, b.lat, b.lng);
          const col = QUADRANT_HEX[r.q_key] || "#1c4e5e";
          const weight = Math.min(4.2, 1.2 + Math.log2(r.count + 1) * 0.8);
          window.L.polyline(pts, {
            color: col,
            weight,
            opacity: 0.44,
            dashArray: r.count === 1 ? "4 5" : null,
          })
            .bindTooltip(
              `<strong>${esc(a.label)} → ${esc(b.label)}</strong><br/>${r.count} family link${r.count > 1 ? "s" : ""}${r.examples.length ? `<br/><span style="opacity:.8">${esc(r.examples.slice(0, 2).join(", "))}</span>` : ""}`,
              { sticky: true }
            )
            .addTo(LEAFLET_MAP);
        }
      }

      // Draw proportional city & custom childhood/travel markers
      for (const pl of visiblePlaces) {
        const isSpecial = pl.is_custom || pl.category === "childhood_block" || pl.category === "family_home" || pl.category === "travel";
        const col =
          pl.category === "travel"
            ? "#1c4e5e"
            : pl.is_custom
              ? "#8a6d3b"
              : QUADRANT_HEX[pl.top_q] || "#1c4e5e";
        const radius = pl.is_custom ? 8 : Math.min(18, 5 + Math.sqrt(pl.visible_count) * 1.9);
        const marker = window.L.circleMarker([pl.lat, pl.lng], {
          radius,
          fillColor: col,
          color: isSpecial ? "#f5efe2" : isDark ? "#141311" : "#ffffff",
          weight: isSpecial ? 2.6 : 1.8,
          opacity: 1,
          fillOpacity: pl.is_custom ? 0.94 : 0.84,
        }).addTo(LEAFLET_MAP);

        const tipSub = pl.is_custom
          ? pl.era || pl.region
          : `${pl.visible_count} ${pl.visible_count === 1 ? "person" : "people"}`;
        marker.bindTooltip(`<strong>${esc(pl.label)}</strong> • ${esc(tipSub)}`, {
          direction: "top",
          offset: [0, -radius],
        });

        marker.on("click", () => {
          state.mapSelectedPlace = pl.key;
          history.replaceState(null, "", `#map/${pl.key}`);
          renderSidebar();
        });
      }
    }

    // Bind toolbar controls
    const presets = {
      world: [[32, -18], 2.5],
      europe: [[49.5, 22.5], 5.2],
      israel: [[32.0, 35.1], 8],
      nyc: [[40.67, -73.96], 11.2],
      americas: [[23, -84], 3.7],
    };
    main.querySelectorAll("[data-map-focus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [coords, z] = presets[btn.dataset.mapFocus];
        if (LEAFLET_MAP) LEAFLET_MAP.flyTo(coords, z, { duration: 0.65 });
      });
    });
    main.querySelectorAll("[data-map-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopMapPlayback();
        state.mapMode = btn.dataset.mapMode;
        state.mapSelectedPlace = null;
        renderMapView();
      });
    });
    document.getElementById("mapArcsToggle")?.addEventListener("click", () => {
      state.mapShowArcs = !state.mapShowArcs;
      renderMapView();
    });
    document.getElementById("openPlacePinBtn")?.addEventListener("click", () => openPlacePinModal());
    document.getElementById("mapPickCoordBtn")?.addEventListener("click", () => {
      state.mapPickMode = !state.mapPickMode;
      const pickBtn = document.getElementById("mapPickCoordBtn");
      if (pickBtn) {
        pickBtn.classList.toggle("active", state.mapPickMode);
        pickBtn.textContent = state.mapPickMode ? "Click Map to Drop Pin…" : "+ Pick on Map";
      }
      document.getElementById("migrationMapCanvas")?.classList.toggle("pick-cursor", state.mapPickMode);
      if (state.mapPickMode) showToast("Click anywhere on the map to drop a family pin");
    });
    document.getElementById("exportPlacesBtn")?.addEventListener("click", () => {
      const merged = {
        ...(PLACES_STORIES || { version: 1, place_notes: {} }),
        updated_at: new Date().toISOString().slice(0, 10),
        custom_pins: getMergedCustomPins().map(({ _local, ...rest }) => rest),
      };
      downloadJsonFile("places_stories.json", merged);
      showToast("Downloaded places_stories.json — replace data/places_stories.json & push to keep permanently");
    });

    // 16-Generation timeline scrubber & playback
    document.getElementById("mapGenSlider")?.addEventListener("input", (e) => {
      stopMapPlayback();
      const idx = Number(e.target.value);
      state.mapMaxGenOrder = idx >= gensAsc.length - 1 ? null : gensAsc[idx].order;
      renderMapView();
    });
    document.getElementById("mapResetEraBtn")?.addEventListener("click", () => {
      stopMapPlayback();
      state.mapMaxGenOrder = null;
      renderMapView();
    });
    document.getElementById("mapPlayBtn")?.addEventListener("click", () => {
      if (state.mapPlaying) {
        stopMapPlayback();
        renderMapView();
        return;
      }
      state.mapPlaying = true;
      let stepIdx = state.mapMaxGenOrder === null ? 0 : Math.min(gensAsc.length - 1, maxGenIdx);
      if (stepIdx >= gensAsc.length - 1) stepIdx = 0;
      state.mapMaxGenOrder = gensAsc[stepIdx].order;
      renderMapView();
      MAP_PLAY_TIMER = setInterval(() => {
        stepIdx += 1;
        if (stepIdx >= gensAsc.length) {
          stopMapPlayback();
          state.mapMaxGenOrder = null;
          renderMapView();
          return;
        }
        state.mapMaxGenOrder = gensAsc[stepIdx].order;
        renderMapView();
      }, 1350);
    });
  }

  // ---------- VIEW 3.6: DIGITAL TIME CAPSULES & "OPEN WHEN..." LETTERS ----------
  function computeExactAge(isoBirth) {
    if (!isoBirth) return "";
    const parts = isoBirth.split("-").map(Number);
    if (parts.length !== 3) return "";
    const b = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    let years = now.getFullYear() - b.getFullYear();
    let months = now.getMonth() - b.getMonth();
    if (now.getDate() < b.getDate()) months -= 1;
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    const yLbl = years === 1 ? "yr" : "yrs";
    const mLbl = months === 1 ? "mo" : "mos";
    if (years <= 0) return `${Math.max(0, months)} ${mLbl} old`;
    return months > 0 ? `${years} ${yLbl}, ${months} ${mLbl}` : `${years} ${yLbl} old`;
  }

  function computeCountdown(isoDate) {
    if (!isoDate) return { unlocked: false, label: "Milestone Locked" };
    const parts = isoDate.split("-").map(Number);
    const target = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (today >= target) return { unlocked: true, label: `Unlocked on ${formatReadableDate(isoDate)}` };

    let years = target.getFullYear() - today.getFullYear();
    let months = target.getMonth() - today.getMonth();
    let days = target.getDate() - today.getDate();
    if (days < 0) {
      months -= 1;
      const prevMonthDays = new Date(target.getFullYear(), target.getMonth(), 0).getDate();
      days += prevMonthDays;
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    const segs = [];
    if (years > 0) segs.push(`${years}y`);
    if (months > 0) segs.push(`${months}m`);
    if (days > 0 || segs.length === 0) segs.push(`${days}d`);
    return { unlocked: false, label: `Unlocks in ${segs.join(" ")} (${formatReadableDate(isoDate)})` };
  }

  function formatReadableDate(isoDate) {
    if (!isoDate) return "";
    const parts = isoDate.split("-").map(Number);
    if (parts.length !== 3) return isoDate;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  }

  function openCapsuleReader(entry, child) {
    const titleEl = document.getElementById("lightboxTitle");
    const subEl = document.getElementById("lightboxSub");
    const ctrls = document.getElementById("lightboxControls");
    const body = document.getElementById("lightboxBody");
    const foot = document.getElementById("lightboxFoot");

    titleEl.textContent = entry.title || "Time Capsule Letter";
    subEl.textContent = `For ${child ? child.name : entry.child_id} • ${entry.author || "Moe & Blima"}${entry.date ? ` • ${formatReadableDate(entry.date)}` : ""}`;
    ctrls.innerHTML = `<button type="button" class="icon-btn" id="lbCloseBtn" aria-label="Close">&times;</button>`;

    const paragraphs = String(entry.body || entry.transcript || "")
      .split(/\n{2,}/)
      .map((para) => `<p>${esc(para).replace(/\n/g, "<br/>")}</p>`)
      .join("");

    body.innerHTML = `
      <div class="capsule-letter-paper">
        <div class="capsule-letter-stamp">
          <span>For <strong>${esc(child ? child.full_name : entry.child_id)}</strong>${child?.hebrew_name ? ` <span class="hebrew">${esc(child.hebrew_name)}</span>` : ""}</span>
          <span>${esc(entry.age_label || entry.prompt_label || formatReadableDate(entry.date))}</span>
        </div>
        <h2 class="capsule-letter-title">${esc(entry.title)}</h2>
        ${entry.audio_url ? `<audio controls src="${esc(entry.audio_url)}" style="width:100%;margin:12px 0 18px;"></audio>` : ""}
        <div class="capsule-letter-body">${paragraphs}</div>
        <div class="capsule-letter-sig">— ${esc(entry.author || "Moe & Blima")}${entry.location ? `, ${esc(entry.location)}` : ""}</div>
      </div>
    `;
    foot.innerHTML = `<span>Permanent Digital Heirloom • capsules.sirmoe.com</span><span>${entry.date ? `Sealed ${esc(formatReadableDate(entry.date))}` : ""}</span>`;
    document.getElementById("lbCloseBtn")?.addEventListener("click", closeLightbox);
    document.getElementById("lightboxBackdrop").classList.add("open");
  }

  function openCapsuleModal(defaultChild = null, defaultKind = "letter") {
    const form = document.getElementById("capsuleForm");
    if (!form) return;
    form.reset();
    REC_DATA_URL = "";
    const preview = document.getElementById("cfAudioPreview");
    if (preview) {
      preview.hidden = true;
      preview.src = "";
    }
    const timer = document.getElementById("cfRecTimer");
    if (timer) timer.textContent = "00:00";

    if (defaultChild && defaultChild !== "all") {
      document.getElementById("cfChild").value = defaultChild;
    } else if (state.capsuleChild !== "all") {
      document.getElementById("cfChild").value = state.capsuleChild;
    }
    document.getElementById("cfKind").value = defaultKind;
    syncCapsuleFormFields();
    document.getElementById("capsuleModalBackdrop").classList.add("open");
    document.getElementById("cfTitle")?.focus();
  }

  function closeCapsuleModal() {
    if (MEDIA_RECORDER && MEDIA_RECORDER.state === "recording") {
      try {
        MEDIA_RECORDER.stop();
      } catch {}
    }
    if (REC_TIMER) {
      clearInterval(REC_TIMER);
      REC_TIMER = null;
    }
    document.getElementById("capsuleModalBackdrop")?.classList.remove("open");
  }

  function syncCapsuleFormFields() {
    const kind = document.getElementById("cfKind")?.value || "letter";
    const isDateLock = kind === "open_when_date";
    const isMilestone = kind === "open_when_milestone";
    const isQuote = kind === "quote";
    const isVoice = kind === "voice";

    document.getElementById("cfUnlockRow").hidden = !(isDateLock || isMilestone);
    document.getElementById("cfUnlockDateWrap").hidden = !isDateLock;
    document.getElementById("cfMilestoneWrap").hidden = !isMilestone;
    document.getElementById("cfUnlockDate").required = isDateLock;
    document.getElementById("cfMilestone").required = isMilestone;
    document.getElementById("cfAgeWrap").hidden = isDateLock || isMilestone;
    document.getElementById("cfContextWrap").hidden = !isQuote;
    document.getElementById("cfVoiceWrap").hidden = !isVoice;

    const label = document.getElementById("cfBodyLabel");
    if (label) {
      if (isQuote) label.textContent = "Exact Quote *";
      else if (isVoice) label.textContent = "Voice Note Description / Transcript *";
      else if (isDateLock || isMilestone) label.textContent = "Sealed Letter Message *";
      else label.textContent = "Birthday Letter *";
    }
  }

  function renderCapsulesView() {
    const main = document.getElementById("mainContent");

    // Respect Living-Person Privacy Shield
    if (state.privacyMode) {
      main.innerHTML = `
        <div class="capsule-privacy-gate">
          <div class="capsule-seal-icon" aria-hidden="true">🛡️</div>
          <h2>Time Capsules Protected by Privacy Shield</h2>
          <p>Daniel, Sara, and Ariel's personal birthday letters, quotes, voice recordings, and future-dated "Open When..." envelopes are hidden whenever Privacy Shield (<code>?privacy=1</code>) is turned on for external sharing.</p>
          <button type="button" class="btn-primary" id="capsulesDisablePrivacyBtn">Turn Off Privacy Shield (Family View)</button>
        </div>
      `;
      document.getElementById("capsulesDisablePrivacyBtn")?.addEventListener("click", () => {
        setPrivacyMode(false, true);
        showToast("Privacy Shield off — Time Capsules unlocked for family view");
      });
      return;
    }

    const cap = CAPSULES_DATA || { children: [], entries: [], subtitle: "" };
    const children = cap.children || [];
    const childById = new Map(children.map((c) => [c.id, c]));
    const allEntries = getMergedCapsuleEntries();
    const localCount = loadLocalArray("sirmoe_capsule_drafts_v1").length;

    const activeEntries = allEntries.filter((e) => {
      if (state.capsuleChild !== "all" && e.child_id !== state.capsuleChild) return false;
      if (state.capsuleKind !== "all" && e.kind !== state.capsuleKind) return false;
      return true;
    });

    const kindCounts = {
      all: allEntries.filter((e) => state.capsuleChild === "all" || e.child_id === state.capsuleChild).length,
      letter: 0,
      open_when: 0,
      quote: 0,
      voice: 0,
    };
    for (const e of allEntries) {
      if (state.capsuleChild !== "all" && e.child_id !== state.capsuleChild) continue;
      if (kindCounts[e.kind] !== undefined) kindCounts[e.kind] += 1;
    }

    const activeChildObj = state.capsuleChild !== "all" ? childById.get(state.capsuleChild) : null;

    const childCardsHtml = children
      .map((ch) => {
        const chEntries = allEntries.filter((e) => e.child_id === ch.id);
        const sealedCnt = chEntries.filter((e) => e.kind === "open_when").length;
        const nextMilestone = (ch.milestones || []).find((m) => !computeCountdown(m.date).unlocked) || ch.milestones?.[0];
        const nextCd = nextMilestone ? computeCountdown(nextMilestone.date) : null;
        const isSelected = state.capsuleChild === ch.id;

        return `
          <article class="child-capsule-card ${isSelected ? "active" : ""}" style="--child-accent:${esc(ch.accent)};--child-soft:${esc(ch.accent_soft)};">
            <div class="child-card-top">
              <div>
                <div class="child-name-row">
                  <h3>${esc(ch.name)}</h3>
                  <span class="hebrew child-hebrew">${esc(ch.hebrew_name)}</span>
                </div>
                <div class="child-age-line">${esc(computeExactAge(ch.birth_date))} • Born ${esc(formatReadableDate(ch.birth_date))} (${esc(ch.hebrew_birth)})</div>
              </div>
              <span class="pill" style="background:var(--child-soft);color:var(--child-accent);">${chEntries.length} items</span>
            </div>
            <p class="child-tagline">${esc(ch.tagline)}</p>
            ${
              nextMilestone && nextCd
                ? `<div class="child-milestone-pill">⏳ <strong>${esc(nextMilestone.label)}:</strong> ${esc(nextCd.label)}</div>`
                : ""
            }
            <div class="child-card-actions">
              <button type="button" class="${isSelected ? "btn-primary" : "btn-subtle"}" data-select-child="${esc(ch.id)}">
                ${isSelected ? `Viewing ${esc(ch.name)}'s Vault` : `Open ${esc(ch.name)}'s Capsule`}
              </button>
              <button type="button" class="btn-subtle" data-open-person="${esc(ch.person_id)}">Tree Profile</button>
              <button type="button" class="btn-subtle" data-copy-child-link="${esc(ch.id)}" title="Copy direct link to ${esc(ch.name)}'s capsule">Link</button>
            </div>
            <div class="child-card-meta">
              <span>${sealedCnt} Sealed "Open When..."</span>
              <span>${ch.id}.sirmoe.com</span>
            </div>
          </article>
        `;
      })
      .join("");

    const renderEntryCard = (entry) => {
      const ch = childById.get(entry.child_id);
      const accent = ch?.accent || "var(--accent)";
      const soft = ch?.accent_soft || "var(--accent-soft)";

      if (entry.kind === "open_when") {
        const isDateLock = entry.lock_type === "date";
        const cd = isDateLock ? computeCountdown(entry.unlock_date) : { unlocked: false, label: entry.milestone_label || "Milestone Locked" };
        const canOpen = cd.unlocked || state.capsuleParentPreview;

        return `
          <article class="capsule-card capsule-envelope ${canOpen ? "unlocked" : "sealed"}" style="--card-accent:${esc(accent)};--card-soft:${esc(soft)};">
            <div class="envelope-flap" aria-hidden="true"></div>
            <div class="capsule-card-head">
              <div class="tag-row">
                <span class="pill" style="background:var(--card-soft);color:var(--card-accent);">${esc(ch ? ch.name : entry.child_id)}</span>
                <span class="pill ${canOpen ? "verified" : "gold"}">${canOpen ? (cd.unlocked ? "Unlocked" : "Parent Preview") : "Sealed Envelope"}</span>
                ${entry._local ? `<span class="pill">Local Draft</span>` : ""}
              </div>
              <span class="wax-seal" aria-hidden="true">${canOpen ? "✉" : "🔒"}</span>
            </div>
            <h3 class="capsule-card-title">${esc(entry.title)}</h3>
            <div class="capsule-countdown">${isDateLock ? `⏳ ${esc(cd.label)}` : `✦ Milestone: ${esc(entry.milestone_label || entry.prompt_label)}`}</div>
            ${
              canOpen
                ? `<p class="capsule-excerpt">${esc(String(entry.body || "").slice(0, 175))}${String(entry.body || "").length > 175 ? "…" : ""}</p>`
                : `<p class="capsule-sealed-note">Sealed by ${esc(entry.author || "Moe & Blima")} on ${esc(formatReadableDate(entry.date))}. Waiting for the right moment to open.</p>`
            }
            <div class="capsule-card-foot">
              ${
                canOpen
                  ? `<button type="button" class="btn-primary" data-read-capsule="${esc(entry.id)}">Read Sealed Letter</button>`
                  : `<button type="button" class="btn-subtle" data-parent-unlock="${esc(entry.id)}">Parent Preview Unlock</button>`
              }
              ${entry._local ? `<button type="button" class="link-reset" data-del-capsule="${esc(entry.id)}">Remove</button>` : `<span class="mono" style="color:var(--ink-muted);">${esc(entry.author || "Moe & Blima")}</span>`}
            </div>
          </article>
        `;
      }

      if (entry.kind === "quote") {
        return `
          <article class="capsule-card capsule-quote-card" style="--card-accent:${esc(accent)};--card-soft:${esc(soft)};">
            <div class="capsule-card-head">
              <div class="tag-row">
                <span class="pill" style="background:var(--card-soft);color:var(--card-accent);">${esc(ch ? ch.name : entry.child_id)}</span>
                ${entry.age_label ? `<span class="pill gold">${esc(entry.age_label)}</span>` : ""}
                <span class="pill">Quote</span>
                ${entry._local ? `<span class="pill">Local Draft</span>` : ""}
              </div>
              <span class="mono" style="color:var(--ink-muted);">${esc(formatReadableDate(entry.date))}</span>
            </div>
            <blockquote class="capsule-quote-text">“${esc(entry.body)}”</blockquote>
            ${entry.context ? `<div class="capsule-quote-ctx">${esc(entry.context)}</div>` : ""}
            <div class="capsule-card-foot">
              <span style="font-size:0.78rem;color:var(--ink-muted);">${esc(entry.author || "Moe & Blima")}</span>
              ${entry._local ? `<button type="button" class="link-reset" data-del-capsule="${esc(entry.id)}">Remove</button>` : ""}
            </div>
          </article>
        `;
      }

      if (entry.kind === "voice") {
        return `
          <article class="capsule-card capsule-voice-card" style="--card-accent:${esc(accent)};--card-soft:${esc(soft)};">
            <div class="capsule-card-head">
              <div class="tag-row">
                <span class="pill" style="background:var(--card-soft);color:var(--card-accent);">${esc(ch ? ch.name : entry.child_id)}</span>
                ${entry.age_label ? `<span class="pill gold">${esc(entry.age_label)}</span>` : ""}
                <span class="pill accent">Voice Memo</span>
                ${entry._local ? `<span class="pill">Local Draft</span>` : ""}
              </div>
              <span class="mono" style="color:var(--ink-muted);">${esc(entry.duration || formatReadableDate(entry.date))}</span>
            </div>
            <h3 class="capsule-card-title">${esc(entry.title)}</h3>
            ${
              entry.audio_url
                ? `<audio controls src="${esc(entry.audio_url)}" class="capsule-audio-player"></audio>`
                : `<div class="capsule-audio-empty">
                    <span>🎙️ No audio attached yet</span>
                    <button type="button" class="btn-subtle" data-quick-record="${esc(entry.child_id)}">Record Voice Memo Now</button>
                  </div>`
            }
            ${entry.transcript ? `<p class="capsule-excerpt">${esc(entry.transcript)}</p>` : ""}
            <div class="capsule-card-foot">
              <span style="font-size:0.78rem;color:var(--ink-muted);">${esc(entry.author || "Moe & Blima")} • ${esc(formatReadableDate(entry.date))}</span>
              ${entry._local ? `<button type="button" class="link-reset" data-del-capsule="${esc(entry.id)}">Remove</button>` : ""}
            </div>
          </article>
        `;
      }

      // Default: Yearly Birthday Letter
      return `
        <article class="capsule-card capsule-letter-card" style="--card-accent:${esc(accent)};--card-soft:${esc(soft)};">
          <div class="capsule-card-head">
            <div class="tag-row">
              <span class="pill" style="background:var(--card-soft);color:var(--card-accent);">${esc(ch ? ch.name : entry.child_id)}</span>
              ${entry.age_label ? `<span class="pill gold">${esc(entry.age_label)}</span>` : ""}
              <span class="pill">Birthday Letter</span>
              ${entry._local ? `<span class="pill">Local Draft</span>` : ""}
            </div>
            <span class="mono" style="color:var(--ink-muted);">${esc(formatReadableDate(entry.date))}</span>
          </div>
          <h3 class="capsule-card-title">${esc(entry.title)}</h3>
          <p class="capsule-excerpt">${esc(String(entry.body || "").slice(0, 210))}${String(entry.body || "").length > 210 ? "…" : ""}</p>
          <div class="capsule-card-foot">
            <button type="button" class="btn-subtle" data-read-capsule="${esc(entry.id)}">Read Full Letter →</button>
            ${entry._local ? `<button type="button" class="link-reset" data-del-capsule="${esc(entry.id)}">Remove</button>` : `<span style="font-size:0.78rem;color:var(--ink-muted);">${esc(entry.author || "Moe & Blima")}</span>`}
          </div>
        </article>
      `;
    };

    main.innerHTML = `
      <section class="capsules-hero">
        <div class="capsules-hero-left">
          <div class="atlas-eyebrow">capsules.sirmoe.com • Permanent Digital Heirlooms</div>
          <h1 class="capsules-hero-title">${activeChildObj ? `${esc(activeChildObj.name)}'s Time Capsule` : "Digital Time Capsules & “Open When…” Letters"}</h1>
          <p class="capsules-hero-sub">${esc(cap.subtitle || "Yearly birthday letters, funny quotes by age, voice recordings, and date-locked milestone envelopes built for Daniel, Sara, and Ariel.")}</p>
        </div>
        <div class="capsules-hero-actions">
          <button type="button" class="btn-primary" id="openCapsuleModalBtn">+ Add to Capsule</button>
          <button type="button" class="btn-subtle" id="exportCapsulesBtn">Export capsules.json${localCount ? ` (${localCount} new)` : ""}</button>
        </div>
      </section>

      <div class="children-grid">${childCardsHtml}</div>

      <div class="capsules-toolbar">
        <div class="chip-group">
          <button type="button" class="chip ${state.capsuleChild === "all" ? "active" : ""}" data-select-child="all">All Three Kids</button>
          <button type="button" class="chip ${state.capsuleKind === "all" ? "active" : ""}" data-cap-kind="all">All (${kindCounts.all})</button>
          <button type="button" class="chip ${state.capsuleKind === "letter" ? "active" : ""}" data-cap-kind="letter">Birthday Letters (${kindCounts.letter})</button>
          <button type="button" class="chip ${state.capsuleKind === "open_when" ? "active" : ""}" data-cap-kind="open_when">Open When… (${kindCounts.open_when})</button>
          <button type="button" class="chip ${state.capsuleKind === "quote" ? "active" : ""}" data-cap-kind="quote">Quotes by Age (${kindCounts.quote})</button>
          <button type="button" class="chip ${state.capsuleKind === "voice" ? "active" : ""}" data-cap-kind="voice">Voice Notes (${kindCounts.voice})</button>
        </div>
        <div class="capsules-toolbar-right">
          <button type="button" class="btn-subtle ${state.capsuleParentPreview ? "active" : ""}" id="toggleParentPreviewBtn">
            ${state.capsuleParentPreview ? "🔓 Parent Preview: On" : "🔒 Parent Preview: Off"}
          </button>
        </div>
      </div>

      ${
        activeEntries.length
          ? `<div class="capsules-grid">${activeEntries.map(renderEntryCard).join("")}</div>`
          : `<div class="empty-state">
              <h3>No entries in this section yet</h3>
              <p>Click <strong>+ Add to Capsule</strong> above to write a letter, seal an "Open When..." envelope, capture a quote, or record a voice note.</p>
            </div>`
      }
    `;

    // Bind Capsule view interactions
    document.getElementById("openCapsuleModalBtn")?.addEventListener("click", () => {
      openCapsuleModal(state.capsuleChild, state.capsuleKind === "quote" ? "quote" : state.capsuleKind === "voice" ? "voice" : "letter");
    });

    document.getElementById("exportCapsulesBtn")?.addEventListener("click", () => {
      const merged = {
        ...(CAPSULES_DATA || { version: 1, children: [] }),
        updated_at: new Date().toISOString().slice(0, 10),
        entries: getMergedCapsuleEntries().map(({ _local, ...rest }) => rest),
      };
      downloadJsonFile("capsules.json", merged);
      showToast("Downloaded capsules.json — replace data/capsules.json & push to archive permanently");
    });

    document.getElementById("toggleParentPreviewBtn")?.addEventListener("click", () => {
      state.capsuleParentPreview = !state.capsuleParentPreview;
      showToast(state.capsuleParentPreview ? "Parent Preview enabled — sealed envelopes can now be read" : "Parent Preview off — future envelopes sealed");
      renderCapsulesView();
    });

    main.querySelectorAll("[data-select-child]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.selectChild;
        state.capsuleChild = cid;
        history.replaceState(null, "", cid === "all" ? "#capsules" : `#capsules/${cid}`);
        renderCapsulesView();
      });
    });

    main.querySelectorAll("[data-cap-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.capsuleKind = btn.dataset.capKind;
        renderCapsulesView();
      });
    });

    main.querySelectorAll("[data-copy-child-link]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.copyChildLink;
        const url = `${window.location.origin}${window.location.pathname}#capsules/${cid}`;
        navigator.clipboard?.writeText(url).then(
          () => showToast(`Copied ${cid}'s Time Capsule link`),
          () => showToast(url)
        );
      });
    });

    main.querySelectorAll("[data-read-capsule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = allEntries.find((e) => e.id === btn.dataset.readCapsule);
        if (entry) openCapsuleReader(entry, childById.get(entry.child_id));
      });
    });

    main.querySelectorAll("[data-parent-unlock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.capsuleParentPreview = true;
        const entry = allEntries.find((e) => e.id === btn.dataset.parentUnlock);
        showToast("Parent Preview enabled");
        renderCapsulesView();
        if (entry) openCapsuleReader(entry, childById.get(entry.child_id));
      });
    });

    main.querySelectorAll("[data-quick-record]").forEach((btn) => {
      btn.addEventListener("click", () => openCapsuleModal(btn.dataset.quickRecord, "voice"));
    });

    main.querySelectorAll("[data-del-capsule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = loadLocalArray("sirmoe_capsule_drafts_v1").filter((x) => x.id !== btn.dataset.delCapsule);
        saveLocalArray("sirmoe_capsule_drafts_v1", next);
        showToast("Removed local capsule draft");
        renderCapsulesView();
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
    const curatedStories = DATA.stories || [];
    if (!chronicles.length && !curatedStories.length) {
      main.innerHTML = `<div class="empty-state"><h3>No chronicles synced yet</h3></div>`;
      return;
    }

    const showingStories = state.chronicleKey === "featured_stories" && curatedStories.length > 0;
    const active = !showingStories ? chronicles.find((c) => c.q_key === state.chronicleKey) || chronicles[0] : null;
    if (!showingStories && active) state.chronicleKey = active.q_key;

    const storiesNavBtn = curatedStories.length
      ? `<button type="button" class="chronicle-nav-btn ${showingStories ? "active" : ""}" data-chronicle="featured_stories">
          <div class="chronicle-nav-title"><span class="q-dot" style="background:var(--gold);margin-right:7px;"></span>Featured Family Stories</div>
          <div class="chronicle-nav-sub">Curated multi-generational narratives across all four lineages</div>
          <div class="mono" style="margin-top:6px;color:var(--ink-muted);">${curatedStories.length} curated stories</div>
        </button>`
      : "";

    const sidebar =
      storiesNavBtn +
      chronicles
        .map((c) => {
          const q = getQ(c.q_key);
          return `<button type="button" class="chronicle-nav-btn ${!showingStories && c.q_key === active.q_key ? "active" : ""}" data-chronicle="${esc(c.q_key)}">
            <div class="chronicle-nav-title"><span class="q-dot" style="background:${q.color};margin-right:7px;"></span>${esc(c.title)}</div>
            <div class="chronicle-nav-sub">${esc(c.subtitle)}</div>
            <div class="mono" style="margin-top:6px;color:var(--ink-muted);">${c.word_count.toLocaleString()} words</div>
          </button>`;
        })
        .join("");

    let articleHtml = "";
    if (showingStories) {
      articleHtml = `
        <h1>Featured Family Stories</h1>
        <p style="color:var(--ink-secondary);margin-bottom:20px;">${curatedStories.length} curated narratives linking primary archival records, oral testimonies, and family dossiers.</p>
        <div class="card-list">
          ${curatedStories
            .map((st) => {
              const q = getQ(st.q_key);
              const famChips = (st.person_ids || [])
                .filter((id) => PEOPLE_BY_ID.has(id))
                .map((id) => {
                  const p = PEOPLE_BY_ID.get(id);
                  return `<button type="button" class="fam-inline-link" data-open-person="${esc(id)}">${esc(p.display_name || p.full_name)}</button>`;
                })
                .join("");
              const srcChips = (st.source_ids || [])
                .filter((id) => SOURCES_BY_ID.has(id))
                .map((id) => `<button type="button" class="btn-subtle" data-open-source="${esc(id)}">${esc(id)}</button>`)
                .join("");
              const extBtns = (st.external_urls || [])
                .map((u, idx) => {
                  let host = "External Link";
                  try {
                    host = new URL(u).hostname.replace(/^www\./, "");
                  } catch {}
                  return `<a class="btn-subtle" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host)}${st.external_urls.length > 1 ? ` #${idx + 1}` : ""} ↗</a>`;
                })
                .join("");
              return `<div class="info-card">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;">
                  <span class="mono" style="color:${q.color};"><span class="q-dot" style="background:${q.color};margin-right:6px;"></span>${esc(st.quadrant || q.short)}</span>
                  ${st.era ? `<span class="pill gold">${esc(st.era)}</span>` : ""}
                </div>
                <div class="info-card-title" style="font-size:1.12rem;">${esc(st.title)}</div>
                ${st.subtitle ? `<div style="font-size:0.86rem;color:var(--ink-secondary);font-weight:500;">${esc(st.subtitle)}</div>` : ""}
                ${st.locations ? `<div class="mono" style="font-size:0.75rem;color:var(--ink-muted);">${esc(st.locations)}</div>` : ""}
                <div style="font-size:0.9rem;line-height:1.6;">${esc(st.narrative)}</div>
                ${famChips ? `<div class="tag-row">${famChips}</div>` : ""}
                ${srcChips || extBtns ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">${srcChips}${extBtns}</div>` : ""}
              </div>`;
            })
            .join("")}
        </div>
      `;
    } else {
      articleHtml = renderMarkdown(active.markdown);
    }

    main.innerHTML = `
      <div class="chronicles-layout">
        <aside class="chronicle-sidebar">${sidebar}</aside>
        <article class="chronicle-article prose">
          ${articleHtml}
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
    main.querySelectorAll("[data-open-source]").forEach((btn) => {
      btn.addEventListener("click", () => openLightboxForSource(btn.dataset.openSource));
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
    const redacted = isRedacted(p);
    document.getElementById("dossierBadges").innerHTML = `
      <span class="pill" style="background:${q.bg};color:${q.color};">${esc(q.short)}</span>
      <span class="pill">${esc(p.gen)}</span>
      <span class="pill mono">${esc(p.id)}</span>
      ${p.is_direct_ancestor ? `<span class="pill gold">Direct Ancestor</span>` : ""}
      <span class="pill ${/primary|verified/i.test(p.verification) ? "verified" : /candidate/i.test(p.verification) ? "candidate" : ""}">${esc(p.verification || p.living)}</span>
    `;
    document.getElementById("dossierName").textContent = p.full_name;
    document.getElementById("dossierHebrew").textContent = p.hebrew_name || "";

    const childCapsuleId = CHILD_ID_BY_PERSON[personId] || null;
    const mappedPlace = !redacted
      ? (DATA.migration?.places || []).find((pl) => (pl.person_ids || []).includes(personId))
      : null;

    document.getElementById("dossierActions").innerHTML = `
      <button type="button" class="btn-primary" id="dossierTraceBtn">Trace in Tree</button>
      ${childCapsuleId && !redacted ? `<button type="button" class="btn-primary" id="dossierCapsuleBtn">Open Time Capsule</button>` : ""}
      ${mappedPlace ? `<button type="button" class="btn-subtle" id="dossierMapBtn">View on Map</button>` : ""}
      <button type="button" class="btn-subtle" id="dossierAtlasBtn">Locate in People</button>
      <button type="button" class="btn-subtle" id="dossierStoryBtn">Share Story / Fix Info</button>
      <button type="button" class="btn-subtle" id="dossierCopyLinkBtn">Copy Link</button>
    `;

    // Vitals grid
    const vitals = redacted
      ? [
          ["Relationship", p.relationship],
          ["Branch", p.branch],
          ["Status", "Living (Personal details hidden by Privacy Shield)"],
          ["Birth Surname", p.birth_surname],
        ].filter(([, v]) => Boolean(v))
      : [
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
    if (!redacted) {
      if (p.bio) {
        storyBlocks.push(`<div class="story-box"><div class="story-source-tag">Biographical Summary</div><div>${linkifyFamIds(esc(p.bio))}</div></div>`);
      }
      for (const st of p.stories || []) {
        storyBlocks.push(`<div class="story-box">
          <div class="story-source-tag">${esc(st.source_doc)}${st.section ? ` — ${esc(st.section)}` : ""}</div>
          <div class="prose">${renderMarkdown(st.markdown)}</div>
        </div>`);
      }
    }

    // Linked Primary Sources
    const sourcesHtml = redacted
      ? ""
      : (p.source_ids || [])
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
    const gapsHtml = redacted
      ? ""
      : (p.gap_ids || [])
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
      ${
        redacted
          ? `<div class="privacy-notice-card">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--gold);flex-shrink:0;margin-top:2px;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <div><strong>Living-Person Privacy Shield is On.</strong> Birth date, location, stories, and documents for living relatives are hidden. Toggle <em>Privacy</em> off in the top bar to view full details.</div>
            </div>`
          : ""
      }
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

      ${
        !redacted
          ? `<section>
              <h3 class="drawer-section-title"><span>Linked Archival Documents &amp; Sources</span><span>${(p.source_ids || []).length}</span></h3>
              ${
                sourcesHtml
                  ? `<div class="dossier-sources-list">${sourcesHtml}</div>`
                  : `<div style="font-size:0.85rem;color:var(--ink-muted);">No primary source citations linked yet.</div>`
              }
            </section>`
          : ""
      }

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

    document.getElementById("dossierCapsuleBtn")?.addEventListener("click", () => {
      if (!childCapsuleId) return;
      state.capsuleChild = childCapsuleId;
      state.capsuleKind = "all";
      closeDossier(false);
      switchView("capsules", false);
      history.replaceState(null, "", `#capsules/${childCapsuleId}`);
    });

    document.getElementById("dossierMapBtn")?.addEventListener("click", () => {
      if (!mappedPlace) return;
      state.mapMode = "all";
      state.mapMaxGenOrder = null;
      state.mapSelectedPlace = mappedPlace.key;
      closeDossier(false);
      switchView("map", false);
      history.replaceState(null, "", `#map/${mappedPlace.key}`);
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

    document.getElementById("dossierStoryBtn").addEventListener("click", () => {
      openStoryModal(personId);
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
    } else if (file && file.asset_type === "audio" && file.asset_path) {
      ctrlHtml += `<a class="btn-subtle" href="${esc(file.asset_path)}" download>Download Audio ↓</a>`;
      body.innerHTML = `<div class="lightbox-doc-reader prose">
        <h2>${esc(file.name.replace(/\.[^.]+$/, "").replace(/_/g, " "))}</h2>
        ${src?.summary ? `<p>${esc(src.summary)}</p>` : ""}
        <audio controls style="width:100%;margin-top:16px;" src="${esc(file.asset_path)}">Your browser does not support inline audio playback.</audio>
      </div>`;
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
      const blob = getSearchBlob(p.id);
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
        .map(({ p }) => {
          const locSnippet = !isRedacted(p) && p.location ? ` • ${esc(p.location.slice(0, 42))}` : "";
          return `<button type="button" class="sd-item" data-sd-person="${esc(p.id)}">
            <div>
              <div class="sd-item-title">${esc(p.full_name)} ${p.hebrew_name ? `<span class="hebrew" style="font-weight:400;color:var(--ink-secondary);margin-left:6px;">${esc(p.hebrew_name)}</span>` : ""}</div>
              <div class="sd-item-meta">${esc(p.gen)} • ${esc(p.relationship || p.branch)}${locSnippet}</div>
            </div>
            <span class="mono" style="color:var(--ink-muted);">${esc(p.id)}</span>
          </button>`;
        })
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

  // ---------- LIVING-PERSON PRIVACY SHIELD ----------
  function setPrivacyMode(enabled, rerender = true) {
    state.privacyMode = Boolean(enabled);
    const btn = document.getElementById("privacyToggle");
    const lbl = document.getElementById("privacyBtnLabel");
    const banner = document.getElementById("privacyBanner");
    if (btn) {
      btn.classList.toggle("active", state.privacyMode);
      btn.setAttribute("aria-pressed", String(state.privacyMode));
    }
    if (lbl) lbl.textContent = state.privacyMode ? "Privacy: On" : "Privacy: Off";
    if (banner) banner.hidden = !state.privacyMode;
    try {
      localStorage.setItem("sirmoe_privacy", state.privacyMode ? "on" : "off");
    } catch {}
    if (rerender && DATA) {
      updateFilterBar();
      renderActiveView();
      if (state.activePersonId) openDossier(state.activePersonId, false);
    }
  }

  // ---------- SUBMIT A STORY / CORRECTION MODAL ----------
  function openStoryModal(personId = null) {
    const personInput = document.getElementById("sfPerson");
    const titleEl = document.getElementById("storyModalTitle");
    if (personId && PEOPLE_BY_ID.has(personId)) {
      const p = PEOPLE_BY_ID.get(personId);
      personInput.value = `${p.full_name} (${p.id})`;
      titleEl.textContent = `Share a Story or Correction for ${p.display_name || p.full_name}`;
    } else {
      personInput.value = "";
      titleEl.textContent = "Share a Family Story or Correction";
    }
    document.getElementById("storyModalBackdrop").classList.add("open");
    setTimeout(() => document.getElementById("sfAuthor")?.focus(), 40);
  }

  function closeStoryModal() {
    document.getElementById("storyModalBackdrop").classList.remove("open");
  }

  function buildStoryPayload() {
    const type = document.getElementById("sfType").value.trim();
    const person = document.getElementById("sfPerson").value.trim() || "General Family Archive";
    const author = document.getElementById("sfAuthor").value.trim() || "Family Contributor";
    const relation = document.getElementById("sfRelation").value.trim();
    const body = document.getElementById("sfBody").value.trim();
    const link = document.getElementById("sfLink").value.trim();
    const subject = `[tree.sirmoe.com] ${type}: ${person}`;
    const lines = [
      `Submission Type: ${type}`,
      `About Person: ${person}`,
      `From: ${author}${relation ? ` (${relation})` : ""}`,
      "",
      "Details / Story:",
      body,
    ];
    if (link) lines.push("", `Photo / Source Link: ${link}`);
    lines.push("", "— Sent from https://tree.sirmoe.com");
    return { type, person, author, relation, body, link, subject, text: lines.join("\n") };
  }

  // ---------- VIEW ROUTING & EVENTS ----------
  const VALID_VIEWS = ["tree", "atlas", "directory", "map", "capsules", "archive", "chronicles", "memorials"];

  function switchView(nextView, pushHash = true) {
    if (state.view === "map" && nextView !== "map") stopMapPlayback();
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
    else if (state.view === "map") renderMapView();
    else if (state.view === "capsules") renderCapsulesView();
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
    if (LEAFLET_TILE) {
      LEAFLET_TILE.setUrl(getLeafletTileUrl(mode === "dark"));
    }
    try {
      localStorage.setItem("sirmoe_theme", mode);
    } catch {}
  }

  function saveCapsuleFromForm(alsoExport = false) {
    const form = document.getElementById("capsuleForm");
    if (!form || !form.reportValidity()) return;

    const child_id = document.getElementById("cfChild").value;
    const rawKind = document.getElementById("cfKind").value;
    const title = document.getElementById("cfTitle").value.trim();
    const age_label = document.getElementById("cfAge").value.trim();
    const author = document.getElementById("cfAuthor").value.trim() || "Moe & Blima";
    const body = document.getElementById("cfBody").value.trim();
    const context = document.getElementById("cfContext").value.trim();
    const location = document.getElementById("cfLocation").value.trim() || "Hollywood, FL";
    const todayIso = new Date().toISOString().slice(0, 10);

    const entry = {
      id: `cap-local-${Date.now()}`,
      child_id,
      kind: rawKind.startsWith("open_when") ? "open_when" : rawKind,
      title,
      date: todayIso,
      author,
      location,
    };

    if (rawKind === "open_when_date") {
      entry.lock_type = "date";
      entry.unlock_date = document.getElementById("cfUnlockDate").value;
      entry.prompt_label = `Sealed until ${formatReadableDate(entry.unlock_date)}`;
      entry.body = body;
    } else if (rawKind === "open_when_milestone") {
      entry.lock_type = "milestone";
      entry.milestone_label = document.getElementById("cfMilestone").value.trim() || "Future Milestone";
      entry.prompt_label = `Open on ${entry.milestone_label}`;
      entry.body = body;
    } else if (rawKind === "quote") {
      entry.age_label = age_label;
      entry.context = context;
      entry.body = body;
    } else if (rawKind === "voice") {
      entry.age_label = age_label;
      entry.audio_url = document.getElementById("cfAudioUrl").value.trim() || REC_DATA_URL || "";
      entry.duration = REC_SECONDS > 0 ? `${Math.floor(REC_SECONDS / 60)}:${String(REC_SECONDS % 60).padStart(2, "0")}` : "Audio note";
      entry.transcript = body;
    } else {
      entry.age_label = age_label;
      entry.body = body;
    }

    const drafts = loadLocalArray("sirmoe_capsule_drafts_v1");
    drafts.unshift(entry);
    saveLocalArray("sirmoe_capsule_drafts_v1", drafts);
    closeCapsuleModal();

    if (alsoExport) {
      const merged = {
        ...(CAPSULES_DATA || { version: 1, children: [] }),
        updated_at: todayIso,
        entries: getMergedCapsuleEntries().map(({ _local, ...rest }) => rest),
      };
      downloadJsonFile("capsules.json", merged);
      showToast("Saved & downloaded capsules.json!");
    } else {
      showToast(`Sealed "${title}" into ${child_id}'s Time Capsule!`);
    }
    if (state.view === "capsules") renderCapsulesView();
  }

  function savePlacePinFromForm(alsoExport = false) {
    const form = document.getElementById("placePinForm");
    if (!form || !form.reportValidity()) return;

    const label = document.getElementById("pfLabel").value.trim();
    const category = document.getElementById("pfCategory").value;
    const region = document.getElementById("pfRegion").value.trim();
    const era = document.getElementById("pfEra").value.trim();
    const lat = parseFloat(document.getElementById("pfLat").value);
    const lng = parseFloat(document.getElementById("pfLng").value);
    const story = document.getElementById("pfStory").value.trim();
    const photoUrl = document.getElementById("pfPhotoUrl").value.trim();

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast("Please enter valid latitude and longitude coordinates.");
      return;
    }

    const pin = {
      id: `pin-local-${Date.now()}`,
      label,
      region,
      category,
      lat,
      lng,
      era,
      story,
      person_ids: [],
      photos: photoUrl ? [{ url: photoUrl, caption: label }] : [],
    };

    const localPins = loadLocalArray("sirmoe_custom_pins_v1");
    localPins.push(pin);
    saveLocalArray("sirmoe_custom_pins_v1", localPins);
    state.mapSelectedPlace = pin.id;
    closePlacePinModal();

    if (alsoExport) {
      const merged = {
        ...(PLACES_STORIES || { version: 1, place_notes: {} }),
        updated_at: new Date().toISOString().slice(0, 10),
        custom_pins: getMergedCustomPins().map(({ _local, ...rest }) => rest),
      };
      downloadJsonFile("places_stories.json", merged);
      showToast("Pin added & places_stories.json downloaded!");
    } else {
      showToast(`Pinned "${label}" to the Family Atlas!`);
    }
    if (state.view === "map") renderMapView();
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

    // Privacy Shield controls
    document.getElementById("privacyToggle").addEventListener("click", () => {
      setPrivacyMode(!state.privacyMode, true);
      showToast(state.privacyMode ? "Privacy Shield enabled — living details hidden" : "Privacy Shield off — showing all details");
    });
    document.getElementById("disablePrivacyBtn").addEventListener("click", () => {
      setPrivacyMode(false, true);
      showToast("Privacy Shield off — showing all details");
    });
    document.getElementById("copySafeLinkBtn").addEventListener("click", () => {
      const url = `${window.location.origin}${window.location.pathname}?privacy=1`;
      navigator.clipboard?.writeText(url).then(
        () => showToast("Copied Privacy-Safe Link (?privacy=1)"),
        () => showToast(url)
      );
    });

    // Submit a Story modal controls
    document.getElementById("openStoryModalBtn").addEventListener("click", () => openStoryModal(null));
    document.getElementById("storyModalCloseBtn").addEventListener("click", closeStoryModal);
    document.getElementById("storyModalBackdrop").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeStoryModal();
    });

    // Time Capsule composer modal + Voice Recorder
    document.getElementById("capsuleModalCloseBtn")?.addEventListener("click", closeCapsuleModal);
    document.getElementById("capsuleModalBackdrop")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeCapsuleModal();
    });
    document.getElementById("cfKind")?.addEventListener("change", syncCapsuleFormFields);
    document.getElementById("capsuleForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      saveCapsuleFromForm(false);
    });
    document.getElementById("cfExportAfterBtn")?.addEventListener("click", () => saveCapsuleFromForm(true));

    document.getElementById("cfRecordBtn")?.addEventListener("click", async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        showToast("Voice recording is not supported in this browser — paste an audio file path instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        REC_CHUNKS = [];
        REC_SECONDS = 0;
        REC_DATA_URL = "";
        MEDIA_RECORDER = new MediaRecorder(stream);
        MEDIA_RECORDER.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) REC_CHUNKS.push(ev.data);
        };
        MEDIA_RECORDER.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          const blob = new Blob(REC_CHUNKS, { type: MEDIA_RECORDER.mimeType || "audio/webm" });
          const reader = new FileReader();
          reader.onloadend = () => {
            REC_DATA_URL = reader.result || "";
            const preview = document.getElementById("cfAudioPreview");
            if (preview && REC_DATA_URL) {
              preview.src = REC_DATA_URL;
              preview.hidden = false;
            }
          };
          reader.readAsDataURL(blob);
        };
        MEDIA_RECORDER.start();
        document.getElementById("cfRecordBtn").disabled = true;
        document.getElementById("cfStopRecBtn").disabled = false;
        const timerEl = document.getElementById("cfRecTimer");
        REC_TIMER = setInterval(() => {
          REC_SECONDS += 1;
          if (timerEl) timerEl.textContent = `${String(Math.floor(REC_SECONDS / 60)).padStart(2, "0")}:${String(REC_SECONDS % 60).padStart(2, "0")}`;
        }, 1000);
        showToast("Recording voice memo…");
      } catch {
        showToast("Microphone permission denied — you can still link an MP3/M4A file in assets/capsules/.");
      }
    });

    document.getElementById("cfStopRecBtn")?.addEventListener("click", () => {
      if (MEDIA_RECORDER && MEDIA_RECORDER.state === "recording") {
        MEDIA_RECORDER.stop();
      }
      if (REC_TIMER) {
        clearInterval(REC_TIMER);
        REC_TIMER = null;
      }
      document.getElementById("cfRecordBtn").disabled = false;
      document.getElementById("cfStopRecBtn").disabled = true;
      showToast("Voice memo captured! Preview it below before saving.");
    });

    // Place / Travel Pin modal controls
    document.getElementById("placePinModalCloseBtn")?.addEventListener("click", closePlacePinModal);
    document.getElementById("placePinModalBackdrop")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closePlacePinModal();
    });
    document.getElementById("placePinForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      savePlacePinFromForm(false);
    });
    document.getElementById("pfExportAfterBtn")?.addEventListener("click", () => savePlacePinFromForm(true));

    document.getElementById("storySubmitForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = buildStoryPayload();
      const endpoint = DATA?.meta?.submission_endpoint;
      if (endpoint) {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error("Submission failed");
          showToast("Story sent directly to Moe — thank you!");
          document.getElementById("storySubmitForm").reset();
          closeStoryModal();
          return;
        } catch {}
      }
      const email = DATA?.meta?.contact_email || "sirmoe@gmail.com";
      const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(payload.subject)}&body=${encodeURIComponent(payload.text)}`;
      window.location.href = mailto;
      showToast("Opening email draft to Moe…");
    });

    document.getElementById("sfCopyBtn").addEventListener("click", () => {
      const form = document.getElementById("storySubmitForm");
      if (!form.reportValidity()) return;
      const payload = buildStoryPayload();
      navigator.clipboard?.writeText(`${payload.subject}\n\n${payload.text}`).then(
        () => showToast("Copied! Paste into WhatsApp or text to Moe."),
        () => showToast("Select and copy the text to send.")
      );
    });

    document.getElementById("sfGithubBtn").addEventListener("click", () => {
      const form = document.getElementById("storySubmitForm");
      if (!form.reportValidity()) return;
      const payload = buildStoryPayload();
      const repo = DATA?.meta?.github_repo || "IamSirMoe/tree-sirmoe-com";
      const ghUrl = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(payload.subject)}&body=${encodeURIComponent(payload.text)}`;
      window.open(ghUrl, "_blank", "noopener,noreferrer");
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
        if (["atlas", "directory", "archive", "tree", "map"].includes(state.view)) renderActiveView();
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
        if (document.getElementById("capsuleModalBackdrop")?.classList.contains("open")) closeCapsuleModal();
        else if (document.getElementById("placePinModalBackdrop")?.classList.contains("open")) closePlacePinModal();
        else if (document.getElementById("storyModalBackdrop").classList.contains("open")) closeStoryModal();
        else if (document.getElementById("lightboxBackdrop").classList.contains("open")) closeLightbox();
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

  function applyRouteString(rawHash) {
    const h = (rawHash || "").replace(/^#/, "");
    if (!h) return false;
    if (h === "privacy=on") {
      setPrivacyMode(true, true);
      return true;
    }
    if (h.startsWith("person/")) {
      const pid = h.slice("person/".length);
      if (PEOPLE_BY_ID.has(pid)) openDossier(pid, false);
      return true;
    }
    if (h === "places") {
      switchView("map", false);
      return true;
    }
    if (h.startsWith("map/")) {
      state.mapSelectedPlace = h.slice("map/".length);
      switchView("map", false);
      return true;
    }
    if (h.startsWith("capsules/")) {
      const cid = h.slice("capsules/".length).toLowerCase();
      state.capsuleChild = ["daniel", "sara", "ariel"].includes(cid) ? cid : "all";
      switchView("capsules", false);
      return true;
    }
    if (VALID_VIEWS.includes(h)) {
      if (h === "capsules") state.capsuleChild = "all";
      switchView(h, false);
      return true;
    }
    return false;
  }

  function handleHashRoute() {
    applyRouteString(window.location.hash);
  }

  function detectSubdomainDefault() {
    const host = (window.location.hostname || "").toLowerCase();
    const brandSub = document.querySelector(".brand-sub");
    if (host.startsWith("atlas.")) {
      state.view = "map";
      if (brandSub) brandSub.textContent = "atlas.sirmoe.com";
    } else if (host.startsWith("capsules.")) {
      state.view = "capsules";
      if (brandSub) brandSub.textContent = "capsules.sirmoe.com";
    } else if (host.startsWith("daniel.") || host.startsWith("sara.") || host.startsWith("ariel.")) {
      const childKey = host.split(".")[0];
      state.view = "capsules";
      state.capsuleChild = childKey;
      if (brandSub) brandSub.textContent = `${childKey}.sirmoe.com`;
    }
  }

  // ---------- Bootstrap ----------
  async function init() {
    // Saved theme
    try {
      const saved = localStorage.getItem("sirmoe_theme");
      if (saved === "dark" || saved === "light") applyTheme(saved);
    } catch {}

    // Privacy Shield from URL (?privacy=1 or #privacy=on) or localStorage
    const params = new URLSearchParams(window.location.search);
    const hashRaw = window.location.hash.replace(/^#/, "");
    if (params.get("privacy") === "1" || params.get("privacy") === "on" || hashRaw === "privacy=on") {
      setPrivacyMode(true, false);
    } else {
      try {
        if (localStorage.getItem("sirmoe_privacy") === "on") setPrivacyMode(true, false);
      } catch {}
    }

    detectSubdomainDefault();
    bindGlobalEvents();

    try {
      const [genRes, placesRes, capRes] = await Promise.all([
        fetch("assets/data/genealogy.json", { cache: "no-cache" }),
        fetch("data/places_stories.json", { cache: "no-cache" }).catch(() => null),
        fetch("data/capsules.json", { cache: "no-cache" }).catch(() => null),
      ]);
      if (!genRes.ok) throw new Error(`HTTP ${genRes.status}`);
      DATA = await genRes.json();
      if (placesRes && placesRes.ok) {
        try {
          PLACES_STORIES = await placesRes.json();
        } catch {}
      }
      if (capRes && capRes.ok) {
        try {
          CAPSULES_DATA = await capRes.json();
        } catch {}
      }

      buildIndexes();
      renderChrome();

      if (!applyRouteString(hashRaw)) {
        switchView(state.view, false);
      } else if (hashRaw.startsWith("person/")) {
        // Ensure background view is also rendered behind dossier drawer
        const prevPerson = state.activePersonId;
        switchView(state.view, false);
        if (prevPerson) openDossier(prevPerson, false);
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
