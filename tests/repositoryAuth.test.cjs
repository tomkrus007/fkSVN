const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')
const vue = require('vue')

const svnAuthSource = fs.readFileSync('src/api/svnAuth.ts', 'utf8')

function loadSvnAuth(configure, handlers = {}) {
  const mocks = {
    '@tauri-apps/api/core': {
      invoke: async (command, args) => {
        if (command === 'configure_svn_credentials') return configure(args)
        if (command === 'list_svn_credentials') return handlers.list ? handlers.list(args) : []
        if (command === 'list_saved_svn_connections') return handlers.listSaved ? handlers.listSaved(args) : []
        if (command === 'remember_svn_connection') return handlers.remember ? handlers.remember(args) : null
        if (command === 'remove_saved_svn_connection') return handlers.removeSaved ? handlers.removeSaved(args) : null
        if (command === 'remove_svn_credential') return handlers.remove ? handlers.remove(args) : null
        throw new Error(`unexpected command: ${command}`)
      },
    },
  }
  const context = { exports: {}, URL, require: name => { assert.ok(name in mocks, name); return mocks[name] } }
  vm.runInNewContext(ts.transpileModule(svnAuthSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  return context.exports
}

function apiHarness() {
  const calls = []
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  const native = async (command, args) => { calls.push({ command, args: copy(args) }); return null }
  const prompt = async (command, args, context) => { calls.push({ command, args: copy(args), context: copy(context) }); return null }
  const mocks = { '@tauri-apps/api/core': { invoke: native }, './connection': { invokeWithConnectionPrompt: prompt } }
  const context = { exports: {}, localStorage: { getItem: () => '' }, require: name => mocks[name] }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/api/svn.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  return { api: context.exports, calls }
}

test('remote browsing and log commands pass their URL as auth context', async () => {
  const { api, calls } = apiHarness()
  await api.svnBrowseEntries('svn://example.test/repo', 7)
  await api.svnRepositoryInfo('https://example.test/svn/repo')
  await api.svnLog('/local/workcopy', 50, undefined, undefined, undefined, undefined, undefined, undefined, 'svn://example.test/repo')
  await api.svnLog('https://example.test/svn/repo', 20)
  await api.svnLog('/local/workcopy', 20)
  await api.svnIncomingLogs('https://example.test/svn/repo')
  await api.svnIncomingState('svn://example.test/repo')
  await api.svnRemoteInfo('svn://example.test/repo')
  assert.deepEqual(calls[0].args, { url: 'svn://example.test/repo', revision: 7 })
  assert.deepEqual(calls[0].context, { targetUrl: 'svn://example.test/repo' })
  assert.deepEqual(calls[1].context, { targetUrl: 'https://example.test/svn/repo' })
  assert.equal(calls[2].command, 'svn_log')
  assert.deepEqual(calls[2].context, { targetUrl: 'svn://example.test/repo' })
  assert.deepEqual(calls[3].context, { targetUrl: 'https://example.test/svn/repo' })
  assert.equal(calls[4].context, undefined)
  assert.deepEqual(calls.slice(5).map(call => call.context), [
    { targetUrl: 'https://example.test/svn/repo' },
    { targetUrl: 'svn://example.test/repo' },
    { targetUrl: 'svn://example.test/repo' },
  ])
})

test('working copy paths without a URL do not guess an auth target', async () => {
  const { api, calls } = apiHarness()
  await api.svnDiff('/local/workcopy', 'src/app.ts', 1, 2)
  await api.svnFilePreview('/local/workcopy', 'src/app.ts')
  await api.svnBlame('/local/workcopy', 'src/app.ts')
  await api.svnExportRevision('/local/workcopy', 1, '/tmp/out')
  await api.svnRestoreFileRevision('/local/workcopy', 'src/app.ts', 1)
  await api.svnCompareContents('/local/workcopy', 'src/app.ts', 1, 2)
  assert.equal(calls.length, 6)
  assert.ok(calls.every(call => call.context === undefined))
})

test('checkout connection preflight passes the checkout URL as auth context', async () => {
  const { api, calls } = apiHarness()
  await api.svnCheckout('svn://example.test/repo', '/tmp/wc', undefined, undefined)
  assert.equal(calls[0].command, 'svn_connection_info')
  assert.equal(calls[0].args.target, 'svn://example.test/repo')
  assert.deepEqual(calls[0].context, { targetUrl: 'svn://example.test/repo' })
})

const AUTH_FAILURE = "svn: E170013: Unable to connect to a repository at URL 'svn://example.test/repo'\nsvn: E215004: Authentication failed"

function repositoryHarness(options = {}) {
  const messages = []
  const configureCalls = []
  const infoCalls = []
  const browseCalls = []
  const exportCalls = []
  const checkoutCalls = []
  const rememberCalls = []
  const removeSavedCalls = []
  const events = []
  const store = vue.reactive({ operationBusy: false, error: '', setOperationBusy(value) { this.operationBusy = value }, rememberWorkspace() {} })
  const svnAuth = loadSvnAuth(async args => {
    configureCalls.push({ ...args })
    events.push('configure')
    if (options.configure) return options.configure(args)
    return { server: args.server, username: args.username }
  }, {
    list: async () => options.remembered ?? [],
    listSaved: async () => options.savedConnections ?? [],
    removeSaved: async args => {
      removeSavedCalls.push({ ...args })
      if (options.removeSavedError) throw options.removeSavedError
      return null
    },
    remember: async args => {
      rememberCalls.push({ ...args })
      return options.rememberSvnConnection ? options.rememberSvnConnection(args) : null
    },
  })
  const mocks = {
    vue: Object.assign({}, vue, { onMounted() {}, onBeforeUnmount() {} }),
    'vue-router': { useRouter: () => ({ push: async () => {} }), onBeforeRouteLeave: () => {} },
    'vue-i18n': { useI18n: () => ({ t: key => key, locale: vue.ref('en-US') }) },
    'element-plus/es/components/message/index': { ElMessage: {
      warning: message => messages.push({ type: 'warning', message }),
      success: message => messages.push({ type: 'success', message }),
      error: message => messages.push({ type: 'error', message }),
    } },
    '@tauri-apps/plugin-dialog': { open: async () => null },
    '@/components/FileTypeIcon.vue': {},
    '@/components/SvnProgressPanel.vue': {},
    '@/components/SvnCredentialFields.vue': {},
    '@/api/svnAuth': svnAuth,
    '@/composables/useSvnOperation': {
      operationCancelled: error => String(error) === 'STONE_SVN_OPERATION_CANCELLED',
      useSvnOperation: () => ({ run: work => work({ operationId: 'op', onReady() {} }) }),
    },
    '@/composables/useSvnProgress': { useSvnProgress: () => ({ state: { phase: '' }, clear() {}, start: () => ({}), finish() {} }) },
    '@/composables/useWorkspace': { useWorkspace: () => ({ loadWorkspace: async () => true }) },
    '@/stores/workspace': { useWorkspaceStore: () => store },
    '@/api/svn': {
      openWorkspaceTarget: async () => {},
      svnBrowseEntries: (...args) => {
        browseCalls.push(args)
        events.push('browse')
        return options.svnBrowseEntries ? options.svnBrowseEntries(...args) : Promise.resolve([])
      },
      svnCheckout: (...args) => {
        checkoutCalls.push(args)
        events.push('checkout')
        return options.svnCheckout ? options.svnCheckout(...args) : Promise.resolve({ success: true, output: '' })
      },
      svnCleanup: async () => ({ success: true }),
      svnExportUrl: (...args) => {
        exportCalls.push(args)
        events.push('export')
        return options.svnExportUrl ? options.svnExportUrl(...args) : Promise.resolve({ success: true, output: '' })
      },
      svnRepositoryInfo: (...args) => {
        infoCalls.push(args)
        events.push('info')
        if (options.svnRepositoryInfo) return options.svnRepositoryInfo(...args)
        return Promise.resolve({ url: args[0], repository_root: args[0], revision: 0, node_kind: 'dir' })
      },
    },
    '@/utils/repositoryBrowser': {
      formatRepositorySize: () => '—',
      normalizeRepositoryUrl: value => {
        const trimmed = typeof value === 'string' ? value.trim() : ''
        if (!trimmed) throw new Error('empty')
        return trimmed
      },
      repositoryBreadcrumbs: () => [],
      repositoryDisplayName: () => 'repo',
      repositoryParentUrl: () => null,
      suggestLocalTarget: () => '',
    },
    '@/utils/clipboard': { writeClipboardText: async () => {} },
    '@/utils/revision': { parseRevision: value => Number(value), revisionText: value => `r${value}` },
  }
  const source = fs.readFileSync('src/views/RepositoryView.vue', 'utf8')
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
  const context = {
    exports: {},
    URL,
    localStorage: { getItem: () => '', setItem() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    window: { innerWidth: 1024, innerHeight: 768 },
    defineExpose: () => {},
    require: name => { assert.ok(name in mocks, name); return mocks[name] },
  }
  vm.runInNewContext(ts.transpileModule(
    script + '\nexports.actions = { urlInput, revisionInput, opening, loading, error, entriesError, credentials, credentialSubmitted, savedConnections, selectedConnectionKey, selectedSavedConnection, forgettingConnection, connectionKey, loadSavedConnections, onSavedConnectionChange, forgetSelectedConnection, transfer, location, currentUrl, currentRevision, rootUrl, entries, operationLocked, openFromInputs, refreshRepository, openRepository, loadCurrentDirectory, retryEntries, ensureTreeNode, loadTreeNode, ensureTreeForCurrent, startTransfer, runTransfer, cleanupAndRetry };',
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
  ).outputText, context)
  return {
    ...context.exports.actions,
    store,
    messages,
    configureCalls,
    infoCalls,
    browseCalls,
    exportCalls,
    checkoutCalls,
    rememberCalls,
    removeSavedCalls,
    events,
    source,
    template: source.match(/<template>([\s\S]*)<\/template>\s*<script/)[1],
  }
}

test('Repository page template shows always-visible inline credential fields and no dialog or account button', () => {
  const h = repositoryHarness()
  assert.doesNotMatch(h.template, /SvnCredentialDialog/)
  assert.doesNotMatch(h.template, /svnAuth\.account/)
  assert.doesNotMatch(h.template, /openCredentialDialog/)
  assert.doesNotMatch(h.template, /onCredentialSaved/)
  assert.match(h.template, /class="repository-credentials"/)
  assert.match(h.template, /<SvnCredentialFields/)
  assert.match(h.template, /v-model:username="credentials\.username"/)
  assert.match(h.template, /v-model:password="credentials\.password"/)
  assert.match(h.template, /\$t\('svnAuth\.inlineLabel'\)/)
  assert.match(h.template, /\$t\('svnAuth\.inlineHint'\)/)
  assert.match(h.template, /:disabled="opening"/)
  assert.match(h.template, /class="saved-connections"/)
  assert.match(h.template, /\$t\('repository\.savedConnections'\)/)
  assert.match(h.template, /onSavedConnectionChange/)
  assert.match(h.template, /forgetSelectedConnection/)
  assert.doesNotMatch(h.template, /rememberedHint/)
  assert.doesNotMatch(h.source, /SvnCredentialDialog|ElMessageBox/)
})

test('saved connections load into the list and selecting one fills the repository URL', async () => {
  const h = repositoryHarness({
    savedConnections: [
      { url: 'svn://alice@example.test/repo', server: 'svn://example.test', username: 'alice' },
      { url: 'https://bob@other.test/repo', server: 'https://other.test', username: 'bob' },
    ],
  })
  await h.loadSavedConnections()
  assert.equal(h.savedConnections.value.length, 2)
  const key = h.connectionKey(h.savedConnections.value[1])
  h.onSavedConnectionChange(key)
  assert.equal(h.urlInput.value, 'https://bob@other.test/repo')
  assert.equal(h.credentials.username, '')
  assert.equal(h.credentials.password, '')
  assert.equal(h.selectedSavedConnection.value.username, 'bob')
  h.credentials.username = 'typed'
  h.urlInput.value = 'https://changed.test/repo'
  await Promise.resolve()
  assert.equal(h.selectedConnectionKey.value, '')
})

test('successful repository open saves the connection into the selectable list', async () => {
  const h = repositoryHarness({
    rememberSvnConnection: () => ({
      url: 'svn://alice@example.test/repo',
      server: 'svn://example.test',
      username: 'alice',
    }),
  })
  h.urlInput.value = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  await h.openFromInputs()
  assert.deepEqual(h.rememberCalls, [{ url: 'svn://example.test/repo' }])
  assert.equal(h.savedConnections.value.length, 1)
  assert.equal(h.savedConnections.value[0].url, 'svn://alice@example.test/repo')
  assert.equal(h.savedConnections.value[0].username, 'alice')
  assert.equal(h.error.value, '')
})

test('failed repository open does not save a connection', async () => {
  const h = repositoryHarness({ svnRepositoryInfo: async () => { throw AUTH_FAILURE } })
  h.urlInput.value = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  h.credentials.password = 'wrong'
  await h.openFromInputs()
  assert.equal(h.error.value, 'svnAuth.rejected')
  assert.equal(h.rememberCalls.length, 0)
  assert.equal(h.savedConnections.value.length, 0)
})

test('forgetting a saved connection removes it from the backend and the list', async () => {
  const saved = { url: 'svn://alice@example.test/repo', server: 'svn://example.test', username: 'alice' }
  const h = repositoryHarness({ savedConnections: [saved] })
  await h.loadSavedConnections()
  h.selectedConnectionKey.value = h.connectionKey(saved)
  await h.forgetSelectedConnection()
  assert.deepEqual(h.removeSavedCalls, [{ url: saved.url, username: 'alice' }])
  assert.equal(h.savedConnections.value.length, 0)
  assert.equal(h.selectedConnectionKey.value, '')
  assert.deepEqual(h.messages, [{ type: 'success', message: 'repository.forgottenConnection' }])
})

test('a selected saved connection opens with saved backend credentials and no re-entry', async () => {
  const saved = { url: 'svn://alice@example.test/repo', server: 'svn://example.test', username: 'alice' }
  const h = repositoryHarness({
    savedConnections: [saved],
    rememberSvnConnection: () => saved,
  })
  await h.loadSavedConnections()
  h.onSavedConnectionChange(h.connectionKey(saved))
  await h.openFromInputs()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.credentialSubmitted.value, false)
  assert.equal(h.infoCalls.length, 1)
  assert.equal(h.error.value, '')
  assert.equal(h.rememberCalls.length, 1)
})

test('opening a repository configures inline credentials for the normalized server before loading', async () => {
  const h = repositoryHarness()
  h.urlInput.value = ' svn://Example.test:3691/repo/trunk '
  h.credentials.username = 'alice smith'
  h.credentials.password = 'secret'
  await h.openFromInputs()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test:3691', username: 'alice smith', password: 'secret' }])
  assert.deepEqual(h.infoCalls, [['svn://Example.test:3691/repo/trunk', undefined]])
  assert.deepEqual(h.events.slice(0, 2), ['configure', 'info'])
  assert.equal(h.credentialSubmitted.value, true)
  assert.equal(h.error.value, '')
})

test('opening a repository uses the username embedded in the URL when the username field is blank', async () => {
  const h = repositoryHarness()
  h.urlInput.value = 'svn://alice%20smith@Example.test:3691/repo'
  h.credentials.password = 'secret'
  await h.openFromInputs()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test:3691', username: 'alice smith', password: 'secret' }])
})

test('opening without credentials surfaces authRequired on the page instead of a dialog', async () => {
  const h = repositoryHarness({ svnRepositoryInfo: async () => { throw AUTH_FAILURE } })
  h.urlInput.value = 'svn://example.test/repo'
  await h.openFromInputs()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.credentialSubmitted.value, false)
  assert.equal(h.error.value, 'svnAuth.authRequired')
  assert.deepEqual(h.messages, [])
  assert.equal(h.opening.value, false)
})

test('opening with submitted credentials surfaces rejected on auth failure', async () => {
  const h = repositoryHarness({ svnRepositoryInfo: async () => { throw AUTH_FAILURE } })
  h.urlInput.value = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  h.credentials.password = 'wrong'
  await h.openFromInputs()
  assert.equal(h.configureCalls.length, 1)
  assert.equal(h.credentialSubmitted.value, true)
  assert.equal(h.error.value, 'svnAuth.rejected')
  assert.deepEqual(h.messages, [])
})

test('non-auth repository open errors keep the loadFailed format', async () => {
  const h = repositoryHarness({ svnRepositoryInfo: async () => { throw 'boom' } })
  h.urlInput.value = 'svn://example.test/repo'
  await h.openFromInputs()
  assert.equal(h.error.value, 'repository.loadFailed：boom')
})

test('repository inline credentials explain password URLs and incomplete fields', async () => {
  const cases = [
    { url: 'svn://alice:secret@example.test/repo', username: '', password: '', key: 'svnAuth.invalidServer' },
    { url: 'svn://example.test/repo', username: 'alice', password: '', key: 'svnAuth.required' },
    { url: 'svn://example.test/repo', username: '', password: 'secret', key: 'svnAuth.required' },
  ]
  for (const item of cases) {
    const h = repositoryHarness()
    h.urlInput.value = item.url
    h.credentials.username = item.username
    h.credentials.password = item.password
    await h.openFromInputs()
    assert.equal(h.error.value, item.key, item.url)
    assert.equal(h.infoCalls.length, 0, item.url)
    assert.equal(h.configureCalls.length, 0, item.url)
  }
})

test('repository open allows svn+ssh and file URLs without password credentials', async () => {
  for (const url of ['svn+ssh://alice@example.test/repo', 'file:///tmp/repo']) {
    const h = repositoryHarness()
    h.urlInput.value = url
    await h.openFromInputs()
    assert.equal(h.configureCalls.length, 0, url)
    assert.equal(h.infoCalls.length, 1, url)
    assert.equal(h.error.value, '', url)
  }
})

test('repository open validates revision before configuring credentials', async () => {
  const h = repositoryHarness()
  h.urlInput.value = 'svn://example.test/repo'
  h.revisionInput.value = 'not-a-revision'
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  await h.openFromInputs()
  assert.equal(h.error.value, 'repository.invalidRevision')
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.infoCalls.length, 0)
})

