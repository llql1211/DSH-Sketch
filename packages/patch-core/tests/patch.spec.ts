/** Ref store and JSON Pointer patch behavior. */
import { describe, expect, it } from 'vitest'
import { applySet, createRefStore, resolvePatch, retryHint } from '../src/index.ts'

describe('the ref store', () => {
  it('returns a detached copy so a caller cannot mutate a remembered call', () => {
    const store = createRefStore()
    store.remember('c1', { kind: 'chart', payload: { series: [{ data: [1] }] } })
    const first = store.resolve('c1')
    expect(first).toMatchObject({ kind: 'chart' })
    ;(first?.payload as { series: { data: number[] }[] }).series[0]!.data[0] = 99
    expect(store.resolve('c1')).toMatchObject({ payload: { series: [{ data: [1] }] } })
  })

  it('refuses an unknown ref instead of inventing arguments', () => {
    expect(createRefStore().resolve('missing')).toBeUndefined()
  })

  it('keeps only the newest calls', () => {
    const store = createRefStore(2)
    store.remember('a', { expr: 'x' })
    store.remember('b', { expr: 'x^2' })
    store.remember('c', { expr: 'x^3' })
    expect(store.resolve('a')).toBeUndefined()
    expect(store.resolve('c')).toMatchObject({ expr: 'x^3' })
  })
})

describe('JSON Pointer replacements', () => {
  const base = { payload: { series: [{ label: 'a', data: [1, 2] }], title: 'old' } }

  it('replaces a nested scalar and an array element', () => {
    const outcome = applySet(base, {
      '/payload/title': 'new',
      '/payload/series/0/data/1': 7,
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value).toMatchObject({ payload: { title: 'new', series: [{ data: [1, 7] }] } })
    expect(base).toMatchObject({ payload: { title: 'old', series: [{ data: [1, 2] }] } })
  })

  it('appends with the "-" array token', () => {
    const outcome = applySet(base, { '/payload/series/-': { label: 'b', data: [3] } })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect((outcome.value.payload as { series: unknown[] }).series).toHaveLength(2)
  })

  it('unescapes pointer tokens', () => {
    const outcome = applySet({ payload: { 'a/b': 1, 'm~n': 2 } }, { '/payload/a~1b': 3, '/payload/m~0n': 4 })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.payload).toMatchObject({ 'a/b': 3, 'm~n': 4 })
  })

  it.each([
    ['no leading slash', 'payload/title'],
    ['empty segment', '/payload//title'],
    ['bad escape', '/payload/a~2b'],
  ])('refuses a %s', (_label, pointer) => {
    const outcome = applySet(base, { [pointer as string]: 'x' })
    expect(outcome).toMatchObject({ ok: false })
  })

  it('refuses a missing key or an out-of-range index', () => {
    expect(applySet(base, { '/payload/missing': 1 })).toMatchObject({ ok: false, error: expect.stringContaining('no key "missing"') })
    expect(applySet(base, { '/payload/series/9/label': 'b' })).toMatchObject({ ok: false, error: expect.stringContaining('out of range') })
  })
})

describe('resolving a patch call', () => {
  it('uses full arguments when no ref is present', () => {
    expect(resolvePatch({ expr: 'x^2' }, createRefStore())).toEqual({ expr: 'x^2' })
  })

  it('inherits omitted fields and overrides only the supplied ones', () => {
    const store = createRefStore()
    store.remember('c1', { expr: 'sin(x)', x_min: -1, x_max: 1, preview: false })
    const result = resolvePatch({ ref: 'c1', expr: 'cos(x)' }, store)
    expect(result).toEqual({ expr: 'cos(x)', x_min: -1, x_max: 1, preview: false })
  })

  it('applies set on top of the inherited arguments', () => {
    const store = createRefStore()
    store.remember('c1', { kind: 'chart', payload: { series: [{ data: [1] }] } })
    const result = resolvePatch({ ref: 'c1', set: { '/payload/series/0/data/0': 2 } }, store)
    expect(result).toMatchObject({ payload: { series: [{ data: [2] }] } })
  })

  it('removes the ref and set handles from the validated arguments', () => {
    const store = createRefStore()
    store.remember('c1', { expr: 'x' })
    expect(resolvePatch({ ref: 'c1', set: { '/expr': 'x^2' } }, store)).toEqual({ expr: 'x^2' })
  })

  it.each([
    [{ set: { '/expr': 'x' } }, 'set needs a ref'],
    [{ ref: 'missing' }, 'is not in this session'],
    [{ ref: 'c1', set: [] }, 'set must be an object'],
  ])('refuses an unusable patch', (args, fragment) => {
    const store = createRefStore()
    store.remember('c1', { expr: 'x' })
    expect(() => resolvePatch(args as Record<string, unknown>, store)).toThrow(fragment as string)
  })
})

describe('the retry hint', () => {
  it('names the failed call and shows the patch shape', () => {
    expect(retryHint('c1', new Error('bad width'))).toContain('ref: c1; retry with {"ref":"c1","set":')
  })
})
