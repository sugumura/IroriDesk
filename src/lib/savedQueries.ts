import type { QuerySpec, QueryValueType, WhereOp } from "./api";

export const MAX_NAME_LENGTH = 80;
/** ファイルから読み込むクエリの上限（壊れたファイルや巨大なファイルで固まらないようにする） */
export const MAX_IMPORT = 500;

/** 名前を付けて保存したクエリ（接続ごと） */
export interface SavedQuery {
  id: string;
  name: string;
  spec: QuerySpec;
  /** 最後に保存した日時（ISO） */
  savedAt: string;
}

/** エクスポートするファイルの形。接続の情報やデータは含めず、クエリの条件だけを入れる */
export interface SavedQueriesFile {
  format: "irori-desk/saved-queries";
  version: 1;
  queries: { name: string; spec: QuerySpec }[];
}

const OPS: readonly WhereOp[] = ["==", "!=", "<", "<=", ">", ">=", "in", "not-in", "array-contains", "array-contains-any"];
const VALUE_TYPES: readonly QueryValueType[] = ["string", "integer", "double", "boolean", "null", "timestamp", "reference"];

export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
}

function byName(a: SavedQuery, b: SavedQuery): number {
  return a.name.localeCompare(b.name);
}

/** 保存する。同じ名前があれば上書きする（id はそのまま）。名前の順に並べて返す */
export function upsertSavedQuery(
  list: SavedQuery[],
  name: string,
  spec: QuerySpec,
  now = new Date(),
  newId: () => string = () => crypto.randomUUID(),
): SavedQuery[] {
  const clean = cleanName(name);
  if (!clean) return list;
  const existing = list.find((q) => q.name === clean);
  const entry: SavedQuery = {
    id: existing?.id ?? newId(),
    name: clean,
    spec: structuredClone(spec),
    savedAt: now.toISOString(),
  };
  return [...list.filter((q) => q.name !== clean), entry].sort(byName);
}

export function toFile(list: SavedQuery[]): SavedQueriesFile {
  return {
    format: "irori-desk/saved-queries",
    version: 1,
    queries: list.map((q) => ({ name: q.name, spec: q.spec })),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** ファイルから読んだ値が QuerySpec の形をしていれば、知っている項目だけを取り出して返す */
export function parseSpec(v: unknown): QuerySpec | null {
  if (!isRecord(v)) return null;
  if (v.targetKind !== "collection" && v.targetKind !== "collectionGroup") return null;
  if (typeof v.target !== "string") return null;
  const where = v.where ?? [];
  const orderBy = v.orderBy ?? [];
  if (!Array.isArray(where) || !Array.isArray(orderBy)) return null;
  const limit = v.limit ?? null;
  if (limit !== null && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) return null;

  const parseRows = (rows: unknown[]): QuerySpec["where"] | null => {
    const out: QuerySpec["where"] = [];
    for (const w of rows) {
      if (!isRecord(w) || typeof w.field !== "string") return null;
      if (!OPS.includes(w.op as WhereOp) || !VALUE_TYPES.includes(w.valueType as QueryValueType)) return null;
      const value = w.value ?? "";
      if (typeof value !== "string") return null;
      out.push({ field: w.field, op: w.op as WhereOp, valueType: w.valueType as QueryValueType, value });
    }
    return out;
  };
  const outWhere = parseRows(where);
  if (!outWhere) return null;
  const orGroups = v.orWhere ?? [];
  if (!Array.isArray(orGroups)) return null;
  const outOr: QuerySpec["where"][] = [];
  for (const g of orGroups) {
    const rows = Array.isArray(g) ? parseRows(g) : null;
    if (!rows) return null;
    if (rows.length > 0) outOr.push(rows);
  }
  const outOrder: QuerySpec["orderBy"] = [];
  for (const o of orderBy) {
    if (!isRecord(o) || typeof o.field !== "string") return null;
    if (o.direction !== "asc" && o.direction !== "desc") return null;
    outOrder.push({ field: o.field, direction: o.direction });
  }
  return {
    targetKind: v.targetKind,
    target: v.target,
    where: outWhere,
    ...(outOr.length > 0 ? { orWhere: outOr } : {}),
    orderBy: outOrder,
    limit,
  };
}

export type ParseResult =
  | { ok: true; queries: { name: string; spec: QuerySpec }[]; skipped: number }
  | { ok: false; reason: "notJson" | "wrongFormat" };

/** エクスポートしたファイルの中身を読む。形の合わないクエリは飛ばして、その数を返す */
export function parseFile(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "notJson" };
  }
  if (!isRecord(data) || data.format !== "irori-desk/saved-queries" || !Array.isArray(data.queries)) {
    return { ok: false, reason: "wrongFormat" };
  }
  const queries: { name: string; spec: QuerySpec }[] = [];
  let skipped = 0;
  for (const q of data.queries.slice(0, MAX_IMPORT)) {
    const name = isRecord(q) && typeof q.name === "string" ? cleanName(q.name) : "";
    const spec = isRecord(q) ? parseSpec(q.spec) : null;
    if (name && spec) queries.push({ name, spec });
    else skipped++;
  }
  skipped += Math.max(0, data.queries.length - MAX_IMPORT);
  return { ok: true, queries, skipped };
}

/** 読み込んだクエリを足す。同じ名前は上書きする */
export function mergeImported(
  list: SavedQuery[],
  imported: { name: string; spec: QuerySpec }[],
  now = new Date(),
  newId?: () => string,
): { list: SavedQuery[]; added: number; updated: number } {
  let out = list;
  let added = 0;
  let updated = 0;
  for (const q of imported) {
    if (out.some((s) => s.name === q.name)) updated++;
    else added++;
    out = upsertSavedQuery(out, q.name, q.spec, now, newId);
  }
  return { list: out, added, updated };
}