test('inline credential fields are disabled while opening and open is ignored while busy', async () => {
  const h = repositoryHarness()
  h.urlInput.value = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  h.opening.value = true
  await h.openFromInputs()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.infoCalls.length, 0)
  h.opening.value = false
  h.store.operationBusy = true
  assert.equal(h.operationLocked.value, true)
  await h.openFromInputs()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.infoCalls.length, 0)
})

test('refreshRepository configures inline credentials for the current URL before reopening', async () => {
  const h = repositoryHarness()
  h.urlInput.value = 'svn://example.test/repo'
  await h.openFromInputs()
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  h.events.length = 0
  await h.refreshRepository()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test', username: 'alice', password: 'secret' }])
  assert.deepEqual(h.events.slice(0, 2), ['configure', 'info'])
  assert.equal(h.infoCalls.length, 2)
})

test('refreshRepository reports inline credential validation errors without reopening', async () => {
  const h = repositoryHarness()
  h.urlInput.value = 'svn://example.test/repo'
  await h.openFromInputs()
  h.infoCalls.length = 0
  h.credentials.username = 'alice'
  h.credentials.password = ''
  await h.refreshRepository()
  assert.equal(h.error.value, 'svnAuth.required')
  assert.equal(h.infoCalls.length, 0)
})

test('directory and retry loads show authRequired/rejected for auth failures and keep other errors formatted', async () => {
  let failure = AUTH_FAILURE
  const h = repositoryHarness({ svnBrowseEntries: async () => { throw failure } })
  h.location.value = { url: 'svn://example.test/repo', repository_root: 'svn://example.test/repo', revision: 0, node_kind: 'dir' }
  h.rootUrl.value = 'svn://example.test/repo'
  await h.loadCurrentDirectory('svn://example.test/repo')
  assert.equal(h.entriesError.value, 'svnAuth.authRequired')
  h.credentialSubmitted.value = true
  await h.loadCurrentDirectory('svn://example.test/repo')
  assert.equal(h.entriesError.value, 'svnAuth.rejected')
  h.currentUrl.value = 'svn://example.test/repo'
  await h.retryEntries()
  assert.equal(h.entriesError.value, 'svnAuth.rejected')
  failure = 'browse failed'
  h.credentialSubmitted.value = false
  await h.loadCurrentDirectory('svn://example.test/repo')
  assert.equal(h.entriesError.value, 'repository.loadFailed：browse failed')
})

