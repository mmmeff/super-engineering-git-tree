(() => {
const {
  FIELD_SEP,
  RECORD_SEP,
  LANE_COUNT,
  parseGitLog,
  parseGitStatusV2,
  parseCommitDetail,
  buildCommitGraph,
  buildFileTree,
  splitFilePath,
  parseUnifiedDiff,
  formatShortDate,
  formatFullDate,
  formatChangeSummary,
} = globalThis.GitTreeGraph;

// ---- Constants & State ----------------------------------------------------

const INITIAL_LIMIT = 300;
const PAGE_STEP = 300;
const QUIET_MS = 250;
const STORAGE_DEBOUNCE_MS = 400;
const OVERSCAN = 16;
const MAX_DETAIL_CACHE = 80;
const MAX_DIFF_CACHE = 40;
const NARROW_BREAKPOINT = 700;
const VERY_NARROW_BREAKPOINT = 340;
const LANE_COLORS = Array.from({ length: LANE_COUNT }, (_, i) => `var(--lane-${i})`);

const $ = (id) => document.getElementById(id);

const els = {
  branchBtn: $("branch-btn"),
  branchName: $("branch-name"),
  abCounts: $("ab-counts"),
  wipChip: $("wip-chip"),
  scopeSelect: $("scope-select"),
  btnHead: $("btn-head"),
  btnFetch: $("btn-fetch"),
  btnRefresh: $("btn-refresh"),
  btnToggleInspector: $("btn-toggle-inspector"),
  btnOpenTab: $("btn-open-tab"),
  searchInput: $("search-input"),
  searchMeta: $("search-meta"),
  matchCount: $("match-count"),
  btnPrevMatch: $("btn-prev-match"),
  btnNextMatch: $("btn-next-match"),
  btnFilterMode: $("btn-filter-mode"),
  btnClearSearch: $("btn-clear-search"),
  graphPane: $("graph-pane"),
  tableHead: $("table-head"),
  graphScroll: $("graph-scroll"),
  graphSpacer: $("graph-spacer"),
  graphWindow: $("graph-window"),
  loadMoreRow: $("load-more-row"),
  btnLoadMore: $("btn-load-more"),
  emptyState: $("empty-state"),
  emptyTitle: $("empty-title"),
  emptyHint: $("empty-hint"),
  inspectorResizer: $("inspector-resizer"),
  inspector: $("inspector"),
  inspectorKind: $("inspector-kind"),
  inspectorShaPill: $("inspector-sha-pill"),
  inspectorBody: $("inspector-body"),
  btnBack: $("btn-back"),
  btnRevealCommit: $("btn-reveal-commit"),
  btnCopyShaTop: $("btn-copy-sha-top"),
  btnCloseInspector: $("btn-close-inspector"),
  branchPopover: $("branch-popover"),
  branchFilter: $("branch-filter"),
  branchList: $("branch-list"),
  toast: $("toast"),
};

const state = {
  worktreePath: null,
  loadedPath: undefined,
  dataSignature: "",
  scope: "all", // "all" | "local" | "head"
  limit: INITIAL_LIMIT,
  hasMore: false,
  status: null,
  targetBranch: null,
  commits: [],
  graph: { rows: [], maxLanes: 1 },
  visibleRows: [], // rows currently displayed (all or filtered)
  selectedSha: null,
  inspectorOpen: false,
  inspectorUserClosed: false,
  inspectorAutoOpened: false,
  fileViewMode: "path", // "path" | "tree"
  collapsedDirs: new Set(),
  expandedDiffFile: null,
  searchQuery: "",
  filterMatchesOnly: false,
  matchIndices: [],
  activeMatchCursor: -1,
  narrow: false,
  veryNarrow: false,
  colRefsW: 174,
  colGraphW: 150,
  colGraphCustom: false,
  inspectorW: 348,
  errorText: null,
  fetching: false,
};

const detailCache = new Map();
const diffCache = new Map();

// ---- Icons (compact inline SVG templates) ---------------------------------

const ICONS = {
  local: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><circle cx="11.5" cy="6" r="1.75"/><path d="M4.5 5.25V10.75M11.5 7.75C11.5 10 9.5 10.75 4.5 10.75"/></svg>`,
  remote: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M2.5 8H13.5M8 2.5C9.7 4.2 10.4 6 10.4 8C10.4 10 9.7 11.8 8 13.5C6.3 11.8 5.6 10 5.6 8C5.6 6 6.3 4.2 8 2.5Z"/></svg>`,
  tag: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8.5V3.5a1 1 0 0 1 1-1h5l5 5-5 5-5-5Z"/><circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none"/></svg>`,
  head: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="4.5"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/></svg>`,
  stash: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/><path d="M2.5 6.5H13.5"/></svg>`,
  parent: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="2.75"/><path d="M2 8H5.25M10.75 8H14"/></svg>`,
  copy: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5"/></svg>`,
  external: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5H13.5V6.5M13.5 2.5L7.5 8.5M12 9.5V12.5A1 1 0 0 1 11 13.5H3.5A1 1 0 0 1 2.5 12.5V5A1 1 0 0 1 3.5 4H6.5"/></svg>`,
  chevron: `<svg class="chev" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6L8 9.5L11.5 6"/></svg>`,
  folder: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3H6.3L7.8 4.5H12.5A1.5 1.5 0 0 1 14 6V11.5A1.5 1.5 0 0 1 12.5 13H3.5A1.5 1.5 0 0 1 2 11.5Z"/></svg>`,
};

// ---- Helpers --------------------------------------------------------------

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function lruSet(map, key, val, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function laneColor(idx) {
  return LANE_COLORS[((idx % LANE_COUNT) + LANE_COUNT) % LANE_COUNT];
}

let toastTimer = 0;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 1800);
}

// Detect theme luminance so lane colors adapt cleanly to light vs dark themes.
function syncThemeMode() {
  try {
    const theme = sc.theme();
    const bg = theme?.background || theme?.sidebar || "";
    const m = bg.match(/^#([0-9a-f]{6})/i);
    if (m) {
      const hex = m[1];
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      document.documentElement.dataset.themeMode = lum > 0.55 ? "light" : "dark";
      return;
    }
  } catch (e) {
    console.error("git-tree: theme detection failed", e);
  }
  const light = matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.dataset.themeMode = light ? "light" : "dark";
}

// ---- Preferences (debounced storage) --------------------------------------

let savePrefsTimer = 0;
function scheduleSavePrefs() {
  clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    savePrefsTimer = 0;
    sc.storage
      .set("prefs", {
        scope: state.scope,
        fileViewMode: state.fileViewMode,
        colRefsW: state.colRefsW,
        colGraphW: state.colGraphCustom ? state.colGraphW : null,
        inspectorW: state.inspectorW,
      })
      .catch((e) => console.error("git-tree: storage.set failed", e));
  }, STORAGE_DEBOUNCE_MS);
}

