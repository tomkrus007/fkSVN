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
function failure(code, url = 'https://qi@legacy.example:8443/svn/repo') {
  return `SVN command failed: svn: E170013: Unable to connect to a repository at URL '${url}'\nsvn: ${code}: failed`
}
function harness({ run = async () => 'ok', confirm = async () => {}, configureError, saved = {} } = {}) {
  const settings = { svnServerSecurity: saved }, calls = [], dialogs = [], configurations = []
  const storageWrites = []
  const localStorage = {
    getItem: () => null,
    setItem: (key, value) => { storageWrites.push([key, value]) },
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  }
  const invoke = async (command, args) => {
    if (command === 'configure_svn_server_security') {
      configurations.push(args)
      if (configureError) throw configureError
      return args.server
    }
    calls.push({ command, args })
    return run(command, args)
  }
  const svnAuth = compile('src/api/svnAuth.ts', { '@tauri-apps/api/core': { invoke } }, { localStorage })
  const mocks = {
    '@tauri-apps/api/core': { invoke },
    'element-plus/es/components/message-box/index': { ElMessageBox: { confirm: async (...args) => { dialogs.push(args); return confirm(...args) } } },
    vue: { h: (tag, props, children) => ({ tag, props: children === undefined ? {} : props, children: children === undefined ? props : children }) },
    '@/i18n': { default: { global: { t: key => key } } },
    '@/composables/useSettings': { useSettings: () => ({ settings, updateSettings: partial => Object.assign(settings, partial) }) },
    '@/api/svnAuth': svnAuth,
  }
  const connection = compile('src/api/connection.ts', mocks, { localStorage })
  const api = compile('src/api/svn.ts', { '@tauri-apps/api/core': { invoke }, './connection': connection })
  return { settings, calls, dialogs, configurations, storageWrites, ...connection, api }
}

test('TLS and certificate failures prompt separately, retry, and preserve choices for other servers', async () => {
  let attempt = 0
  const h = harness({ saved: { 'https://other.example': { legacyTls: false, trustInvalidCertificates: true } }, run: async () => {
    attempt++
    if (attempt === 1) throw failure('E120171')
    if (attempt === 2) throw failure('E230001')
    return 'connected'
  } })
  assert.equal(await h.invokeWithConnectionPrompt('svn_update', { path: '/wc' }), 'connected')
  assert.equal(h.dialogs.length, 2)
  assert.equal(h.calls.length, 3)
  assert.equal(h.settings.svnServerSecurity['https://legacy.example:8443'].legacyTls, true)
  assert.equal(h.settings.svnServerSecurity['https://legacy.example:8443'].trustInvalidCertificates, true)
  assert.ok(h.settings.svnServerSecurity['https://other.example'])
  assert.equal(h.configurations[0].trustInvalidCertificates, false)
  assert.equal(h.configurations[1].legacyTls, true)
  assert.ok(!JSON.stringify(h.dialogs).includes('qi@'))
})

test('a modern server with an invalid certificate is trusted without lowering TLS security', async () => {
  let attempt = 0
  const h = harness({ run: async () => { if (!attempt++) throw failure('E230001'); return 'ok' } })
  await h.invokeWithConnectionPrompt('svn_log', { path: '/wc' })
  assert.equal(h.configurations[0].legacyTls, false)
  assert.equal(h.configurations[0].trustInvalidCertificates, true)
})

test('cancel and close preserve the original error and do not change settings or retry', async () => {
  for (const action of ['cancel', 'close']) {
    const error = failure('E230001')
    const h = harness({ run: async () => { throw error }, confirm: async () => { throw action } })
    await assert.rejects(h.invokeWithConnectionPrompt('svn_log', { path: '/wc' }), value => value === error)
    assert.equal(h.calls.length, 1)
    assert.equal(h.configurations.length, 0)
    assert.equal(Object.keys(h.settings.svnServerSecurity).length, 0)
  }
})