test('tree node loads show authRequired/rejected for auth failures and keep other errors formatted', async () => {
  let failure = AUTH_FAILURE
  const h = repositoryHarness({ svnBrowseEntries: async () => { throw failure } })
  const node = h.ensureTreeNode('svn://example.test/repo', 'repo', null, 0)
  await h.loadTreeNode(node, true)
  assert.equal(node.error, 'svnAuth.authRequired')
  assert.equal(node.loading, false)
  h.credentialSubmitted.value = true
  await h.loadTreeNode(node, true)
  assert.equal(node.error, 'svnAuth.rejected')
  failure = 'tree failed'
  h.credentialSubmitted.value = false
  await h.loadTreeNode(node, true)
  assert.equal(node.error, 'repository.loadFailed：tree failed')
})

test('startTransfer configures source credentials before export or checkout', async () => {
  const h = repositoryHarness()
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  h.transfer.source = { url: 'svn://example.test/repo/trunk', name: 'trunk', isDirectory: true }
  h.transfer.mode = 'export'
  h.transfer.form.target = '/tmp/out'
  await h.startTransfer()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test', username: 'alice', password: 'secret' }])
  assert.deepEqual(h.events.slice(0, 2), ['configure', 'export'])
  assert.equal(h.exportCalls[0][0], 'svn://example.test/repo/trunk')
  assert.equal(h.transfer.error, '')
  assert.equal(h.transfer.result.success, true)
})

