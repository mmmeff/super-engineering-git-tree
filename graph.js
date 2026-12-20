// Pure data-parsing, commit-graph lane layout, tree-building, and formatting
// helpers for the Git Tree extension. Kept DOM-free so they stay fast and
// directly testable outside WebKit.

(() => {
const FIELD_SEP = "\u241f";
const RECORD_SEP = "\u241e";

const LANE_COUNT = 8;

const BOT_PATTERN = /\b(bot|devin|dependabot|renovate|github-actions|cursoragent|automated)\b/i;

/**
 * Parse `git log --decorate=full --format=%H␟%P␟%an␟%ae␟%at␟%D␟%s␞`.
 */
function parseGitLog(stdout) {
  if (!stdout) return [];
  const records = stdout.split(RECORD_SEP);
  const commits = [];
  for (let i = 0; i < records.length; i++) {
    const rec = records[i].replace(/^\r?\n+/, "");
    if (!rec) continue;
    const parts = rec.split(FIELD_SEP);
    if (parts.length < 7) continue;
    const sha = parts[0].trim();
    if (!sha) continue;
    const parentsRaw = parts[1].trim();
    const parents = parentsRaw ? parentsRaw.split(" ").filter(Boolean) : [];
    const author = parts[2] || "Unknown";
    const email = parts[3] || "";
    const timestamp = Number(parts[4]) || 0;
    const refs = parseDecorations(parts[5] || "");
    const subject = parts.slice(6).join(FIELD_SEP);
    commits.push({
      sha,
      shortSha: sha.slice(0, 7),
      parents,
      author,
      email,
      timestamp,
      refs,
      subject,
      initials: authorInitials(author),
      isBot: BOT_PATTERN.test(author) || BOT_PATTERN.test(email),
    });
  }
  return commits;
}

/**
 * Parse `--decorate=full` ref list into structured typed ref badges.
 * Priority: head branch > local branch > tag > remote branch > stash.
 */
function parseDecorations(raw) {
  if (!raw || !raw.trim()) return [];
  const tokens = raw.split(",").map((t) => t.trim()).filter(Boolean);
  const refs = [];
  for (const tok of tokens) {
    if (tok === "HEAD") {
      refs.push({ type: "head", name: "HEAD", full: "HEAD", isHead: true });
      continue;
    }
    const headArrow = tok.match(/^HEAD\s*->\s*(.+)$/);
    if (headArrow) {
      const target = headArrow[1].trim();
      const name = target.replace(/^refs\/heads\//, "");
      refs.push({ type: "local", name, full: target, isHead: true });
      continue;
    }
    if (tok.startsWith("tag: ")) {
      const target = tok.slice(5).trim();
      const name = target.replace(/^refs\/tags\//, "");
      refs.push({ type: "tag", name, full: target, isHead: false });
      continue;
    }
    if (tok.startsWith("refs/heads/")) {
      refs.push({ type: "local", name: tok.slice(11), full: tok, isHead: false });
      continue;
    }
    if (tok.startsWith("refs/remotes/")) {
      const rest = tok.slice(13);
      if (rest.endsWith("/HEAD")) continue;
      const slashIdx = rest.indexOf("/");
      const remote = slashIdx > 0 ? rest.slice(0, slashIdx) : "";
      const shortName = slashIdx > 0 ? rest.slice(slashIdx + 1) : rest;
      refs.push({ type: "remote", name: shortName, remote, displayName: rest, full: tok, isHead: false });
      continue;
    }
    if (tok === "refs/stash") {
      refs.push({ type: "stash", name: "stash", full: tok, isHead: false });
      continue;
    }
    refs.push({ type: "other", name: tok, full: tok, isHead: false });
  }

  // Deduplicate identical display labels when local & remote share a name?
  // Keep both (like GitKraken shows local & remote badges), sorted cleanly by importance.
  const rank = (r) => {
    if (r.isHead) return 0;
    if (r.type === "local") return 1;
    if (r.type === "tag") return 2;
    if (r.type === "remote") return 3;
    if (r.type === "stash") return 4;
    return 5;
  };
  refs.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return refs;
}

/**
 * Parse `git status --porcelain=v2 --branch`.
 */
function parseGitStatusV2(stdout) {
  const result = {
    oid: null,
    head: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [],
  };
  if (!stdout) return result;
  const lines = stdout.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith("# branch.oid ")) {
      const oid = line.slice(13).trim();
      result.oid = oid === "(initial)" ? null : oid;
    } else if (line.startsWith("# branch.head ")) {
      const head = line.slice(14).trim();
      result.head = head === "(detached)" ? null : head;
    } else if (line.startsWith("# branch.upstream ")) {
      result.upstream = line.slice(18).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const m = line.slice(12).trim().match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        result.ahead = Number(m[1]) || 0;
        result.behind = Number(m[2]) || 0;
      }
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const xy = line.slice(2, 4);
      const staged = xy[0] !== ".";
      const unstaged = xy[1] !== ".";
      const code = xy[0] !== "." ? xy[0] : xy[1];
      let path = "";
      let oldPath = null;
      if (line.startsWith("1 ")) {
        // 1 XY sub mH mI mW hH hI path
        const parts = line.split(" ");
        path = parts.slice(8).join(" ");
      } else {
        // 2 XY sub mH mI mW hH hI Xscore path\torigPath
        const tabIdx = line.indexOf("\t");
        const beforeTab = tabIdx >= 0 ? line.slice(0, tabIdx) : line;
        const parts = beforeTab.split(" ");
        path = parts.slice(9).join(" ");
        if (tabIdx >= 0) oldPath = line.slice(tabIdx + 1);
      }
      result.files.push({
        path,
        oldPath,
        status: normalizeStatusCode(code),
        staged,
        unstaged,
        additions: null,
        deletions: null,
      });
    } else if (line.startsWith("u ")) {
      const parts = line.split(" ");
      const path = parts.slice(10).join(" ");
      result.files.push({
        path,
        oldPath: null,
        status: "U",
        staged: false,
        unstaged: true,
        additions: null,
        deletions: null,
      });
    } else if (line.startsWith("? ")) {
      result.files.push({
        path: line.slice(2),
        oldPath: null,
        status: "A",
        staged: false,
        unstaged: true,
        untracked: true,
        additions: null,
        deletions: null,
      });
    }
  }
  return result;
}

function normalizeStatusCode(code) {
  if (!code) return "M";
  const c = code[0].toUpperCase();
  if (c === "A" || c === "M" || c === "D" || c === "R" || c === "C" || c === "T" || c === "U") return c;
  return "M";
}

/**
 * Parse combined `git -c core.quotePath=false show --root -m --first-parent -M --raw --numstat --format=%H␟%P␟%cn␟%ce␟%ct␟%b␞ <sha>`.
 */
function parseCommitDetail(stdout) {
  if (!stdout) return null;
  const recIdx = stdout.indexOf(RECORD_SEP);
  if (recIdx === -1) return null;
  const headerPart = stdout.slice(0, recIdx);
  const rest = stdout.slice(recIdx + 1);

  const fields = headerPart.split(FIELD_SEP);
  const sha = (fields[0] || "").trim();
  const parentsRaw = (fields[1] || "").trim();
  const parents = parentsRaw ? parentsRaw.split(" ").filter(Boolean) : [];
  const committer = fields[2] || "";
  const committerEmail = fields[3] || "";
  const commitTime = Number(fields[4]) || 0;
  const body = fields.slice(5).join(FIELD_SEP).trim();

  const rawEntries = [];
  const numstatEntries = [];

  for (const line of rest.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith(":")) {
      const tabIdx = line.indexOf("\t");
      if (tabIdx === -1) continue;
      const meta = line.slice(1, tabIdx).trim().split(/\s+/);
      const statusRaw = meta[meta.length - 1] || "M";
      const status = normalizeStatusCode(statusRaw);
      const pathPart = line.slice(tabIdx + 1);
      if (status === "R" || status === "C") {
        const [oldPath, newPath] = pathPart.split("\t");
        rawEntries.push({ status, path: newPath || oldPath, oldPath: newPath ? oldPath : null });
      } else {
        rawEntries.push({ status, path: pathPart, oldPath: null });
      }
    } else {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (m) {
        const binary = m[1] === "-" || m[2] === "-";
        numstatEntries.push({
          additions: binary ? 0 : Number(m[1]),
          deletions: binary ? 0 : Number(m[2]),
          binary,
          rawPath: m[3],
        });
      }
    }
  }

  const files = rawEntries.map((entry, idx) => {
    const stat = numstatEntries[idx];
    return {
      path: entry.path,
      oldPath: entry.oldPath,
      status: entry.status,
      additions: stat ? stat.additions : 0,
      deletions: stat ? stat.deletions : 0,
      binary: stat ? stat.binary : false,
    };
  });

  // Fallback if numstat existed without raw (shouldn't happen, defensive)
  if (!files.length && numstatEntries.length) {
    for (const stat of numstatEntries) {
      files.push({
        path: stat.rawPath,
        oldPath: null,
        status: "M",
        additions: stat.additions,
        deletions: stat.deletions,
        binary: stat.binary,
      });
    }
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  const counts = { M: 0, A: 0, D: 0, R: 0, other: 0 };
  for (const f of files) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
    if (f.status in counts) counts[f.status]++;
    else counts.other++;
  }

  return {
    sha,
    parents,
    committer,
    committerEmail,
    commitTime,
    body,
    files,
    totalAdditions,
    totalDeletions,
    counts,
  };
}

