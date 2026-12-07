/**
 * Browser side of save / load: download a configuration as a .json file and read one back.
 * The format, validation and file name live in saveLoad.js (pure, tested).
 */
import { computeLayout } from '../sunroom/layout.js'
import { SPEC_4SEASON } from '../sunroom/spec4season.js'
import { configFileName, parseConfig, serializeConfig } from './saveLoad.js'

const MAX_FILE_BYTES = 2 * 1024 * 1024 // a configuration is a few KB; refuse anything absurd

/** Trigger a browser download of the configuration. Returns the file name. */
export function downloadConfig(plan, unit, look = null) {
  const now = new Date()
  const name = configFileName(now)
  const blob = new Blob([serializeConfig(plan, unit, now, look)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return name
}

/**
 * Read and check a chosen file.
 * @returns {Promise<{ ok: true, plan, unit, look } | { ok: false, error: string }>}
 */
export async function readConfigFile(file) {
  if (file.size > MAX_FILE_BYTES) return { ok: false, error: 'That file is too large to be a sunroom configuration.' }
  let text
  try {
    text = await file.text()
  } catch {
    return { ok: false, error: 'The file could not be read.' }
  }
  const res = parseConfig(text)
  if (!res.ok) return res
  try {
    computeLayout(res.plan, SPEC_4SEASON) // a plan the layout cannot handle must never reach the app
  } catch {
    return { ok: false, error: 'The configuration could not be built.' }
  }
  return res
}