async function loadPrefs() {
  try {
    const saved = await sc.storage.get("prefs");
    if (saved && typeof saved === "object") {
      if (saved.scope === "all" || saved.scope === "local" || saved.scope === "head") {
        state.scope = saved.scope;
      }
      if (saved.fileViewMode === "path" || saved.fileViewMode === "tree") {
        state.fileViewMode = saved.fileViewMode;
      }
      if (typeof saved.colRefsW === "number" && saved.colRefsW >= 90 && saved.colRefsW <= 360) {
        state.colRefsW = saved.colRefsW;
      }
      if (typeof saved.colGraphW === "number" && saved.colGraphW >= 80 && saved.colGraphW <= 420) {
        state.colGraphW = saved.colGraphW;
        state.colGraphCustom = true;
      }
      if (typeof saved.inspectorW === "number" && saved.inspectorW >= 240 && saved.inspectorW <= 620) {
        state.inspectorW = saved.inspectorW;
      }
    }
  } catch (e) {
    console.error("git-tree: storage.get failed", e);
  }

  // Props passed from `sc.open("tab", props)` override stored defaults.
  const props = sc.props;
  if (props && typeof props === "object") {
    if (props.scope === "all" || props.scope === "local" || props.scope === "head") {
      state.scope = props.scope;
    }
    if (typeof props.selectedSha === "string") {
      state.selectedSha = props.selectedSha;
      state.inspectorOpen = true;
    }
    if (typeof props.query === "string" && props.query) {
      state.searchQuery = props.query;
      els.searchInput.value = props.query;
    }
  }

  applyCssWidths();
  syncScopeControls();
}

function applyCssWidths() {
  const root = document.documentElement.style;
  root.setProperty("--col-refs", `${state.colRefsW}px`);
  root.setProperty("--col-graph", `${state.colGraphW}px`);
  root.setProperty("--inspector-w", `${state.inspectorW}px`);
}

function syncScopeControls() {
  for (const btn of document.querySelectorAll(".scope-seg button")) {
    btn.classList.toggle("active", btn.dataset.scope === state.scope);
  }
  els.scopeSelect.value = state.scope;
}

// ---- Layout & Responsive Sizing -------------------------------------------

function currentRowHeight() {
  return state.narrow ? 44 : 30;
}

function currentLaneStep() {
  return state.narrow ? 12 : 16;
}

function currentGraphPadX() {
  return state.narrow ? 12 : 14;
}

function updateResponsiveMode() {
  const w = window.innerWidth || sc.context.width || 0;
  const wasNarrow = state.narrow;
  state.narrow = sc.context.placement === "sidebar" ? w < NARROW_BREAKPOINT : w > 0 && w < NARROW_BREAKPOINT;
  state.veryNarrow = w > 0 && w < VERY_NARROW_BREAKPOINT;

  document.body.classList.toggle("narrow", state.narrow);
  document.body.classList.toggle("very-narrow", state.veryNarrow);
  els.btnOpenTab.hidden = sc.context.placement !== "sidebar";
  els.searchInput.placeholder = state.narrow
    ? "Find commits..."
    : "Find commits (message, author, SHA, branch)...";

  // Auto-open inspector on wide tabs when a commit is selected and user hasn't closed it.
  if (wasNarrow && !state.narrow && state.selectedSha && !state.inspectorUserClosed) {
    state.inspectorOpen = true;
  } else if (!wasNarrow && state.narrow && state.inspectorAutoOpened) {
    state.inspectorOpen = false;
    state.inspectorAutoOpened = false;
  }
  syncInspectorVisibility();
  updateAutoGraphWidth();
}

function updateAutoGraphWidth() {
  const rows = state.visibleRows;
  let visibleMaxLanes = 1;
  const sampleCount = Math.min(rows.length, 45);
  for (let i = 0; i < sampleCount; i++) {
    if (rows[i].rowWidth > visibleMaxLanes) visibleMaxLanes = rows[i].rowWidth;
  }

  if (state.narrow) {
    const capped = Math.min(Math.max(visibleMaxLanes, 2), 6);
    const px = currentGraphPadX() + capped * currentLaneStep() + 8;
    document.documentElement.style.setProperty("--col-graph-narrow", `${px}px`);
  } else if (!state.colGraphCustom) {
    const capped = Math.min(Math.max(visibleMaxLanes, 3), 10);
    state.colGraphW = Math.max(118, Math.min(220, currentGraphPadX() + capped * currentLaneStep() + 18));
    document.documentElement.style.setProperty("--col-graph", `${state.colGraphW}px`);
  }
}

function syncInspectorVisibility() {
  const show = state.inspectorOpen && !!state.selectedSha;
  els.inspector.hidden = !show;
  els.inspectorResizer.hidden = !show || state.narrow;
  els.btnToggleInspector.classList.toggle("active", show);
}

// ---- Git Data Loading (debounced + single-flight) -------------------------

let quietTimer = 0;
let loading = false;
let pendingReload = false;

function scheduleRefresh(immediate = false) {
  clearTimeout(quietTimer);
  if (immediate) {
    quietTimer = 0;
    refresh();
    return;
  }
  quietTimer = setTimeout(() => {
    quietTimer = 0;
    refresh();
  }, QUIET_MS);
}

async function execGit(args, cwd, timeoutMs = 15000) {
  const res = await sc.exec("git", ["-c", "core.quotePath=false", ...args], { cwd, timeoutMs });
  if (res.code !== 0) {
    throw new Error((res.stderr || `git exited with code ${res.code}`).trim());
  }
  return res.stdout;
}

async function refresh(force = false) {
  if (loading) {
    pendingReload = true;
    return;
  }
  loading = true;
  els.btnRefresh.classList.add("spinning");

  const path = sc.context.worktreePath;
  state.worktreePath = path;

  try {
    if (!path) {
      state.loadedPath = null;
      state.commits = [];
      state.status = null;
      state.graph = { rows: [], maxLanes: 1 };
      state.visibleRows = [];
      state.errorText = null;
      renderAll();
      return;
    }

    const switchedWorktree = path !== state.loadedPath;
    if (switchedWorktree) {
      state.limit = INITIAL_LIMIT;
      state.dataSignature = "";
      detailCache.clear();
      diffCache.clear();
      state.expandedDiffFile = null;
      state.collapsedDirs.clear();
      if (!sc.props?.selectedSha) {
        state.selectedSha = null;
        if (state.narrow) state.inspectorOpen = false;
      }
    }

    // Fetch status + git log concurrently (only 2 exec slots used, well under the 4-job cap).
    const logArgs = buildLogArgs(state.scope, state.limit + 1);
    const [statusOut, logOut, wtStatus] = await Promise.all([
      execGit(["status", "--porcelain=v2", "--branch"], path),
      execGit(logArgs, path),
      sc.app.run("get_worktree_status", { worktree_path: path }).catch(() => null),
    ]);

    const parsedStatus = parseGitStatusV2(statusOut);
    const parsedCommits = parseGitLog(logOut);
    const hasMore = parsedCommits.length > state.limit;
    const commits = hasMore ? parsedCommits.slice(0, state.limit) : parsedCommits;

    // Fallback ahead/behind vs target branch when no git upstream is configured.
    const targetBranch = wtStatus?.target_branch || null;
    if (!parsedStatus.upstream && targetBranch && parsedStatus.oid) {
      try {
        const abOut = await execGit(["rev-list", "--left-right", "--count", `HEAD...${targetBranch}`], path);
        const m = abOut.trim().match(/^(\d+)\s+(\d+)$/);
        if (m) {
          parsedStatus.ahead = Number(m[1]) || 0;
          parsedStatus.behind = Number(m[2]) || 0;
          parsedStatus.comparedTo = targetBranch;
        }
      } catch {
        // Target branch may not exist locally yet; leave ahead/behind at 0.
      }
    }

    const topKey = commits.slice(0, 6).map((c) => `${c.sha}:${c.refs.map((r) => r.full).join(",")}`).join("|");
    const sig = [
      path,
      state.scope,
      state.limit,
      parsedStatus.head,
      parsedStatus.oid,
      parsedStatus.ahead,
      parsedStatus.behind,
      parsedStatus.files.map((f) => `${f.status}:${f.path}`).join(","),
      commits.length,
      topKey,
    ].join("#");

    state.loadedPath = path;
    state.errorText = null;
    state.targetBranch = targetBranch;

    if (!force && sig === state.dataSignature) {
      return;
    }

    state.dataSignature = sig;
    state.status = parsedStatus;
    state.commits = commits;
    state.hasMore = hasMore;

    const wipInfo =
      parsedStatus.files.length > 0
        ? {
            headOid: parsedStatus.oid,
            fileCount: parsedStatus.files.length,
            files: parsedStatus.files,
          }
        : null;

    state.graph = buildCommitGraph(commits, wipInfo);

    // Default selection on wide views: pick HEAD (or first commit) so the inspector feels alive immediately.
    if (!state.selectedSha && !state.narrow && !state.inspectorUserClosed && state.graph.rows.length > 0) {
      const headRow = state.graph.rows.find((r) => r.isHead) || state.graph.rows[0];
      state.selectedSha = headRow.commit.sha;
      state.inspectorOpen = true;
      state.inspectorAutoOpened = true;
    } else if (state.selectedSha && !state.graph.rows.some((r) => r.commit.sha === state.selectedSha)) {
      state.selectedSha = null;
      state.inspectorOpen = false;
    }

    recomputeVisibleRows();
    renderAll();

    if (state.selectedSha && state.inspectorOpen) {
      loadAndRenderInspector(state.selectedSha);
    }
  } catch (e) {
    console.error(`git-tree: refresh failed: ${e}`);
    // Keep previously rendered commits on transient errors; show empty error only if nothing loaded yet.
    if (state.commits.length === 0) {
      state.errorText = String(e.message || e);
      renderAll();
    }
  } finally {
    loading = false;
    els.btnRefresh.classList.remove("spinning");
  }

  if (pendingReload) {
    pendingReload = false;
    refresh();
  }
}

