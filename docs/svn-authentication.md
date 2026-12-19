# Authenticated SVN Server Support Design

English | [简体中文](svn-authentication.zh-CN.md)

Status: implemented  
Target: fkSVN releases after 1.10.0

## 1. Investigation: Current State and Gap

### 1.1 What is already implemented

Since v1.3.1, fkSVN has partial reactive authentication support for HTTP(S) repositories:

- `src/api/connection.ts` recognizes `E170001` and `E215004`, extracts an `http://` or `https://` URL from the SVN error text, shows a username/password dialog, calls `configure_svn_credentials`, and retries the failed command once.
- `src-tauri/src/svn/executor.rs` keeps credentials in a process-wide memory store scoped by `Url::origin()`, and injects `--username`, `--password-from-stdin`, and `--no-auth-cache` for matching commands.
- The user guide states that HTTP(S) authentication failures open a credential dialog and that credentials remain in memory for the current session.

This is a reactive workaround, not a discoverable general authentication feature. The limitations below describe the pre-design state in v1.3.1; the implemented behavior is specified in sections 2–8.

### 1.2 Confirmed limitations

1. **`svn://` authentication does not work at all.** The frontend `parseAuthFailure` accepts only `http:` and `https:`. The backend `configure_credentials` also rejects every scheme except `http` and `https`. An authenticated `svnserve` repository therefore never opens a dialog and cannot be accessed from the application.

   Reproduction with SVN 1.15.0 and `svnserve` (`anon-access = none`, password database):

   ```text
   $ svn --non-interactive info svn://127.0.0.1:39691/repo
   svn: E170013: Unable to connect to a repository at URL 'svn://127.0.0.1:39691/repo'
   svn: E170001: Can't get username or password
   ```

   The same command succeeds when credentials are supplied through `--username` and `--password-from-stdin`, so the SVN CLI mechanism is available; only fkSVN's filtering and storage reject it. In addition, using `Url::origin()` as the credential key would produce an opaque `"null"` origin for non-special schemes such as `svn://`; a scheme-aware server key is required.

2. **There is no visible place to enter or manage credentials.** Settings only contains the TLS/certificate exception list (“Remembered servers”). There is no credential form on the Checkout or Repository pages, no credential list, and no explicit “add account” action. The dialog appears only after a command fails with a specific error shape, so users reasonably conclude that authentication is unsupported.

3. **Error classification depends on fragile text matching.** `parseAuthFailure` requires an error code plus an English `URL`/`for` phrase followed by a quoted HTTP(S) URL. Authentication realms (`<https://host> realm`), localized Windows messages, escaped colons, errors without a quoted URL, or future SVN messages silently skip the dialog and only show a raw error. `E170013` alone is a connection-context error, not proof of an authentication failure.

4. **Credential lifecycle is invisible.** Credentials are memory-only and cannot be listed, corrected, or forgotten from the UI. A user who mistypes a password or wants to pre-enter credentials for an offline network has no way to manage the session state.

5. **Only HTTP(S) and password-based server authentication are covered.** `svn+ssh://` requires SSH agent/key configuration rather than an SVN password prompt; `file://` needs no authentication. HTTP proxy authentication, TLS client certificates, NTLM/Kerberos integrated authentication, and token/OAuth flows are not covered by a username/password form. The application should make these boundaries explicit rather than silently failing.

### 1.3 Conclusion

The user report is substantially true for common deployments: fkSVN has no visible credential entry point, and authenticated `svn://` servers cannot be used at all. HTTP(S) has a partial hidden prompt introduced in v1.3.1, but it is not discoverable, not manageable, and not robust. This design completes general username/password authentication for `http://`, `https://`, and `svn://` servers and adds explicit credential entry points while preserving the existing security model.

## 2. Goals and Non-goals

### 2.1 Goals

