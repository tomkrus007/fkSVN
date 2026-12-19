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
        if (command === 'remember_svn_connection') return handlers.remember ? handlers.remember(args) : null
        if (command === 'remove_svn_credential') return handlers.remove ? handlers.remove(args) : null
        throw new Error(`unexpected command: ${command}`)
      },
    },
  }
  const context = { exports: {}, URL, require: name => { assert.ok(name in mocks, name); return mocks[name] } }
  vm.runInNewContext(
    ts.transpileModule(svnAuthSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    context,
  )
  return context.exports
}

function harness(checkout, cleanup = async () => ({ success: true }), options = {}) {
  const calls = [], routes = [], configureCalls = [], browseCalls = [], rememberCalls = [], events = []
  let guard
  const store = vue.reactive({ operationBusy: false, setOperationBusy(value) { this.operationBusy = value }, setCurrentPath(path) { this.currentPath = path } })
  const svnAuth = loadSvnAuth(async args => {
    configureCalls.push({ ...args })
    events.push('configure')
    if (options.configure) return options.configure(args)
    return { server: args.server, username: args.username }
  }, {
    remember: async args => {
      rememberCalls.push({ ...args })
      return options.remember ? options.remember(args) : null
    },
  })
  const mocks = {
    vue,
    'vue-router': { useRouter: () => ({ push: route => routes.push(route) }), onBeforeRouteLeave: fn => { guard = fn } },
    'vue-i18n': { useI18n: () => ({ t: key => key === 'common.error' ? '错误' : key }) },
    '@/composables/useWorkspace': { useWorkspace: () => ({ loadWorkspace: async path => { store.setCurrentPath(path); return true } }) },
    '@/stores/workspace': { useWorkspaceStore: () => store },
    '@/api/svn': {
      svnCleanup: cleanup,
      svnCheckout: (...args) => { calls.push(args); events.push('checkout'); return checkout(...args) },
      svnBrowseEntries: (...args) => {
        browseCalls.push(args)
        events.push('browse')
        return options.browse ? options.browse(...args) : Promise.resolve([])
      },
    },
    '@/api/svnAuth': svnAuth,
    '@/components/SvnCredentialFields.vue': {},
    '@/composables/useSvnProgress': { useSvnProgress: () => ({
      state: {}, start: () => ({}), clear() {}, finish() {},
    }) },
    '@/composables/useSvnOperation': { useSvnOperation: () => ({ run: work => work(undefined) }), operationCancelled: error => String(error) === 'STONE_SVN_OPERATION_CANCELLED' },
    '@tauri-apps/plugin-dialog': {},
  }
  const source = fs.readFileSync('src/views/CheckoutView.vue', 'utf8')
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
  const context = { exports: {}, require: name => { assert.ok(name in mocks, name); return mocks[name] } }
  vm.runInNewContext(ts.transpileModule(script + '\nexports.actions = { form, canCheckout, doCheckout, resetForm, loading, output, outputFailed, lockedRequest, cleanupAndRetry, repositoryType, credentials, credentialSubmitted, browse, browseError, browsing, browserVisible };', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  const h = context.exports.actions
  h.form.url = 'https://example.test/repo'
  h.form.path = '/target'
  return { ...h, store, calls, routes, configureCalls, browseCalls, rememberCalls, events, guard: () => guard(), source }
}

const AUTH_FAILURE = "svn: E170013: Unable to connect to a repository at URL 'svn://example.test/repo'\nsvn: E215004: Authentication failed"

test('checkout template keeps inline credential fields and no credential dialog or account button', () => {
  const source = fs.readFileSync('src/views/CheckoutView.vue', 'utf8')
  const template = source.match(/<template>([\s\S]*)<\/template>\s*<script/)[1]
  assert.doesNotMatch(template, /SvnCredentialDialog/)
  assert.doesNotMatch(template, /svnAuth\.account/)
  assert.match(template, /<SvnCredentialFields/)
  assert.match(template, /v-model:username="credentials\.username"/)
  assert.match(template, /v-model:password="credentials\.password"/)
  assert.match(template, /\$t\('svnAuth\.inlineLabel'\)/)
  assert.match(template, /\$t\('svnAuth\.inlineHint'\)/)
})

test('checkout errors in Chinese and structured failures remain failures and retain input', async () => {
  for (const checkout of [async () => { throw '连接失败' }, async () => ({ success: false, error: '权限不足', output: '' })]) {
    const h = harness(checkout)
    await h.doCheckout()
    assert.equal(h.outputFailed.value, true)
    assert.match(h.output.value, /错误/)
    assert.equal(h.form.path, '/target')
    assert.equal(h.routes.length, 0)
    assert.equal(h.loading.value, false)
    assert.equal(h.store.operationBusy, false)
  }
})

test('checkout prevents reset, duplicate submissions and navigation; success uses captured destination', async () => {
  let resolve
  const h = harness(() => new Promise(yes => { resolve = yes }))
  const pending = h.doCheckout()
  h.resetForm()
  await h.doCheckout()
  assert.equal(h.calls.length, 1)
  assert.equal(h.form.path, '/target')
  assert.equal(h.guard(), false)
  h.form.path = '/changed-programmatically'
  resolve({ success: true, output: 'Checked out' })
  await pending
  assert.equal(h.store.currentPath, '/target')
  assert.equal(h.routes.length, 1)
  assert.equal(h.guard(), true)
  assert.equal(h.store.operationBusy, false)
})

test('cancelled checkout keeps the form and does not open a partial working copy', async () => {
  const h = harness(async () => { throw 'STONE_SVN_OPERATION_CANCELLED' })
  await h.doCheckout()
  assert.equal(h.output.value, 'operation.cancelled')
  assert.equal(h.outputFailed.value, true)
  assert.equal(h.form.path, '/target')
  assert.equal(h.store.currentPath, undefined)
  assert.equal(h.routes.length, 0)
})

test('locked checkout cleans captured destination before retrying with the same revision', async () => {
  const events = []
  let attempts = 0
  const h = harness(async () => {
    events.push('checkout')
    if (++attempts === 1) throw 'svn: E155004: working copy locked'
    return { success: true, output: 'Checked out' }
  }, async path => { events.push(['cleanup', path]); return { success: true } })
  h.form.revision = 42
  await h.doCheckout()
  assert.ok(h.lockedRequest.value)
  await h.cleanupAndRetry()
  assert.deepEqual(events, ['checkout', ['cleanup', '/target'], 'checkout'])
  assert.equal(h.calls[1][2], 42)
  assert.equal(h.routes.length, 1)
  assert.equal(h.lockedRequest.value, null)
})

test('cleanup failure preserves recovery and never retries checkout', async () => {
  const h = harness(async () => { throw 'E155037: previous operation unfinished' }, async () => ({ success: false, error: 'cleanup failed' }))
  await h.doCheckout()
  await h.cleanupAndRetry()
  assert.equal(h.calls.length, 1)
  assert.match(h.output.value, /cleanup failed/)
  assert.ok(h.lockedRequest.value)
  assert.equal(h.store.operationBusy, false)
  h.form.path = '/other'
  assert.equal(h.lockedRequest.value, null)
})

test('unrelated errors do not offer cleanup', async () => {
  const h = harness(async () => { throw 'E170001: authorization failed' })
  await h.doCheckout()
  assert.equal(h.lockedRequest.value, null)
})

test('cleanup blocks duplicate actions and navigation until recovery finishes', async () => {
  let finish
  let cleanups = 0
  let attempts = 0
  const h = harness(async () => {
    if (++attempts === 1) throw 'E155004: locked'
    return { success: true, output: 'done' }
  }, () => { cleanups++; return new Promise(resolve => { finish = resolve }) })
  await h.doCheckout()
  const pending = h.cleanupAndRetry()
  await h.cleanupAndRetry()
  await h.doCheckout()
  h.resetForm()
  assert.equal(cleanups, 1)
  assert.equal(h.calls.length, 1)
  assert.equal(h.guard(), false)
  assert.equal(h.store.operationBusy, true)
  finish({ success: true })
  await pending
  assert.equal(h.calls.length, 2)
  assert.equal(h.guard(), true)
})

test('a pasted SVN URL can be checked out without browsing the repository', async () => {
  const h = harness(async () => ({ success: true, output: '' }))
  const url = 'https://user@example.test:8443/svn/project/branches/test'
  h.form.url = '   '
  assert.equal(h.canCheckout.value, false)
  await h.doCheckout()
  assert.equal(h.calls.length, 0)
  h.form.url = ` ${url} `
  assert.equal(h.canCheckout.value, true)
  await h.doCheckout()
  assert.equal(h.calls[0][0], url)
})

test('successful SVN checkout remembers the connection', async () => {
  const h = harness(async () => ({ success: true, output: 'ok' }), undefined, {
    remember: args => ({ server: 'https://example.test', username: 'alice', remembered: true }),
  })
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  await h.doCheckout()
  assert.deepEqual(h.rememberCalls, [{ url: 'https://example.test/repo' }])
})

test('Git initialization accepts a destination without a remote URL and does not configure credentials', async () => {
  const h = harness(async () => ({ success: true, output: '' }))
  h.repositoryType.value = 'git'
  h.form.url = ''
  assert.equal(h.canCheckout.value, true)
  await h.doCheckout()
  assert.equal(h.calls[0][0], '')
  assert.equal(h.calls[0][4], 'git')
  assert.equal(h.configureCalls.length, 0)
})

test('SVN checkout configures inline credentials for the normalized server before checkout', async () => {
  const h = harness(async () => ({ success: true, output: 'Checked out' }))
  h.form.url = ' svn://Example.test:3691/repo/trunk '
  h.credentials.username = 'alice smith'
  h.credentials.password = 'secret'
  await h.doCheckout()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test:3691', username: 'alice smith', password: 'secret' }])
  assert.equal(h.credentialSubmitted.value, true)
  assert.deepEqual(h.events.slice(0, 2), ['configure', 'checkout'])
  assert.equal(h.outputFailed.value, false)
})

test('SVN checkout uses the username embedded in the URL when the field is blank', async () => {
  const h = harness(async () => ({ success: true, output: '' }))
  h.form.url = 'svn://alice%20smith@example.test/repo'
  h.credentials.password = 'secret'
  await h.doCheckout()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test', username: 'alice smith', password: 'secret' }])
})

test('SVN checkout without inline credentials requests the server and reports authRequired', async () => {
  const h = harness(async () => { throw AUTH_FAILURE })
  h.form.url = 'svn://example.test/repo'
  await h.doCheckout()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.credentialSubmitted.value, false)
  assert.equal(h.outputFailed.value, true)
  assert.equal(h.output.value, '错误：svnAuth.authRequired')
  assert.equal(h.lockedRequest.value, null)
})

test('SVN checkout with submitted credentials reports rejected when authentication fails', async () => {
  const h = harness(async () => { throw AUTH_FAILURE })
  h.form.url = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  h.credentials.password = 'wrong'
  await h.doCheckout()
  assert.equal(h.configureCalls.length, 1)
  assert.equal(h.credentialSubmitted.value, true)
  assert.equal(h.output.value, '错误：svnAuth.rejected')
})

test('SVN checkout rejects incomplete inline credentials on the page without calling checkout', async () => {
  const h = harness(async () => ({ success: true, output: '' }))
  h.form.url = 'svn://example.test/repo'
  h.credentials.username = 'alice'
  await h.doCheckout()
  assert.equal(h.outputFailed.value, true)
  assert.equal(h.output.value, 'svnAuth.required')
  assert.equal(h.calls.length, 0)
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.loading.value, false)
  assert.equal(h.store.operationBusy, false)
  assert.equal(h.lockedRequest.value, null)
})

