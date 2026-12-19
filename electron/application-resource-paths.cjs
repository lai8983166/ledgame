const path = require('node:path')

const RESOURCE_NAMES = Object.freeze({
  applicationIconPath: /^application-icon(?:-[a-z0-9-]+)?\.(?:png|ico)$/i,
  secondaryDisplayBackgroundPath: /^secondary-display-background(?:-[a-z0-9-]+)?\.png$/i,
  secondaryIdleMediaPath: /^secondary-idle-media(?:-[a-z0-9-]+)?\.(?:apng|avif|bmp|gif|jpe?g|png|webp|m4v|mov|mp4|ogg|ogv|webm)$/i,
})

const MANAGED_FOLDERS = {
  applicationIconPath: /^application-icon-[a-z0-9-]+$/i,
  secondaryDisplayBackgroundPath: /^secondary-display-background-[a-z0-9-]+$/i,
  secondaryIdleMediaPath: /^secondary-idle-media-[a-z0-9-]+$/i,
}
const { SUPPORTED_BACKGROUND_EXTENSIONS, SUPPORTED_IDLE_MEDIA_EXTENSIONS } = require('./application-branding.cjs')
const EXTENSIONS = {
  applicationIconPath: new Set(['.png', '.ico']),
  secondaryDisplayBackgroundPath: SUPPORTED_BACKGROUND_EXTENSIONS,
  secondaryIdleMediaPath: SUPPORTED_IDLE_MEDIA_EXTENSIONS,
}

function createApplicationResourcePaths(resourceRoot) {
  const root = path.resolve(resourceRoot)
  const directory = path.join(root, 'branding')

  function resolve(field, value, strict) {
    if (value === null || value === undefined) return null
    const fail = () => {
      if (strict) throw new Error(`${field} must refer to a managed file in this package's branding directory`)
      return null
    }
    if (typeof value !== 'string' || !value.trim()) return fail()
    const raw = value.trim()
    const portable = raw.replace(/\\/g, '/')
    const segments = portable.split('/')
    if (segments.includes('..') || segments.includes('.')) return fail()
    const name = segments.at(-1)
    const folder = segments.at(-2)
    const nested = MANAGED_FOLDERS[field].test(folder)
    if (nested) {
      if (!name || /[:<>"|?*]/.test(name) || !EXTENSIONS[field].has(path.extname(name).toLowerCase())) return fail()
    } else if (!RESOURCE_NAMES[field].test(name)) return fail()
    const depth = nested ? 3 : 2
    if (segments.at(-depth)?.toLowerCase() !== 'branding') return fail()
    const target = nested ? path.join(directory, folder, name) : path.join(directory, name)
    if (path.isAbsolute(raw) || path.win32.isAbsolute(raw)) {
      if (strict && path.relative(target, path.resolve(raw)) !== '') return fail()
    } else if (segments.length !== depth) return fail()
    return target
  }

  function hydrate(value, { strict = false } = {}) {
    const result = { ...(value && typeof value === 'object' ? value : {}) }
    for (const field of Object.keys(RESOURCE_NAMES)) {
      if (Object.hasOwn(result, field)) result[field] = resolve(field, result[field], strict)
    }
    return result
  }

  function serialize(value) {
    const result = { ...value }
    for (const field of Object.keys(RESOURCE_NAMES)) {
      const resolved = resolve(field, result[field], true)
      result[field] = resolved ? path.relative(root, resolved).split(path.sep).join('/') : null
    }
    return result
  }

  function isManaged(field, value) {
    return Boolean(value && path.isAbsolute(value) && resolve(field, value, false) === path.resolve(value))
  }

  return { hydrate, serialize, isManaged }
}

module.exports = { createApplicationResourcePaths }
