/**
 * The ref index behind compact `{"ref":...}` fences.
 *
 * A fence holds no copy of the card, so this Definition is the only bridge from
 * a persisted `tool/call` to the spec the public card renders. These tests drive
 * synthetic events through `match`/`start`/`update` exactly as the assembler
 * does, with arguments as the JSON text the event really carries.
 */
import { describe, expect, it } from 'vitest'
import { CARD_TOOL_NAME } from '@aisketch/cards-core'
import { cardByRef, cardRefDefinition } from '../src/client/card-refs.ts'

type SessionEventLike = Parameters<typeof cardRefDefinition.match>[0]
type StartMatch = Parameters<typeof cardRefDefinition.start>[1]

/** A synthetic session event. */
function event(type: string, seq: number, data: Record<string, unknown>): SessionEventLike {
  return { type, seq, time: seq, data } as unknown as SessionEventLike
}

/** A synthetic `tool/call` carrying JSON-text arguments. */
function callEvent(ref: string, args: unknown, seq = 7, name: string = CARD_TOOL_NAME): SessionEventLike {
  return event('tool/call', seq, {
    name, callId: ref, turn: 1, arguments: JSON.stringify(args),
  })
}

/** A synthetic `tool/result`: the admitted card rides in `meta.card`. */
function resultEvent(ref: string, card: unknown, seq = 8): SessionEventLike {
  return event('tool/result', seq, {
    turn: 1, step: 1, message: { role: 'tool', toolCallId: ref, content: [] }, meta: { card },
  })
}

const drawArgs = { kind: 'draw', draft: true, payload: { elements: [{ type: 'path', d: 'M 0 0 L 10 10' }] } }
const smallApple = { version: 1, kind: 'draw', payload: { elements: [{ type: 'shape', shape: 'ellipse', x: 470, y: 330, w: 36, h: 38 }] } }
const bigApple = { version: 1, kind: 'draw', payload: { elements: [{ type: 'shape', shape: 'ellipse', x: 450, y: 309, w: 76, h: 80 }] } }

/** Index one event the way the assembler would. */
function index(source: SessionEventLike): void {
  const matched = cardRefDefinition.match(source)
  if (matched === null) throw new Error('the event was not claimed')
  const match = { event: source, role: matched.role } as unknown as StartMatch
  const context = { key: `card-ref:${matched.id}`, kind: 'card-ref', id: matched.id, matches: [match] } as unknown as Parameters<typeof cardRefDefinition.start>[0]
  const state = cardRefDefinition.start(context, match, {} as never)
  cardRefDefinition.update({ ...context, state } as never, match)
}

describe('the card ref definition', () => {
  it('claims show_card calls and card-bearing results, keyed on the call id', () => {
    expect(cardRefDefinition.match(callEvent('ref-match', drawArgs))).toEqual({ id: 'ref-match', role: 'start' })
    expect(cardRefDefinition.match(callEvent('ref-other', drawArgs, 7, 'sketch_function'))).toBeNull()
    expect(cardRefDefinition.match(resultEvent('ref-match', bigApple))).toEqual({ id: 'ref-match', role: 'start' })
    expect(cardRefDefinition.match(event('tool/result', 8, { message: { toolCallId: 'ref-match' } }))).toBeNull()
  })

  it('indexes the admitted card from a patch call result under the new ref', () => {
    index(callEvent('ref-original', drawArgs))
    index(resultEvent('ref-original', smallApple))
    // A patch call's arguments are not a CardSpec; only its result can supply one.
    index(callEvent('ref-patched', { ref: 'ref-original', set: { '/payload/elements/0/w': 76 } }, 9))
    expect(cardByRef('ref-patched')).toBeUndefined()
    index(resultEvent('ref-patched', bigApple, 10))
    expect(cardByRef('ref-original')).toMatchObject({ payload: { elements: [{ w: 36 }] } })
    expect(cardByRef('ref-patched')).toMatchObject({ payload: { elements: [{ w: 76 }] } })
  })

  it('indexes a private drawing draft so a fence can reuse its spec', () => {
    index(callEvent('ref-draft', drawArgs))
    expect(cardByRef('ref-draft')).toMatchObject({ kind: 'draw', version: 1 })
  })

  it('ignores a call whose arguments are not a card', () => {
    index(callEvent('ref-invalid', { hello: 'world' }))
    expect(cardByRef('ref-invalid')).toBeUndefined()
  })
})