function buildLogArgs(scope, maxCount) {
  const fmt = `--format=%H${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%D${FIELD_SEP}%s${RECORD_SEP}`;
  const args = ["log", "--date-order", "--decorate=full", "-n", String(maxCount), fmt];
  if (scope === "all") args.splice(1, 0, "--all");
  else if (scope === "local") args.splice(1, 0, "--branches", "--tags");
  else args.splice(1, 0, "HEAD");
  return args;
}

// ---- Search & Filtering ---------------------------------------------------

function matchesQuery(row, q) {
  const c = row.commit;
  if (c.subject.toLowerCase().includes(q)) return true;
  if (c.author.toLowerCase().includes(q)) return true;
  if (c.sha.toLowerCase().startsWith(q)) return true;
  for (const r of c.refs) {
    if (r.name.toLowerCase().includes(q)) return true;
    if (r.displayName && r.displayName.toLowerCase().includes(q)) return true;
  }
  return false;
}

function recomputeVisibleRows() {
  const q = state.searchQuery.trim().toLowerCase();
  const allRows = state.graph.rows;

  if (!q) {
    state.visibleRows = allRows;
    state.matchIndices = [];
    state.activeMatchCursor = -1;
    els.searchMeta.hidden = true;
    updateAutoGraphWidth();
    return;
  }

  const matched = [];
  for (let i = 0; i < allRows.length; i++) {
    if (matchesQuery(allRows[i], q)) matched.push(i);
  }

  if (state.filterMatchesOnly) {
    state.visibleRows = matched.map((idx) => allRows[idx]);
    state.matchIndices = state.visibleRows.map((_, i) => i);
  } else {
    state.visibleRows = allRows;
    state.matchIndices = matched;
  }

  if (state.matchIndices.length === 0) {
    state.activeMatchCursor = -1;
  } else if (state.activeMatchCursor < 0 || state.activeMatchCursor >= state.matchIndices.length) {
    state.activeMatchCursor = 0;
  }

  els.searchMeta.hidden = false;
  els.matchCount.textContent =
    state.matchIndices.length > 0
      ? `${state.activeMatchCursor + 1} / ${state.matchIndices.length}`
      : "0 matches";
  els.btnFilterMode.classList.toggle("active", state.filterMatchesOnly);
  updateAutoGraphWidth();
}

function jumpToMatch(delta) {
  if (!state.matchIndices.length) return;
  const n = state.matchIndices.length;
  state.activeMatchCursor = (state.activeMatchCursor + delta + n) % n;
  els.matchCount.textContent = `${state.activeMatchCursor + 1} / ${n}`;
  const rowIdx = state.matchIndices[state.activeMatchCursor];
  const row = state.visibleRows[rowIdx];
  if (row) {
    scrollRowIntoView(rowIdx);
    selectCommit(row.commit.sha, false);
  }
}

// ---- Rendering: Toolbar, Empty State, Virtualized Graph -------------------

function renderAll() {
  renderToolbar();
  syncInspectorVisibility();

  const hasRows = state.visibleRows.length > 0;
  els.emptyState.hidden = hasRows;
  els.graphScroll.hidden = !hasRows;
  els.tableHead.hidden = !hasRows || state.narrow;

  if (!hasRows) {
    if (!state.worktreePath) {
      els.emptyTitle.textContent = "No worktree open";
      els.emptyHint.textContent = "Select a worktree in super.engineering to browse its Git tree.";
    } else if (state.errorText) {
      els.emptyTitle.textContent = "Not a Git repository";
      els.emptyHint.textContent = state.errorText;
    } else if (state.searchQuery.trim()) {
      els.emptyTitle.textContent = "No matching commits";
      els.emptyHint.textContent = `No loaded commits match "${state.searchQuery.trim()}".`;
    } else {
      els.emptyTitle.textContent = "No commits yet";
      els.emptyHint.textContent = "Make a commit to see the branch graph here.";
    }
    return;
  }

  const rowH = currentRowHeight();
  els.graphSpacer.style.height = `${state.visibleRows.length * rowH}px`;
  els.loadMoreRow.hidden = !state.hasMore || (state.filterMatchesOnly && state.searchQuery.trim().length > 0);
  renderVisibleWindow();
}

function renderToolbar() {
  const st = state.status;
  if (!st) {
    els.branchName.textContent = state.worktreePath ? "Git" : "No worktree";
    els.abCounts.hidden = true;
    els.wipChip.hidden = true;
    return;
  }

  els.branchName.textContent = st.head || (st.oid ? `detached @ ${st.oid.slice(0, 7)}` : "No commits");

  if (st.ahead > 0 || st.behind > 0) {
    const label = st.comparedTo ? `vs ${st.comparedTo}` : st.upstream || "upstream";
    const parts = [];
    if (st.ahead > 0) parts.push(`<span class="ahead">↑${st.ahead}</span>`);
    if (st.behind > 0) parts.push(`<span class="behind">↓${st.behind}</span>`);
    els.abCounts.innerHTML = parts.join(" ");
    els.abCounts.title = `${st.ahead} ahead, ${st.behind} behind (${label})`;
    els.abCounts.hidden = false;
  } else {
    els.abCounts.hidden = true;
  }

  if (st.files.length > 0) {
    els.wipChip.textContent = `● ${st.files.length}`;
    els.wipChip.title = `${st.files.length} uncommitted ${st.files.length === 1 ? "file" : "files"}`;
    els.wipChip.hidden = false;
  } else {
    els.wipChip.hidden = true;
  }
}

let lastWindowKey = "";

