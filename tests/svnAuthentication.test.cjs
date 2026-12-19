const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function compile(file, mocks, globals = {}) {
  const exports = {}
  const require = name => { assert.ok(name in mocks, name); return mocks[name] }
  const names = Object.keys(globals)
  const run = new Function('exports', 'require', 'URL', ...names, ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)
  run(exports, require, URL, ...names.map(name => globals[name]))
  return exports
}

function loadAuth(invoke = async () => undefined) {
  return compile('src/api/svnAuth.ts', { '@tauri-apps/api/core': { invoke } })
}

test('normalizes http, https and svn server scopes and omits default ports', () => {
  const auth = loadAuth()
  const cases = [
    ['https://Example.COM:443/repo/trunk?rev=1#frag', 'https://example.com'],
    ['HTTP://Example.COM:80/repo', 'http://example.com'],
    ['https://example.com:8443/repo', 'https://example.com:8443'],
    ['svn://Host.Example:3690/repo', 'svn://host.example'],
    ['svn://Host.Example:39691/repo', 'svn://host.example:39691'],
    ['https://user%40example@Host.Example/repo', 'https://host.example'],
    ['http://[2001:DB8::1]:80/repo', 'http://[2001:db8::1]'],
    ['https://[::1]:443/repo', 'https://[::1]'],
    ['svn://[2001:DB8::1]:3690/repo', 'svn://[2001:db8::1]'],
    ['svn://[::1]:3691/repo', 'svn://[::1]:3691'],
  ]
  for (const [input, expected] of cases) assert.equal(auth.normalizeCredentialServer(input), expected, input)
  assert.notEqual(auth.normalizeCredentialServer('http://host/repo'), auth.normalizeCredentialServer('https://host/repo'))
  assert.notEqual(auth.normalizeCredentialServer('https://host/repo'), auth.normalizeCredentialServer('svn://host/repo'))
})

test('normalize rejects unsupported protocols, invalid URLs and embedded passwords', () => {
  const auth = loadAuth()
  const invalid = [
    '',
    'not a url',
    'example.com/repo',
    '/local/path',
    'ftp://example.com/repo',
    'file:///tmp/repo',
    'svn+ssh://example.com/repo',
    'https:///repo',
    'svn://',
    'https://user:secret@example.com/repo',
    'svn://user:@example.com/repo',
    'https://user:secret@example.com:8443/repo',
    'http://example.com:99999/repo',
  ]
  for (const input of invalid) assert.throws(() => auth.normalizeCredentialServer(input), undefined, input)
})

test('repository credential target decodes usernames and rejects invalid or password URLs', () => {
  const auth = loadAuth()
  assert.deepEqual(auth.parseRepositoryCredentialTarget('https://us%65r@Example.COM:443/repo'), { server: 'https://example.com', username: 'user' })
  assert.deepEqual(auth.parseRepositoryCredentialTarget('svn://demo%40example.com@Host:3690/repo'), { server: 'svn://host', username: 'demo@example.com' })
  assert.deepEqual(auth.parseRepositoryCredentialTarget('https://Example.COM:8443/repo'), { server: 'https://example.com:8443', username: '' })
  assert.throws(() => auth.parseRepositoryCredentialTarget('https://user:secret@example.com/repo'))
  assert.throws(() => auth.parseRepositoryCredentialTarget('svn+ssh://user@example.com/repo'))
  assert.throws(() => auth.parseRepositoryCredentialTarget('file:///tmp/repo'))
  assert.throws(() => auth.parseRepositoryCredentialTarget('bad url'))
})

test('parses svn:// missing credentials from real E170013/E170001 output', () => {
  const auth = loadAuth()
  const error = "SVN command failed: svn: E170013: Unable to connect to a repository at URL 'svn://127.0.0.1:39691/repo'\nsvn: E170001: Can't get username or password"
  assert.deepEqual(auth.parseAuthFailure(error), {
    server: 'svn://127.0.0.1:39691',
    protocol: 'svn',
    username: '',
    kind: 'missing',
  })
})

