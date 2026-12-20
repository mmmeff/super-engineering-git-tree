# Git Tree for super.engineering

An interactive Git commit graph, branch rail view, and commit inspector extension for [super.engineering](https://super.engineering). Launches from the right sidebar and expands into a full tab on click.

![Git Tree wide dark view](docs/screenshots/wide-dark.png)

## Features

- Multi-lane commit DAG with color-coded SVG rails, cubic Bezier branch/merge curves, and horizontal ref-to-node connectors.
- Ref badges for HEAD, local branches, remote-tracking branches, and tags, plus a top-bar branch switcher popover and `All` / `Local` / `HEAD` scope switcher.
- Uncommitted working-tree `WIP` node at the top of the graph when modified, staged, or untracked files exist.
- Author initial nodes and bot glyphs on branch tips and merge commits.
- Commit Inspector with commit message, trailers, author metadata, copyable full SHA, clickable parent chips, `Path` / compacted `Tree` file views, inline unified diffs, and open-in-app file jump.
- Live commit search across subject, author, SHA, and ref names, with next/previous hit navigation and filter-to-matches mode.
- Responsive layout that adapts between the narrow right sidebar (2-line rows and slide-in inspector) and wide tabs (resizable 5-column table and split inspector), styled with `--sc-*` theme tokens for dark and light modes.
- Event-driven updates on `git` and `context` worktree changes with debounced single-flight refreshes and virtualized row rendering.

## Views

| Right sidebar (graph) | Right sidebar (inspector tree) |
| :---: | :---: |
| ![Git Tree narrow sidebar graph](docs/screenshots/sidebar-dark.png) | ![Git Tree narrow sidebar inspector](docs/screenshots/sidebar-inspector-dark.png) |

### Light theme

![Git Tree wide light view](docs/screenshots/wide-light.png)

## Install

Requires Extensions to be enabled in super.engineering (`Settings > Experimental > Extensions`, then restart the app).

### Global (all workspaces)

```bash
git clone https://github.com/mmmeff/super-engineering-git-tree.git ~/.super.engineering/extensions/git-tree
```

Then open it from the command palette, Settings > Extensions, or the CLI:

```bash
se extension open git-tree --sidebar
```

To keep it pinned in the right bar, pin `Git Tree` from `Settings > Extensions`.

### Shared in a repository

```bash
git clone https://github.com/mmmeff/super-engineering-git-tree.git .super.engineering/extensions/git-tree
```

super.engineering prompts teammates to approve repo-scoped extensions before running them.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` or `Cmd+F` | Focus commit search |
| `j` / `Down` | Select next commit |
| `k` / `Up` | Select previous commit |
| `Enter` | Open Commit Inspector for the selected commit |
| `g` | Jump to `HEAD` |
| `Esc` | Close popover, clear search, or close Commit Inspector |

## Permissions

Declared in `extension.json`:

| Permission | Usage |
| --- | --- |
| `app.read` | Read current worktree status (`get_worktree_status`) and subscribe to `git` and `context` events |
| `app.ui` | Open files in super.engineering (`open_worktree_file`), open the wide tab view, and show notifications |
| `exec` | Run read-only `git` commands (`log`, `status`, `show`, `diff`, `for-each-ref`, `rev-list`) plus explicit user-triggered `git fetch --prune`. super.engineering's Local API does not expose commit DAGs or historical commit diffs. |
| `clipboard` | Copy commit SHAs and messages |
| `storage` | Persist column widths, inspector width, scope, and Path/Tree file view preference |

## Architecture

No build step or runtime dependencies. All code runs directly as a super.engineering HTML extension:

- `extension.json`: extension manifest (`opens: "sidebar"`, icon `git-branch`)
- `index.html`: toolbar, search bar, graph viewport, inspector, and branch popover markup
- `graph.js`: pure Git output parsers, unified diff parser, compacted folder tree builder, and lane layout engine
- `app.js`: `window.sc` bridge, virtualized row windowing, SVG rail rendering, and inspector interactions
- `styles.css`: transparent `--sc-*` themed styling and responsive narrow/wide layouts

Validate locally after edits:

```bash
se extension check git-tree
se extension logs git-tree
```

## License

MIT. See [LICENSE](LICENSE).
