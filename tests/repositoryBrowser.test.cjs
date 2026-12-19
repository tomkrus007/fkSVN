const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')
const compiled = ts.transpileModule(fs.readFileSync('src/utils/repositoryBrowser.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const context = { exports: {} }
vm.runInNewContext(compiled, context)
const {
  normalizeRepositoryUrl,
  repositoryDisplayName,
  repositoryBreadcrumbs,
  repositoryParentUrl,
  suggestLocalTarget,
  formatRepositorySize,
} = context.exports
const plain = value => JSON.parse(JSON.stringify(value))

test('normalizeRepositoryUrl trims, strips trailing slashes on non-root paths and keeps root forms', () => {
  assert.equal(normalizeRepositoryUrl('  https://host/repo///  '), 'https://host/repo')
  assert.equal(normalizeRepositoryUrl('https://host/'), 'https://host/')
  assert.equal(normalizeRepositoryUrl('https://host///'), 'https://host///')
  assert.equal(normalizeRepositoryUrl('https://host'), 'https://host')
  assert.equal(normalizeRepositoryUrl('http://host:8080/a/b/'), 'http://host:8080/a/b')
  assert.equal(normalizeRepositoryUrl('svn://host/repo/'), 'svn://host/repo')
  assert.equal(normalizeRepositoryUrl('svn+ssh://user@host/repo/'), 'svn+ssh://user@host/repo')
  assert.equal(normalizeRepositoryUrl('file:///tmp/repo/'), 'file:///tmp/repo')
  assert.equal(normalizeRepositoryUrl('file:///'), 'file:///')
  assert.equal(normalizeRepositoryUrl('https://host/%E4%B8%AD%E6%96%87/'), 'https://host/%E4%B8%AD%E6%96%87')
})

test('normalizeRepositoryUrl rejects empty, whitespace, control characters and non-URLs', () => {
  for (const input of ['', '   ', 'https://host/a b', 'https://host/a\tb', 'https://host/a\nb', 'https://host/a\x00b', 'https://host/\x7f', '/relative/repo', 'host/repo', 'repo']) {
    assert.throws(() => normalizeRepositoryUrl(input))
  }
})

test('repositoryDisplayName decodes the last segment and falls back to host', () => {
  assert.equal(repositoryDisplayName('https://host/repo/trunk/'), 'trunk')
  assert.equal(repositoryDisplayName('https://host/%E4%B8%AD%E6%96%87'), '中文')
  assert.equal(repositoryDisplayName('https://host/my%20project/'), 'my project')
  assert.equal(repositoryDisplayName('https://host/bad%E0%A4%A/'), 'bad%E0%A4%A')
  assert.equal(repositoryDisplayName('https://host/'), 'host')
  assert.equal(repositoryDisplayName('https://user@host:8443'), 'host:8443')
  assert.equal(repositoryDisplayName('file:///'), 'file:///')
})

test('repositoryBreadcrumbs lists root to current with decoded names and encoded URLs', () => {
  const root = 'https://host/repo/'
  assert.deepEqual(
    plain(repositoryBreadcrumbs(root, 'https://host/repo/trunk/src/')),
    [
      { name: 'repo', url: 'https://host/repo' },
      { name: 'trunk', url: 'https://host/repo/trunk' },
      { name: 'src', url: 'https://host/repo/trunk/src' },
    ],
  )
  assert.deepEqual(plain(repositoryBreadcrumbs(root, root)), [{ name: 'repo', url: 'https://host/repo' }])
  assert.deepEqual(
    plain(repositoryBreadcrumbs('https://host/repo', 'https://host/repo/%E4%B8%AD%E6%96%87/my%20dir')),
    [
      { name: 'repo', url: 'https://host/repo' },
      { name: '中文', url: 'https://host/repo/%E4%B8%AD%E6%96%87' },
      { name: 'my dir', url: 'https://host/repo/%E4%B8%AD%E6%96%87/my%20dir' },
    ],
  )
  assert.deepEqual(plain(repositoryBreadcrumbs('file:///', 'file:///tmp/repo')), [
    { name: 'file:///', url: 'file:///' },
    { name: 'tmp', url: 'file:///tmp' },
    { name: 'repo', url: 'file:///tmp/repo' },
  ])
})

test('repositoryBreadcrumbs handles current outside root and similar prefixes', () => {
  const outside = plain(repositoryBreadcrumbs('https://host/repo', 'https://host/repo2/trunk'))
  assert.deepEqual(outside, [
    { name: 'repo', url: 'https://host/repo' },
    { name: 'trunk', url: 'https://host/repo2/trunk' },
  ])
  const otherHost = repositoryBreadcrumbs('https://host/repo', 'https://other/repo/trunk')
  assert.equal(otherHost.length, 2)
  assert.equal(otherHost[1].url, 'https://other/repo/trunk')
  const shorter = repositoryBreadcrumbs('https://host/repo/trunk', 'https://host/repo')
  assert.equal(shorter.length, 2)
})

test('repositoryParentUrl walks up to root and stops at root boundaries', () => {
  assert.equal(repositoryParentUrl('https://host/repo', 'https://host/repo/trunk/src'), 'https://host/repo/trunk')
  assert.equal(repositoryParentUrl('https://host/repo/', 'https://host/repo/trunk'), 'https://host/repo')
  assert.equal(repositoryParentUrl('https://host/repo', 'https://host/repo/'), null)
  assert.equal(repositoryParentUrl('https://host/repo', 'https://host/repo2/trunk'), null)
  assert.equal(repositoryParentUrl('https://host/repo', 'https://other/repo/trunk'), null)
  assert.equal(repositoryParentUrl('https://host/repo', 'https://host/repo/%E4%B8%AD%E6%96%87/my%20dir'), 'https://host/repo/%E4%B8%AD%E6%96%87')
  assert.equal(repositoryParentUrl('https://host/', 'https://host/trunk'), 'https://host/')
})

test('suggestLocalTarget joins cleaned names using the parent separator style', () => {
  assert.equal(suggestLocalTarget('/Users/tom/Downloads', 'https://host/repo/trunk'), '/Users/tom/Downloads/trunk')
  assert.equal(suggestLocalTarget('/Users/tom/Downloads/', 'https://host/repo/trunk/'), '/Users/tom/Downloads/trunk')
  assert.equal(suggestLocalTarget('/', 'https://host/repo/trunk'), '/trunk')
  assert.equal(suggestLocalTarget('C:\\Users\\tom', 'https://host/repo/trunk'), 'C:\\Users\\tom\\trunk')
  assert.equal(suggestLocalTarget('C:\\Users\\tom\\', 'https://host/repo/trunk'), 'C:\\Users\\tom\\trunk')
  assert.equal(suggestLocalTarget('C:/Users/tom', 'https://host/repo/trunk'), 'C:/Users/tom/trunk')
  assert.equal(suggestLocalTarget('', 'https://host/repo/trunk'), 'trunk')
  assert.equal(suggestLocalTarget('  /tmp  ', 'https://host/%E4%B8%AD%E6%96%87/my%20dir'), '/tmp/my dir')
  assert.equal(suggestLocalTarget('/tmp', 'https://host/repo/%E4%B8%AD%E6%96%87'), '/tmp/中文')
})

test('suggestLocalTarget sanitizes illegal characters and falls back to repository', () => {
  assert.equal(suggestLocalTarget('/tmp', 'https://host/repo/a<b>c:d"e|f?g*h'), '/tmp/a_b_c_d_e_f_g_h')
  assert.equal(suggestLocalTarget('/tmp', 'https://host/repo/..'), '/tmp/repository')
  assert.equal(suggestLocalTarget('/tmp', 'https://host/repo/.hidden.'), '/tmp/hidden')
  assert.equal(suggestLocalTarget('/tmp', 'https://host/'), '/tmp/host')
})

test('formatRepositorySize formats bytes with binary units and handles invalid values', () => {
  assert.equal(formatRepositorySize(0), '0 B')
  assert.equal(formatRepositorySize(1023), '1023 B')
  assert.equal(formatRepositorySize(1024), '1.0 KB')
  assert.equal(formatRepositorySize(1536), '1.5 KB')
  assert.equal(formatRepositorySize(1048576), '1.0 MB')
  assert.equal(formatRepositorySize(1073741824), '1.0 GB')
  assert.equal(formatRepositorySize(5 * 1024 ** 3), '5.0 GB')
  for (const value of [null, undefined, -1, NaN, Infinity, -Infinity]) {
    assert.equal(formatRepositorySize(value), '—')
  }
})
