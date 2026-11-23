/**
 * Helpers for reading a GenieACS device document.
 * GenieACS stores TR-069 parameters as nested JSON objects; leaf values live in `_value`.
 */

export type GenieNode = { [key: string]: unknown };

export function isNode(v: unknown): v is GenieNode {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function nodeAt(root: unknown, path: readonly string[]): GenieNode | null {
  let cur: unknown = root;
  for (const part of path) {
    if (!isNode(cur)) return null;
    cur = cur[part];
  }
  return isNode(cur) ? cur : null;
}

export function valueOf(node: unknown): unknown {
  if (!isNode(node)) return undefined;
  return node["_value"];
}

export function stringOf(node: unknown): string | null {
  const v = valueOf(node);
  if (typeof v === "string") return v.trim() === "" ? null : v;
  if (typeof v === "number") return String(v);
  return null;
}

export function numberOf(node: unknown): number | null {
  const v = valueOf(node);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function booleanOf(node: unknown): boolean | null {
  const v = valueOf(node);
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (["true", "1"].includes(v.toLowerCase())) return true;
    if (["false", "0"].includes(v.toLowerCase())) return false;
  }
  return null;
}

export function isWritable(node: unknown): boolean {
  return isNode(node) && node["_writable"] === true;
}

export function isObjectNode(node: unknown): boolean {
  return isNode(node) && node["_object"] === true;
}

/** Numeric instance indices of an object node, sorted ascending. */
export function instanceKeys(node: unknown): string[] {
  if (!isNode(node)) return [];
  return Object.keys(node)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b));
}

export function timestampOf(node: unknown): string | null {
  if (!isNode(node)) return null;
  const t = node["_timestamp"];
  return typeof t === "string" ? t : null;
}

/** Finds the first non-empty string value for any leaf whose key matches, depth-first. */
export function findFirstString(root: unknown, key: string, maxDepth = 8): string | null {
  let found: string | null = null;
  const visit = (node: unknown, depth: number): boolean => {
    if (!isNode(node) || depth > maxDepth) return false;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_")) continue;
      if (k === key) {
        const s = stringOf(v);
        if (s) {
          found = s;
          return true;
        }
      }
      if (isNode(v) && visit(v, depth + 1)) return true;
    }
    return false;
  };
  visit(root, 0);
  return found;
}
