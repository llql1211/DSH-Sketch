/**
 * Ref-keyed raw argument patches, shared by the Host drawing tools.
 *
 * A refused drawing call must be correctable with a handful of fields instead
 * of a full resend. The tools remember the raw arguments of *every* call under
 * its call id, including calls that fail validation; the model then retries
 * with `{"ref":"…","set":{"/payload/elements/3/color":"red"}}`. The merged
 * arguments go through the tool's original validator, so patching can never
 * admit something a full call would refuse.
 *
 * The store is per plugin instance, not a module singleton: replaying or
 * creating another agent must not inherit somebody else's calls. It is a
 * bounded cache, not a durable source of truth — the transcript still owns the
 * original `tool/call` events, and an unknown ref is refused outright.
 */

/** A tool call's raw JSON arguments. */
export type RawArgs = Record<string, unknown>

/** JSON Pointer to replacement value. */
export type SetMap = Record<string, unknown>

/** A patched value, or the reason it could not be produced. */
export type PatchOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string }

/** Per-instance store of raw arguments keyed by tool call id. */
export interface RefStore {
  /** Remember the arguments of one call; a repeated ref replaces the entry. */
  remember(ref: string, args: unknown): void
  /** Return a detached copy of the arguments, or undefined for an unknown ref. */
  resolve(ref: string): RawArgs | undefined
}

/** Default number of calls kept in one store. */
export const DEFAULT_REF_LIMIT = 256

/** JSON values only: a deep copy so neither side can mutate the other. */
function clone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

/** Whether a value is a JSON object, as opposed to an array or a primitive. */
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Create an isolated, bounded ref store. */
export function createRefStore(limit: number = DEFAULT_REF_LIMIT): RefStore {
  const calls = new Map<string, RawArgs>()
  return {
    remember(ref, args) {
      if (!isObject(args)) return
      calls.delete(ref)
      calls.set(ref, clone(args))
      while (calls.size > limit) {
        const oldest = calls.keys().next()
        if (oldest.done === true) break
        calls.delete(oldest.value)
      }
    },
    resolve(ref) {
      const found = calls.get(ref)
      return found === undefined ? undefined : clone(found)
    },
  }
}

/** Split a JSON Pointer into unescaped tokens, or null when it is malformed. */
function parsePointer(pointer: string): readonly string[] | null {
  if (!pointer.startsWith('/')) return null
  const body = pointer.slice(1)
  if (body.length === 0) return null
  const tokens = body.split('/')
  if (tokens.some(token => token.length === 0 || /~(?![01])/.test(token))) return null
  return tokens.map(token => token.replace(/~1/gu, '/').replace(/~0/gu, '~'))
}

/** A non-negative array index, or null for any other token. */
function arrayIndex(token: string): number | null {
  if (!/^(?:0|[1-9][0-9]*)$/u.test(token)) return null
  const index = Number(token)
  return Number.isSafeInteger(index) ? index : null
}

/**
 * Apply a JSON Pointer replacement map to a copy of the arguments.
 *
 * A pointer must name a path that already exists; this prevents a typo from
 * silently adding an unrelated field. The special array token `-` appends.
 *
 * @param base - raw arguments to copy and modify.
 * @param set - pointer-to-value replacements.
 * @returns the patched copy, or the first path error.
 */
export function applySet(base: RawArgs, set: SetMap): PatchOutcome<RawArgs> {
  const next = clone(base)
  for (const [pointer, replacement] of Object.entries(set)) {
    const tokens = parsePointer(pointer)
    if (tokens === null) {
      return { ok: false, error: `set pointer "${pointer}" must start with "/" and name existing keys` }
    }
    let cursor: unknown = next
    const walked: string[] = []
    for (const token of tokens.slice(0, -1)) {
      if (Array.isArray(cursor)) {
        const index = arrayIndex(token)
        if (index === null || index >= cursor.length) {
          return { ok: false, error: `set ${pointer}: array index "${token}" is out of range` }
        }
        cursor = cursor[index]
      } else if (isObject(cursor)) {
        if (!Object.prototype.hasOwnProperty.call(cursor, token)) {
          return { ok: false, error: `set ${pointer}: no key "${token}" at /${walked.join('/')}` }
        }
        cursor = cursor[token]
      } else {
        return { ok: false, error: `set ${pointer}: cannot descend through /${walked.join('/')}` }
      }
      walked.push(token)
    }

    const last = tokens[tokens.length - 1] as string
    const value = clone(replacement)
    if (Array.isArray(cursor)) {
      if (last === '-') {
        cursor.push(value)
        continue
      }
      const index = arrayIndex(last)
      if (index === null || index >= cursor.length) {
        return { ok: false, error: `set ${pointer}: array index "${last}" is out of range` }
      }
      cursor[index] = value
    } else if (isObject(cursor)) {
      if (!Object.prototype.hasOwnProperty.call(cursor, last)) {
        return { ok: false, error: `set ${pointer}: no key "${last}" at /${walked.join('/')}` }
      }
      cursor[last] = value
    } else {
      return { ok: false, error: `set ${pointer}: parent is not an object or array` }
    }
  }
  return { ok: true, value: next }
}

/**
 * Resolve a call's effective arguments.
 *
 * With no `ref`, the arguments are used as-is and `set` is refused. With a
 * `ref`, the remembered arguments are the base: other supplied fields replace
 * their top-level counterparts, then `set` is applied to the merged result.
 *
 * @param args - raw arguments from the model.
 * @param store - this plugin instance's ref store.
 * @returns the full arguments to validate, or throws an actionable message.
 */
export function resolvePatch(args: RawArgs, store: RefStore): RawArgs {
  const { ref, set, ...overlay } = args
  if (set !== undefined && !isObject(set)) {
    throw new Error('set must be an object mapping JSON Pointers to values')
  }
  if (ref === undefined) {
    if (set !== undefined) throw new Error('set needs a ref; send the full spec or provide a ref')
    return clone(overlay)
  }
  if (typeof ref !== 'string' || ref.length === 0) {
    throw new Error('ref must be a non-empty string')
  }
  const base = store.resolve(ref)
  if (base === undefined) {
    throw new Error(`ref "${ref}" is not in this session; send the full spec instead`)
  }
  const merged: RawArgs = { ...base, ...overlay }
  if (set === undefined) return merged
  const patched = applySet(merged, set as SetMap)
  if (!patched.ok) throw new Error(patched.error)
  return patched.value
}

/**
 * Attach the retry handle to a validation failure.
 * @param ref - the failed call's id.
 * @param error - the original failure.
 * @returns a message the model can act on without resending the whole spec.
 */
export function retryHint(ref: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return `${message} (ref: ${ref}; retry with {"ref":"${ref}","set":{"/field":value}})`
}
