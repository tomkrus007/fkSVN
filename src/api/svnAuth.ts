import { invoke } from '@tauri-apps/api/core'

export interface SvnCredentialInfo {
  server: string
  username: string
  remembered?: boolean
}

export interface SavedSvnConnectionInfo {
  url: string
  server: string
  username: string
}

export type SvnAuthProtocol = 'http' | 'https' | 'svn'

export interface SvnAuthFailure {
  server: string
  protocol: SvnAuthProtocol
  username: string
  realm?: string
  kind: 'missing' | 'rejected'
}

export interface CredentialTarget {
  server: string
  username: string
}

const SUPPORTED_PROTOCOLS = new Set(['http:', 'https:', 'svn:'])
const DEFAULT_PORTS: Record<string, string> = {
  'http:': '80',
  'https:': '443',
  'svn:': '3690',
}

const SCHEME_PREFIX = /^([a-z][a-z0-9+.-]*):\/\//i

function protocolOf(server: string): SvnAuthProtocol {
  return server.slice(0, server.indexOf(':')) as SvnAuthProtocol
}

/**
 * Normalize an SVN repository/server URL into the credential scope key
 * `scheme://host[:port]`. Default ports are omitted, hostnames are lower-case
 * and paths, queries, fragments and user info are removed.
 */
export function normalizeCredentialServer(input: string): string {
  if (typeof input !== 'string') throw new Error('Invalid server URL')
  const raw = input.trim()
  if (!raw) throw new Error('Invalid server URL')
  const schemeMatch = SCHEME_PREFIX.exec(raw)
  if (!schemeMatch) throw new Error('Invalid server URL')
  const protocol = `${schemeMatch[1].toLowerCase()}:`
  if (!SUPPORTED_PROTOCOLS.has(protocol)) throw new Error('Unsupported server protocol')

  // WHATWG URL keeps user info encoded, so inspect the authority directly to
  // reject any URL that carries a password (including an empty one after ":").
  const afterScheme = raw.slice(schemeMatch[0].length)
  const authorityEnd = afterScheme.search(/[/?#]/)
  const authority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd)
  if (!authority) throw new Error('Invalid server URL')
  const at = authority.lastIndexOf('@')
  if (at !== -1 && authority.slice(0, at).includes(':')) {
    throw new Error('Server URL must not contain a password')
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Invalid server URL')
  }
  if (!SUPPORTED_PROTOCOLS.has(url.protocol)) throw new Error('Unsupported server protocol')
  if (url.password !== '') throw new Error('Server URL must not contain a password')
  if (!url.hostname) throw new Error('Invalid server URL')

  let hostname = url.hostname.toLowerCase()
  if (hostname.includes(':') && !hostname.startsWith('[')) hostname = `[${hostname}]`
  let port = url.port
  if (port && port === DEFAULT_PORTS[url.protocol]) port = ''
  return `${url.protocol}//${hostname}${port ? `:${port}` : ''}`
}

export function parseRepositoryCredentialTarget(input: string): CredentialTarget {
  const server = normalizeCredentialServer(input)
  let parsed: URL
  try {
    parsed = new URL(input.trim())
  } catch {
    throw new Error('Invalid repository URL')
  }
  let username = ''
  if (parsed.username) {
    try {
      username = decodeURIComponent(parsed.username)
    } catch {
      throw new Error('Invalid repository username')
    }
  }
  if (/[\r\n\0]/.test(username)) throw new Error('Invalid repository username')
  return { server, username }
}

function errorMessageOf(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : String(error)
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; stderr?: unknown; stdout?: unknown; error?: unknown }
    const parts = [candidate.message, candidate.stderr, candidate.stdout, candidate.error]
      .filter((value): value is string => typeof value === 'string' && value.length > 0)
    if (parts.length) return parts.join('\n')
  }
  try {
    return String(error)
  } catch {
    return ''
  }
}

const SUPPORTED_URL_RE = /(^|[^A-Za-z0-9+.-])((?:https?|svn):\/\/[^\s<>'"`]+)/gi
const ANY_SCHEME_URL_RE = /(^|[^A-Za-z0-9+.-])([a-z][a-z0-9+.-]*):\/\/[^\s<>'"`]+/gi

function findSupportedUrls(text: string): string[] {
  const urls: string[] = []
  SUPPORTED_URL_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SUPPORTED_URL_RE.exec(text))) {
    // Strip trailing sentence punctuation that can leak into quoted messages.
    const url = match[2].replace(/[,;]+$/, '')
    if (url) urls.push(url)
    if (match.index === SUPPORTED_URL_RE.lastIndex) SUPPORTED_URL_RE.lastIndex += 1
  }
  return urls
}

function hasUnsupportedSchemeUrl(text: string): boolean {
  ANY_SCHEME_URL_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ANY_SCHEME_URL_RE.exec(text))) {
    const scheme = match[2].toLowerCase()
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'svn') return true
    if (match.index === ANY_SCHEME_URL_RE.lastIndex) ANY_SCHEME_URL_RE.lastIndex += 1
  }
  return false
}

