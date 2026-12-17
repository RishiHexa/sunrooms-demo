/**
 * "Open on your phone" link (VISUAL convenience only, no backend): the current configuration is
 * packed into the URL fragment (#ar=...), which browsers never send to a server. The phone decodes
 * it with the SAME parseConfig as a loaded file, so nothing unchecked reaches the app.
 *
 * Fragment value: "<mode>.<base64url>"; mode "z" = deflate-raw compressed, "j" = plain JSON
 * (used when CompressionStream is missing). The JSON is the saved-file shape (saveLoad.js), without
 * the savedAt time. Lengths stay in inches exactly as stored.
 */
import { clonePlan } from './geometry.js'
import { normalizeLook } from '../sunroom/finishes.js'
import { CONFIG_FORMAT, CONFIG_VERSION, validateConfig } from './saveLoad.js'

export const SHARE_KEY = 'ar'
/** Where phones can reach the app when this page is served from the laptop itself. */
export const PUBLIC_APP_URL = 'https://sunrooms-demo.vercel.app/'
const MAX_ENCODED = 12000 // refuse absurd fragments

const toB64u = (bytes) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64u = (t) => {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}

/** The configuration as compact JSON text (same shape as a saved file). */
export function shareJson(plan, unit = 'in', look = null) {
  const finish = look ? normalizeLook(look) : null
  return JSON.stringify({
    format: CONFIG_FORMAT,
    version: CONFIG_VERSION,
    unit: unit === 'mm' ? 'mm' : 'in',
    ...(finish && { look: { frame: finish.frame, roof: finish.roof } }),
    plan: clonePlan(plan),
  })
}

/** Fragment value for a configuration. */
export async function encodeShare(plan, unit, look) {
  const bytes = new TextEncoder().encode(shareJson(plan, unit, look))
  if (typeof CompressionStream === 'function') return 'z.' + toB64u(await pipe(bytes, new CompressionStream('deflate-raw')))
  return 'j.' + toB64u(bytes)
}

/** Decode a fragment value. @returns the validateConfig result ({ ok, plan, unit, look } | { ok:false, error }) */
export async function decodeShare(value) {
  try {
    if (typeof value !== 'string' || value.length > MAX_ENCODED || value[1] !== '.') return { ok: false, error: 'The link is not valid.' }
    let bytes = fromB64u(value.slice(2))
    if (value[0] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'))
    else if (value[0] !== 'j') return { ok: false, error: 'The link is not valid.' }
    return validateConfig(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return { ok: false, error: 'The link could not be read.' }
  }
}

/** The page a phone should open: this origin, unless it is the laptop itself (localhost). */
export function shareBase(loc = typeof location === 'undefined' ? null : location) {
  if (!loc) return PUBLIC_APP_URL
  const local = /^(localhost|127\.|\[::1\]|::1)/.test(loc.hostname)
  return local ? PUBLIC_APP_URL : loc.origin + loc.pathname
}

export async function buildShareUrl(plan, unit, look, base = shareBase()) {
  return `${base}#${SHARE_KEY}=${await encodeShare(plan, unit, look)}`
}

/** The fragment value of `#ar=...` in a location hash, or null. */
export function shareFromHash(hash) {
  const m = new RegExp(`^#${SHARE_KEY}=([A-Za-z0-9_.-]+)$`).exec(hash || '')
  return m ? m[1] : null
}