function renderVisibleWindow(force = true) {
  const rows = state.visibleRows;
  if (!rows.length) return;

  const rowH = currentRowHeight();
  const scrollTop = els.graphScroll.scrollTop;
  const viewH = els.graphScroll.clientHeight || 600;

  const start = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
  const end = Math.min(rows.length - 1, Math.ceil((scrollTop + viewH) / rowH) + OVERSCAN);

  const key = `${start}:${end}:${state.selectedSha}:${state.narrow}:${state.searchQuery}:${state.filterMatchesOnly}:${state.colGraphW}`;
  if (!force && key === lastWindowKey) return;
  lastWindowKey = key;

  const offsetTop = start * rowH;
  els.graphWindow.style.transform = `translateY(${offsetTop}px)`;

  const q = state.searchQuery.trim().toLowerCase();
  const hitSet = q && !state.filterMatchesOnly ? new Set(state.matchIndices) : null;
  const drawEdges = !state.filterMatchesOnly || !q;

  const htmlParts = [];
  for (let i = start; i <= end; i++) {
    const row = rows[i];
    const c = row.commit;
    const isSel = c.sha === state.selectedSha;
    const isHit = hitSet ? hitSet.has(i) : false;
    const color = laneColor(row.colorIdx);

    const cls = ["commit-row"];
    if (isSel) cls.push("selected");
    if (isHit) cls.push("search-hit");
    if (c.isWip) cls.push("wip-row");

    const refsHtml = renderRowRefs(c, color);
    const subjHtml = highlightText(c.subject, q);
    const shortDate = c.isWip ? "now" : formatShortDate(c.timestamp);
    const fullDate = c.isWip ? "Uncommitted working tree changes" : formatFullDate(c.timestamp);

    const narrowRef = c.refs.length > 0 ? renderSingleRefPill(c.refs[0], color) : "";

    htmlParts.push(`
      <div class="${cls.join(" ")}" data-sha="${esc(c.sha)}" data-idx="${i}" style="--lane-c:${color}">
        <div class="cell-refs">${refsHtml}</div>
        <div class="cell-graph"></div>
        <div class="cell-msg">
          <span class="lane-bar wide-only"></span>
          <span class="msg-text wide-only" title="${esc(c.subject)}">${subjHtml}</span>
          <div class="narrow-top">
            <span class="narrow-lane-bar"></span>
            <span class="msg-text">${subjHtml}</span>
            <span class="narrow-sha mono">${esc(c.shortSha)}</span>
          </div>
          <div class="narrow-bottom">
            ${narrowRef}
            <span class="narrow-author">${esc(c.author)}</span>
            <span class="narrow-date tabular">${esc(shortDate)}</span>
          </div>
        </div>
        <div class="cell-date tabular" title="${esc(fullDate)}">${esc(shortDate)}</div>
        <div class="cell-sha mono" title="${esc(c.sha)}">${esc(c.shortSha)}</div>
      </div>
    `);
  }

  const svgHtml = buildWindowSvg(rows, start, end, rowH, drawEdges);
  els.graphWindow.innerHTML = svgHtml + htmlParts.join("");
}

function renderRowRefs(commit, color) {
  if (!commit.refs.length) return "";
  const primary = renderSingleRefPill(commit.refs[0], color);
  const extra =
    commit.refs.length > 1
      ? `<span class="ref-more" title="${esc(commit.refs.map((r) => r.displayName || r.name).join("\n"))}">+${commit.refs.length - 1}</span>`
      : "";
  return `${primary}${extra}<span class="ref-wire"></span>`;
}

function renderSingleRefPill(ref, color) {
  const icon = ICONS[ref.type] || ICONS.local;
  const cls = ["ref-pill"];
  if (ref.isHead) cls.push("is-head");
  if (ref.type === "tag") cls.push("is-tag");
  if (ref.type === "remote") cls.push("is-remote");
  const title = ref.displayName || ref.name;
  return `<span class="${cls.join(" ")}" style="--lane-c:${color}" title="${esc(title)}">${icon}<span>${esc(ref.name)}</span></span>`;
}

function highlightText(raw, queryLower) {
  if (!queryLower) return esc(raw);
  const lower = raw.toLowerCase();
  const idx = lower.indexOf(queryLower);
  if (idx === -1) return esc(raw);
  return (
    esc(raw.slice(0, idx)) +
    `<mark>${esc(raw.slice(idx, idx + queryLower.length))}</mark>` +
    esc(raw.slice(idx + queryLower.length))
  );
}

/**
 * Draw the continuous SVG rails, horizontal branch connectors, and commit
 * nodes / author initials avatars for the visible window [start..end].
 */
function buildWindowSvg(rows, start, end, rowH, drawEdges) {
  const laneStep = currentLaneStep();
  const padX = currentGraphPadX();
  const graphLeft = state.narrow ? 0 : state.colRefsW;
  const graphWidth = state.narrow
    ? parseInt(getComputedStyle(document.documentElement).getPropertyValue("--col-graph-narrow"), 10) || 72
    : state.colGraphW;

  const count = end - start + 1;
  const svgH = count * rowH;

  const lx = (lane) => padX + lane * laneStep;
  const cy = (globalIdx) => (globalIdx - start) * rowH + rowH / 2;

  const paths = [];
  const connectors = [];
  const nodes = [];

  // 1. Horizontal connector lines from Branch/Tag column right into commit node (wide mode)
  if (!state.narrow) {
    for (let i = start; i <= end; i++) {
      const row = rows[i];
      if (!row.commit.refs.length) continue;
      const x = lx(row.lane);
      if (x > graphWidth + 4) continue;
      const y = cy(i);
      const c = laneColor(row.colorIdx);
      const nodeR = row.showAvatar ? 9.2 : 4.5;
      connectors.push(
        `<line x1="0" y1="${y}" x2="${Math.max(0, x - nodeR)}" y2="${y}" stroke="${c}" stroke-width="1.5" stroke-opacity="0.45"/>`,
      );
    }
  }

  // 2. Smooth vertical + cubic Bezier rail edges (start one row above window so top incoming curves connect cleanly)
  if (drawEdges) {
    const edgeStart = Math.max(0, start - 1);
    const edgeEnd = Math.min(rows.length - 1, end);

    for (let i = edgeStart; i <= edgeEnd; i++) {
      const row = rows[i];
      const y1 = cy(i);
      const isLastRow = i === rows.length - 1;
      const y2 = isLastRow ? y1 + rowH * 0.45 : cy(i + 1);
      const midY = (y1 + y2) / 2;

      for (const e of row.edgesDown) {
        const x1 = lx(e.fromLane);
        const x2 = lx(e.toLane);
        if (x1 > graphWidth + laneStep && x2 > graphWidth + laneStep) continue;
        const c = laneColor(e.colorIdx);
        const dash = e.dashed ? ` stroke-dasharray="3 3"` : "";
        if (!e.isCurve || isLastRow) {
          paths.push(`<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" stroke="${c}" stroke-width="2"${dash}/>`);
        } else {
          paths.push(
            `<path d="M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"${dash}/>`,
          );
        }
      }
    }
  }

  // 3. Commit nodes & author-initials avatar circles on top of rails
  for (let i = start; i <= end; i++) {
    const row = rows[i];
    const c = row.commit;
    const x = lx(row.lane);
    if (x > graphWidth - 2) continue;
    const y = cy(i);
    const color = laneColor(row.colorIdx);
    const isSel = c.sha === state.selectedSha;

    if (c.isWip) {
      nodes.push(
        `<circle cx="${x}" cy="${y}" r="5.5" fill="var(--node-halo)" stroke="var(--sc-modified)" stroke-width="1.8" stroke-dasharray="2.5 2"/>`,
      );
      continue;
    }

    if (row.showAvatar && !state.narrow) {
      const r = 9.2;
      if (row.isHead || isSel) {
        nodes.push(`<circle cx="${x}" cy="${y}" r="${r + 2.4}" fill="none" stroke="${color}" stroke-width="1.2" stroke-opacity="0.55"/>`);
      }
      nodes.push(
        `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--node-halo)" stroke="${color}" stroke-width="1.8"/>`,
      );
      if (c.isBot) {
        // Compact stylized bot visor glyph
        nodes.push(
          `<rect x="${x - 4.5}" y="${y - 3.2}" width="9" height="6.4" rx="2" fill="none" stroke="${color}" stroke-width="1.2"/>` +
          `<circle cx="${x - 1.7}" cy="${y}" r="0.9" fill="${color}"/>` +
          `<circle cx="${x + 1.7}" cy="${y}" r="0.9" fill="${color}"/>`,
        );
      } else {
        nodes.push(
          `<text x="${x}" y="${y + 0.5}" text-anchor="middle" dominant-baseline="central" font-size="8.2" font-weight="700" fill="var(--sc-text)">${esc(c.initials)}</text>`,
        );
      }
    } else {
      const r = row.isHead ? 5.2 : row.isMerge ? 4.8 : 4.0;
      if (row.isHead || isSel) {
        nodes.push(`<circle cx="${x}" cy="${y}" r="${r + 2.6}" fill="none" stroke="${color}" stroke-width="1.3" stroke-opacity="0.6"/>`);
      }
      nodes.push(
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${row.isMerge ? "var(--node-halo)" : color}" stroke="${row.isMerge ? color : "var(--node-halo)"}" stroke-width="${row.isMerge ? "2" : "1.5"}"/>`,
      );
    }
  }

  return `<svg class="graph-svg" style="left:${graphLeft}px;width:${graphWidth}px;height:${svgH}px" viewBox="0 0 ${graphWidth} ${svgH}">
    <defs><clipPath id="gc"><rect x="0" y="0" width="${graphWidth}" height="${svgH}"/></clipPath></defs>
    <g clip-path="url(#gc)">
      ${connectors.join("")}
      ${paths.join("")}
      ${nodes.join("")}
    </g>
  </svg>`;
}

