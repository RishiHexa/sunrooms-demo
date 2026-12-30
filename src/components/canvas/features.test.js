import { describe, expect, it } from 'vitest'
import { TOPICS } from '../../useCanvasUi.js'
import { FEATURES, searchFeatures } from './features.js'

const VIEW_TOOLS = ['fullscreen', 'explode', 'sliders', 'layers', 'time', 'scenery', 'tour', 'parts', 'furniture', 'ar']
const APP = ['save', 'open', 'pdf', 'parts-excel', 'undo', 'redo', 'fit', 'dimensions', 'units', 'theme', 'summary']
const REQUIRED = [
  'wall-width', 'wall-lock', 'house-wall', 'add-corner', 'corner-45', 'move-wall', 'panel-count', 'panel-count-auto', 'panel-limits',
  'type-fixed', 'type-slider', 'type-casement', 'type-solid', 'type-door', 'transom', 'knee-solid', 'panel-width', 'panel-width-lock',
  'knee-height', 'rows-merge', 'rows-split', 'copy-format', 'front-height', 'house-height', 'roof-studio', 'roof-aframe',
  'roof-pitch', 'overhang-front', 'overhang-sides', 'overhang-all', 'roof-partial', 'roof-panel-type', 'roof-panel-width',
  'roof-panel-length', 'roof-panel-depth', 'frame-color', 'roof-color', 'floor-framed', 'floor-height', 'floor-finish',
  'floor-materials', ...VIEW_TOOLS.map((t) => `tool-${t}`), ...APP,
]
const ids = (q) => searchFeatures(q).map((x) => x.id)

describe('features', () => {
  it('has unique ids and every required feature', () => {
    const all = FEATURES.map((x) => x.id)
    expect(new Set(all).size).toBe(all.length)
    expect(REQUIRED.filter((id) => !all.includes(id))).toEqual([])
  })

  it('has valid topics and actions', () => {
    const topics = [null, ...TOPICS.map((t) => t.id)]
    for (const x of FEATURES) {
      expect(x.label && x.where && x.words.length, x.id).toBeTruthy()
      expect(topics, x.id).toContain(x.topic)
      const a = x.action
      expect(['topic', 'more', 'view', 'show', 'app'], x.id).toContain(a.type)
      if (a.type === 'topic' || a.type === 'more') expect(x.topic, x.id).not.toBeNull()
      if (a.type === 'view') expect(VIEW_TOOLS, x.id).toContain(a.tool)
      if (a.type === 'show') expect(['2d', '3d', 'wall'], x.id).toContain(a.view)
      if (a.type === 'app') expect(APP, x.id).toContain(a.name)
    }
    for (const id of ['panel-limits', 'roof-panel-width', 'floor-materials']) expect(FEATURES.find((x) => x.id === id).action.type).toBe('more')
  })

  it('finds by prefix of label, synonym or place', () => {
    expect(ids('overh').slice(0, 3)).toEqual(['overhang-front', 'overhang-sides', 'overhang-all'])
    expect(ids('OVERH FRONT')[0]).toBe('overhang-front')
    expect(ids('window')).toEqual(expect.arrayContaining(['type-fixed', 'type-slider', 'type-casement']))
    expect(ids('height').slice(0, 3)).toEqual(expect.arrayContaining(['front-height', 'house-height']))
    expect(ids('color')).toEqual(expect.arrayContaining(['frame-color', 'roof-color']))
    expect(ids('colour')).toEqual(expect.arrayContaining(['frame-color', 'roof-color']))
    expect(ids('mm')[0]).toBe('units')
    expect(ids('door')[0]).toBe('type-door')
    expect(ids('45°')[0]).toBe('corner-45')
  })

  it('gives nothing for nonsense and a short list for an empty query', () => {
    expect(ids('zzqx')).toEqual([])
    expect(ids('door zzqx')).toEqual([])
    expect(ids('?!')).toEqual([])
    const first = searchFeatures('  ')
    expect(first.length).toBeGreaterThan(3)
    expect(first.length).toBeLessThanOrEqual(10)
    expect(first.every(Boolean)).toBe(true)
  })
})
