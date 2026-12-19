// Run against `npm run preview -- --host 127.0.0.1 --port 1424` after `npm run build`.
// Uses the production bundle and fictional IPC responses, never a real repository.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const baseUrl = process.env.AUTH_UI_BASE_URL || 'http://127.0.0.1:1424'
const languages = ['en-US', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR']
const repoUrl = 'svn://demo@svn.example.com:3690/repo'
const expectedServer = 'svn://svn.example.com'

async function mockGithub(context) {
  await context.route('https://api.github.com/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ tag_name: 'v0.0.0' }),
  }))
}

function watchPageErrors(page, errors) {
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`${message.text()} (${message.location().url})`)
  })
}

function credentialUsernameInput(scope) {
  return scope.locator('.credential-username input, input.credential-username, input[autocomplete="username"]').first()
}

function credentialPasswordInput(scope) {
  return scope.locator('.credential-password input, input.credential-password, input[type="password"][autocomplete="current-password"]').first()
}

async function assertNoCredentialDialog(page, label) {
  assert.equal(await page.locator('.svn-credential-form').count(), 0, `${label}: legacy credential form must not exist`)
  assert.equal(await page.locator('.el-dialog:visible').count(), 0, `${label}: no dialog may be open`)
}

async function checkRepositoryFlow(browser, language, outcome) {
  const context = await browser.newContext()
  await mockGithub(context)
  try {
    const page = await context.newPage()
    const errors = []
    watchPageErrors(page, errors)
    await page.addInitScript(({ language, outcome, repoUrl, expectedServer }) => {
      localStorage.setItem('orcasvn-last-workspace', '/workspaces/auth-demo')
      localStorage.setItem('orcasvn-recent-workspaces', '["/workspaces/auth-demo"]')
      localStorage.setItem('orcasvn-settings', JSON.stringify({ language }))
      localStorage.removeItem('fksvn-remote-browser-url')
      localStorage.removeItem('fksvn-remote-browser-parent')

      window.__repositoryAuthTest = {
        repositoryInfoCalls: 0,
        browseCalls: 0,
        configurations: [],
        rememberCalls: 0,
        savedConnections: [],
      }

      let phase = 'anonymous'
      const authError = kind => {
        const detail = kind === 'rejected'
          ? 'svn: E170001: Authentication failed'
          : "svn: E170001: Can't get username or password"
        return `svn: E170013: Unable to connect to a repository at URL '${repoUrl}'\n${detail}`
      }

      window.__TAURI_INTERNALS__ = {
        invoke: async (command, args = {}) => {
          const state = window.__repositoryAuthTest
          if (command === 'configure_svn_executable') {
            return { version: '1.15.0', path: '/demo/svn', source: 'bundled' }
          }
          if (command === 'list_saved_svn_connections') return state.savedConnections.map(connection => ({ ...connection }))
          if (command === 'remove_saved_svn_connection') {
            state.savedConnections = state.savedConnections.filter(connection => !(connection.url === args.url && connection.username === args.username))
            return null
          }
          if (command === 'remember_svn_connection') {
            state.rememberCalls++
            if (phase === 'authenticated') {
              const saved = { url: repoUrl, server: expectedServer, username: 'demo' }
              state.savedConnections = [...state.savedConnections.filter(connection => connection.url !== saved.url), saved]
              return saved
            }
            return null
          }
          if (command === 'configure_svn_credentials') {
            state.configurations.push({
              server: args.server,
              username: args.username,
              password: args.password,
            })
            if (args.server !== expectedServer || args.username !== 'demo') {
              throw new Error('Unexpected test credentials')
            }
            phase = outcome === 'success' && args.password === 'fictional-password'
              ? 'authenticated'
              : 'rejected'
            return { server: args.server, username: args.username }
          }
          if (command === 'svn_repository_info') {
            state.repositoryInfoCalls++
            if (phase === 'authenticated') {
              return {
                url: repoUrl,
                repository_root: 'svn://svn.example.com/repo',
                revision: 1,
                node_kind: 'dir',
              }
            }
            throw authError(phase === 'rejected' ? 'rejected' : 'missing')
          }
          if (command === 'svn_browse_entries') {
            state.browseCalls++
            if (phase === 'authenticated') return []
            throw authError(phase === 'rejected' ? 'rejected' : 'missing')
          }
          if (command === 'svn_info') {
            return {
              path: '/workspaces/auth-demo',
              url: repoUrl,
              repository_root: 'svn://svn.example.com/repo',
              revision: 1,
              node_kind: 'dir',
              schedule: 'normal',
            }
          }
          if (command === 'svn_local_revision') return 1
          if (command === 'svn_status') return []
          if (command === 'svn_incoming_state') return { revision: 1, total: 0, logs: [] }
          return null
        },
      }
    }, { language, outcome, repoUrl, expectedServer })

    await page.goto(`${baseUrl}/#/repository`)
    const urlField = page.locator('.url-field input')
    await urlField.waitFor({ state: 'visible' })
    await urlField.fill(repoUrl)

    const openButton = page.locator('.repository-toolbar .el-button--primary').first()
    await openButton.waitFor({ state: 'visible' })
    const usernameInput = credentialUsernameInput(page)
    const passwordInput = credentialPasswordInput(page)
    await usernameInput.waitFor({ state: 'visible' })
    await passwordInput.waitFor({ state: 'visible' })

    // Empty inline credentials: failure stays on the page, no dialog and no retry.
    await openButton.click()
    await page.locator('.repository-error').waitFor({ state: 'visible' })
    await page.waitForFunction(() => window.__repositoryAuthTest.repositoryInfoCalls === 1)
    await page.waitForTimeout(150)
    assert.equal(await page.evaluate(() => window.__repositoryAuthTest.repositoryInfoCalls), 1, `${language}: repository info must be called once on missing credentials`)
    assert.equal(await page.evaluate(() => window.__repositoryAuthTest.configurations.length), 0, `${language}: no credentials configured before input`)
    const initialErrorText = ((await page.locator('.repository-error').textContent()) || '').trim()
    assert.ok(initialErrorText.length > 0, `${language}: authentication error must be visible`)
    await assertNoCredentialDialog(page, `${language} missing credentials`)

    // Fill inline fields and retry.
    await usernameInput.fill('demo')
    const submittedPassword = outcome === 'rejected' ? 'wrong-password' : 'fictional-password'
    await passwordInput.fill(submittedPassword)
    await openButton.click()
    await page.waitForFunction(() => window.__repositoryAuthTest.configurations.length === 1)
    const configurations = await page.evaluate(() => window.__repositoryAuthTest.configurations)
    assert.deepEqual(configurations, [{
      server: expectedServer,
      username: 'demo',
      password: submittedPassword,
    }], `${language} (${outcome}): configured credentials mismatch`)

    if (outcome === 'success') {
      await page.locator('.repository-body').waitFor({ state: 'visible' })
      await page.waitForFunction(() => window.__repositoryAuthTest.repositoryInfoCalls === 2)
      await page.waitForFunction(() => window.__repositoryAuthTest.browseCalls >= 1)
      await page.waitForFunction(() => window.__repositoryAuthTest.rememberCalls === 1)
      assert.equal(await page.evaluate(() => window.__repositoryAuthTest.savedConnections.length), 1, `${language}: successful connection must be added to the saved list`)
      await page.locator('.saved-connections').waitFor({ state: 'visible' })
    } else {
      await page.waitForFunction(() => window.__repositoryAuthTest.repositoryInfoCalls === 2)
      await page.waitForTimeout(300)
      const rejectedError = page.locator('.repository-error')
      await rejectedError.waitFor({ state: 'visible' })
      const rejectedErrorText = ((await rejectedError.textContent()) || '').trim()
      assert.ok(rejectedErrorText.length > 0, `${language}: rejected authentication error must be visible`)
      assert.equal(await page.evaluate(() => window.__repositoryAuthTest.configurations.length), 1, `${language}: rejected password must not trigger another automatic attempt`)
      assert.equal(await page.evaluate(() => window.__repositoryAuthTest.repositoryInfoCalls), 2, `${language}: repository info retry count mismatch`)
      assert.equal(await page.evaluate(() => window.__repositoryAuthTest.rememberCalls), 0, `${language}: rejected credentials must not be remembered`)
      assert.equal(await page.locator('.repository-body').count(), 0, `${language}: repository body must stay hidden after rejected credentials`)
    }

    await assertNoCredentialDialog(page, `${language} ${outcome}`)
    assert.equal(await page.evaluate(() => window.__repositoryAuthTest.configurations.length), 1, `${language}: credentials must be configured once`)
    const leaked = await page.evaluate(() => {
      const secrets = ['fictional-password', 'wrong-password']
      return Object.values(localStorage).some(value => secrets.some(secret => value.includes(secret)))
    })
    assert.equal(leaked, false, `${language}: password must not be persisted in localStorage`)
    assert.deepEqual(errors, [])
    console.log(`${language}: production repository inline authentication ${outcome} passed`)
  } finally {
    await context.close()
  }
}