// ---- Selection & Commit Inspector -----------------------------------------

function selectCommit(sha, openInspector = true) {
  state.selectedSha = sha;
  state.expandedDiffFile = null;
  if (openInspector) {
    state.inspectorOpen = true;
    state.inspectorUserClosed = false;
    state.inspectorAutoOpened = false;
  }
  syncInspectorVisibility();
  renderVisibleWindow(true);
  if (state.inspectorOpen) {
    loadAndRenderInspector(sha);
  }
}

function findRowBySha(sha) {
  return state.graph.rows.find((r) => r.commit.sha === sha) || null;
}

function scrollRowIntoView(visibleIdx) {
  const rowH = currentRowHeight();
  const top = visibleIdx * rowH;
  const bot = top + rowH;
  const curTop = els.graphScroll.scrollTop;
  const viewH = els.graphScroll.clientHeight;
  if (top < curTop + rowH) {
    els.graphScroll.scrollTop = Math.max(0, top - rowH * 2);
  } else if (bot > curTop + viewH - rowH) {
    els.graphScroll.scrollTop = Math.max(0, bot - viewH + rowH * 2);
  }
}

function jumpToSha(sha) {
  const visIdx = state.visibleRows.findIndex((r) => r.commit.sha === sha);
  if (visIdx !== -1) {
    scrollRowIntoView(visIdx);
    selectCommit(sha, true);
    return true;
  }
  // If hidden by Filter mode, clear filter and try again.
  if (state.filterMatchesOnly && state.graph.rows.some((r) => r.commit.sha === sha)) {
    state.filterMatchesOnly = false;
    recomputeVisibleRows();
    renderAll();
    const idx = state.visibleRows.findIndex((r) => r.commit.sha === sha);
    if (idx !== -1) {
      scrollRowIntoView(idx);
      selectCommit(sha, true);
      return true;
    }
  }
  showToast(`Commit ${sha.slice(0, 7)} is outside the loaded range — click "Load more"`);
  return false;
}

let inspectorReqSeq = 0;

async function loadAndRenderInspector(sha) {
  const row = findRowBySha(sha);
  if (!row) return;
  const commit = row.commit;
  const color = laneColor(row.colorIdx);

  els.inspectorKind.textContent = commit.isWip ? "Working Tree" : "Commit";
  els.inspectorShaPill.textContent = commit.shortSha;
  els.btnCopyShaTop.hidden = !!commit.isWip;

  if (commit.isWip) {
    renderWipInspector(commit, color);
    return;
  }

  const cacheKey = `${state.worktreePath}:${sha}`;
  const cached = detailCache.get(cacheKey);
  if (cached) {
    renderCommitInspector(row, cached, color);
    return;
  }

  // Paint known commit header immediately while files/body load.
  renderCommitInspector(row, null, color);

  const reqId = ++inspectorReqSeq;
  const path = state.worktreePath;
  try {
    const fmt = `--format=%H${FIELD_SEP}%P${FIELD_SEP}%cn${FIELD_SEP}%ce${FIELD_SEP}%ct${FIELD_SEP}%b${RECORD_SEP}`;
    const out = await execGit(["show", "--root", "-m", "--first-parent", "-M", "--raw", "--numstat", fmt, sha], path);
    if (reqId !== inspectorReqSeq || state.selectedSha !== sha) return;
    const detail = parseCommitDetail(out);
    if (detail) {
      lruSet(detailCache, cacheKey, detail, MAX_DETAIL_CACHE);
      renderCommitInspector(row, detail, color);
    }
  } catch (e) {
    console.error(`git-tree: failed loading commit ${sha}: ${e}`);
    if (reqId === inspectorReqSeq && state.selectedSha === sha) {
      renderCommitInspector(row, { error: String(e.message || e), body: "", files: [], totalAdditions: 0, totalDeletions: 0, counts: { M: 0, A: 0, D: 0, R: 0, other: 0 } }, color);
    }
  }
}

function renderWipInspector(commit, color) {
  const files = commit.wipFiles || [];
  const counts = { M: 0, A: 0, D: 0, R: 0, other: 0 };
  for (const f of files) {
    if (f.status in counts) counts[f.status]++;
    else counts.other++;
  }

  els.inspectorBody.innerHTML = `
    <h2 class="commit-subject">${esc(commit.subject)}</h2>
    <div class="author-card">
      <div class="author-avatar" style="--lane-c:${color}">WT</div>
      <div class="author-meta">
        <div class="author-line"><span class="author-name">Uncommitted changes</span></div>
        <div class="author-date">Click a file to preview diff, or open it in super.engineering</div>
      </div>
    </div>
    <div class="files-section">
      <div class="files-header">
        <div class="files-title">Files <span class="count-pill tabular">${files.length}</span></div>
        <div class="view-seg">
          <button data-fview="path" class="${state.fileViewMode === "path" ? "active" : ""}">Path</button>
          <button data-fview="tree" class="${state.fileViewMode === "tree" ? "active" : ""}">Tree</button>
        </div>
      </div>
      <div class="files-summary">
        <span>${esc(formatChangeSummary(counts) || "Working tree")}</span>
      </div>
      <div class="files-list" id="inspector-files-list">
        ${renderFilesContent(files, "__WIP__")}
      </div>
    </div>
  `;
}