function hasAuthErrorCode(message: string): boolean {
  return /\bE(?:170001|215004)\b/i.test(message)
}

function hasExplicitHttpAuthDiagnostic(message: string): boolean {
  return /\bHTTP(?:\/\d(?:\.\d)?)?\s+(?:401|403)\b/i.test(message)
    || /\b(?:401\s+Unauthorized|403\s+Forbidden)\b/i.test(message)
    || /\b(?:Unauthorized|Forbidden)\b[^\n]*(?:HTTP\s*\/?\s*(?:401|403))/i.test(message)
}

function isRejectedAuth(message: string): boolean {
  return /\bE215004\b/i.test(message)
    || /(?:authentication|authorization)\s+failed/i.test(message)
    || /no more credentials/i.test(message)
    || /\b(?:401\s+Unauthorized|403\s+Forbidden)\b/i.test(message)
    || /\bHTTP(?:\/\d(?:\.\d)?)?\s+(?:401|403)\b/i.test(message)
}

interface AuthCandidate {
  url: string
  realm?: string
}

function collectCandidates(message: string): { candidates: AuthCandidate[]; sawSupportedUrl: boolean; sawUnsupportedUrl: boolean } {
  const candidates: AuthCandidate[] = []
  let sawSupportedUrl = false
  let sawUnsupportedUrl = false

  const inspect = (text: string, realm?: string) => {
    if (hasUnsupportedSchemeUrl(text)) sawUnsupportedUrl = true
    for (const url of findSupportedUrls(text)) {
      sawSupportedUrl = true
      candidates.push({ url, ...(realm ? { realm } : {}) })
    }
  }

  // Prefer quoted tokens: SVN diagnostics quote either the target URL or an
  // authentication realm such as `'<https://host:443> Realm'`.
  const quoteRe = /'([^']*)'|"([^"]*)"/g
  let quoted: RegExpExecArray | null
  while ((quoted = quoteRe.exec(message))) {
    const token = (quoted[1] ?? quoted[2] ?? '').trim()
    if (!token) continue
    const realmMatch = /^\s*<([^>]+)>\s*(.*)$/.exec(token)
    if (realmMatch) {
      const before = candidates.length
      inspect(realmMatch[1], realmMatch[2].trim() || undefined)
      if (hasSupportedCandidate(candidates.slice(before))) continue
    }
    inspect(token)
  }

  // Also consider unquoted URLs (localized messages, realm diagnostics).
  inspect(message)

  return { candidates, sawSupportedUrl, sawUnsupportedUrl }
}

function hasSupportedCandidate(candidates: AuthCandidate[]): boolean {
  return candidates.length > 0
}

