// JSON Merge Patch (RFC 7396): how the TGB server changes a part of the state.
// - a field set to null deletes the field;
// - objects are merged recursively;
// - everything else (numbers, strings, arrays) is replaced as a whole.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isObject = (value: unknown): value is Record<string, Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Apply a patch and return the new value. The original is not changed. */
export function applyMergePatch(target: Json, patch: Json): Json {
  if (!isObject(patch)) return patch;

  const result: Record<string, Json> = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = applyMergePatch(result[key] ?? null, value);
  }
  return result;
}

/**
 * The patch that turns `before` into `after`, or `undefined` if nothing changed.
 * Arrays are compared as a whole: if one item changed, the whole array is sent.
 * So keep growing data in an object with keys, not in an array.
 */
export function createMergePatch(before: Json, after: Json): Json | undefined {
  if (!isObject(before) || !isObject(after)) {
    return sameJson(before, after) ? undefined : after;
  }

  const patch: Record<string, Json> = {};
  for (const key of Object.keys(before)) {
    if (!(key in after)) patch[key] = null;
  }
  for (const [key, value] of Object.entries(after)) {
    if (!(key in before)) {
      patch[key] = value;
      continue;
    }
    const change = createMergePatch(before[key], value);
    if (change !== undefined) patch[key] = change;
  }
  return Object.keys(patch).length ? patch : undefined;
}

/**
 * Whether the values are equal. Field order does not matter: the server returns
 * fields sorted, so comparing JSON texts would treat everything it has already
 * saved as changed. `undefined` works as in JSON: no field, or `null` in an array.
 */
function sameJson(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameJson(item ?? null, b[i] ?? null));
  }
  if (isObject(a) && isObject(b)) {
    for (const key in a) if (!sameJson(a[key], b[key])) return false;
    for (const key in b) if (b[key] !== undefined && a[key] === undefined) return false;
    return true;
  }
  if (typeof a === "object" || typeof b === "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