test('SVN checkout explains svn+ssh and invalid server URLs in the output area', async () => {
  for (const [url, key] of [
    ['svn+ssh://alice@example.test/repo', 'svnAuth.sshHint'],
    ['file:///tmp/repo', 'svnAuth.invalidServer'],
    ['https://alice:secret@example.test/repo', 'svnAuth.invalidServer'],
  ]) {
    const h = harness(async () => ({ success: true, output: '' }))
    h.form.url = url
    h.credentials.username = 'alice'
    h.credentials.password = 'secret'
    await h.doCheckout()
    assert.equal(h.output.value, key)
    assert.equal(h.calls.length, 0)
    assert.equal(h.configureCalls.length, 0)
  }
})

test('browse configures inline credentials before loading entries and reports rejected auth errors', async () => {
  const h = harness(async () => ({ success: true, output: '' }), undefined, {
    browse: async () => { throw AUTH_FAILURE },
  })
  h.form.url = 'svn://Example.test/repo/'
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  await h.browse()
  assert.deepEqual(h.configureCalls, [{ server: 'svn://example.test', username: 'alice', password: 'secret' }])
  assert.deepEqual(h.events.slice(0, 2), ['configure', 'browse'])
  assert.equal(h.browseCalls[0][0], 'svn://Example.test/repo')
  assert.equal(h.credentialSubmitted.value, true)
  assert.equal(h.browseError.value, 'svnAuth.rejected')
  assert.equal(h.browsing.value, false)
})