1. Support username/password authentication for `http://`, `https://`, and `svn://` repositories across Checkout, Repository browsing/export, Timeline, updates, commit, diff/blame/preview, and other interactive remote commands.
2. Provide discoverable, non-modal credential entry points: optional inline username/password fields on the Checkout and Repository pages, an inline add/edit form in the Settings credential section, and page-level authentication-required/authentication-failed messages. Do not use an authentication failure dialog.
3. Manual credentials stay in memory, scoped strictly by canonical server key and explicit username, never persisted in settings or written to SVN's credential cache. A successfully browsed or checked-out remote connection is saved in the app's private config file (`svn-remembered-connections.json`, user-only permissions on Unix) as part of a persisted connection list; startup loads the list, and the Repository page shows a Saved connections selector so the user can choose a connection and reuse its saved credentials. Forgetting the connection in the list or removing the account in Settings deletes the stored record.
4. Make authentication failure classification robust across SVN versions, platforms, and both supported transport families.
5. Preserve safe retry semantics: inline credentials are configured before the request; authentication failures are shown on the page and never trigger an automatic retry, while mutating operations still perform a read-only connection preflight and never automatically repeat a mutation after a failed attempt.
6. Keep TLS/certificate exception handling independent from authentication and preserve combined retry budgets and server scoping.

### 2.2 Non-goals

- Persisting passwords in `localStorage`, settings files, logs, or project files. Successful remote connections are stored only in the backend's private app config file with user-only permissions (OS keychain integration is a separate future enhancement).
- Password authentication for `svn+ssh://`. It relies on the system SSH client, SSH agent, keys, and user SSH configuration. fkSVN will not pass SVN passwords to SSH.
- TLS client certificates, proxy credentials, OAuth/SAML device flows, NTLM/Kerberos SSO, or hardware tokens. Existing SVN/OS behavior remains available where configured externally; unsupported errors should surface clearly.
- Storing multiple realms/accounts with automatic per-realm selection inside one SVN process. One command receives at most one credential selected by server scope and URL username.
- Git credentials (handled separately by the Git backend).

## 3. Protocol and Credential Model

### 3.1 Supported protocols

| URL scheme | Username/password form | Behavior |
| --- | --- | --- |
| `http://` | Yes | Existing behavior, extended parser and visible management |
| `https://` | Yes | Same as HTTP; TLS validation still happens before authentication |
| `svn://` | Yes | New first-class support for `svnserve` password database and SASL username/password |
| `svn+ssh://` | No | Rely on SSH agent/key/config. On auth failure, show a specific SSH hint on the page instead of a password form |
| `file://` | No | No authentication; never show authentication-required errors |

### 3.2 Server scope normalization

Create a dedicated canonical server key for credentials; do not reuse the HTTPS-only `ssl_compat::normalize_server` and do not rely on `Url::origin()` for non-special schemes.

- Format: `scheme://host[:port]`, scheme lowercased, host lowercased (IPv6 in brackets), default port omitted, path/query/fragment/userinfo removed.
- Default ports: `http` 80, `https` 443, `svn` 3690.
- Keep `http` and `https` as distinct scopes, and keep `svn` distinct from both.
- Reject stored scopes containing a password. The frontend rejects or strips password-bearing repository URLs before any remote operation and tells the user to put the password in the inline credential fields instead.
- Parse percent-encoded URL usernames consistently on both sides (decode userinfo before comparing with the stored username). An empty URL username means “use the server's current/default credential”.
- All explicit remote URLs in one SVN command must have the same canonical server key before credentials are injected. Local-only commands never receive credentials.
- Match by exact host equality; never use suffix or prefix host matching.

### 3.3 Credential store

Store credentials in the Rust backend in process memory only, guarded by `RwLock`/`Mutex`:

```text
Credential {
  server: String       // canonical server key
  username: String
  password: String     // never returned to the frontend
  source: Session      // future extension point; session-only now
}
```

Selection rules:

