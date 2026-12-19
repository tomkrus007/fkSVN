# Remote Repository Browsing, Export, and Checkout Design

English | [简体中文](remote-repository-browser.zh-CN.md)

Status: design finalized, implementation pending  
Target: fkSVN releases after 1.10.0

## 1. Background and Goals

fkSVN can currently accept a repository URL on the Checkout page, pick a subdirectory from a simplified directory tree, and check it out. It can also export files from a working copy. However, it has no dedicated remote repository browser: users cannot inspect repository structure and entry metadata the way TortoiseSVN and SmartSVN Repository Browser users can, nor right-click any directory to export or check it out.

This design adds a standalone **Repository** page for read-only browsing of remote SVN repositories. Directory context menus provide:

- **Export**: download files and directories from a repository URL into a clean local tree without `.svn` metadata.
- **Checkout**: check out a working copy from a repository URL so the target can be opened as a workspace.

### 1.1 Goals

1. Open any repository URL (root or subdirectory) at `HEAD` or a numeric revision.
2. Lazy-load a directory tree on the left; show entries in a table on the right with name, kind, size, last changed revision, author, and date.
3. Support breadcrumbs, parent navigation, double-click navigation, refresh, and copy URL; never navigate above the repository root.
4. Directory context menu: Export, Checkout, Copy URL. File context menu: Export, Copy URL.
5. Reuse existing progress, elapsed time, cancellation, error display, authentication prompts, and SSL exception handling.
6. Never overwrite existing local content; validate destinations on both frontend and backend.
7. Add automated tests for backend XML parsing/argument construction and frontend URL/path utilities.

### 1.2 Non-goals (this phase)

- Commit, mkdir, delete, rename, copy/move, branch/tag directly from the repository browser.
- File preview, file log, blame, or property editing.
- Expanding `svn:externals` as browsable child nodes (only an "ignore externals" option is provided).
- Repository bookmarks, drag-to-export, multi-select batch checkout.
- Single-file sparse checkout (files support export only; directories support export and checkout).
- Git repository browsing (this page is SVN-only).

## 2. Research Summary and References

| Reference | Key behavior | Design choice |
| --- | --- | --- |
| TortoiseSVN Repository Browser | Tree on the left, list on the right; URL and revision at the top; directory context menu Export / Checkout; F5 refresh; repository root is the top level and cannot be navigated above; uses `svn list` and `svn info` | Adopt tree + table, URL/revision bar, directory export/checkout menu, root boundary |
| SmartSVN Repository Browser | Standalone browser; Check Out wizard offers revision, recursive/sparse depth, working copy or export-only | Separate explicit Export and Checkout actions; expose SVN `--depth` and ignore-externals |
| JetBrains SVN Repository | Browse arbitrary repository locations and check out | Focus this phase on browsing + export/checkout; history later |
| SVN CLI `svn list --xml` | XML exposes `kind`, `name`, `size`, `commit@revision`, `author`, `date`; `--xml` cannot be combined with `-v` | Replace current plain-text parsing with XML metadata |
| SVN CLI `svn info --xml URL@` | Returns `url`, `repository/root`, `revision`, `kind` | Resolve repository root for tree root and breadcrumbs |
| SVN CLI `svn export [-r REV] [--depth ARG] [--ignore-externals] URL[@PEGREV] PATH` | Exports a clean tree without `.svn`; refuses to overwrite an existing destination by default | Use `--` boundary and trailing `@` peg disambiguation; never pass `--force` |
| SVN CLI `svn checkout [-r REV] [--depth ARG] [--ignore-externals] URL[@PEGREV] [PATH]` | Creates or resumes a working copy; supports sparse depth | Reuse existing progress/cancel channel; extend depth and ignore-externals |
| SVN auth/SSL | Servers may return E170001/E215004 auth failures and E230001/E120171 certificate/TLS failures | Reuse existing `invokeWithConnectionPrompt` and `checkConnection` |

References:

- TortoiseSVN Repository Browser: <https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-repobrowser.html>
- TortoiseSVN Checkout / Export: <https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-checkout.html>, <https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-export.html>
- SmartSVN Repository Browser: <https://docs.syntevo.com/SmartSVN/Latest/Manual/Repository-Browser>
- SmartSVN Check Out: <https://docs.syntevo.com/SmartSVN/Latest/Manual/Check-Out>
- SVN Book `svn list`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.list.html>
- SVN Book `svn export`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.export.html>
- SVN Book `svn checkout`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.checkout.html>
- JetBrains SVN Repository: <https://www.jetbrains.com/help/mps/browsing-subversion-repository.html>

## 3. Product and Interaction Design

### 3.1 Entry points

1. Add a **Repository** button to the top toolbar (near Timeline), route `/repository`, component `RepositoryView.vue`.
2. Add a **Browse remote repository** button to the sidebar bottom action area.
3. On first visit without a saved URL, show an empty prompt with URL input and Open button; do not auto-connect.
4. Remember the last successfully opened URL (`localStorage` key `fksvn-remote-browser-url`) and optionally the last export/checkout parent directory for target prefill. Do not auto-load on entry; require Open or Enter to avoid blocking on offline networks.

### 3.2 Page layout

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Repository URL [https://.../repo/trunk ] Revision [HEAD] [Open][Refresh] │
│ Breadcrumbs: repo / trunk / src                [Copy current URL]    │
├──────────────────────┬───────────────────────────────────────────────┤
│ Directory tree       │ Entries table                                 │
│ ▾ repo               │ Name       Kind   Size  Rev   Author  Date    │
│   ▾ trunk            │ 📁 src     dir    —     r42   alice   ...     │
│     ▸ src            │ 📄 README  file   1.2KB r40   bob     ...     │
│     ▸ docs           │ ...                                           │
├──────────────────────┴───────────────────────────────────────────────┤
│ Viewing r42 · N items · Right-click a directory to export or check out│
└──────────────────────────────────────────────────────────────────────┘
```

- Top bar:
  - URL input: Enter opens; supports `http(s)://`, `svn://`, `svn+ssh://`, `file://`, optional username/port.
  - Revision input: blank means `HEAD`; otherwise non-negative integer; invalid values block opening with an error.
  - Open: resolve location info, then load tree and current directory.
  - Refresh: reload tree cache and current entries for the same URL/revision.
  - Breadcrumbs: clickable root-to-current segments; current segment highlighted; no parent action above root (disabled).
- Left directory tree:
  - Root is `repository_root`; directories only, lazy-loaded on expand.
  - Opening a subdirectory URL auto-loads and expands the ancestor chain and highlights the current node.
  - Clicking a node switches directories; node and table row share the same context menu.
  - Load errors show near the node/page error area with retry.
- Right entries table:
  - Columns: Name (with file/dir icon), Kind, Size, Last revision, Author, Date.
  - Directory size shows `—`; dates use current locale; missing author/date show `—`.
  - Default sort: directories first, then files, each case-insensitive name ascending; column sorting supported.
  - Double-click a directory enters it; single click selects; double-clicking a file does nothing destructive.
  - Empty state, loading state, and error with Retry.
  - Race handling: increment a generation on every open/navigate/refresh; discard stale responses.
- Footer: resolved numeric revision (e.g. `r42`), item count, and right-click hint.

### 3.3 Context menus

Directory (table row or tree node):

| Item | Behavior |
| --- | --- |
| Export… | Open export dialog for this directory URL |
| Checkout… | Open checkout dialog for this directory URL |
| Copy URL | Copy full URL to clipboard via `writeClipboardText` |

File:

| Item | Behavior |
| --- | --- |
| Export… | Open export dialog for this file URL |
| Copy URL | Copy full URL |
| Checkout… | Disabled with a hint that checkout is directory-only in this phase |

Details:

- Right-click selects the target entry without changing current directory content.
- Fixed-position menu closes on outside click, Esc, scroll, or directory switch; keyboard focus visible.
- Disable actions while `workspaceStore.operationBusy` or a transfer is active.
- Optional top buttons "Export selected" / "Checkout selected" are welcome but not required for acceptance.

### 3.4 Export dialog

Title: `Export <name>`.

Fields:

1. Source URL (read-only, ellipsis + title)
2. Revision: defaults to current viewed revision (blank if top bar is blank/HEAD); non-negative integer validation.
3. Target directory (required):
   - Text input + Browse button; Browse picks a parent directory and appends the URL basename (sanitized).
   - Default prefill: last used parent + URL name; empty if no history.
   - Export target must not exist yet (including an empty directory); refuse overwrite.
4. Depth (`--depth`): `All (infinity, default)`, `Immediates`, `Files`, `Empty`.
5. Checkbox `Ignore externals (--ignore-externals)`, unchecked by default.
6. Buttons `Start export`, `Cancel`.

Behavior:

- On start: `SvnProgressPanel` with phase `exporting`, item counts, elapsed time, Cancel, target path; form disabled; block duplicate submit and route leave.
- Success: show success state and output log, with `Open folder` (`openWorkspaceTarget(target, 'explorer')`) and `Close`.
- Failure/cancel: preserve form input and target; cancellation leaves partial output in place (matching SVN behavior) and tells the user to inspect it. Auth/SSL handled by existing prompts.
- Closing while transferring is disabled.

### 3.5 Checkout dialog

Title: `Checkout <name>`.

Fields:

1. Source URL (read-only)
2. Revision: same default as export.
3. Target directory (required):
   - Input + Browse; prefill same as export.
   - Target must not exist, or be an existing empty directory; reject existing non-empty directory or file.
4. Depth (`--depth`): same four options; default `infinity`.
5. Checkbox `Ignore externals (--ignore-externals)`, unchecked by default.
6. Buttons `Start checkout`, `Cancel`.

Behavior:

- Transfer state uses existing checkout progress/cancel with phase `checkingOut`.
- Success: show output; provide `Open workspace` (`loadWorkspace(target)` then navigate to `workspace`) and `Continue browsing`/Close. Do not auto-navigate so browser context is preserved.
- Failure/cancel: preserve input; on working-copy lock (`E155004` / `E155037`) show `Clean up and retry`, running `svnCleanup(target)` then retrying with the same URL, revision, depth, and ignore-externals.
- Successful checkout registers the target as a recent workspace through `loadWorkspace`.

### 3.6 States and error handling

| Scenario | Handling |
| --- | --- |
| Empty/invalid URL | Block in UI with message; backend re-validates scheme allowlist |
| Invalid revision | Block in UI; backend uses `Option<u64>` |
| Missing dir/permission/network error | Show SVN error text and Retry; preserve input |
| Auth failure | Existing credential prompt via `invokeWithConnectionPrompt` / `checkConnection` |
| TLS/certificate failure | Existing security exception confirmation and memory |
| Target exists | Backend returns clear error; dialog shows it and does not launch SVN |
| Checkout target non-empty | Backend rejects; ask user to choose a new or empty directory |
| User cancel | Map to `operation.cancelled`; preserve input, not success |
| Fast directory switching | Generation token discards stale responses |
| Parent above repository root | Parent disabled; never request above root |
| URL with `@`, spaces, Unicode | Append trailing `@` to targets; `Url` encodes path segments; decode names for display |
| Windows drive/backslash paths | Backend `normalize_svn_path`; frontend matches parent separator style |
| Leave page/switch project during transfer | `onBeforeRouteLeave` blocks; `operationBusy` disables navigation/menu |

## 4. Technical Design

### 4.1 Backend (Rust / Tauri)

Preserve module boundaries: argument construction/validation in `operations`, XML parsing in `parser`, thin Tauri commands in `main.rs`.

#### 4.1.1 Data structures

```rust
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct RepositoryEntry {
    pub url: String,
    pub name: String,
    pub is_directory: bool,
    pub size: Option<u64>,
    pub revision: Option<u64>,
    pub author: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct RepositoryLocation {
    pub url: String,
    pub repository_root: String,
    pub revision: u64,
    pub node_kind: String,
}
```

- Keep `url`, `name`, `is_directory` compatible with the existing checkout directory picker.
- All new fields are optional; frontend shows `—` when missing.

#### 4.1.2 Parse `svn list --xml`

Add `parse_list_xml(xml: &str, base_url: &str) -> Result<Vec<RepositoryEntry>, SvnError>` to `parser.rs`:

- Parse `<entry kind="dir|file">`, `<name>`, `<size>`, `<commit revision="...">`, `<author>`, `<date>`.
- Unescape XML names; build `url` via `operations::url_for_path(base_url, name)` so spaces/Unicode/special characters are encoded.
- `is_directory = kind == "dir"`; directory size may be `Some(0)` or normalized to `None` (frontend renders `—`); missing author/date/commit are `None`.
- Empty `<lists>` returns empty; malformed XML returns `SvnError::ParseError`.
- Unit tests cover dir/file, missing author/date, XML escaping, Unicode/space URL encoding.

`browse_entries(url, revision)` runs:

```text
svn list --xml [-r REV] -- <url>@
```

(no `-r` means HEAD), then calls `parse_list_xml`. Preserve `--` boundary.

#### 4.1.3 Repository location `svn_repository_info`

- Add `operations::repository_info(url, revision) -> Result<RepositoryLocation, SvnError>`.
- Run `svn info --xml -r <REV or HEAD> -- <url>@`, reuse `parse_info_xml`, map to `RepositoryLocation`.
- `repository_root` feeds tree root and breadcrumbs; `revision` is resolved numeric revision for display.
- Add Tauri command `svn_repository_info(url: String, revision: Option<u64>) -> Result<RepositoryLocation, String>`, called via `invokeWithConnectionPrompt` to reuse auth/SSL prompts.

#### 4.1.4 Remote export `svn_export_url`

- Add `operations::export_url(url, path, revision, depth, ignore_externals, progress) -> Result<String, SvnError>`.
- Argument construction:

```text
svn export [-r REV] [--depth DEPTH] [--ignore-externals] -- <url>@ <normalized_path>
```

- Validation:
  - URL non-empty, no control characters, scheme allowlist: `http`, `https`, `svn`, `svn+ssh`, `file`.
  - `depth` only `infinity`, `immediates`, `files`, `empty` (omitted when absent).
  - Target path absolute with a file name; parent exists and is a directory; target does not exist (`symlink_metadata` NotFound); never overwrite and never pass `--force`.
- Execute with `execute_svn_with_progress`; command phase is `exporting`.
- Tauri command `svn_export_url(url, path, revision, depth, ignore_externals, operation_id, progress, webview) -> Result<CommandResult, String>` wrapped in `operation::run` for cancellation; success returns `CommandResult { success: true, output, error: None }`.
- Frontend calls `checkConnection(url, operation)` for auth/SSL then executes once.

#### 4.1.5 Extend checkout `svn_checkout`

- Add optional parameters:
  - `depth: Option<String>` (same allowlist)
  - `ignore_externals: Option<bool>` (default false)
- Arguments:

```text
svn checkout [-r REV] [--depth DEPTH] [--ignore-externals] -- <url>@ <path>
```

- Keep existing `revision`, `operation_id`, `progress`, cancellation, and `checkingOut` phase; remain compatible with existing callers (CheckoutView, update_result tests).
- Target validation in `operations`: absolute path; parent exists; target does not exist or is an existing empty directory; reject non-empty directories/files.
- `checkout_with_progress` is called by `update_result.rs` tests; update call sites or keep a delegating wrapper.

#### 4.1.6 Security and boundaries

- Put all target arguments after `--`; append trailing `@` to URL targets.
- Never use `--force`; never overwrite export/checkout targets.
- Never construct shell strings; pass argument arrays to `svn`.
- Cancellation via `operation::run` drop kills the child process; partial output remains and UI informs the user.
- Reuse existing credential and SSL exception flows.

### 4.2 Frontend API and pure logic

#### 4.2.1 `src/api/svn.ts`

```ts
export type RepositoryDepth = 'infinity' | 'immediates' | 'files' | 'empty'

export interface RepositoryEntry {
  url: string
  name: string
  is_directory: boolean
  size?: number | null
  revision?: Revision | null
  author?: string | null
  date?: string | null
}

export interface RepositoryLocation {
  url: string
  repository_root: string
  revision: Revision
  node_kind: string
}

export interface RepositoryTransferOptions {
  revision?: Revision
  depth?: RepositoryDepth
  ignoreExternals?: boolean
}

export function svnBrowseEntries(url: string, revision?: Revision): Promise<RepositoryEntry[]>
export function svnRepositoryInfo(url: string, revision?: Revision): Promise<RepositoryLocation>
export function svnExportUrl(
  url: string,
  path: string,
  options?: RepositoryTransferOptions,
  operation?: SvnOperationOptions,
): Promise<CommandResult>
export function svnCheckout(
  url: string,
  path: string,
  revision?: Revision,
  operation?: SvnOperationOptions,
  protocol?: 'svn' | 'git',
  options?: Pick<RepositoryTransferOptions, 'depth' | 'ignoreExternals'>,
): Promise<CommandResult>
```

- `svnRepositoryInfo` and `svnBrowseEntries` use `invokeWithConnectionPrompt`.
- `svnExportUrl` awaits `checkConnection(url, operation)`, then invokes `svn_export_url` with `{ url, path, revision, depth, ignoreExternals, operationId, progress }`.
- `svnCheckout` forwards `depth` and `ignoreExternals`; Git branch ignores new options.
- Keep existing working-copy `svnExport` unchanged.

#### 4.2.2 `src/utils/repositoryBrowser.ts` (pure functions, unit-tested)

| Function | Contract |
| --- | --- |
| `normalizeRepositoryUrl(input: string): string` | Trim; reject empty and internal whitespace/control characters; strip trailing `/` only when path is non-empty; preserve `scheme://host` structure |
| `repositoryDisplayName(url: string): string` | Last URL path segment decoded with `decodeURIComponent` (fallback raw on failure); return host or URL when no path segments |
| `repositoryBreadcrumbs(rootUrl: string, currentUrl: string): Array<{ name: string; url: string }>` | Segments from repository root to current URL inclusive; decoded names; at least root and current when outside root; root name is `repositoryDisplayName(rootUrl)` |
| `repositoryParentUrl(rootUrl: string, currentUrl: string): string \| null` | Return `null` at root or outside root; otherwise parent URL |
| `suggestLocalTarget(parentDirectory: string, url: string): string` | Join cleaned URL basename using parent's separator style; replace Windows-invalid `<>:"/\|?*` and control chars with `_`; trim leading/trailing dots and spaces; fallback `repository` |
| `formatRepositorySize(size: number \| null \| undefined): string` | Format non-negative integer as `B`/`KB`/`MB`/`GB` (1 decimal); empty/negative/non-number returns `—` |

Add `tests/repositoryBrowser.test.cjs` using the existing `typescript` + `vm` pattern.

### 4.3 Page `src/views/RepositoryView.vue`

- Vue 3 Composition API + existing Element Plus components/icons; no new dependencies.
- State: `urlInput`, `revisionInput`, `currentUrl`, `resolvedRevision`, `location`, tree data/cache, `entries`, `loading`, `error`, `contextMenu`, transfer dialog state, `operation = useSvnOperation()`, `progress = useSvnProgress()`, `workspaceStore`.
- Generation token discards stale browse responses.
- Directory tree: root `location.repository_root`; auto-expand ancestor chain; directories only; lazy loading without duplicate requests; retry on error. `el-tree` or a lightweight recursive component is acceptable.
- Table and context menu: directory/file menu as specified; fixed positioning; close on outside click/Esc/scroll.
- Transfer: export via `svnExportUrl`; checkout via `svnCheckout` with depth/ignoreExternals; unified `operation.run`, `progress`, `workspaceStore.setOperationBusy`, `SvnProgressPanel`; checkout lock recovery via `svnCleanup` + retry; success actions Open folder / Open workspace; `onBeforeRouteLeave` blocks while transferring.
- Styling: reuse `compact-workbench` and design tokens; light/dark themes; responsive narrow layout.

### 4.4 Routing, navigation, i18n

- Add route `{ path: 'repository', name: 'repository', component: () => import('@/views/RepositoryView.vue'), meta: { title: 'menu.repository' } }`.
- `MainLayout.vue`: toolbar Repository button (same active/disabled behavior) and sidebar "Browse remote repository" button.
- Add keys to all five locales (`zh-CN`, `zh-TW`, `ja-JP`, `ko-KR`, `en-US`):
  - `menu.repository`
  - `repository.*`: title, URL/revision placeholders, Open, Refresh, Parent, Copy URL, columns, directory/file, empty/error/retry, context menu items and file hint, dialog fields/buttons, depth labels, ignore externals, progress/result text, Open folder/Open workspace/Clean up and retry, target prefill/validation hints.
  - `svnProgress.exporting`.
- No hardcoded user-visible strings.

## 5. Testing and Acceptance

### 5.1 Automated tests

1. Rust unit tests: `parse_list_xml` (dir/file, metadata, missing fields, XML escaping, Unicode/space URLs), URL/depth validation, export/checkout argument construction, target path validation (missing/existing/empty/non-empty/missing parent).
2. Local `svnadmin` integration test (skip if unavailable): create/commit repo; verify `browse_entries` metadata/encoding, `repository_info` root/revision, `export_url` revision/depth, `checkout_with_progress` new options.
3. Frontend unit tests: `tests/repositoryBrowser.test.cjs` for URL normalization, display name, breadcrumbs, parent, target suggestion (POSIX/Windows/invalid chars), size formatting.
4. `npm run check` (vue-tsc build, node tests, `cargo fmt --check`, `cargo test`).
5. Manual acceptance with a local `file://` or test repository: open root/subdir URLs, HEAD/historical revision, refresh, tree/breadcrumb/parent/root boundary, directory/file export, existing target rejection, directory checkout, cancel, open workspace, non-empty target rejection, lock cleanup retry, auth/SSL prompt paths, light/dark/narrow layouts.

### 5.2 Definition of Done

- All P0 interactions work: browse, tree/table, breadcrumbs, context export/checkout/copy URL, progress/cancel/errors, result actions.
- All five locales complete; `npm run check` passes.
- Backend unit/integration tests and frontend utility tests added.
- User guide updated in English and Chinese; design and implementation agree.
- Existing checkout directory picker, Git checkout, and working-copy export remain intact.

## 6. Development Plan and Task Split

Split by non-overlapping file ownership; main agent integrates, verifies, and runs final `npm run check`.

| Task | Allowed files | Depends on | Acceptance |
| --- | --- | --- | --- |
| T1 Backend | `src-tauri/src/svn/parser.rs`, `src-tauri/src/svn/operations.rs`, `src-tauri/src/main.rs` (plus `src-tauri/src/svn/update_result.rs` call site if needed) | None | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path src-tauri/Cargo.toml`; commands registered |
| T2 Frontend API & pure logic | `src/api/svn.ts`, new `src/utils/repositoryBrowser.ts`, new `tests/repositoryBrowser.test.cjs` | None (contract in 4.2) | `node --test tests/repositoryBrowser.test.cjs`; exports match 4.2 |
| T3 Repository page, navigation, i18n | new `src/views/RepositoryView.vue`, `src/router/index.ts`, `src/layouts/MainLayout.vue`, five locale files | T2 (contract can be coded in parallel; verify after integration) | `npm run build`; locale key parity; interactions match section 3 |
| T4 Documentation | `docs/user-guide.md`, `docs/user-guide.zh-CN.md` | None (write from design) | Both guides add the section with reciprocal links |
| T5 Integration QA | Main agent + review agent | T1–T4 | `npm run check` passes; local repository smoke test; diff review |

Suggested dispatch: run T1, T2, and T4 in parallel; dispatch T3 after T2 is available; then T5. At most two rework rounds per subtask.

## 7. Future Work

- File log, blame, properties, and diff entry points.
- Repository bookmarks/recent repositories; locate current working copy directory in repository browser.
- Single-file sparse checkout, multi-select batch checkout/export, drag export.
- Repository write operations (mkdir, delete, rename, branch/tag) with permission checks.
- `svn:externals` expansion and markers.