function renderCommitInspector(row, detail, color) {
  const c = row.commit;
  const refsHtml = c.refs.length
    ? `<div class="inspector-refs">${c.refs.map((r) => renderSingleRefPill(r, color)).join("")}</div>`
    : "";

  const bodyHtml = detail && detail.body ? `<div class="commit-body-box">${esc(detail.body)}</div>` : "";

  const parentsHtml = c.parents.length
    ? c.parents
        .map(
          (p) =>
            `<button class="parent-chip mono" data-jump-sha="${esc(p)}" title="Jump to parent ${esc(p)}">${ICONS.parent}<span>${esc(p.slice(0, 7))}</span></button>`,
        )
        .join("")
    : `<span class="meta-label">Root commit</span>`;

  let filesBlock = "";
  if (!detail) {
    filesBlock = `<div class="files-summary"><span>Loading changed files...</span></div>`;
  } else if (detail.error) {
    filesBlock = `<div class="files-summary"><span>Could not load files: ${esc(detail.error)}</span></div>`;
  } else {
    const summaryText = formatChangeSummary(detail.counts) || "No file changes";
    const totalsHtml =
      detail.totalAdditions || detail.totalDeletions
        ? `<span class="diff-totals tabular"><span class="add">+${detail.totalAdditions}</span><span class="del">-${detail.totalDeletions}</span></span>`
        : "";

    filesBlock = `
      <div class="files-header">
        <div class="files-title">Files <span class="count-pill tabular">${detail.files.length}</span></div>
        <div class="view-seg">
          <button data-fview="path" class="${state.fileViewMode === "path" ? "active" : ""}">Path</button>
          <button data-fview="tree" class="${state.fileViewMode === "tree" ? "active" : ""}">Tree</button>
        </div>
      </div>
      <div class="files-summary">
        <span>${esc(summaryText)}</span>
        ${totalsHtml}
      </div>
      <div class="files-list" id="inspector-files-list">
        ${renderFilesContent(detail.files, c.sha)}
      </div>
    `;
  }

  els.inspectorBody.innerHTML = `
    ${refsHtml}
    <h2 class="commit-subject">${esc(c.subject)}</h2>
    ${bodyHtml}
    <div class="author-card">
      <div class="author-avatar" style="--lane-c:${color}">${esc(c.initials)}</div>
      <div class="author-meta">
        <div class="author-line">
          <span class="author-name">${esc(c.author)}</span>
          <span class="author-email" title="${esc(c.email)}">${esc(c.email)}</span>
        </div>
        <div class="author-date tabular">${esc(formatFullDate(c.timestamp))}</div>
      </div>
    </div>
    <div class="meta-table">
      <span class="meta-label">SHA</span>
      <div class="meta-value">
        <span class="sha-full mono" title="${esc(c.sha)}">${esc(c.sha)}</span>
        <button class="icon-btn" data-copy-sha="${esc(c.sha)}" title="Copy full SHA">${ICONS.copy}</button>
      </div>
      <span class="meta-label">${c.parents.length > 1 ? "Parents" : "Parent"}</span>
      <div class="meta-value">${parentsHtml}</div>
    </div>
    <div class="files-section">${filesBlock}</div>
  `;
}

function renderFilesContent(files, sha) {
  if (!files.length) {
    return `<div class="files-summary"><span>No changed files in this commit.</span></div>`;
  }
  if (state.fileViewMode === "tree") {
    const tree = buildFileTree(files);
    return renderTreeNode(tree, 0, sha);
  }
  return files.map((f) => renderFileRowHtml(f, sha, false, 0)).join("");
}

function renderTreeNode(node, depth, sha) {
  let out = "";
  for (const dir of node.dirs) {
    const collapsed = state.collapsedDirs.has(dir.path);
    const pad = depth * 12 + 4;
    out += `<div class="tree-folder${collapsed ? " collapsed" : ""}" data-dir-path="${esc(dir.path)}" style="padding-left:${pad}px">
      ${ICONS.chevron}${ICONS.folder}<span title="${esc(dir.path)}">${esc(dir.name)}</span>
    </div>`;
    if (!collapsed) {
      out += renderTreeNode(dir, depth + 1, sha);
    }
  }
  for (const f of node.files) {
    out += renderFileRowHtml(f, sha, true, depth);
  }
  return out;
}

function renderFileRowHtml(f, sha, inTree, depth) {
  const { dir, name } = splitFilePath(f.path);
  const expanded = state.expandedDiffFile === f.path;
  const padStyle = inTree ? ` style="padding-left:${depth * 12 + 16}px"` : "";
  const stats = f.binary
    ? `<span class="meta-label">bin</span>`
    : [
        f.additions ? `<span class="add">+${f.additions}</span>` : "",
        f.deletions ? `<span class="del">-${f.deletions}</span>` : "",
      ].join("");

  const labelHtml = inTree
    ? `<span class="file-name">${esc(name)}</span>`
    : `${dir ? `<span class="file-dir">${esc(dir)}</span>` : ""}<span class="file-name">${esc(name)}</span>`;

  const diffHtml = expanded ? renderInlineDiffBox(sha, f.path) : "";

  return `
    <div class="file-row${expanded ? " expanded" : ""}" data-file-path="${esc(f.path)}" data-file-old="${esc(f.oldPath || "")}" data-file-sha="${esc(sha)}"${padStyle} title="${esc(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)}">
      <span class="file-status st-${esc(f.status)}">${esc(f.status)}</span>
      <span class="file-path">${labelHtml}</span>
      <span class="file-stats tabular">${stats}</span>
      <button class="icon-btn file-open-btn" data-open-file="${esc(f.path)}" data-open-diff="${sha === "__WIP__" ? "1" : "0"}" title="${sha === "__WIP__" ? "Open diff in super.engineering" : "Open file in super.engineering"}">${ICONS.external}</button>
    </div>
    ${diffHtml}
  `;
}

function renderInlineDiffBox(sha, filePath) {
  const key = `${state.worktreePath}:${sha}:${filePath}`;
  const cached = diffCache.get(key);
  if (!cached) {
    return `<div class="inline-diff mono"><div class="diff-line meta">Loading diff...</div></div>`;
  }
  if (cached.error) {
    return `<div class="inline-diff mono"><div class="diff-line meta">${esc(cached.error)}</div></div>`;
  }
  if (!cached.lines.length) {
    return `<div class="inline-diff mono"><div class="diff-line meta">No text diff available (empty or mode-only change)</div></div>`;
  }
  const body = cached.lines.map((l) => `<div class="diff-line ${l.kind}">${esc(l.text)}</div>`).join("");
  const trunc = cached.truncated
    ? `<div class="diff-line meta">Diff truncated at ${cached.lines.length} of ${cached.totalLines} lines</div>`
    : "";
  return `<div class="inline-diff mono">${body}${trunc}</div>`;
}

