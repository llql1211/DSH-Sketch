/**
 * Annotation bounds: a caption must stay inside the canvas it is drawn on.
 *
 * A mark anchors text to a data point with a pixel offset. Near a frame edge —
 * or when the anchor itself sits outside the visible window — that offset used
 * to push the glyphs past the canvas, where the browser silently clipped them
 * (a half-visible label above the peak in the RLC plot). The renderer only
 * needs a 2D context, so a recording stub can pin the clamped text box without
 * a real browser.
 */
import { describe, expect, it } from 'vitest'
import { Viewport, drawNote } from '../src/client/render.ts'
import type { NoteDraw } from '../src/client/render.ts'

/** CJK glyphs are full-width in the stub, Latin glyphs half-width. */
function measure(text: string): number {
  let units = 0
  for (const char of text) units += (char.codePointAt(0) ?? 0) > 0xff ? 11 : 6
  return units
}

/** A minimal 2D context that records the note's ink and leader line. */
function recorder() {
  const texts: { text: string; x: number; y: number; align: string; baseline: string }[] = []
  const lines: { x: number; y: number }[] = []
  const dots: number[] = []
  const ctx = {
    font: '', textAlign: '', textBaseline: '', fillStyle: '', strokeStyle: '', lineWidth: 1,
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: ctx.textAlign, baseline: ctx.textBaseline })
    },
    measureText(text: string) {
      return { width: measure(text) } as TextMetrics
    },
    arc(x: number, y: number, radius: number) {
      dots.push(x, y, radius)
    },
    moveTo() {},
    lineTo(x: number, y: number) {
      lines.push({ x, y })
    },
    beginPath() {}, stroke() {}, fill() {}, setLineDash() {},
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, lines, dots }
}

/** A 620x380 frame, the card's normal size. */
function viewport(): Viewport {
  return new Viewport(0, 1, 0, 1).fit(620, 380)
}

/** Ink box of the first recorded caption, in canvas pixels. */
function inkBox(r: ReturnType<typeof recorder>): { left: number; right: number; top: number; bottom: number } {
  const note = r.texts[0]!
  const w = measure(note.text)
  const left = note.align === 'right' ? note.x - w : note.x
  const top = note.baseline === 'bottom' ? note.y - 12 : note.y
  return { left, right: left + w, top, bottom: top + 12 }
}

describe('drawNote bounds', () => {
  it('pulls a caption that would sit above the peak back inside the top edge', () => {
    const r = recorder()
    const note: NoteDraw = { x: 0.5, y: 1, text: '峰值标注', dx: -90, dy: -30, color: '#ff6b6b', dot: true }
    drawNote(r.ctx, viewport(), note)

    // Without clamping the bottom baseline would land at -30, off canvas.
    expect(r.texts[0]!.y).toBeGreaterThan(0)
    expect(inkBox(r).top).toBeGreaterThanOrEqual(0)
    expect(inkBox(r).bottom).toBeLessThanOrEqual(380)
  })

  it('keeps a caption below the frame inside the bottom edge', () => {
    const r = recorder()
    drawNote(r.ctx, viewport(), { x: 0.5, y: 0, text: '底部标注', dx: 8, dy: 6, color: '#ff6b6b', dot: false })
    expect(inkBox(r).bottom).toBeLessThanOrEqual(380)
    expect(inkBox(r).top).toBeGreaterThanOrEqual(0)
  })

  it('keeps a right-offset caption inside the right edge', () => {
    const r = recorder()
    drawNote(r.ctx, viewport(), { x: 1, y: 0.5, text: '右侧标注', dx: 8, dy: -6, color: '#ff6b6b', dot: false })
    expect(inkBox(r).right).toBeLessThanOrEqual(620)
    expect(inkBox(r).left).toBeGreaterThanOrEqual(0)
  })

  it('keeps a right-aligned caption inside the left edge', () => {
    const r = recorder()
    drawNote(r.ctx, viewport(), { x: 0, y: 0.5, text: '左侧标注', dx: -8, dy: -6, color: '#ff6b6b', dot: false })
    expect(inkBox(r).left).toBeGreaterThanOrEqual(0)
    expect(inkBox(r).right).toBeLessThanOrEqual(620)
  })

  it('ellipsizes an overlong caption to the frame width', () => {
    const r = recorder()
    drawNote(r.ctx, viewport(), {
      x: 0.5, y: 0.5, text: '阻尼响应'.repeat(40), dx: 8, dy: -6, color: '#ff6b6b', dot: false,
    })
    expect(r.texts[0]!.text.endsWith('…')).toBe(true)
    expect(measure(r.texts[0]!.text)).toBeLessThanOrEqual(620 - 8)
    expect(inkBox(r).right).toBeLessThanOrEqual(620)
  })

  it('moves the leader line to the clamped caption, not the off-canvas one', () => {
    const r = recorder()
    drawNote(r.ctx, viewport(), { x: 0.5, y: 1, text: '峰值', dx: -90, dy: -30, color: '#ff6b6b', dot: true })
    const note = r.texts[0]!
    expect(r.lines.at(-1)).toEqual({ x: note.x + 2, y: note.y + 2 })

    // The dot still marks the real data coordinate; only the caption moved.
    expect(r.dots).toEqual([310, 0, 4.5])
  })
})
