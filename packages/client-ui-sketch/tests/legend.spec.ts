/**
 * Legend layout: long curve labels must stay readable inside the canvas.
 *
 * The renderer only needs a 2D context, so the tests stub one that records the
 * backdrop rect and the drawn text, and measures glyphs by class. This pins the
 * adaptive width and the pixel-based ellipsis without a real browser.
 */
import { describe, expect, it } from 'vitest'
import { Viewport, drawLegend } from '../src/client/render.ts'
import type { LegendEntry } from '../src/client/render.ts'

/** CJK glyphs are full-width in the stub, Latin glyphs half-width. */
function measure(text: string): number {
  let units = 0
  for (const char of text) units += (char.codePointAt(0) ?? 0) > 0xff ? 11 : 6
  return units
}

/** A minimal 2D context that records what the legend paints. */
function recorder() {
  const texts: string[] = []
  let rect = { x: 0, y: 0, w: 0, h: 0 }
  const ctx = {
    font: '', textAlign: '', textBaseline: '', fillStyle: '', strokeStyle: '', lineWidth: 1,
    fillRect(x: number, _y: number, w: number, h: number) {
      rect = { x, y: 0, w, h }
    },
    fillText(text: string, _x: number, _y: number) {
      texts.push(text)
    },
    measureText(text: string) {
      return { width: measure(text) } as TextMetrics
    },
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {},
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, get rect() { return rect } }
}

/** Three labels from a damped-response comparison, long enough to overflow 150px. */
const ENTRIES: readonly LegendEntry[] = [
  { label: '欠阻尼 KT=1 (ζ=0.5, 超调量约16%)', color: '#E24B4A', dash: [], width: 2 },
  { label: '临界阻尼 KT=0.25 (ζ=1)', color: '#1D9E75', dash: [], width: 2 },
  { label: '过阻尼 KT=0.0625 (ζ>1)', color: '#378ADD', dash: [], width: 2 },
]

describe('drawLegend', () => {
  it('grows the box to show long labels in full instead of cutting at 16 characters', () => {
    const r = recorder()
    drawLegend(r.ctx, new Viewport(0, 12, 0, 1).fit(620, 380), ENTRIES)
    expect(r.texts).toEqual(ENTRIES.map((entry) => entry.label))
    const longest = Math.max(...ENTRIES.map((entry) => measure(entry.label)))
    expect(r.rect.w).toBeCloseTo(longest + 42 + 10)
    expect(r.rect.x).toBeGreaterThanOrEqual(0)
    expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(620)
  })

  it('caps the box so a very long label cannot swallow the plot, and ellipsizes by pixels', () => {
    const r = recorder()
    const label = '阻尼响应'.repeat(100)
    drawLegend(r.ctx, new Viewport(0, 12, 0, 1).fit(620, 380), [{ ...ENTRIES[0]!, label }])
    expect(r.rect.w).toBeCloseTo(620 * 0.72)
    expect(r.texts[0]!.endsWith('…')).toBe(true)
    expect(measure(r.texts[0]!)).toBeLessThanOrEqual(r.rect.w - 42 - 10)
    expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(620)
  })

  it('keeps the legend inside a narrow canvas', () => {
    const r = recorder()
    drawLegend(r.ctx, new Viewport(0, 12, 0, 1).fit(160, 120), ENTRIES)
    expect(r.rect.x).toBeGreaterThanOrEqual(0)
    expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(160)
  })

  it('wraps short labels tightly instead of leaving an empty grey strip', () => {
    const r = recorder()
    drawLegend(r.ctx, new Viewport(0, 12, 0, 1).fit(620, 380), [{ ...ENTRIES[0]!, label: 'sin' }])
    expect(r.rect.w).toBe(measure('sin') + 42 + 10)
    expect(r.texts).toEqual(['sin'])
  })

  it('sizes a two-line CJK phase legend to its text, not to a fixed minimum', () => {
    const r = recorder()
    const labels = ['开环相角', '闭环相角']
    drawLegend(r.ctx, new Viewport(0, 12, 0, 1).fit(620, 380), labels.map((label, i) => ({
      label, color: i === 0 ? '#E24B4A' : '#1D9E75', dash: [], width: 2,
    })))
    expect(r.rect.w).toBe(Math.max(...labels.map(measure)) + 42 + 10)
    expect(r.rect.x + r.rect.w).toBeCloseTo(620 - 8)
    expect(r.texts).toEqual(labels)
  })
})