async function toggleFileDiff(sha, filePath, oldPath) {
  if (state.expandedDiffFile === filePath) {
    state.expandedDiffFile = null;
    rerenderCurrentInspectorFiles();
    return;
  }

  state.expandedDiffFile = filePath;
  rerenderCurrentInspectorFiles();

  const key = `${state.worktreePath}:${sha}:${filePath}`;
  if (diffCache.has(key)) return;

  const path = state.worktreePath;
  try {
    let raw = "";
    if (sha === "__WIP__") {
      raw = await execGit(["diff", "HEAD", "--unified=3", "--", filePath], path);
      if (!raw.trim()) {
        // Untracked or staged-only initial file fallback
        raw = await execGit(["diff", "--cached", "--unified=3", "--", filePath], path).catch(() => "");
      }
    } else {
      const pathArgs = oldPath ? [filePath, oldPath] : [filePath];
      raw = await execGit(["show", "--root", "-m", "--first-parent", "--format=", "--unified=3", sha, "--", ...pathArgs], path);
    }
    const parsed = parseUnifiedDiff(raw);
    lruSet(diffCache, key, parsed, MAX_DIFF_CACHE);
  } catch (e) {
    console.error(`git-tree: diff load failed for ${filePath}: ${e}`);
    lruSet(diffCache, key, { error: String(e.message || e), lines: [] }, MAX_DIFF_CACHE);
  }

  if (state.selectedSha === sha && state.expandedDiffFile === filePath) {
    rerenderCurrentInspectorFiles();
  }
}

function rerenderCurrentInspectorFiles() {
  const listEl = $("inspector-files-list");
  if (!listEl || !state.selectedSha) return;
  if (state.selectedSha === "__WIP__") {
    const row = findRowBySha("__WIP__");
    if (row) listEl.innerHTML = renderFilesContent(row.commit.wipFiles || [], "__WIP__");
    return;
  }
  const cached = detailCache.get(`${state.worktreePath}:${state.selectedSha}`);
  if (cached) {
    listEl.innerHTML = renderFilesContent(cached.files, state.selectedSha);
  }
}

// ---- Branch / Tag Jump Popover --------------------------------------------

let popoverRefs = [];

function openBranchPopover() {
  // Collect unique refs from loaded commits
  const locals = [];
  const remotes = [];
  const tags = [];
  const seen = new Set();

  for (const row of state.graph.rows) {
    for (const r of row.commit.refs) {
      const key = `${r.type}:${r.displayName || r.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item = { ref: r, sha: row.commit.sha, shortSha: row.commit.shortSha };
      if (r.type === "local" || r.type === "head") locals.push(item);
      else if (r.type === "tag") tags.push(item);
      else if (r.type === "remote") remotes.push(item);
    }
  }

  popoverRefs = [
    { group: "Local branches", items: locals },
    { group: "Tags", items: tags },
    { group: "Remote branches", items: remotes },
  ].filter((g) => g.items.length > 0);

  const rect = els.branchBtn.getBoundingClientRect();
  els.branchPopover.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 308))}px`;
  els.branchPopover.style.top = `${rect.bottom + 4}px`;
  els.branchPopover.hidden = false;
  els.branchFilter.value = "";
  renderBranchPopoverList("");
  els.branchFilter.focus();
}

function closeBranchPopover() {
  els.branchPopover.hidden = true;
}

function renderBranchPopoverList(filterText) {
  const q = filterText.trim().toLowerCase();
  let html = "";
  for (const g of popoverRefs) {
    const items = q
      ? g.items.filter((it) => (it.ref.displayName || it.ref.name).toLowerCase().includes(q))
      : g.items;
    if (!items.length) continue;
    html += `<div class="popover-group">${esc(g.group)}</div>`;
    for (const it of items.slice(0, 60)) {
      const icon = ICONS[it.ref.type] || ICONS.local;
      const label = it.ref.displayName || it.ref.name;
      html += `<button class="popover-item" data-jump-sha="${esc(it.sha)}">
        ${icon}
        <span title="${esc(label)}">${esc(label)}</span>
        <span class="item-sha mono">${esc(it.shortSha)}</span>
      </button>`;
    }
  }
  els.branchList.innerHTML = html || `<div class="popover-group">No matching refs in loaded commits</div>`;
}

// ---- Drag Resizers (columns & inspector) ----------------------------------

function setupDragResizers() {
  let drag = null;

  document.addEventListener("pointerdown", (e) => {
    const colResizer = e.target.closest(".col-resizer");
    if (colResizer) {
      e.preventDefault();
      const col = colResizer.dataset.col;
      colResizer.classList.add("dragging");
      drag = {
        kind: col,
        el: colResizer,
        startX: e.clientX,
        startW: col === "refs" ? state.colRefsW : state.colGraphW,
      };
      return;
    }

    if (e.target === els.inspectorResizer) {
      e.preventDefault();
      els.inspectorResizer.classList.add("dragging");
      drag = {
        kind: "inspector",
        el: els.inspectorResizer,
        startX: e.clientX,
        startW: state.inspectorW,
      };
    }
  });

  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (drag.kind === "refs") {
      state.colRefsW = Math.max(96, Math.min(340, drag.startW + dx));
      applyCssWidths();
      renderVisibleWindow(true);
    } else if (drag.kind === "graph") {
      state.colGraphW = Math.max(84, Math.min(420, drag.startW + dx));
      state.colGraphCustom = true;
      applyCssWidths();
      renderVisibleWindow(true);
    } else if (drag.kind === "inspector") {
      state.inspectorW = Math.max(250, Math.min(600, drag.startW - dx));
      applyCssWidths();
    }
  });

  window.addEventListener("pointerup", () => {
    if (!drag) return;
    drag.el.classList.remove("dragging");
    drag = null;
    scheduleSavePrefs();
  });
}

// ---- Events & Keyboard Navigation -----------------------------------------