export function parseAuthFailure(error: unknown, targetHint?: string): SvnAuthFailure | null {
  const message = errorMessageOf(error)
  if (!message) return null
  if (!hasAuthErrorCode(message) && !hasExplicitHttpAuthDiagnostic(message)) return null

  const normalized = message.replace(/\\+:/g, ':')
  const { candidates, sawSupportedUrl, sawUnsupportedUrl } = collectCandidates(normalized)
  const kind = isRejectedAuth(normalized) ? 'rejected' : 'missing'
  const realmPattern = /Authentication (?:required for|realm:?)\s+['"`]?<\s*([^>]+?)\s*>\s*([^'"`\n]*)/i
  const realmMatch = realmPattern.exec(normalized)
  const realmUrl = realmMatch?.[1]
  const realmText = realmMatch?.[2]?.trim() || undefined

  let sawInvalidSupported = false
  for (const candidate of candidates) {
    try {
      const target = parseRepositoryCredentialTarget(candidate.url)
      const protocol = protocolOf(target.server)
      let realm = candidate.realm
      if (!realm && realmUrl) {
        try {
          if (candidate.url === realmUrl || target.server === normalizeCredentialServer(realmUrl)) {
            realm = realmText
          }
        } catch {
          // Ignore malformed realm URLs; the candidate itself remains usable.
        }
      }
      return {
        server: target.server,
        protocol,
        username: target.username,
        ...(realm ? { realm } : {}),
        kind,
      }
    } catch {
      // Ignore invalid or password-bearing URLs; never echo credentials.
      sawInvalidSupported = true
    }
  }
  if (sawInvalidSupported || sawSupportedUrl || sawUnsupportedUrl) return null

  if (targetHint) {
    try {
      const target = parseRepositoryCredentialTarget(targetHint)
      return {
        server: target.server,
        protocol: protocolOf(target.server),
        username: target.username,
        kind,
      }
    } catch {
      return null
    }
  }
  return null
}

function normalizeCredentialInfo(value: unknown): SvnCredentialInfo | null {
  if (!value || typeof value !== 'object') return null
  const entry = value as { server?: unknown; username?: unknown; remembered?: unknown }
  if (typeof entry.server !== 'string' || typeof entry.username !== 'string') return null
  return {
    server: entry.server,
    username: entry.username,
    ...(typeof entry.remembered === 'boolean' ? { remembered: entry.remembered } : {}),
  }
}

export async function configureSvnCredential(server: string, username: string, password: string): Promise<SvnCredentialInfo> {
  const result = await invoke<SvnCredentialInfo | undefined>('configure_svn_credentials', { server, username, password })
  return normalizeCredentialInfo(result) ?? { server, username }
}

export async function listSvnCredentials(): Promise<SvnCredentialInfo[]> {
  const result = await invoke<SvnCredentialInfo[] | undefined>('list_svn_credentials')
  if (!Array.isArray(result)) return []
  return result
    .map(normalizeCredentialInfo)
    .filter((entry): entry is SvnCredentialInfo => entry !== null)
}

export async function removeSvnCredential(server: string, username: string): Promise<void> {
  await invoke<void>('remove_svn_credential', { server, username })
}

function normalizeSavedConnection(value: unknown): SavedSvnConnectionInfo | null {
  if (!value || typeof value !== 'object') return null
  const entry = value as { url?: unknown; server?: unknown; username?: unknown }
  if (typeof entry.url !== 'string' || typeof entry.server !== 'string' || typeof entry.username !== 'string') return null
  return { url: entry.url, server: entry.server, username: entry.username }
}

export async function rememberSvnConnection(url: string): Promise<SavedSvnConnectionInfo | null> {
  const result = await invoke<SavedSvnConnectionInfo | null | undefined>('remember_svn_connection', { url })
  return normalizeSavedConnection(result)
}

export async function listSavedSvnConnections(): Promise<SavedSvnConnectionInfo[]> {
  const result = await invoke<SavedSvnConnectionInfo[] | undefined>('list_saved_svn_connections')
  if (!Array.isArray(result)) return []
  return result
    .map(normalizeSavedConnection)
    .filter((connection): connection is SavedSvnConnectionInfo => connection !== null)
}

export async function removeSavedSvnConnection(url: string, username: string): Promise<void> {
  await invoke<void>('remove_saved_svn_connection', { url, username })
}

export interface InlineCredentialErrorCode {
  code: 'incomplete' | 'invalid'
}

export class InlineCredentialError extends Error implements InlineCredentialErrorCode {
  code: 'incomplete' | 'invalid'

  constructor(code: 'incomplete' | 'invalid') {
    super(code)
    this.name = 'InlineCredentialError'
    this.code = code
  }
}

/**
 * Save credentials entered in a page's inline username/password fields.
 * Returns null when both fields are empty. When the username field is blank,
 * a username embedded in the repository URL is used.
 */
function urlHasEmbeddedPassword(url: string): boolean {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url.trim())
  if (!match) return false
  const authority = match[1]
  const at = authority.lastIndexOf('@')
  return at >= 0 && authority.slice(0, at).includes(':')
}

export async function saveInlineSvnCredentials(
  url: string,
  username: string,
  password: string,
): Promise<SvnCredentialInfo | null> {
  const enteredUsername = username.trim()
  if (!enteredUsername && !password) {
    if (urlHasEmbeddedPassword(url)) throw new Error('Server URL must not contain a password')
    return null
  }
  const target = parseRepositoryCredentialTarget(url)
  const account = target.username || enteredUsername
  if (!account || !password) throw new InlineCredentialError('incomplete')
  if (/[\r\n\0]/.test(account) || /[\r\n\0]/.test(password)) {
    throw new InlineCredentialError('invalid')
  }
  return configureSvnCredential(target.server, account, password)
}

/** Translation key for a validation error from saveInlineSvnCredentials. */
export function inlineCredentialErrorKey(url: string, error: unknown): string {
  if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'InlineCredentialError') {
    const code = (error as { code?: unknown }).code
    if (code === 'incomplete' || code === 'invalid') {
      return code === 'incomplete' ? 'svnAuth.required' : 'svnAuth.invalidCharacters'
    }
  }
  if (/^svn\+ssh:\/\//i.test(url.trim())) return 'svnAuth.sshHint'
  return 'svnAuth.invalidServer'
}

/**
 * Translation key for an SVN authentication failure that should be shown on
 * the page, or null when the error is not an authentication failure.
 */
export function authFailureMessageKey(
  error: unknown,
  targetUrl: string | undefined,
  submitted: boolean,
): 'svnAuth.rejected' | 'svnAuth.authRequired' | 'svnAuth.sshHint' | null {
  if (parseAuthFailure(error, targetUrl)) {
    return submitted ? 'svnAuth.rejected' : 'svnAuth.authRequired'
  }
  if (targetUrl && /^svn\+ssh:\/\//i.test(targetUrl.trim())) {
    const message = errorMessageOf(error)
    if (/\bE(?:170001|215004)\b/i.test(message)
      || /(?:authentication|authorization)\s+failed|username or password/i.test(message)) {
      return 'svnAuth.sshHint'
    }
  }
  return null
}