1. If a target URL contains a username, select exactly `(server, decodedUsername)`. If no matching entry exists, do not inject credentials; the command fails and the page displays the authentication-required message.
2. If the URL has no username, use the most recently configured or successfully used credential for that server. Keep only the newest entry per `(server, username)`; replacing a password replaces that entry.
3. Multiple accounts for one server are allowed only where the URL names the account; the UI labels the current default account. Changing the default is done by adding/updating that account.
4. Removing a credential removes it from backend memory, UI, the saved connection list, and the persisted file; replacing a credential does not affect in-flight commands, which snapshot the store before spawning SVN.
5. Manually entered credentials are session-only. A successful remote repository browse/checkout adds a `(url, server, username)` record to the saved connection list (with the URL carrying the explicit username), marks the credential remembered, and persists both in the app's private config file. Startup loads the list and remembered credentials back into memory; the Repository page lists saved connections so the user explicitly chooses one, fills its URL, and reuses the saved credential without re-entering a password. `SavedConnectionInfo` contains `{ url, server, username }`; `CredentialInfo` also keeps a `remembered` flag.

## 4. Backend Design

### 4.1 Module responsibilities

Introduce `src-tauri/src/svn/credentials.rs` rather than growing `executor.rs`:

- `credentials.rs`: canonical server key parsing/normalization, in-memory store, selection/matching logic, metadata listing/removal, unit tests.
- `executor.rs`: continues to decide local-only versus remote commands, extract target URLs (explicit URL arguments or local `svn info --show-item url -- .`), and inject the selected credential into the child process arguments/stdin. It must support `svn://` in URL extraction and matching.
- `ssl_compat.rs`: stays HTTPS-only. Do not relax TLS server normalization to accept `svn://`. The authenticated request path continues to apply an existing HTTPS TLS compatibility configuration when the authenticated URL matches.
- `main.rs`: registers credential commands with validation and error conversion; no password values are ever logged.
- `operations.rs` and `parser.rs`: no credential knowledge; authentication remains a transport/execution concern.

### 4.2 Tauri commands

Replace the current single configure command with metadata-returning session commands:

```text
configure_svn_credentials(server, username, password) -> CredentialInfo { server, username, remembered }
list_svn_credentials() -> Vec<CredentialInfo>
remove_svn_credential(server, username) -> ()
remember_svn_connection(url) -> Option<SavedConnectionInfo { url, server, username }>
list_saved_svn_connections() -> Vec<SavedConnectionInfo>
remove_saved_svn_connection(url, username) -> ()
```

`remember_svn_connection(url)` finds the credential used by a successful repository URL, marks it remembered, upserts the connection record in the saved list, and writes the list atomically to the app config file. `list_saved_svn_connections` returns the selectable list, and `remove_saved_svn_connection` deletes an entry (and its credential when no other saved connection references that server/account). `initialize_remembered_credentials(config_dir)` loads that file at app startup from Tauri's setup hook and also supports older credential-only files by deriving a connection URL.

Contract:

- `server` must normalize to a supported password-authentication scheme (`http`, `https`, `svn`) with a host. `svn+ssh`, `file`, arbitrary schemes, passwords embedded in the server URL, and malformed URLs are rejected with a clear validation error.
- `username` is trimmed and must be non-empty; reject control characters (`\r`, `\n`, `\0`). `password` must be non-empty (the inline form requires it), must not contain `\r`/`\n`/`\0` because SVN reads one line from stdin, and is never returned by any command.
- `configure_svn_credentials` returns the normalized server key; using an unknown scheme must not silently save a credential that can never match.
- Existing frontend code/tests that expect `configure_svn_credentials` to return `()` can ignore the returned metadata; update tests to assert normalization.

### 4.3 Command execution and secret handling

When credentials are selected for a command:

```text
svn --non-interactive \
    --username <username> \
    --password-from-stdin \
    --no-auth-cache \
    <original operation and arguments>
```

Implementation requirements:

- Pass the password only through the child's stdin, followed by a newline. Never use `--password` (visible in the process list), environment variables, shell interpolation, or temporary files.
- Detect `--password-from-stdin` support from the selected SVN executable once (for example from `svn help`) and store the capability. If unsupported, fail with an actionable error; never fall back to a password argument. The bundled SVN and current supported CLI versions support it.
- Handle early child exit / `BrokenPipe` while writing stdin: stop writing, still collect stdout/stderr and return SVN's real diagnostic rather than an OS pipe error. Drop stdin after writing so SVN does not wait for more input.
- Keep stdout/stderr collection concurrent and bounded by the existing timeout rules; checkouts remain exempt from the short timeout. Cancellation/kill-on-drop behavior remains unchanged.
- Never include the password in `SvnError`, UI messages, logs, crash reports, or shell command construction. Avoid logging full URLs with userinfo; UI messages show the canonical server key.
- Reject credentials for local-only operations (`add`, local `status`, local `info`, `auth`, local working-copy `diff`, etc.) as today, and ensure `status -u`, `info -r`, `list`, `log`, `checkout`, `update`, `commit`, `diff` against a URL, `blame`, `export`, repository browsing, and other network commands all resolve their targets for `http(s)` and `svn`.
- For working copies without explicit URLs, resolve the working copy URL via local `svn info --show-item url -- .` before invoking the network command, as today. Extend this path to handle `svn://` working copies.
- When a command takes multiple explicit URLs (for example switch/merge/export URL operations), inject credentials only if every target URL shares the selected canonical server key.
- If a URL contains a username that differs from the stored account, inject nothing; do not probe another account's password against the URL's account.

### 4.4 Command timeout / capability edge cases

- `SVN_TIMEOUT` and checkout timeout behavior stay unchanged.
- SVN child environment locale behavior stays unchanged (`LC_ALL` UTF-8 on Unix) so error parsing sees consistent UTF-8 output.
- Keep `ConfiguredExecutable` checks and Windows `CREATE_NO_WINDOW` behavior.

## 5. Frontend Design

### 5.1 Error classification

Rework `parseAuthFailure` into a testable normalizer that accepts `unknown` error plus optional call context:

```text
AuthFailure {
  server: string          // canonical scheme://host[:port]
  protocol: 'http' | 'https' | 'svn'
  username: string        // decoded URL userinfo, or '' if absent
  realm?: string          // display-only; never used as a secret scope
  kind: 'missing' | 'rejected'
  targetHint?: string     // explicit URL or resolved workspace URL
}
```

Rules:

1. Split/scan SVN stderr into diagnostic lines and extract every `E<digits>` code. Classify as authentication only when the chain contains `E170001` or `E215004` (not `E170013` alone), or an explicit HTTP 401/403 auth diagnostic where SVN reports one. TLS/certificate errors keep priority when no auth code is present; pure TLS failures are not classified as authentication errors.
2. Support URL extraction from all of:
   - `Unable to connect to a repository at URL '...'` (including Windows-escaped `https\://` / `svn\://`);
   - `Authentication required for '<https://host:443> Realm'` or `for 'svn://host:3690'`;
   - any quoted token beginning with `http://`, `https://`, or `svn://`;
   - the call-site `targetHint` when the error has an auth code but no parseable URL.
3. Accept `http`, `https`, and `svn` only. Do not accept `svn+ssh://` or `file://` as password-authenticated targets; for `svn+ssh` authentication errors show an SSH guidance message on the page.
4. Normalize using the same canonical server rules as the backend (default ports, host case, userinfo removed) and decode the URL username for display/prefill. Never include a URL password.
5. If the failure is classified as auth but no server can be derived, do not attribute it to an unknown server or open any dialog; show the original error and direct the user to the inline credential fields or Settings.
6. `kind = missing` is displayed as `svnAuth.authRequired` when no credentials were submitted and the server requires authentication. `kind = rejected` is displayed as `svnAuth.rejected` when submitted credentials are rejected. The message is shown on the page; no dialog opens and the operation is not retried automatically.

### 5.2 Inline authentication handling and retry policy

Keep one shared helper in `src/api/connection.ts` and `src/api/svnAuth.ts`:

1. Call sites pass a target URL hint when they know one (checkout URL, repository URL, switch/merge URL, remote info URL). Workspace operations resolve the target through backend local URL metadata or the error URL.
2. Credentials entered in the inline fields on Checkout/Repository (or in Settings) are saved before the remote request: `saveInlineSvnCredentials` calls `configure_svn_credentials` first. Both fields empty means no credentials; a partial pair, control characters, an unsupported server, or `svn+ssh://` is rejected with an inline validation error, and the remote request is not sent.
3. On an authentication failure, do not open a dialog and do not retry the original command automatically. Map the failure to `svnAuth.authRequired` when no credentials were submitted or `svnAuth.rejected` when submitted credentials were rejected, and show that message on the page. The user corrects the fields (or Settings) and retries manually.
4. Keep the mutation safety rule:
   - Checkout, Commit, Switch, Merge, Relocate, Export URL, and Update with an operation call the read-only `checkConnection` preflight first; credentials stored in session memory are available before preflight, then the mutation runs exactly once.
   - A mutation is never automatically retried after it has been attempted and fails with an auth error (for example credentials expired between preflight and commit); the user sees the error and must take a manual action.
   - Read-only commands (log, list, info remote, browse, diff, blame, preview, export) also do not retry automatically after an authentication failure; the page shows the authentication-required or authentication-failed message and the user retries manually.
5. Background polling (`useIncomingUpdates`) remains silent. An auth failure pauses/retains the previous state without opening a dialog or waiting for credentials; the next manual refresh or interactive operation shows the page-level authentication message.
6. Authentication failures never consume or extend the TLS/certificate dialog queue. Only TLS and certificate failures use connection-layer dialogs (serialized with their existing queue and bounded combined retry budget); authentication failures never loop or retry automatically.
7. If backend validation rejects the configured credential, do not send the remote command and show the validation error inline.

### 5.3 Inline credential fields component

Create `src/components/SvnCredentialFields.vue` to render optional Username and Password inputs inline on the Checkout and Repository pages.

Fields and behavior:

- The component renders two inline inputs (username and password) beside or below the repository URL, with an optional/session-only label and hint (`svnAuth.inlineLabel`, `svnAuth.inlineHint`); no modal or overlay is involved.
- Username: `autocomplete="username"`. When the repository URL contains a username and the field is blank, that URL account is used. Password: always masked `type="password"`, `autocomplete="current-password"`, not prefilled from any stored value.
- Validation is performed by `saveInlineSvnCredentials` before the request: both fields empty means no credential; username or password missing alone shows `svnAuth.required`; newline/control characters show `svnAuth.invalidCharacters`; unsupported servers show `svnAuth.invalidServer`; `svn+ssh://` shows `svnAuth.sshHint`. Errors are shown inline on the page.
- Never display or echo a stored password. Clear password input state after a successful submit or cancellation where applicable.
- Accessibility: labels/aria-labels for all fields; add all new keys to `en-US`, `zh-CN`, `zh-TW`, `ja-JP`, and `ko-KR`.
- On authentication failure, the page shows `svnAuth.authRequired` (no credentials submitted) or `svnAuth.rejected` (submitted credentials rejected). There is no authentication failure dialog and no automatic reopen/retry.

### 5.4 Inline credential entry and management

1. **Settings → SVN section**: keep the “SVN accounts (this session only)” subgroup below the SVN runtime/path controls:
   - List entries (`server`, `username`) with Add, Edit, and Remove actions.
   - Empty state explains that credentials can also be entered on the Checkout/Repository pages when a connection needs them.
   - Add/Edit uses an inline form on the page (not a dialog) with a server URL field validated to `http`, `https`, or `svn` plus username and password; Edit keeps server/username fixed and requires a new password because existing passwords are never returned to the frontend. Cancel closes the inline form without saving.
   - Remove calls `remove_svn_credential`; the list is initialized via `list_svn_credentials` and kept in sync on configure/remove/restart.
   - Keep this visually distinct from the existing TLS/certificate “Remembered servers” list (rename the TLS label if needed to avoid confusion).