test('parses http(s) credentials with decoded username and rejected kind', () => {
  const auth = loadAuth()
  const error = "svn: E170013: Unable to connect to a repository at URL 'https://us%65r@Legacy.Example:8443/repo'\nsvn: E215004: No more credentials or we tried too many times. Authentication failed"
  assert.deepEqual(auth.parseAuthFailure(error), {
    server: 'https://legacy.example:8443',
    protocol: 'https',
    username: 'user',
    kind: 'rejected',
  })
  const missing = "svn: E170013: Unable to connect to a repository at URL 'http://qi@legacy.example/repo'\nsvn: E170001: Authorization failed"
  assert.equal(auth.parseAuthFailure(missing).kind, 'rejected')
})

test('parses authentication realm forms and arbitrary quoted URLs', () => {
  const auth = loadAuth()
  assert.deepEqual(auth.parseAuthFailure("svn: E170001: Authentication required for '<https://host.example:443> CollabNet Repository'"), {
    server: 'https://host.example',
    protocol: 'https',
    username: '',
    realm: 'CollabNet Repository',
    kind: 'missing',
  })
  assert.deepEqual(auth.parseAuthFailure("svn: E170001: Authentication required for 'svn://svn.example.com:3690'"), {
    server: 'svn://svn.example.com',
    protocol: 'svn',
    username: '',
    kind: 'missing',
  })
  assert.deepEqual(auth.parseAuthFailure("svn: E170001: Authentication required for '<svn://svn.example.com:3690> Private repo'"), {
    server: 'svn://svn.example.com',
    protocol: 'svn',
    username: '',
    realm: 'Private repo',
    kind: 'missing',
  })
  // Localized diagnostics keep the stable code and may quote a URL in prose.
  assert.deepEqual(auth.parseAuthFailure('svn: E215004: 无法通过认证（服务器 https://user%40example.com@Host.Example:8443/repo）'), {
    server: 'https://host.example:8443',
    protocol: 'https',
    username: 'user@example.com',
    kind: 'rejected',
  })
})

test('handles Windows escaped colons and double-quoted URLs', () => {
  const auth = loadAuth()
  const https = "svn: E170013: Unable to connect to a repository at URL 'https\\://qi@legacy.example:8443/svn/repo'\nsvn: E215004: failed"
  assert.deepEqual(auth.parseAuthFailure(https), {
    server: 'https://legacy.example:8443',
    protocol: 'https',
    username: 'qi',
    kind: 'rejected',
  })
  const svn = 'svn: E170001: Unable to connect to a repository at URL "svn\\://demo@svn.example.com:3690/repo"'
  assert.deepEqual(auth.parseAuthFailure(svn), {
    server: 'svn://svn.example.com',
    protocol: 'svn',
    username: 'demo',
    kind: 'missing',
  })
})

test('falls back to targetHint only when the error has an auth code but no parseable URL', () => {
  const auth = loadAuth()
  const localized = 'svn: E170001: 认证失败，无法读取目标'
  assert.deepEqual(auth.parseAuthFailure(localized, 'svn://Hint.Example:3690/repo'), {
    server: 'svn://hint.example',
    protocol: 'svn',
    username: '',
    kind: 'missing',
  })
  assert.deepEqual(auth.parseAuthFailure(localized, 'https://user@hint.example/repo'), {
    server: 'https://hint.example',
    protocol: 'https',
    username: 'user',
    kind: 'missing',
  })
  assert.equal(auth.parseAuthFailure(localized), null)
  assert.equal(auth.parseAuthFailure(localized, 'svn+ssh://hint.example/repo'), null)
  assert.equal(auth.parseAuthFailure(localized, 'file:///tmp/repo'), null)
  assert.equal(auth.parseAuthFailure(localized, 'https://user:secret@hint.example/repo'), null)
})