/**
 * Compute continuous edge-between-centers commit graph layout.
 * Every row `i` knows:
 *  - `lane`: column index of this commit node
 *  - `colorIdx`: 0..LANE_COUNT-1
 *  - `isTip`: true if no descendant above connects into this node
 *  - `isMerge`: true if parents.length > 1
 *  - `edgesDown`: segments connecting center of row `i` to center of row `i + 1`
 *  - `rowWidth`: lanes occupied across row `i`
 *
 * Optionally accepts a leading virtual WIP row when uncommitted changes exist,
 * linked directly to `headSha`.
 */
function buildCommitGraph(commits, wipInfo = null) {
  const rows = [];
  let maxLanes = 1;

  const list = wipInfo
    ? [
        {
          sha: "__WIP__",
          shortSha: "WIP",
          parents: wipInfo.headOid ? [wipInfo.headOid] : [],
          author: "Working Tree",
          email: "",
          timestamp: Math.floor(Date.now() / 1000),
          refs: [],
          subject: `${wipInfo.fileCount} uncommitted ${wipInfo.fileCount === 1 ? "change" : "changes"}`,
          initials: "WT",
          isBot: false,
          isWip: true,
          wipFiles: wipInfo.files,
        },
        ...commits,
      ]
    : commits;

  // active[l] = { sha, colorIdx } | null
  const active = [];
  let colorSeq = 0;

  const pickColor = (laneIdx) => {
    const avoid = new Set();
    if (laneIdx > 0 && active[laneIdx - 1]) avoid.add(active[laneIdx - 1].colorIdx);
    if (laneIdx + 1 < active.length && active[laneIdx + 1]) avoid.add(active[laneIdx + 1].colorIdx);
    for (let step = 0; step < LANE_COUNT; step++) {
      const c = (colorSeq + step) % LANE_COUNT;
      if (!avoid.has(c)) {
        colorSeq = (c + 1) % LANE_COUNT;
        return c;
      }
    }
    const c = colorSeq % LANE_COUNT;
    colorSeq = (colorSeq + 1) % LANE_COUNT;
    return c;
  };

  const allocLane = (preferFrom = 0) => {
    for (let i = Math.max(0, preferFrom); i < active.length; i++) {
      if (active[i] === null) return i;
    }
    for (let i = 0; i < Math.min(preferFrom, active.length); i++) {
      if (active[i] === null) return i;
    }
    active.push(null);
    return active.length - 1;
  };

  for (let i = 0; i < list.length; i++) {
    const c = list[i];

    const matching = [];
    for (let l = 0; l < active.length; l++) {
      if (active[l] && active[l].sha === c.sha) matching.push(l);
    }

    let lane;
    let colorIdx;
    if (matching.length > 0) {
      lane = matching[0];
      colorIdx = active[lane].colorIdx;
      for (let m = 1; m < matching.length; m++) {
        active[matching[m]] = null;
      }
    } else {
      lane = allocLane(0);
      colorIdx = pickColor(lane);
    }

    const rawOutgoing = [];
    for (let l = 0; l < active.length; l++) {
      if (l !== lane && active[l]) {
        rawOutgoing.push({
          fromLane: l,
          targetSlot: l,
          colorIdx: active[l].colorIdx,
          sha: active[l].sha,
          dashed: false,
        });
      }
    }

    if (c.parents.length === 0) {
      active[lane] = null;
    } else {
      const p0 = c.parents[0];
      const existingLeft = active.findIndex((s, idx) => idx < lane && s && s.sha === p0);
      if (existingLeft !== -1) {
        rawOutgoing.push({
          fromLane: lane,
          targetSlot: existingLeft,
          colorIdx,
          sha: p0,
          dashed: !!c.isWip,
        });
        active[lane] = null;
      } else {
        active[lane] = { sha: p0, colorIdx };
        rawOutgoing.push({
          fromLane: lane,
          targetSlot: lane,
          colorIdx,
          sha: p0,
          dashed: !!c.isWip,
        });
      }

      for (let p = 1; p < c.parents.length; p++) {
        const pid = c.parents[p];
        const existingP = active.findIndex((s) => s && s.sha === pid);
        if (existingP !== -1) {
          rawOutgoing.push({
            fromLane: lane,
            targetSlot: existingP,
            colorIdx: active[existingP].colorIdx,
            sha: pid,
            dashed: false,
          });
        } else {
          const nl = allocLane(lane + 1);
          const nc = pickColor(nl);
          active[nl] = { sha: pid, colorIdx: nc };
          rawOutgoing.push({
            fromLane: lane,
            targetSlot: nl,
            colorIdx: nc,
            sha: pid,
            dashed: false,
          });
        }
      }
    }

    while (active.length > 0 && active[active.length - 1] === null) active.pop();

    const nextSha = i + 1 < list.length ? list[i + 1].sha : null;
    const nextMainLane = nextSha ? active.findIndex((s) => s && s.sha === nextSha) : -1;

    const seenEdge = new Set();
    const edgesDown = [];
    for (const e of rawOutgoing) {
      const toLane = nextSha && e.sha === nextSha && nextMainLane !== -1 ? nextMainLane : e.targetSlot;
      const key = `${e.fromLane}:${toLane}:${e.colorIdx}:${e.dashed ? 1 : 0}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      edgesDown.push({
        fromLane: e.fromLane,
        toLane,
        colorIdx: e.colorIdx,
        isCurve: e.fromLane !== toLane,
        dashed: e.dashed,
      });
    }

    let rowWidth = Math.max(lane + 1, active.length);
    for (const e of edgesDown) {
      const m = Math.max(e.fromLane, e.toLane) + 1;
      if (m > rowWidth) rowWidth = m;
    }
    if (rowWidth > maxLanes) maxLanes = rowWidth;

    const isHead = c.refs.some((r) => r.isHead);
    const hasRefs = c.refs.length > 0;
    const showAvatar = !c.isWip && (matching.length === 0 || isHead || hasRefs || c.parents.length > 1);

    rows.push({
      commit: c,
      index: i,
      lane,
      colorIdx,
      isTip: matching.length === 0,
      isHead,
      isMerge: c.parents.length > 1,
      showAvatar,
      edgesDown,
      rowWidth,
    });
  }

  return { rows, maxLanes };
}

/**
 * Build a compact folder tree from changed commit files (merging single-child
 * folders like `services/fusion/apps/web` into one collapsible row).
 */
function buildFileTree(files) {
  const root = { name: "", path: "", children: new Map(), files: [] };

  for (const f of files) {
    const segments = f.path.split("/");
    const fileName = segments.pop() || f.path;
    let cur = root;
    let acc = "";
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (!cur.children.has(seg)) {
        cur.children.set(seg, { name: seg, path: acc, children: new Map(), files: [] });
      }
      cur = cur.children.get(seg);
    }
    cur.files.push({ ...f, fileName });
  }

  function compact(node) {
    const dirs = [...node.children.values()].map(compact);
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...node.files].sort((a, b) => a.fileName.localeCompare(b.fileName));
    if (node !== root && dirs.length === 1 && sortedFiles.length === 0) {
      const only = dirs[0];
      return {
        name: `${node.name}/${only.name}`,
        path: only.path,
        dirs: only.dirs,
        files: only.files,
      };
    }
    return {
      name: node.name,
      path: node.path,
      dirs,
      files: sortedFiles,
    };
  }

  return compact(root);
}

/**
 * Split a path into muted directory prefix + highlighted basename, matching GitKraken.
 */
function splitFilePath(filePath) {
  const idx = filePath.lastIndexOf("/");
  if (idx === -1) return { dir: "", name: filePath };
  return { dir: filePath.slice(0, idx + 1), name: filePath.slice(idx + 1) };
}

/**
 * Parse a unified diff into typed display lines (capped so huge files stay fast).
 */
function parseUnifiedDiff(raw, maxLines = 600) {
  if (!raw || !raw.trim()) return { lines: [], truncated: false, totalLines: 0 };
  const all = raw.split(/\r?\n/);
  const lines = [];
  let inBody = false;
  for (let i = 0; i < all.length; i++) {
    const text = all[i];
    if (!inBody) {
      if (text.startsWith("@@") || text.startsWith("Binary files ")) {
        inBody = true;
      } else {
        continue;
      }
    }
    if (lines.length >= maxLines) {
      return { lines, truncated: true, totalLines: all.length };
    }
    let kind = "ctx";
    if (text.startsWith("@@")) kind = "hunk";
    else if (text.startsWith("+") && !text.startsWith("+++")) kind = "add";
    else if (text.startsWith("-") && !text.startsWith("---")) kind = "del";
    else if (text.startsWith("Binary files ")) kind = "meta";
    lines.push({ kind, text });
  }
  return { lines, truncated: false, totalLines: lines.length };
}

function authorInitials(name) {
  if (!name) return "?";
  const cleaned = name.replace(/\[bot\]/gi, "").trim();
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase() || "?";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(unixSeconds, nowMs = Date.now()) {
  if (!unixSeconds) return "";
  const d = new Date(unixSeconds * 1000);
  const now = new Date(nowMs);
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base}, '${String(d.getFullYear()).slice(-2)}`;
}

function formatFullDate(unixSeconds, nowMs = Date.now()) {
  if (!unixSeconds) return "";
  const d = new Date(unixSeconds * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const dateStr = `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${hh}:${mm}`;
  const rel = formatRelativeTime(unixSeconds, nowMs);
  return rel ? `${dateStr} · ${rel}` : dateStr;
}

function formatRelativeTime(unixSeconds, nowMs = Date.now()) {
  if (!unixSeconds) return "";
  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function formatChangeSummary(counts) {
  const parts = [];
  if (counts.M) parts.push(`${counts.M} modified`);
  if (counts.A) parts.push(`${counts.A} added`);
  if (counts.D) parts.push(`${counts.D} deleted`);
  if (counts.R) parts.push(`${counts.R} renamed`);
  if (counts.other) parts.push(`${counts.other} changed`);
  return parts.join(" · ");
}

const api = {
  FIELD_SEP,
  RECORD_SEP,
  LANE_COUNT,
  parseGitLog,
  parseDecorations,
  parseGitStatusV2,
  parseCommitDetail,
  buildCommitGraph,
  buildFileTree,
  splitFilePath,
  parseUnifiedDiff,
  authorInitials,
  formatShortDate,
  formatFullDate,
  formatRelativeTime,
  formatChangeSummary,
};

globalThis.GitTreeGraph = api;
if (typeof module !== "undefined" && module.exports) {
  module.exports = api;
}
})();