test('startTransfer rejects incomplete inline credentials before running the transfer', async () => {
  const h = repositoryHarness()
  h.credentials.username = 'alice'
  h.transfer.source = { url: 'svn://example.test/repo/trunk', name: 'trunk', isDirectory: true }
  h.transfer.mode = 'export'
  h.transfer.form.target = '/tmp/out'
  await h.startTransfer()
  assert.equal(h.transfer.error, 'svnAuth.required')
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.exportCalls.length, 0)
})

test('startTransfer reports authRequired without credentials and rejected after submission', async () => {
  const h = repositoryHarness({ svnExportUrl: async () => { throw AUTH_FAILURE } })
  h.transfer.source = { url: 'svn://example.test/repo/trunk', name: 'trunk', isDirectory: true }
  h.transfer.mode = 'export'
  h.transfer.form.target = '/tmp/out'
  await h.startTransfer()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.transfer.result.success, false)
  assert.equal(h.transfer.result.output, 'common.error：svnAuth.authRequired')

  h.transfer.result = null
  h.credentials.username = 'alice'
  h.credentials.password = 'wrong'
  await h.startTransfer()
  assert.equal(h.configureCalls.length, 1)
  assert.equal(h.credentialSubmitted.value, true)
  assert.equal(h.transfer.result.success, false)
  assert.equal(h.transfer.result.output, 'common.error：svnAuth.rejected')
})

test('startTransfer keeps non-auth transfer errors and cancellation behavior unchanged', async () => {
  const h = repositoryHarness({ svnExportUrl: async () => { throw 'disk full' } })
  h.transfer.source = { url: 'svn://example.test/repo/trunk', name: 'trunk', isDirectory: true }
  h.transfer.mode = 'export'
  h.transfer.form.target = '/tmp/out'
  await h.startTransfer()
  assert.equal(h.transfer.result.output, 'common.error：disk full')

  const cancelled = repositoryHarness({ svnExportUrl: async () => { throw 'STONE_SVN_OPERATION_CANCELLED' } })
  cancelled.transfer.source = { url: 'svn://example.test/repo/trunk', name: 'trunk', isDirectory: true }
  cancelled.transfer.mode = 'export'
  cancelled.transfer.form.target = '/tmp/out'
  await cancelled.startTransfer()
  assert.equal(cancelled.transfer.result.cancelled, true)
  assert.equal(cancelled.transfer.result.output, 'operation.cancelled')
})