test('does not classify svn+ssh, file, E170013-only or TLS-only failures as password auth failures', () => {
  const auth = loadAuth()
  assert.equal(auth.parseAuthFailure("svn: E170013: Unable to connect to a repository at URL 'svn://host/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E170013: Unable to connect to a repository at URL 'https://host/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E170001: Authentication failed for 'svn+ssh://user@host/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E170001: Authentication failed for 'file:///tmp/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E230001: Server SSL certificate verification failed: certificate issued for a different hostname for 'https://host/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E120171: An error occurred during SSL communication for 'https://host/repo'"), null)
  assert.equal(auth.parseAuthFailure("svn: E170013: Unable to connect to URL 'svn+ssh://user@host/repo'\nsvn: E170001: Can't get username or password", 'https://other.example/repo'), null)
})

test('supports explicit HTTP 401/403 auth diagnostics without an SVN code', () => {
  const auth = loadAuth()
  const failure = auth.parseAuthFailure("Unable to connect to a repository at URL 'https://host.example/repo'\nHTTP 401 Unauthorized")
  assert.equal(failure.protocol, 'https')
  assert.equal(failure.server, 'https://host.example')
  assert.equal(failure.kind, 'rejected')
  const forbidden = auth.parseAuthFailure('svn: E170013: 403 Forbidden')
  assert.equal(forbidden, null)
  const withHint = auth.parseAuthFailure('HTTP/1.1 403 Forbidden', 'https://host.example/repo')
  assert.equal(withHint.server, 'https://host.example')
})

test('ignores password-bearing URLs in error text instead of exposing credentials', () => {
  const auth = loadAuth()
  const error = "svn: E170001: Unable to connect to a repository at URL 'https://user:secret@host.example/repo'"
  assert.equal(auth.parseAuthFailure(error), null)
  assert.equal(auth.parseAuthFailure(error, 'https://host.example/repo'), null)
})

test('inline credentials configure only when fields are provided and honor URL usernames', async () => {
  const calls = []
  const auth = loadAuth(async (command, args) => {
    calls.push({ command, args })
    if (command === 'configure_svn_credentials') return { server: args.server, username: args.username }
    return undefined
  })
  assert.equal(await auth.saveInlineSvnCredentials('svn://host.example:3690/repo', '   ', ''), null)
  assert.equal(await auth.saveInlineSvnCredentials('svn://alice@host.example:3690/repo', '', ''), null)
  assert.equal(await auth.saveInlineSvnCredentials('https://host.example/repo', '', ''), null)
  await assert.rejects(auth.saveInlineSvnCredentials('https://user:secret@host.example/repo', '', ''), /password/i)
  assert.equal(calls.length, 0)
  assert.deepEqual(await auth.saveInlineSvnCredentials('svn://host.example:3690/repo', '  alice  ', 'secret'), { server: 'svn://host.example', username: 'alice' })
  assert.deepEqual(calls[0], { command: 'configure_svn_credentials', args: { server: 'svn://host.example', username: 'alice', password: 'secret' } })
  assert.deepEqual(await auth.saveInlineSvnCredentials('svn://alice@host.example:3690/repo', '', 'secret'), { server: 'svn://host.example', username: 'alice' })
  assert.equal(calls[1].args.server, 'svn://host.example')
  assert.equal(calls[1].args.username, 'alice')
  for (const [url, username, password, code] of [
    ['svn://host.example/repo', 'alice', '', 'incomplete'],
    ['svn://host.example/repo', '', 'secret', 'incomplete'],
    ['svn://host.example/repo', 'a\nb', 'secret', 'invalid'],
    ['svn://host.example/repo', 'alice', 'a\u0000b', 'invalid'],
  ]) {
    await assert.rejects(auth.saveInlineSvnCredentials(url, username, password), error => error && error.code === code, code)
  }
  assert.equal(auth.inlineCredentialErrorKey('svn://host.example/repo', new auth.InlineCredentialError('incomplete')), 'svnAuth.required')
  assert.equal(auth.inlineCredentialErrorKey('svn://host.example/repo', new auth.InlineCredentialError('invalid')), 'svnAuth.invalidCharacters')
  assert.equal(auth.inlineCredentialErrorKey('svn+ssh://host.example/repo', new Error('Unsupported server protocol')), 'svnAuth.sshHint')
  assert.equal(auth.inlineCredentialErrorKey('ftp://host.example/repo', new Error('Unsupported server protocol')), 'svnAuth.invalidServer')
  assert.equal(auth.inlineCredentialErrorKey('https://user:secret@host.example/repo', new Error('password')), 'svnAuth.invalidServer')
})