async function checkRememberedFlow(browser, language) {
  const context = await browser.newContext()
  await mockGithub(context)
  try {
    const page = await context.newPage()
    const errors = []
    watchPageErrors(page, errors)
    await page.addInitScript(({ language, expectedServer, repoUrl }) => {
      localStorage.setItem('orcasvn-last-workspace', '/workspaces/auth-demo')
      localStorage.setItem('orcasvn-recent-workspaces', '["/workspaces/auth-demo"]')
      localStorage.setItem('orcasvn-settings', JSON.stringify({ language }))
      localStorage.removeItem('fksvn-remote-browser-url')
      localStorage.removeItem('fksvn-remote-browser-parent')
      window.__rememberedTest = { configureCalls: 0, removed: 0,
        savedConnections: [{ url: repoUrl, server: expectedServer, username: 'demo' }],
      }
      window.__TAURI_INTERNALS__ = {
        invoke: async (command, args = {}) => {
          const state = window.__rememberedTest
          if (command === 'configure_svn_executable') return { version: '1.15.0', path: '/demo/svn', source: 'bundled' }
          if (command === 'list_saved_svn_connections') return state.savedConnections.map(connection => ({ ...connection }))
          if (command === 'remove_saved_svn_connection') {
            state.removed++
            state.savedConnections = state.savedConnections.filter(connection => !(connection.url === args.url && connection.username === args.username))
            return null
          }
          if (command === 'configure_svn_credentials') {
            state.configureCalls++
            throw new Error('saved connection must not require re-entering credentials')
          }
          if (command === 'remember_svn_connection') return state.savedConnections[0] ?? null
          if (command === 'svn_repository_info') return { url: repoUrl, repository_root: 'svn://svn.example.com/repo', revision: 1, node_kind: 'dir' }
          if (command === 'svn_browse_entries') return []
          if (command === 'svn_info') return { path: '/workspaces/auth-demo', url: repoUrl, repository_root: 'svn://svn.example.com/repo', revision: 1, node_kind: 'dir', schedule: 'normal' }
          if (command === 'svn_local_revision') return 1
          if (command === 'svn_status') return []
          if (command === 'svn_incoming_state') return { revision: 1, total: 0, logs: [] }
          return null
        },
      }
    }, { language, expectedServer, repoUrl })
    await page.goto(`${baseUrl}/#/repository`)
    const urlField = page.locator('.url-field input')
    await urlField.waitFor({ state: 'visible' })
    const savedSelect = page.locator('.saved-connections')
    await savedSelect.waitFor({ state: 'visible' })
    await savedSelect.locator('.el-select__wrapper').click()
    const savedOption = page.locator('.el-select-dropdown__item').filter({ hasText: 'svn://demo@svn.example.com:3690/repo' }).first()
    await savedOption.waitFor({ state: 'visible' })
    await savedOption.click()
    assert.equal(await urlField.inputValue(), repoUrl, `${language}: selecting a saved connection must fill the repository URL`)
    assert.equal(await credentialUsernameInput(page).inputValue(), '', `${language}: selecting a saved connection must keep username input empty`)
    assert.equal(await credentialPasswordInput(page).inputValue(), '', `${language}: selecting a saved connection must not expose the password`)
    await page.locator('.repository-connection-hint').waitFor({ state: 'visible' })
    await page.locator('.repository-toolbar .el-button--primary').first().click()
    await page.locator('.repository-body').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => window.__rememberedTest.configureCalls), 0, `${language}: saved connection must not ask for credentials again`)
    await assertNoCredentialDialog(page, `${language} saved connection`)
    await page.locator('.forget-connection').click()
    await page.waitForFunction(() => window.__rememberedTest.removed === 1)
    assert.equal(await page.evaluate(() => window.__rememberedTest.savedConnections.length), 0, `${language}: forgetting a connection must remove it from the saved list`)
    assert.deepEqual(errors, [])
    console.log(`${language}: production saved connection selection and reuse passed`)
  } finally {
    await context.close()
  }
}

