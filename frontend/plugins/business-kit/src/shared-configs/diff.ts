import type { JsonValue } from './types.ts';

type Field = JsonValue | undefined; // undefined denotes absence, not JSON null.
type Config = Record<string, JsonValue>;
export interface JsonDiff {
  path: string;
  type: 'added' | 'removed' | 'changed';
  before: Field;
  after: Field;
}
export interface MergeConflict {
  path: string;
  base: Field;
  local: Field;
  remote: Field;
}
export type MergeChoice = 'local' | 'remote' | { manual: JsonValue };
type Choices = Record<string, MergeChoice>;

function object(value: Field): value is Config {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keys(...values: Config[]) {
  return new Set(values.flatMap(value => Object.keys(value)));
}

function read(value: Config, key: string): Field {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

function child(parent: string, key: string) {
  if (/^[A-Za-z_]\w*$/.test(key)) return parent ? parent + '.' + key : key;
  return parent + '[' + JSON.stringify(key) + ']';
}

function equal(a: Field, b: Field): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => equal(item, b[i]));
  if (!object(a) || !object(b)) return false;
  return Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(key => equal(a[key], read(b, key)));
}

export function diffJson(before: JsonValue, after: JsonValue): JsonDiff[] {
  const changes: JsonDiff[] = [];
  function visit(a: Field, b: Field, path: string) {
    if (a === b) return;
    if (object(a) && object(b)) {
      for (const key of keys(a, b)) visit(read(a, key), read(b, key), child(path, key));
    } else if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) visit(a[i], b[i], path + '[' + i + ']');
    } else {
      changes.push({ path: path || '$', before: a, after: b,
        type: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed' });
    }
  }
  visit(before, after, '');
  return changes;
}

export function threeWayMerge(base: Config, local: Config, remote: Config, choices?: Choices):
  { merged: Config; conflicts: MergeConflict[] };
export function threeWayMerge(base: JsonValue, local: JsonValue, remote: JsonValue, choices?: Choices):
  { merged: JsonValue; conflicts: MergeConflict[] };
export function threeWayMerge(base: JsonValue, local: JsonValue, remote: JsonValue, choices: Choices = {}) {
  const conflicts: MergeConflict[] = [];
  function merge(b: Field, l: Field, r: Field, path: string): Field {
    if (equal(l, r) || equal(b, r)) return l;
    if (equal(b, l)) return r;
    if ((object(b) || b === undefined) && object(l) && object(r)) {
      const original = b ?? {};
      const entries: [string, JsonValue][] = [];
      for (const key of keys(original, l, r)) {
        const value = merge(read(original, key), read(l, key), read(r, key), child(path, key));
        if (value !== undefined) entries.push([key, value]);
      }
      return Object.fromEntries(entries);
    }
    // Insertions and deletions can shift indexes; never guess which rows correspond.
    if (Array.isArray(b) && Array.isArray(l) && Array.isArray(r)
      && b.length === l.length && b.length === r.length)
      return b.map((item, i) => merge(item, l[i], r[i], path + '[' + i + ']')!);

    const id = path || '$';
    const choice = Object.hasOwn(choices, id) ? choices[id] : undefined;
    if (choice === 'remote') return r;
    if (choice === 'local') return l;
    if (choice) return choice.manual;
    conflicts.push({ path: id, base: b, local: l, remote: r });
    return l;
  }
  return { merged: structuredClone(merge(base, local, remote, '')!), conflicts };
}