test('auth failure message keys distinguish missing and rejected credentials', () => {
  const auth = loadAuth()
  const missing = "svn: E170013: Unable to connect to a repository at URL 'svn://host.example/repo'\nsvn: E170001: Can't get username or password"
  assert.equal(auth.authFailureMessageKey(missing, 'svn://host.example/repo', false), 'svnAuth.authRequired')
  assert.equal(auth.authFailureMessageKey(missing, 'svn://host.example/repo', true), 'svnAuth.rejected')
  assert.equal(auth.authFailureMessageKey('svn: E170013: Unable to connect to a repository at URL \'svn://host.example/repo\'', 'svn://host.example/repo', false), null)
  assert.equal(auth.authFailureMessageKey('network failure', undefined, false), null)
  assert.equal(auth.authFailureMessageKey('svn: E170001: Authentication failed', 'svn+ssh://host.example/repo', false), 'svnAuth.sshHint')
})

test('credential command wrappers call the Tauri commands and fall back for legacy responses', async () => {
  const calls = []
  let configureResult = { server: 'svn://normalized.example', username: 'demo' }
  let listResult = [{ server: 'svn://example.com', username: 'demo', remembered: true }]
  const auth = loadAuth(async (command, args) => {
    calls.push({ command, args })
    if (command === 'configure_svn_credentials') return configureResult
    if (command === 'list_svn_credentials') return listResult
    if (command === 'list_saved_svn_connections') return [{ url: 'svn://alice@example.com/repo', server: 'svn://example.com', username: 'alice' }]
    if (command === 'remember_svn_connection') return { url: 'svn://alice@example.com/repo', server: 'svn://example.com', username: 'alice' }
    return undefined
  })
  assert.deepEqual(await auth.configureSvnCredential('svn://raw.example/repo', 'demo', 'secret'), configureResult)
  assert.deepEqual(calls[0], {
    command: 'configure_svn_credentials',
    args: { server: 'svn://raw.example/repo', username: 'demo', password: 'secret' },
  })
  configureResult = { server: 'svn://normalized.example', username: 'demo', remembered: true }
  assert.deepEqual(await auth.configureSvnCredential('svn://raw.example/repo', 'demo', 'secret'), configureResult)
  configureResult = undefined
  assert.deepEqual(await auth.configureSvnCredential('https://example.com', 'user', 'secret'), { server: 'https://example.com', username: 'user' })
  assert.deepEqual(await auth.listSvnCredentials(), [{ server: 'svn://example.com', username: 'demo', remembered: true }])
  assert.deepEqual(calls[calls.length - 1], { command: 'list_svn_credentials', args: undefined })
  assert.deepEqual(await auth.rememberSvnConnection('svn://example.com/repo'), { url: 'svn://alice@example.com/repo', server: 'svn://example.com', username: 'alice' })
  assert.deepEqual(calls[calls.length - 1], { command: 'remember_svn_connection', args: { url: 'svn://example.com/repo' } })
  assert.deepEqual(await auth.listSavedSvnConnections(), [{ url: 'svn://alice@example.com/repo', server: 'svn://example.com', username: 'alice' }])
  assert.deepEqual(calls[calls.length - 1], { command: 'list_saved_svn_connections', args: undefined })
  await auth.removeSavedSvnConnection('svn://alice@example.com/repo', 'alice')
  assert.deepEqual(calls[calls.length - 1], { command: 'remove_saved_svn_connection', args: { url: 'svn://alice@example.com/repo', username: 'alice' } })
  listResult = undefined
  assert.deepEqual(await auth.listSvnCredentials(), [])
  await auth.removeSvnCredential('svn://example.com', 'demo')
  assert.deepEqual(calls[calls.length - 1], { command: 'remove_svn_credential', args: { server: 'svn://example.com', username: 'demo' } })
  assert.ok(calls.length > 8)
})
