# fkSVN user guide

English | [简体中文](user-guide.zh-CN.md)

Applies to the current 1.2.1 source. Updated: 2026-11-22. Older releases may have a different interface.

This guide covers checkout, reviewing changes, committing, updating, and browsing history for code, documents, and other SVN-managed files. No implementation knowledge is required.

## Contents

- [Getting started](#getting-started)
- [Interface overview](#interface-overview)
- [Manage workspaces](#manage-workspaces)
- [Understand file status](#understand-file-status)
- [Commit changes](#commit-changes)
- [Get remote updates](#get-remote-updates)
- [Compare changes](#compare-changes)
- [Browse commit history](#browse-commit-history)
- [Browse remote repositories](#browse-remote-repositories)
- [Stash unfinished changes](#stash-unfinished-changes)
- [Trace file history](#trace-file-history)
- [Settings and display](#settings-and-display)
- [Troubleshooting](#troubleshooting)
- [Feature boundaries](#feature-boundaries)

## Getting started

### Prepare fkSVN and SVN

Download the appropriate [fkSVN installer](https://github.com/tomkrus007/fkSVN/releases) and start the application. Official installers include SVN. Keep SVN Executable blank to use bundled SVN with system fallback, or enter the path to a specific executable. Prepare the repository URL and required access permissions before connecting.

### Open an existing local project

Select Add Local Copy and choose an SVN working copy, normally the project root containing `.svn`, such as `D:\projects\eagle`. Opening a normal folder does not turn it into a working copy. Older versions call this action Open Workspace.

### Organize working copies

From v1.6.0, use the folder-plus button beside the sidebar search field to create a single-level group. Group menus support renaming, reordering and deletion. Deleting a group moves its working copies to Ungrouped without deleting local files. Existing working copies start in Ungrouped and keep their order.

Right-click a working copy to edit its display name or move it to a group. Leave the display name empty to restore the folder name. Move Up/Down and dragging reorder working copies within a group. Search matches display names and full paths, temporarily reveals matching groups, and restores their saved collapse state when cleared. These preferences are stored locally; folder names and SVN paths are unchanged.

### Check out a project

Select Add Remote Copy to open Checkout:

| Field | Value |
| --- | --- |
| Repository URL | The team's address, such as `https://svn.example.com/repo/trunk`. |
| Username | Optional; only needed when the server requires authentication. A successful connection is remembered for next time. |
| Password | Optional; a successful connection is remembered locally by the app; passwords are never written to settings, localStorage or SVN's credential cache. |
| Destination | A dedicated local directory, preferably new. |
| Revision | Empty for the latest revision, or a historical revision number. |

- Track SVN checkout and update phases, elapsed time, file paths and counts by action. The list retains the latest 2,000 notifications and counts every notification.
- Scroll up to pause automatic scrolling. Select Jump to latest to resume. Recent entries remain available after cancellation or failure.
- Right-click a project and select Copy URL to copy its working copy’s SVN URL to the system clipboard.
- Paste a repository URL and enter a destination to start checkout directly. Browse remains available for selecting a subdirectory.
- Enter optional Username and Password credentials in the inline fields beside Repository URL. Only fill them in when the repository requires authentication. A successful checkout or repository browse connection is added to the Saved connections list on the Repository page, where you can select it later to reuse the saved credentials without entering them again; other manually entered credentials stay in memory for the current run only. If the server requires authentication and no credentials are filled in, the page shows an authentication-required message; if the credentials are rejected, it shows an authentication-failed message. Authentication messages appear directly on the page.

Start checkout and wait for the result. On failure, read the error before checking the URL, permissions, network, and destination. Checkout retrieves files; opening a workspace uses files already checked out.

From v1.5.1, Checkout, Update, and Commit show status, elapsed time, and Cancel, including connection checks. Cancel stops the SVN process without undoing completed changes. Inspect the working copy after interruption and the log before retrying a cancelled commit. Checkout locks its form and Reset while running, then opens the destination chosen when the task started.

### Make your first commit

1. Open the workspace and obtain remote changes in Update.
2. Edit files in your editor.
3. Return to fkSVN, refresh, and select files to inspect diffs.
4. Open Commit, verify the selected scope, and write a message.
5. Commit, then inspect the output and refreshed file list on the same page. Open Workspace as needed to check remaining changes.

For a change only to `trunk/app.ini`, select that file and describe the configuration fix. Leave unrelated unfinished edits local.

## Interface overview

The screenshots show the 1.1.2 Vue development interface with fictional data, captured at 1440 × 900 on 2026-10-18. Paths, revisions, and diffs are examples, not real repositories. They use the English locale, matching the instructions.

![Light workspace and diff](images/screenshots/en-workspace-light.png)

![The same workspace in dark theme](images/screenshots/en-workspace-dark.png)

| Area | Purpose |
| --- | --- |
| Project sidebar | Add local/remote copies and switch working copies. |
| Top toolbar | Workspace, Timeline, Properties, Update, Commit, Stash, Trace, Refresh, Open With, Settings, and language. |
| Status list | Filter local file states and select a diff. |
| Diff panel | Review changes and addition/deletion counts. |
| Status bar | Identify the current workspace and related status. |

In narrow windows, navigation can scroll horizontally and file/diff panels stack vertically. Selected files use background highlighting; keyboard-focused controls have a separate focus indicator.

## Manage workspaces

Switch between added paths in the project sidebar. Confirm the directory first, particularly when one repository has multiple working copies. Local edits do not synchronize between working copies; committed content becomes available through Update.

Open With provides file-manager, VS Code, and terminal actions when those programs are installed. File context menus can reveal files or copy relative/absolute paths.

### Refresh and cached status

Refresh checks the local working copy; it neither updates remote changes nor commits.

Reopening may display a saved file list before checking the actual disk state. A cached/unverified notice means the list may be stale. Commit, stash creation, and workspace revert/delete are temporarily unavailable. Wait or refresh. If validation fails, address the error rather than trusting the old list.

Working-copy subdirectories are supported; validation also checks their parent SVN administration metadata. The 0.6.3 native cache-format upgrade requires rebuilding old caches once and may cause an initial full scan.

Loading cost depends on file count, disk, antivirus, and filesystem state. Repository history length and local status checking are separate factors.

## Understand file status

| Status | Meaning | Next step |
| --- | --- | --- |
| Modified | Local edits to a versioned file | Review, then commit, stash, or revert. |
| Added | Scheduled addition, not yet committed | Confirm it belongs in the repository and commit. |
| Deleted | Scheduled deletion, not yet committed | Check the scope, then commit or revert. |
| Replaced | An original entry has been replaced | Review the complete operation. |
| Unversioned | Present locally but not versioned | Add before committing, or keep local. |
| Conflicted | Automatic reconciliation failed | Double-click the conflict or use Resolve Conflicts to open its comparison. |
| Missing | A versioned item is absent from disk | Restore it or schedule versioned deletion. |
| Obstructed | A filesystem item blocks SVN | Read the error and inspect path, item type, and working-copy state. |

Changes groups modified, added, deleted, and replaced entries. Unversioned is separate. The workspace is not an all-files browser; unchanged files may be absent.

### Revert versioned files

Select Revert on the file row, read the warning and full path, then confirm. This discards local changes, not committed history. Save a supported stash or independent backup first if needed.

### Delete unversioned files

Delete permanently removes the local target and directory contents without using the recycle bin. It is different from committing a versioned deletion. Check the path. Cancel or Close exits; clicking the overlay does not dismiss the confirmation.

## Commit changes

Commit sends selected local changes to the repository and creates a revision. Ordinary unselected edits remain local.

Write the message at the top; Recent Commit Messages can refill previous text. The tree lists files, states, and relative locations. Hover over short status marks for their meaning. The bottom action area stays fixed while the file list scrolls.

The header checkbox selects or clears the entire current scope, including items hidden by search or filters. Selected/Total shows the count, and a bottom notice identifies hidden selections. Scrolling and collapsing nodes do not deselect them.

With a file row focused, Up/Down moves, Home/End jumps, Left/Right collapses, expands, or returns to the parent, and Space toggles selection.

Commit rows offer Revert (with an impact preview and confirmation), Trace for file revision history, and Diff. Unsupported actions are hidden. Double-click a file row to open its diff.

### Choose the scope

1. Check the working-copy path and file tree.
2. Select files and directories deliberately. Use Include Descendants for a complete directory scope; expanding nodes or selecting Diff does not change selection.
3. Search/filter as needed, while checking the selected count.
4. Review diffs, then recheck selections and the message.
5. Commit. The page stays open with command output and refreshed file status.

Hidden selected files remain included. Use the actual selected count and scope rather than only the visible list.

### New files and directories

Add unversioned items first. Use Add to Version Control and Preview for directories, inspect their contents, then commit. Adding schedules the change; it does not upload it. Cancelling a commit may leave Added status.

### Directory limitations

Deleted/replaced directories require all related descendants. Copied directories do not support partial commits, and moved directories require the source, destination, and related changes. Follow the scope warning or use another SVN client for the complete operation.

### Commit messages

Explain what changed and why:

```text
Correct the default connection timeout

Use the team-agreed value to avoid timing out the first connection too early.
```

Adapt reused messages. After failure, retain the error and refresh to check the actual result rather than assuming complete success or no changes.

On macOS, closing the main window keeps the workspace state in the running application. Select the Dock icon to reopen it, or use Quit to exit.

## Get remote updates

An update can continue after you change pages. Completion refreshes the shared local revision and status. Leaving Update pauses automatic remote polling; returning resumes it.

The page shows local/remote revisions and tabs for incoming revisions and the latest update result. Select an incoming revision to review its files. File lists support status and path filters, directory grouping, and path copying.

1. Select Check and review remote commits and local changes.
2. Back up or stash supported unfinished work when needed.
3. Select Update and wait.
4. Review actual changed files, completion time, and conflicts in This update. Double-click a file to compare its before/after repository revisions; expand execution details for command output.
5. Check the workspace for conflicts and remaining local edits. The result remains until another update or workspace switch and does not represent uncommitted local work.

Incoming commits are selected from actual remote file and property changes using each node’s BASE revision. Commits already present locally are excluded even when the working-copy root has an older revision. A failed check leaves update availability unknown; retry before concluding that no updates are available. Remote checks reuse the saved security settings for the matching server.

The Update toolbar badge shares incoming-check results with this page. If a check fails, its last known count may remain visible with a failure hint; it does not prove that no updates exist. Use F5 or macOS Command-R to refresh local state without reloading the application.

The remote commit count refers to the currently listed records, not the entire history. Update may merge local edits or produce conflicts; it does not commit local work.

## Compare changes

Select a file for inline preview or use the diff page to choose a file inside the workspace.

| Mode | Comparison |
| --- | --- |
| Working copy vs base | Local content against the SVN working-copy base. |
| Between revisions | The same target at two explicitly supplied revisions. |
| Commit rN | The changes in a commit opened from its history details. |

Added lines have `+`; removed lines have `-`. Context helps locate the edit. Search is case-sensitive with previous/next navigation; Copy copies the full diff. Distinguish no differences from a load failure.

When reviewing several files from Commit, use Previous/Next and Return to Commit. Binary content may not provide a line-by-line text diff.

### Resolve conflicts

Conflicted files appear first in the workspace, including property-only conflicts. The Workspace toolbar icon shows a yellow count badge. Selecting a conflict displays a read-only comparison; double-click the file, select its Resolve Conflicts icon, or choose Open Comparison for the full editor.

- **Text:** Compare incoming, local, and available base content. Use Previous/Next Conflict, choose local or incoming blocks, or edit the result. Review the result before selecting Apply and Mark Resolved.
- **Properties:** Compare each conflicting property, choose or edit its final value, or remove it. File content and unrelated properties remain unchanged.
- **Trees:** Inspect both operations. For a file edited locally and deleted by the incoming change, keep the file or confirm deletion. For other cases, organize files with an appropriate SVN tool before marking the conflict resolved.

If content cannot be read safely, review the original conflict information and resolve it externally. If the conflict changes after it was loaded, reload and review again before applying. Check the resulting changes and commit separately.

### Adjust diff text size

Use the − / + buttons beside diff search to adjust text from 10 to 28 pixels. The size is shared by workspace previews and the comparison page, saved automatically, and retained after restarting.

## Browse commit history

Timeline shows 20 commits per page. Use Previous/Next, combine author/keyword/date conditions, then Query; Reset clears them.

Records show revision, author, date, and message. Hover over truncated fields for full text. Open a record for its full message and changed paths, then choose a file for the commit diff.

To export a revision, choose **Export this revision's changes** in the details and select a new destination folder. The export keeps repository-relative folders and reads file contents from that revision, not from local edits. Added and replaced nodes are exported in full; modified files and property-only directories keep the revision's state. Deleted paths, unchanged descendants, externals, and `.svn` metadata are skipped. Existing folders are not overwritten, the working copy is not modified, and an export inside the working copy is rejected.

If no records match, check filters or reset. Uncommitted edits appear in the workspace rather than the timeline.

## Browse remote repositories

The Repository page provides read-only browsing of a remote SVN repository and lets you export or check out individual directories.

### Open a repository

- Select **Repository** in the top toolbar, or **Browse remote repository** at the bottom of the project sidebar.
- Enter a repository URL (repository root or a subdirectory) and optionally a revision. Leave Revision empty for the latest revision; otherwise enter a non-negative integer.
- Select Open or press Enter. The last successfully opened URL is remembered and filled in next time, but nothing loads until you select Open or press Enter.
- Username/password authentication is supported for `http://`, `https://`, and `svn://` repositories. The page provides optional inline Username and Password fields next to the repository URL. Enter them only when the server requires authentication. After a successful open, the connection is added to the **Saved connections** selector on the Repository page. Select a saved connection to fill its URL; leave username and password blank to use its saved credentials without re-entering the password. Use **Forget connection** to remove it from the list; other manually entered credentials stay in memory for this run only. If the server requires authentication and none are filled in, the page shows an authentication-required message; if the entered credentials are rejected, it shows an authentication-failed message; messages appear directly on the page. TLS or certificate failures use the same prompts and remembered-server settings as other connection pages. See Settings and display.

### Browse contents

- The left directory tree lists directories only and loads subdirectories on demand when expanded. Its root is the repository root.
- The right table lists the current directory's entries with name, kind, size, last changed revision, author, and time. Select column headers to sort. Double-click a directory to enter it; double-clicking a file does nothing.
- Use the breadcrumbs, Parent, and Refresh to switch directories or reload. You cannot navigate above the repository root.
- Use Copy current URL next to the breadcrumbs or Copy URL in the context menu to copy the full URL.
- Right-clicking selects the entry without changing the current directory contents.

### Export or check out from the context menu

Right-click a directory in the tree or table:

| Menu item | Result |
| --- | --- |
| Export… | Download the directory as plain files without `.svn` metadata. |
| Checkout… | Create a working copy with `.svn` metadata that can be opened as a workspace. |
| Copy URL | Copy the full URL to the clipboard. |

Right-click a file to see Export… and Copy URL. Checkout is disabled for files in this phase because single-file sparse checkout is not supported; use Export for files.

Both dialogs show the read-only source URL and let you set a revision (defaults to the current viewed revision), a target directory, a depth, and whether to ignore externals:

- **Depth**: All (default), Immediates only, Files only, or This directory only.
- **Ignore externals**: skip `svn:externals` definitions; unchecked by default.
- **Target directory**: required. Select Browse… to choose a parent directory and fill in the URL's last segment as the target name. The last used parent directory may be prefilled.

Export:

- Downloads files and directories only and does not create `.svn`.
- The target must not exist yet; existing paths, including empty directories, are never overwritten.
- On success, select Open folder to open the destination in the file manager, or select Close.

Checkout:

- Creates a working copy with `.svn`. The target must not exist or must be an empty directory; a non-empty directory or existing file is rejected.
- On success, select Open workspace to load the working copy and enter the workspace, or continue browsing or close. Successful checkouts are registered as recent workspaces.
- If the working copy is locked, select Clean up and retry to clean up the target and retry with the same settings.
- Cancelling stops the SVN process and keeps partial results; inspect the target directory before retrying.

### Safety and limitations

- Existing targets are never overwritten; the target is validated in the interface and again before SVN runs.
- You cannot close the dialog or leave the page while a transfer is running.
- This phase does not support committing, deleting, renaming, or single-file checkout in the repository browser; it is read-only browsing plus directory export and checkout.
- The Checkout page still accepts a pasted repository URL for direct checkout and offers its simplified subdirectory picker. Use the Repository page to browse repository contents and right-click directories to export or check out.

## Stash unfinished changes

Stashes interrupt and resume a task. They are stored locally by working-copy path, not committed or shared with teammates.

### Create

1. Open Stash and select Create Stash.
2. Review text diffs and select files or hunks.
3. Select unversioned files/directories as whole files.
4. Enter a recognizable name.
5. Select Save and Remove from Working Copy.

Selected changes are removed after saving; unselected edits remain. Restored unversioned files stay unversioned. Conflicted versioned content, property-only changes, and non-text versioned changes are not supported by this flow; follow the actual preview.

### Restore and manage

| Action | Result |
| --- | --- |
| Apply | Restore to the original workspace, retaining the record. |
| Pop and Delete | Delete the record after successful application. |
| Delete | Delete only the record, leaving the working copy unchanged. |
| Copy/export patch | Export only the text-patch portion. |

Patch exports omit separately stored unversioned file content. A stash containing only unversioned files may have no exportable text patch. Back up those files separately when moving or preserving them.

If saving succeeds but removing local edits fails, the record is retained: refresh and inspect remaining changes. After application failure, inspect before retrying. Clearing application data may erase stashes; commit important work or keep independent backups.

## Trace file history

Choose or enter a file in Trace and load its revisions, authors, dates, and messages. Open a revision's diff to understand its changes. The current interface provides file commit history, not line-by-line annotations. Use `svn blame` or another supporting client for each line's last revision/author. Use workspace diffs for uncommitted edits.

## Settings and display

| Setting | Meaning |
| --- | --- |
| Language | Simplified/Traditional Chinese, English, Japanese, Korean. The toolbar also offers a language shortcut at window widths of 1024 pixels and above. |
| Theme | Light, Dark, or System. |
| SVN executable | Empty for bundled SVN with system fallback, or a custom executable path. |
| Remembered servers | Inspect/remove saved TLS or certificate exceptions. |
| SVN accounts | Add, edit, or remove credentials. Successfully browsed/checked-out connections are also listed in the Repository page's Saved connections selector; adding and editing use an inline form on the page. |
| Default encoding | UTF-8, GBK, or GB2312 for decoding; does not rewrite file encodings. |
| File filtering | Global rules, one per line, disabled by default; initial rule is `.gitignore`. |

Filtering reads Settings rules, not `.gitignore` content. The initial rule hides that file itself. Enabled matches are omitted from changes and commit candidates; disable to reveal them. Rules are local across workspaces and do not alter SVN ignore properties, versioning, or updates.

- A name without `/` matches at any depth, for example `.gitignore`, `*.log`, or `temp?.txt`.
- Paths containing `/` match from the workspace root; the leading slash is optional. `/_tmp1010/log*` equals `_tmp1010/log*`, but does not match `other/_tmp1010/log`.
- `*` stays within a directory, `?` matches one non-separator, and `**` spans directories. `/_tmp1010/**/log` includes zero or more intermediate directories.
- A matched directory includes descendants. `/_tmp1010/log/*` filters direct children and their descendants but retains `log`; `/_tmp1010/log` filters the directory too. Complete path segments prevent `log` from matching `logger`.
- Any matching rule filters the item. `!` negation is unsupported; `!`, `#`, and brackets are literal characters. Blank lines and surrounding whitespace are ignored. `..` cannot escape the workspace.

Add and Commit recheck rules. A recursive add containing filtered items is blocked before adding and identifies the path. Directory deletion, replacement, copy, or move is blocked when its required scope cannot be safely split. Other SVN clients do not read these rules.

Username/password authentication is supported for `http://`, `https://`, and `svn://` repositories. `svn+ssh://` relies on the system SSH agent, keys, and `~/.ssh/config` and does not use SVN password credentials; `file://` needs no authentication. The Checkout and Repository pages provide optional inline Username and Password fields next to the repository URL, and **Settings → SVN accounts** lets you add, edit, or remove credentials with an inline form on the page. Enter credentials only when the repository requires authentication. If the server requires authentication and none are filled in, the page displays an authentication-required message; if the entered credentials are rejected, it displays an authentication-failed message. When the repository URL contains a username, that account is used.

Credentials are isolated by protocol, host, port, and explicit account. Manually added accounts stay only in memory for the current run; a connection that successfully browses a repository or completes checkout is saved in the app's private configuration file (`svn-remembered-connections.json`, user-only permissions on Unix) and appears in the Repository page's Saved connections list on startup, so you can select it and reuse the saved credentials without re-entering them. Passwords are never written to settings, localStorage, or SVN's credential cache; use Forget connection in the list or remove the account in Settings to delete a saved connection. Do not include a password in a repository URL. Existing server-specific TLS and certificate exceptions still apply. Cancelling stops the operation and preserves the original error. Rejected credentials are not retried automatically; correct them in the inline fields or Settings and try again manually. Mutating operations (Checkout, Commit, Switch, Merge, Relocate, Export URL, Update, and similar) still perform a read-only connection preflight first; a failed mutation is never repeated automatically. Background pending-update checks do not prompt for credentials or block waiting for input.

There is no need to preconfigure server compatibility. A TLS handshake failure can prompt for legacy TLS compatibility for the displayed host and port. Certificate validation failure prompts separately for trusting an invalid certificate. Confirmation retries the connection; cancelling retains the error. Authentication failure does not trigger either prompt.

Legacy TLS and expired, self-signed, or mismatched certificate exceptions reduce connection security. Confirm only for trusted servers. Decisions are saved per host/port and restored after restart; remove them from Remembered Servers to revalidate. Previous manual settings migrate automatically.

TLS compatibility uses [OpenSSL process configuration](https://docs.openssl.org/3.5/man5/config/) and requires an OpenSSL-based SVN. Trusting a certificate alone does not lower the TLS security level. Configuration is passed only to matching SVN processes, does not rewrite system configuration, and does not replace authentication. Mutating operations such as Checkout, Commit, Switch, Merge, Relocate, Export URL, and Update perform a read-only connection check first; mutation commands are not automatically repeated after TLS prompts. Replace an older compatibility launcher with the normal `svn` path if needed.

Reduced-motion system preferences reduce animation while preserving loading text. Workspace controls support Tab, arrow keys, Home/End, and Enter on the focused action. This guide does not promise additional global shortcuts.

## Troubleshooting

| Problem | Action |
| --- | --- |
| SVN not found | Clear the custom path to retry automatic detection, or browse to the SVN executable. |
| Not a working copy | Choose the `.svn` working-copy root or check out first. |
| Commit/Stash/Revert unavailable | Check cached validation, in-progress operations, and applicable selection. |
| New file absent from Changes | Look in Unversioned and add it before committing. |
| Missing list entries | Check status filters and file filtering, then refresh; unchanged files may be omitted. |
| Update conflict | Review content, resolve conflicts, mark resolved, and refresh. |
| Working copy locked | If no SVN command is active, use Cleanup; follow persistent SVN errors. |
| Connection timeout | The operation stops after 120 seconds without a server response. Check network, VPN/proxy, firewall, and server availability; wrong credentials normally return an authentication error immediately rather than a timeout. |
| Authentication/certificate/network error | Check URL, credentials in the page fields or Settings, access, network, and team certificates; retain the original error. |
| Stash not visible | Return to the creation path; records do not automatically follow moved workspaces. |
| Garbled text | Check file/default encoding; do not revert to fix display decoding. |
| Recover after delete/revert | Uncommitted work may not be recoverable through SVN; check backups/editor history. |

Reports should include version, OS, steps, expected/actual results, and the full error, with screenshots if useful. Remove credentials and sensitive URLs/content before sharing. Report through [Issues](https://github.com/tomkrus007/fkSVN/issues).

## Feature boundaries

Properties supports versioned rename/move, scheduled deletion, and recursive revert. Move targets are complete workspace-relative paths whose parents are already versioned. Review and commit renames/moves separately. Revert Local Changes discards descendant content, properties, and scheduled changes; uncommitted work may be permanently lost.

Resolve Conflicts opens the dedicated comparison from the workspace or Properties. Text and property conflicts are reviewed separately; supported file edit/delete tree conflicts offer keep/delete choices. Other tree conflicts and unreadable conflict values require manual handling. Applying a resolution does not commit it.

Relocate Repository URL handles a full address change for the same repository. SVN validates repository identity. It neither switches branches nor relocates external working copies automatically. Switch and general-purpose Merge require another client or CLI.

SVN base content, local edits, and repository history are different layers: Refresh checks local state, Update retrieves remote content, Commit sends local changes, Revert discards local edits, and Stash saves work locally. Confirm the intended layer before acting.

For an abbreviated walkthrough, see [Quick start](../QUICKSTART.md).