test('unidentifiable errors never request TLS or certificate exceptions', async () => {
  for (const error of ['svn: E120171: no URL', failure('E230001', 'http://legacy.example/repo')]) {
    const h = harness({ run: async () => { throw error } })
    await assert.rejects(h.invokeWithConnectionPrompt('svn_log', {}))
    assert.equal(h.dialogs.length, 0)
    assert.equal(h.calls.length, 1)
  }
})

test('an exception that still fails does not loop or show repeated prompts', async () => {
  const h = harness({ run: async () => { throw failure('E120171') } })
  await assert.rejects(h.invokeWithConnectionPrompt('svn_log', {}))
  assert.equal(h.calls.length, 2)
  assert.equal(h.dialogs.length, 1)
})

test('parallel TLS failures for the same server share a single prompt and each retry their own request', async () => {
  let accept
  const confirmation = new Promise(resolve => { accept = resolve })
  const attempts = new Map()
  const h = harness({ confirm: () => confirmation, run: async (_command, args) => {
    if (!attempts.has(args.id)) { attempts.set(args.id, true); throw failure('E120171') }
    return args.id
  } })
  const a = h.invokeWithConnectionPrompt('svn_log', { id: 'a' })
  const b = h.invokeWithConnectionPrompt('svn_log', { id: 'b' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.dialogs.length, 1)
  accept()
  assert.deepEqual(await Promise.all([a, b]), ['a', 'b'])
  assert.equal(h.configurations.length, 1)
})

test('failed backend configuration is neither saved nor followed by a command retry', async () => {
  const h = harness({ run: async () => { throw failure('E230001') }, configureError: new Error('write failed') })
  await assert.rejects(h.invokeWithConnectionPrompt('svn_log', {}), /write failed/)
  assert.equal(h.calls.length, 1)
  assert.equal(Object.keys(h.settings.svnServerSecurity).length, 0)
})

test('authentication failures propagate to the page without a dialog, configuration call or automatic retry', async () => {
  for (const error of [
    failure('E170001', 'svn://demo@svn.example.com:3690/repo'),
    failure('E215004', 'https://qi@legacy.example:8443/svn/repo'),
    "svn: E170001: Authentication required for '<https://host.example:443> Private Repository'",
  ]) {
    const h = harness({ run: async () => { throw error } })
    await assert.rejects(h.invokeWithConnectionPrompt('svn_log', {}, 'svn://demo@svn.example.com:3690/repo'), value => value === error)
    assert.equal(h.calls.length, 1)
    assert.equal(h.dialogs.length, 0)
    assert.equal(h.configurations.length, 0)
    assert.equal(h.calls.some(call => call.command === 'configure_svn_credentials'), false)
  }
})

test('deferred authentication during a mutation preflight stops before the mutation and never retries it', async () => {
  const authError = failure('E170001', 'svn://demo@svn.example.com/repo')
  let probe = 0, commit = 0
  const h = harness({
    run: async command => {
      if (command === 'svn_connection_info') { probe++; throw authError }
      if (command === 'svn_commit') commit++
    },
  })
  await assert.rejects(h.api.svnCommit('/wc', 'message'), value => value === authError)
  assert.equal(probe, 1)
  assert.equal(commit, 0)
  assert.equal(h.dialogs.length, 0)
  assert.equal(h.configurations.length, 0)
})

test('a mutation auth failure after a successful preflight is never automatically repeated', async () => {
  let probe = 0, commit = 0
  const h = harness({
    run: async command => {
      if (command === 'svn_connection_info') { probe++; return {} }
      if (command === 'svn_commit') { commit++; throw failure('E215004') }
    },
  })
  await assert.rejects(h.api.svnCommit('/wc', 'message'), /E215004/)
  assert.equal(probe, 1)
  assert.equal(commit, 1)
  assert.equal(h.dialogs.length, 0)
  assert.equal(h.configurations.length, 0)
})

test('commit checks the connection before publishing and never automatically repeats a failed commit', async () => {
  let probe = 0, commit = 0
  const h = harness({ run: async command => {
    if (command === 'svn_connection_info') { if (!probe++) throw failure('E120171'); return {} }
    if (command === 'svn_commit') { commit++; throw failure('E120171') }
  } })
  await assert.rejects(h.api.svnCommit('/wc', 'message', ['file.txt']))
  assert.equal(probe, 2)
  assert.equal(commit, 1)
  assert.equal(h.dialogs.length, 1)
})

test('cancelled connection approval prevents checkout, commit, switch and merge mutations', async () => {
  const h = harness({ run: async () => { throw failure('E230001') }, confirm: async () => { throw 'cancel' } })
  for (const operation of [() => h.api.svnCheckout('https://legacy.example/repo', '/wc'), () => h.api.svnCommit('/wc', 'message', ['file']), () => h.api.svnSwitch('/wc', 'https://legacy.example/branch'), () => h.api.svnMerge('/wc', 'https://legacy.example/branch', 1, 2)]) {
    await assert.rejects(operation())
  }
  assert.ok(h.calls.every(call => call.command === 'svn_connection_info'))
})

test('old manual settings migrate into host-and-port grants without retaining manual controls', () => {
  const saved = { svnPath: '/opt/homebrew/bin/svn', svnLegacyTlsEnabled: true, svnLegacyTlsServer: 'https://legacy.example:8443', svnLegacyTlsTrustInvalidCertificates: true }
  const module = compile('src/composables/useSettings.ts', { vue: { reactive: value => value, watch: () => {} }, '@/i18n': { detectSystemLocale: () => 'zh-CN' } }, { localStorage: { getItem: () => JSON.stringify(saved) } })
  const { settings } = module.useSettings()
  assert.equal(settings.svnServerSecurity['https://legacy.example:8443'].legacyTls, true)
  assert.equal(settings.svnServerSecurity['https://legacy.example:8443'].trustInvalidCertificates, true)
  assert.equal(settings.svnPath, '/opt/homebrew/bin/svn')
  assert.equal('svnLegacyTlsEnabled' in settings, false)
})

test('inline credential values are never written to settings or localStorage', async () => {
  const configured = []
  const writes = []
  const localStorage = {
    getItem: () => null,
    setItem: (key, value) => writes.push([key, value]),
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  }
  const svnAuth = compile('src/api/svnAuth.ts', { '@tauri-apps/api/core': { invoke: async (command, args) => {
    if (command === 'configure_svn_credentials') {
      configured.push(args)
      return { server: args.server, username: args.username }
    }
    return null
  } } }, { localStorage })
  assert.deepEqual(
    await svnAuth.saveInlineSvnCredentials('svn://demo@svn.example.com:3690/repo', '', 'inline-secret'),
    { server: 'svn://svn.example.com', username: 'demo' },
  )
  assert.deepEqual(configured, [{ server: 'svn://svn.example.com', username: 'demo', password: 'inline-secret' }])
  assert.equal(writes.length, 0)
})

test('task cancellation during connection checking prevents checkout, update and commit mutations', async () => {
  for (const name of ['checkout', 'update', 'commit']) {
    let ready = false
    const operation = { operationId: `cancel-${name}`, onReady() { ready = true } }
    const h = harness({ run: async (command, args) => {
      assert.equal(command, 'svn_connection_info')
      assert.equal(args.operationId, operation.operationId)
      assert.equal(ready, true)
      throw 'STONE_SVN_OPERATION_CANCELLED'
    } })
    const action = name === 'checkout' ? () => h.api.svnCheckout('https://example.test/repo', '/wc', undefined, operation)
      : name === 'update' ? () => h.api.svnUpdate('/wc', undefined, operation)
      : () => h.api.svnCommit('/wc', 'message', ['a.txt'], undefined, operation)
    await assert.rejects(action(), error => error === 'STONE_SVN_OPERATION_CANCELLED')
    assert.equal(h.calls.length, 1)
    assert.equal(h.dialogs.length, 0)
  }
})

test('connection probes and the mutation share the task ID without retrying mutations', async () => {
  const h = harness()
  await h.api.svnUpdate('/wc', undefined, { operationId: 'update-task', onReady() {} })
  assert.deepEqual(h.calls.map(call => call.command), ['svn_connection_info', 'svn_update'])
  assert.equal(h.calls[0].args.operationId, 'update-task')
  assert.equal(h.calls[1].args.operationId, 'update-task')
})
