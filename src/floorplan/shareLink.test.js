import { describe, expect, it } from 'vitest'
import { buildShareUrl, decodeShare, encodeShare, shareBase, shareFromHash, PUBLIC_APP_URL } from './shareLink.js'
import { parseConfig, serializeConfig } from './saveLoad.js'
import { useFloorPlan } from './useFloorPlan.js'

const { plan } = useFloorPlan()

describe('share link', () => {
  it('round-trips the same plan / unit / look as a saved file', async () => {
    const look = { frame: 'white', roof: 'white' }
    const fromFile = parseConfig(serializeConfig(plan.value, 'mm', new Date(0), look))
    const res = await decodeShare(await encodeShare(plan.value, 'mm', look))
    expect(res.ok).toBe(true)
    expect(res.plan).toEqual(fromFile.plan)
    expect(res.unit).toBe('mm')
    expect(res.look).toEqual(fromFile.look)
  })

  it('fits comfortably in a QR code', async () => {
    const url = await buildShareUrl(plan.value, 'in', null, PUBLIC_APP_URL)
    console.log('share url length', url.length)
    expect(url.length).toBeLessThan(2000)
  })

  it('rejects garbage and tampered input', async () => {
    for (const v of ['', 'x', 'z.!!!', 'z.AAAA', 'j.' + btoa('{"a":1}'), 'q.AAAA'])
      expect((await decodeShare(v)).ok).toBe(false)
  })

  it('reads the hash and picks the base', () => {
    expect(shareFromHash('#ar=z.abc-_1')).toBe('z.abc-_1')
    expect(shareFromHash('#other')).toBeNull()
    expect(shareBase({ hostname: 'localhost', origin: 'http://localhost:5173', pathname: '/' })).toBe(PUBLIC_APP_URL)
    expect(shareBase({ hostname: '192.168.1.5', origin: 'https://192.168.1.5:5173', pathname: '/' })).toBe('https://192.168.1.5:5173/')
  })
})