2. **Checkout page and Repository page**: place the inline `SvnCredentialFields` next to or below the repository URL field. The inputs are optional and only needed when the server requires authentication; they let users enter credentials before the first network request, including for offline/air-gapped setup. Validation for `svn+ssh://` or invalid URLs is shown inline with a hint.
3. **Page-level feedback instead of an authentication dialog**: when an interactive operation lacks credentials or credentials are rejected, the page shows the authentication-required or authentication-failed message inline. Cancelling an operation or a failed request preserves the original error so bug reports retain diagnostics. Only TLS/certificate failures use connection-layer dialogs.

### 5.5 Copy and i18n

- Update all five locale files together; do not leave partial keys.
- User-facing labels must mention that credentials are session-only, that `svn://` is supported, that `svn+ssh` uses system SSH configuration, and that credential entry is inline with page-level failure messages rather than a dialog.
- Update `docs/user-guide.md` and `docs/user-guide.zh-CN.md` authentication sections, including `svn://`, inline entry points, page-level authentication-required/failed messages, scoping, memory-only behavior, and mutation retry rules.

## 6. Security, Privacy, and Compatibility

- **Persistence boundary**: manually entered credentials exist only in Rust process memory and briefly in the inline credential component/form. A successful repository browse or checkout adds an entry to the persisted connection list and marks its credential remembered; the list is written atomically to `svn-remembered-connections.json` with user-only permissions on Unix, and startup reloads it into memory. The Repository page provides a Saved connections selector (and Forget connection action) so users explicitly choose a saved connection rather than having credentials applied implicitly by URL. Passwords are never written to `localStorage`, Tauri settings, SVN auth cache, logs, or error text. Removing the connection in the list or the account in Settings deletes the persisted entry. Existing user `~/.subversion/auth` files are neither read explicitly nor deleted; SVN may still use user-configured cached credentials when no remembered/session credential is injected, which is existing CLI behavior.
- **Scope isolation**: scheme, host, and effective port must match exactly. `http`, `https`, and `svn` never share entries. Userinfo must match when present. Do not send credentials to a URL whose explicit username differs.
- **Transport safety**: passwords travel over stdin and never process arguments/environment. `--no-auth-cache` prevents writing newly accepted credentials to SVN's cache. Authentication never disables TLS/certificate validation; HTTPS remains validated unless the user separately approves a remembered server exception.
- **URL hygiene**: reject or normalize away passwords embedded in repository URLs; errors and UI messages show canonical server keys without credentials. Redact sensitive information from logs and UI.
- **Memory hygiene**: clear password input state after submit/cancel; consider zeroizing credential buffers on replacement/removal in Rust if the dependency is acceptable. At minimum, do not clone or log secrets unnecessarily.
- **Mac/Windows/Linux compatibility**: the same stdin/argument mechanism is used; keep Windows no-window flags and UTF-8 locale handling. Test both `http(s)` and `svn://` scoping without assuming a POSIX shell.
- **Known limitations**: SVN CLI credentials apply to the child process, so a working-copy operation with externals spanning multiple servers is only auto-injected when explicit targets share one scope; verify externals behavior in integration tests and document it. `svn+ssh`, client certificates, proxy auth, and SSO are explicitly outside this form.

## 7. Testing and Acceptance

### 7.1 Rust unit and integration tests

- Server-key normalization: `http`/`https`/`svn`, default ports, explicit non-default ports, IPv6, uppercase host, trailing path/userinfo removal, percent-encoded username decode, rejection of `svn+ssh`/`file`/invalid/password-bearing scopes, no cross-scheme/cross-port collisions.
- Credential store: add/replace/remove/list metadata, no password in returned metadata, latest-account selection vs URL-specified username, multi-URL scope check, local-only skip.
- Executor argument construction: `--username`, `--password-from-stdin`, `--no-auth-cache` for `https` and `svn`; password never in argv/env/output; `BrokenPipe` handling; `svn://` working copy local URL resolution; TLS configuration still matches only HTTPS.
- Real integration test gated on local `svn`, `svnadmin`, and `svnserve`: create a temporary repository with `anon-access = none`, password database, and a non-default local port; verify unauthenticated `info` fails, `configure_credentials` with `svn://host:port` succeeds, and `info`/`list`/`checkout` via executor succeed; verify wrong password fails without hanging or leaking the password; test `http` URL parsing via fixtures.