function bindEvents() {
  // Scope switcher (wide segmented & narrow select)
  for (const btn of document.querySelectorAll(".scope-seg button")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.scope;
      if (next === state.scope) return;
      state.scope = next;
      state.limit = INITIAL_LIMIT;
      syncScopeControls();
      scheduleSavePrefs();
      refresh(true);
    });
  }

  els.scopeSelect.addEventListener("change", () => {
    state.scope = els.scopeSelect.value;
    state.limit = INITIAL_LIMIT;
    syncScopeControls();
    scheduleSavePrefs();
    refresh(true);
  });

  els.branchBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!els.branchPopover.hidden) closeBranchPopover();
    else openBranchPopover();
  });

  els.branchFilter.addEventListener("input", () => {
    renderBranchPopoverList(els.branchFilter.value);
  });

  els.branchList.addEventListener("click", (e) => {
    const item = e.target.closest("[data-jump-sha]");
    if (!item) return;
    closeBranchPopover();
    jumpToSha(item.dataset.jumpSha);
  });

  document.addEventListener("click", (e) => {
    if (!els.branchPopover.hidden && !els.branchPopover.contains(e.target) && !els.branchBtn.contains(e.target)) {
      closeBranchPopover();
    }
  });

  els.wipChip.addEventListener("click", () => {
    jumpToSha("__WIP__");
  });

  els.btnHead.addEventListener("click", () => {
    const head = state.graph.rows.find((r) => r.isHead) || state.graph.rows[0];
    if (head) jumpToSha(head.commit.sha);
  });

  els.btnRefresh.addEventListener("click", () => refresh(true));

  els.btnFetch.addEventListener("click", async () => {
    if (state.fetching || !state.worktreePath) return;
    state.fetching = true;
    els.btnFetch.classList.add("spinning");
    els.btnFetch.disabled = true;
    try {
      await execGit(["fetch", "--prune"], state.worktreePath, 60000);
      showToast("Fetched remote branches");
      await refresh(true);
    } catch (e) {
      console.error(`git-tree: fetch failed: ${e}`);
      showToast(`Fetch failed: ${String(e.message || e).slice(0, 80)}`);
    } finally {
      state.fetching = false;
      els.btnFetch.classList.remove("spinning");
      els.btnFetch.disabled = false;
    }
  });

  els.btnToggleInspector.addEventListener("click", () => {
    if (state.inspectorOpen) {
      state.inspectorOpen = false;
      state.inspectorUserClosed = true;
    } else {
      if (!state.selectedSha && state.visibleRows.length) {
        state.selectedSha = state.visibleRows[0].commit.sha;
      }
      state.inspectorOpen = !!state.selectedSha;
      state.inspectorUserClosed = false;
      if (state.inspectorOpen) loadAndRenderInspector(state.selectedSha);
    }
    syncInspectorVisibility();
  });

  els.btnCloseInspector.addEventListener("click", () => {
    state.inspectorOpen = false;
    state.inspectorUserClosed = true;
    syncInspectorVisibility();
  });

  els.btnBack.addEventListener("click", () => {
    state.inspectorOpen = false;
    syncInspectorVisibility();
  });

  els.btnRevealCommit.addEventListener("click", () => {
    if (state.selectedSha) jumpToSha(state.selectedSha);
  });

  els.btnCopyShaTop.addEventListener("click", () => {
    if (state.selectedSha && state.selectedSha !== "__WIP__") {
      copySha(state.selectedSha);
    }
  });

  els.btnOpenTab.addEventListener("click", () => {
    sc.open(
      "tab",
      {
        selectedSha: state.selectedSha,
        scope: state.scope,
        query: state.searchQuery,
      },
      { title: "Git Tree" },
    ).catch((e) => console.error(`git-tree: open tab failed: ${e}`));
  });

  // Search controls
  let searchTimer = 0;
  els.searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = els.searchInput.value;
      state.activeMatchCursor = 0;
      recomputeVisibleRows();
      renderAll();
      if (state.matchIndices.length > 0) {
        scrollRowIntoView(state.matchIndices[0]);
      }
    }, 90);
  });

  els.searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      jumpToMatch(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      clearSearch();
      els.graphScroll.focus();
    }
  });

  els.btnNextMatch.addEventListener("click", () => jumpToMatch(1));
  els.btnPrevMatch.addEventListener("click", () => jumpToMatch(-1));
  els.btnFilterMode.addEventListener("click", () => {
    state.filterMatchesOnly = !state.filterMatchesOnly;
    recomputeVisibleRows();
    renderAll();
  });
  els.btnClearSearch.addEventListener("click", clearSearch);

  // Virtualized scroll (batched to animation frames)
  let scrollFrame = 0;
  els.graphScroll.addEventListener("scroll", () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      renderVisibleWindow(false);
    });
  });

  // Click a commit row
  els.graphWindow.addEventListener("click", (e) => {
    const rowEl = e.target.closest(".commit-row");
    if (!rowEl) return;
    selectCommit(rowEl.dataset.sha, true);
  });

  // Load more commits
  els.btnLoadMore.addEventListener("click", () => {
    state.limit += PAGE_STEP;
    refresh(true);
  });

  // Inspector delegated clicks (parent jump, copy SHA, file view toggle, dir toggle, diff toggle, open file)
  els.inspectorBody.addEventListener("click", (e) => {
    const copyBtn = e.target.closest("[data-copy-sha]");
    if (copyBtn) {
      copySha(copyBtn.dataset.copySha);
      return;
    }

    const parentBtn = e.target.closest("[data-jump-sha]");
    if (parentBtn) {
      jumpToSha(parentBtn.dataset.jumpSha);
      return;
    }

    const fviewBtn = e.target.closest("[data-fview]");
    if (fviewBtn) {
      const next = fviewBtn.dataset.fview;
      if (next !== state.fileViewMode) {
        state.fileViewMode = next;
        scheduleSavePrefs();
        for (const b of els.inspectorBody.querySelectorAll("[data-fview]")) {
          b.classList.toggle("active", b.dataset.fview === next);
        }
        rerenderCurrentInspectorFiles();
      }
      return;
    }

    const openBtn = e.target.closest("[data-open-file]");
    if (openBtn) {
      e.stopPropagation();
      const file = openBtn.dataset.openFile;
      const diff = openBtn.dataset.openDiff === "1";
      sc.app
        .run("open_worktree_file", { request: { worktree_path: state.worktreePath, file, diff } })
        .catch((err) => console.error(`git-tree: open_worktree_file failed: ${err}`));
      return;
    }

    const dirEl = e.target.closest("[data-dir-path]");
    if (dirEl) {
      const p = dirEl.dataset.dirPath;
      if (state.collapsedDirs.has(p)) state.collapsedDirs.delete(p);
      else state.collapsedDirs.add(p);
      rerenderCurrentInspectorFiles();
      return;
    }

    const fileRow = e.target.closest(".file-row");
    if (fileRow) {
      toggleFileDiff(fileRow.dataset.fileSha, fileRow.dataset.filePath, fileRow.dataset.fileOld || null);
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const inInput = document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT");

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
      return;
    }

    if (inInput) return;

    if (e.key === "/") {
      e.preventDefault();
      els.searchInput.focus();
      return;
    }

    if (e.key === "Escape") {
      if (!els.branchPopover.hidden) {
        closeBranchPopover();
      } else if (state.narrow && state.inspectorOpen) {
        state.inspectorOpen = false;
        syncInspectorVisibility();
      } else if (state.searchQuery) {
        clearSearch();
      }
      return;
    }

    if (e.key === "g") {
      const head = state.graph.rows.find((r) => r.isHead) || state.graph.rows[0];
      if (head) jumpToSha(head.commit.sha);
      return;
    }

    if (e.key === "ArrowDown" || e.key === "j" || e.key === "ArrowUp" || e.key === "k") {
      if (!state.visibleRows.length) return;
      e.preventDefault();
      const delta = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
      const curIdx = state.visibleRows.findIndex((r) => r.commit.sha === state.selectedSha);
      const nextIdx = curIdx === -1 ? 0 : Math.max(0, Math.min(state.visibleRows.length - 1, curIdx + delta));
      scrollRowIntoView(nextIdx);
      selectCommit(state.visibleRows[nextIdx].commit.sha, !state.narrow);
      return;
    }

    if (e.key === "Enter" && state.selectedSha) {
      e.preventDefault();
      selectCommit(state.selectedSha, true);
    }
  });

  // ResizeObserver batched to one animation frame
  let resizeFrame = 0;
  new ResizeObserver(() => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      const beforeNarrow = state.narrow;
      updateResponsiveMode();
      if (beforeNarrow !== state.narrow) {
        renderAll();
      } else {
        renderVisibleWindow(true);
      }
    });
  }).observe(document.body);

  // Stay idle while hidden; catch up once when visible again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      scheduleRefresh(false);
    }
  });

  // Live app events
  sc.app.on("git", () => {
    if (document.visibilityState === "visible") scheduleRefresh(false);
  });

  sc.app.on("theme", () => {
    syncThemeMode();
  });

  sc.app.on("context", (ctx) => {
    updateResponsiveMode();
    if (ctx.worktreePath !== state.loadedPath) {
      scheduleRefresh(true);
    }
  });
}

function clearSearch() {
  state.searchQuery = "";
  state.filterMatchesOnly = false;
  els.searchInput.value = "";
  recomputeVisibleRows();
  renderAll();
}

function copySha(sha) {
  sc.copyText(sha)
    .then(() => showToast(`Copied ${sha.slice(0, 7)}`))
    .catch((e) => console.error(`git-tree: copyText failed: ${e}`));
}

// ---- Boot -----------------------------------------------------------------

async function boot() {
  syncThemeMode();
  await loadPrefs();
  setupDragResizers();
  bindEvents();
  updateResponsiveMode();
  await refresh(true);
}

boot();
})();