test('browse without credentials reports authRequired when the server requires authentication', async () => {
  const h = harness(async () => ({ success: true, output: '' }), undefined, {
    browse: async () => { throw AUTH_FAILURE },
  })
  h.form.url = 'svn://example.test/repo'
  await h.browse()
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.browseError.value, 'svnAuth.authRequired')
  assert.equal(h.credentialSubmitted.value, false)
})

test('browse validates incomplete inline credentials before requesting entries', async () => {
  const h = harness(async () => ({ success: true, output: '' }))
  h.form.url = 'svn://example.test/repo'
  h.credentials.password = 'only-password'
  await h.browse()
  assert.equal(h.browseError.value, 'svnAuth.required')
  assert.equal(h.browseCalls.length, 0)
  assert.equal(h.configureCalls.length, 0)
  assert.equal(h.browsing.value, false)
})

test('browse keeps non-auth error text unchanged', async () => {
  const h = harness(async () => ({ success: true, output: '' }), undefined, {
    browse: async () => { throw new Error('network down') },
  })
  h.form.url = 'svn://example.test/repo'
  await h.browse()
  assert.match(h.browseError.value, /network down/)
})

test('resetForm clears inline credentials and submission state', () => {
  const h = harness(async () => ({ success: true, output: '' }))
  h.credentials.username = 'alice'
  h.credentials.password = 'secret'
  h.credentialSubmitted.value = true
  h.resetForm()
  assert.equal(h.credentials.username, '')
  assert.equal(h.credentials.password, '')
  assert.equal(h.credentialSubmitted.value, false)
})