async function checkSettingsFlow(browser, language) {
  const context = await browser.newContext()
  await mockGithub(context)
  try {
    const page = await context.newPage()
    const errors = []
    watchPageErrors(page, errors)
    await page.addInitScript(({ language }) => {
      localStorage.setItem('orcasvn-last-workspace', '/workspaces/auth-demo')
      localStorage.setItem('orcasvn-recent-workspaces', '["/workspaces/auth-demo"]')
      localStorage.setItem('orcasvn-settings', JSON.stringify({ language }))
      window.__settingsAuthTest = { credentials: [], configured: [], removed: [] }
      window.__TAURI_INTERNALS__ = {
        invoke: async (command, args = {}) => {
          const state = window.__settingsAuthTest
          if (command === 'configure_svn_executable') {
            return { version: '1.15.0', path: '/demo/svn', source: 'bundled' }
          }
          if (command === 'list_svn_credentials') return state.credentials.map(item => ({ ...item }))
          if (command === 'configure_svn_credentials') {
            const credential = { server: args.server, username: args.username }
            state.configured.push({ ...credential, password: args.password })
            const index = state.credentials.findIndex(item => item.server === credential.server && item.username === credential.username)
            if (index >= 0) state.credentials.splice(index, 1, credential)
            else state.credentials.push(credential)
            return credential
          }
          if (command === 'remove_svn_credential') {
            state.removed.push({ server: args.server, username: args.username })
            state.credentials = state.credentials.filter(item => !(item.server === args.server && item.username === args.username))
            return null
          }
          if (command === 'svn_info') {
            return {
              path: '/workspaces/auth-demo',
              url: 'svn://svn.example.com/repo',
              repository_root: 'svn://svn.example.com',
              revision: 1,
              node_kind: 'dir',
              schedule: 'normal',
            }
          }
          if (command === 'svn_local_revision') return 1
          if (command === 'svn_status') return []
          if (command === 'svn_incoming_state') return { revision: 1, total: 0, logs: [] }
          return null
        },
      }
    }, { language })

    await page.goto(`${baseUrl}/#/settings`)
    const section = page.locator('.svn-credentials')
    await section.waitFor({ state: 'visible' })
    assert.equal(await section.locator('.svn-credentials-editor').count(), 0, `${language}: settings inline form starts closed`)

    // Add via the in-flow inline editor.
    await section.locator('.svn-credentials-toolbar .el-button').click()
    const editor = section.locator('.svn-credentials-editor')
    await editor.waitFor({ state: 'visible' })
    await assertNoCredentialDialog(page, `${language} settings add`)

    const serverInput = editor.locator('.svn-credential-server-input input')
    const usernameInput = credentialUsernameInput(editor)
    const passwordInput = credentialPasswordInput(editor)
    await serverInput.waitFor({ state: 'visible' })
    assert.equal(await serverInput.evaluate(element => element.readOnly), false, `${language}: server must be editable when adding`)
    assert.equal(await usernameInput.evaluate(element => element.readOnly), false, `${language}: username must be editable when adding`)

    // Local validation keeps the inline editor open and does not call the backend.
    await editor.locator('.svn-credential-submit').click()
    await editor.locator('.svn-credentials-form-error').waitFor({ state: 'visible' })
    assert.equal(await editor.isVisible(), true, `${language}: invalid submission keeps the inline editor open`)
    assert.equal(await page.evaluate(() => window.__settingsAuthTest.configured.length), 0, `${language}: invalid submission must not configure credentials`)

    await serverInput.fill('svn://svn.example.com:3690/repo')
    await usernameInput.fill('alice')
    assert.equal(await passwordInput.getAttribute('type'), 'password')
    assert.equal(await passwordInput.getAttribute('autocomplete'), 'current-password')
    await passwordInput.fill('fictional-password')
    await editor.locator('.svn-credential-submit').click()
    await editor.waitFor({ state: 'hidden' })
    await assertNoCredentialDialog(page, `${language} settings after add`)

    const item = section.locator('.svn-credential-item').first()
    await item.waitFor({ state: 'visible' })
    assert.equal(((await item.locator('.svn-credential-server').textContent()) || '').trim(), expectedServer)
    assert.equal(((await item.locator('.svn-credential-username').textContent()) || '').trim(), 'alice')
    assert.deepEqual(await page.evaluate(() => window.__settingsAuthTest.configured), [{
      server: expectedServer,
      username: 'alice',
      password: 'fictional-password',
    }])
    const leakedAfterAdd = await page.evaluate(() => Object.values(localStorage).some(value => value.includes('fictional-password')))
    assert.equal(leakedAfterAdd, false, `${language}: saved password must not be persisted in localStorage`)

    // Edit via the inline editor: server and username stay fixed, password starts empty.
    await item.locator('.svn-credential-edit').click()
    await editor.waitFor({ state: 'visible' })
    await assertNoCredentialDialog(page, `${language} settings edit`)
    assert.equal(await serverInput.evaluate(element => element.readOnly), true, `${language}: server must be fixed when editing`)
    assert.equal(await serverInput.inputValue(), expectedServer)
    assert.equal(await usernameInput.evaluate(element => element.readOnly), true, `${language}: username must be fixed when editing`)
    assert.equal(await usernameInput.inputValue(), 'alice')
    assert.equal(await passwordInput.inputValue(), '', `${language}: existing password must never be shown`)
    await editor.locator('.svn-credentials-edit-hint').waitFor({ state: 'visible' })
    await passwordInput.fill('updated-password')
    await editor.locator('.svn-credential-submit').click()
    await editor.waitFor({ state: 'hidden' })

    assert.equal(await section.locator('.svn-credential-item').count(), 1, `${language}: editing updates the existing entry`)
    assert.deepEqual(await page.evaluate(() => window.__settingsAuthTest.configured), [
      { server: expectedServer, username: 'alice', password: 'fictional-password' },
      { server: expectedServer, username: 'alice', password: 'updated-password' },
    ])
    const leakedAfterEdit = await page.evaluate(() => Object.values(localStorage).some(value => (
      value.includes('fictional-password') || value.includes('updated-password')
    )))
    assert.equal(leakedAfterEdit, false, `${language}: updated password must not be persisted in localStorage`)

    // Remove returns to the empty state.
    await item.locator('.svn-credential-remove').click()
    await section.locator('.svn-credentials-state').waitFor({ state: 'visible' })
    assert.equal(await section.locator('.svn-credential-item').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.__settingsAuthTest.removed), [{
      server: expectedServer,
      username: 'alice',
    }])
    assert.deepEqual(errors, [])
    console.log(`${language}: production settings inline credential add/edit/remove passed`)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  })
  try {
    for (const language of languages) {
      for (const outcome of ['success', 'rejected']) {
        await checkRepositoryFlow(browser, language, outcome)
      }
      await checkRememberedFlow(browser, language)
    }
    for (const language of languages) {
      await checkSettingsFlow(browser, language)
    }
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