### 7.2 Frontend tests

- Parser fixtures using actual SVN output for:
  - `svn://` `E170013 ... URL 'svn://...'` + `E170001: Can't get username or password`;
  - `http(s)` `E170013 ...` + `E215004`/`E170001`;
  - realm form `Authentication required for '<https://host:443> Realm'`;
  - Windows escaped `https\://` / `svn\://`;
  - localized messages still containing stable error codes; error without URL using target context; `E170013` alone must not be classified as an authentication failure; `svn+ssh` must show an SSH hint rather than password fields or auth errors.
- Inline authentication flow: `saveInlineSvnCredentials` configures credentials before the request, empty fields are optional, partial/invalid input shows validation errors and does not send the request, auth failures display `svnAuth.authRequired` or `svnAuth.rejected` on the page, no credential dialog exists or opens, rejected credentials do not loop, TLS + certificate combined budget is preserved, mutation preflight never repeats a mutation, background polling stays silent and non-blocking.
- Credential store UI/state: Settings inline add/edit/remove form calls configure/list/remove, Checkout/Repository inline fields and page-level auth error states, passwords absent from localStorage and settings, saved connections persisted/reloaded, Repository page Saved connections selector fills the URL and reuses credentials without re-entry, Forget connection removes the entry, all five locales present.
- Extend `scripts/check-authentication-ui.cjs` (or add a sibling script) using fictional IPC to verify the inline Checkout/Repository fields, page-level authentication-required/failed messages, and Settings inline add/edit/remove flow in production builds for all locales, including `svn://`, and to confirm no authentication dialog opens.

### 7.3 Commands and acceptance checklist

Run `npm run check` plus targeted Rust tests (`cargo test --manifest-path src-tauri/Cargo.toml svn::` / new credentials tests) and the browser authentication check if Playwright is available. Verify on macOS, Windows, and Linux in CI where packaging exists.

Acceptance criteria:

1. An authenticated `svn://` repository can be checked out and browsed after entering username/password in the inline fields, with credentials scoped to that server.
2. An authenticated HTTP(S) repository works through the same inline fields, and failure parsing works for real SVN 1.14/1.15 output, escaped URLs, and realm-style messages, showing authentication-required or authentication-failed messages on the page.
3. Settings has a visible “SVN accounts” section with an inline add/edit form; Checkout/Repository expose inline Username/Password fields; no authentication failure dialog or Account button exists; a successfully browsed/checked-out connection is persisted across app restarts and appears in the Repository page's Saved connections selector, where selecting it fills the URL and opens using saved credentials without re-entry, and Forget connection removes it.
4. Missing/wrong credentials show page-level messages, never loop, never leak the password into settings/logs/argv, and never cause an automatic mutation retry.
5. `svn+ssh` shows actionable SSH guidance rather than password fields or an endless auth error.
6. All locale keys and English/Chinese user documentation are updated; targeted tests and `npm run check` pass.

## 8. Implementation Plan

1. **Backend foundation**: add `svn/credentials.rs`, migrate/memory store and commands, extend server key/scoping and executor injection to `svn://`, add capability check and stdin robustness, add unit/integration tests.
2. **Frontend auth handling**: refactor `parseAuthFailure`, save inline credentials before requests, map failures to page-level authentication-required/rejected messages, add `svn://` support and context hints, remove the reactive credential dialog, preserve retry/mutation semantics, extend tests and browser check.
3. **Visibility and management UI**: add inline credential fields on Checkout/Repository, inline add/edit form in the Settings credential section, update all five locales.
4. **Validation and docs**: update user guide English/Chinese, run `npm run check` and SVN integration tests, verify real `svnserve` authentication end to end.
