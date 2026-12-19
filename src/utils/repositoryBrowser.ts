const URL_PATTERN = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*)(.*)$/

interface UrlParts {
  prefix: string
  path: string
}

function splitUrl(url: string): UrlParts | null {
  const match = URL_PATTERN.exec(url)
  if (!match) return null
  return { prefix: match[1], path: match[2] }
}

function stripTrailingSlashes(path: string): string {
  if (!path || /^\/+$/.test(path)) return path
  return path.replace(/\/+$/, '')
}

function normalizeLoose(input: string): string {
  const value = input.trim()
  const parts = splitUrl(value)
  if (!parts) return value
  return parts.prefix + stripTrailingSlashes(parts.path)
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function pathSegments(parts: UrlParts): string[] {
  return parts.path.split('/').filter(Boolean)
}

function isUnderRoot(root: UrlParts, rootSegments: string[], current: UrlParts, currentSegments: string[]): boolean {
  if (root.prefix !== current.prefix) return false
  if (currentSegments.length < rootSegments.length) return false
  for (let i = 0; i < rootSegments.length; i += 1) {
    if (currentSegments[i] !== rootSegments[i]) return false
  }
  return true
}

export function normalizeRepositoryUrl(input: string): string {
  const value = input.trim()
  if (!value) throw new Error('Repository URL is empty')
  if (/\s/.test(value)) throw new Error('Repository URL contains whitespace')
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('Repository URL contains control characters')
  const parts = splitUrl(value)
  if (!parts) throw new Error('Repository URL must include a scheme')
  return parts.prefix + stripTrailingSlashes(parts.path)
}

export function repositoryDisplayName(url: string): string {
  const value = url.trim()
  const parts = splitUrl(value)
  if (!parts) return value
  const segments = pathSegments(parts)
  if (segments.length > 0) {
    return decodeSegment(segments[segments.length - 1])
  }
  const authority = parts.prefix.slice(parts.prefix.indexOf('://') + 3)
  const at = authority.lastIndexOf('@')
  const host = at >= 0 ? authority.slice(at + 1) : authority
  return host || value
}

export function repositoryBreadcrumbs(rootUrl: string, currentUrl: string): Array<{ name: string; url: string }> {
  const root = normalizeLoose(rootUrl)
  const current = normalizeLoose(currentUrl)
  const rootParts = splitUrl(root)
  const currentParts = splitUrl(current)
  const rootItem = { name: repositoryDisplayName(root), url: root }
  if (!rootParts || !currentParts) {
    return root === current ? [rootItem] : [rootItem, { name: repositoryDisplayName(current), url: current }]
  }
  const rootSegments = pathSegments(rootParts)
  const currentSegments = pathSegments(currentParts)
  if (root === current) return [rootItem]
  if (!isUnderRoot(rootParts, rootSegments, currentParts, currentSegments)) {
    return [rootItem, { name: repositoryDisplayName(current), url: current }]
  }
  const crumbs: Array<{ name: string; url: string }> = [rootItem]
  for (let i = rootSegments.length; i < currentSegments.length; i += 1) {
    const segment = currentSegments[i]
    const url = `${currentParts.prefix}/${currentSegments.slice(0, i + 1).join('/')}`
    crumbs.push({ name: decodeSegment(segment), url })
  }
  return crumbs
}

export function repositoryParentUrl(rootUrl: string, currentUrl: string): string | null {
  const root = normalizeLoose(rootUrl)
  const current = normalizeLoose(currentUrl)
  const rootParts = splitUrl(root)
  const currentParts = splitUrl(current)
  if (!rootParts || !currentParts) return null
  const rootSegments = pathSegments(rootParts)
  const currentSegments = pathSegments(currentParts)
  if (current === root) return null
  if (!isUnderRoot(rootParts, rootSegments, currentParts, currentSegments)) return null
  if (currentSegments.length <= rootSegments.length) return null
  if (currentSegments.length - 1 === rootSegments.length) return root
  const parentSegments = currentSegments.slice(0, -1)
  return `${currentParts.prefix}/${parentSegments.join('/')}`
}

export function suggestLocalTarget(parentDirectory: string, url: string): string {
  const parent = parentDirectory.trim()
  let name = repositoryDisplayName(url)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  if (!name || name === '.' || name === '..') name = 'repository'
  if (!parent) return name
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/'
  if (/[\\/]$/.test(parent)) return parent + name
  return parent + separator + name
}

export function formatRepositorySize(size: number | null | undefined): string {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return '—'
  if (size < 1024) return `${size} B`
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`
  return `${(size / 1024 ** 3).toFixed(1)} GB`
}
