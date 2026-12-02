import { describe, expect, it } from "vitest";
import type { QuerySpec } from "./api";
import { MAX_NAME_LENGTH, mergeImported, parseFile, parseSpec, toFile, upsertSavedQuery } from "./savedQueries";

const spec: QuerySpec = {
  targetKind: "collection",
  target: "logs",
  where: [{ field: "level", op: "==", valueType: "string", value: "error" }],
  orderBy: [{ field: "seq", direction: "desc" }],
  limit: 5,
};
const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
const ids = () => {
  let n = 0;
  return () => `id-${++n}`;
};

describe("upsertSavedQuery", () => {
  it("adds in name order and overwrites the same name", () => {
    const newId = ids();
    let list = upsertSavedQuery([], "  Errors   today ", spec, at(0), newId);
    list = upsertSavedQuery(list, "A first", { ...spec, limit: 1 }, at(1), newId);
    expect(list.map((q) => q.name)).toEqual(["A first", "Errors today"]);

    const again = upsertSavedQuery(list, "Errors today", { ...spec, limit: 9 }, at(2), newId);
    expect(again).toHaveLength(2);
    const updated = again.find((q) => q.name === "Errors today")!;
    expect(updated.id).toBe("id-1");
    expect(updated.spec.limit).toBe(9);
    expect(updated.savedAt).toBe(at(2).toISOString());
  });

  it("ignores an empty name, cuts a long one, and does not share the spec object", () => {
    expect(upsertSavedQuery([], "   ", spec)).toEqual([]);
    const [q] = upsertSavedQuery([], "x".repeat(200), spec, at(0), ids());
    expect(q.name).toHaveLength(MAX_NAME_LENGTH);
    expect(q.spec).toEqual(spec);
    expect(q.spec).not.toBe(spec);
  });
});

describe("parseSpec", () => {
  it("keeps only known fields and fills defaults", () => {
    expect(parseSpec({ targetKind: "collectionGroup", target: "orders", extra: 1 })).toEqual({
      targetKind: "collectionGroup",
      target: "orders",
      where: [],
      orderBy: [],
      limit: null,
    });
    expect(parseSpec({ ...spec, where: [{ ...spec.where[0], unknown: true }] })).toEqual(spec);
  });

  it("reads OR groups and drops empty ones", () => {
    const row = spec.where[0];
    expect(parseSpec({ ...spec, orWhere: [[row], [], [{ ...row, extra: 1 }]] })).toEqual({ ...spec, orWhere: [[row], [row]] });
    expect(parseSpec({ ...spec, orWhere: [[]] })).toEqual(spec);
    expect(parseSpec({ ...spec, orWhere: "x" })).toBeNull();
    expect(parseSpec({ ...spec, orWhere: [row] })).toBeNull();
    expect(parseSpec({ ...spec, orWhere: [[{ ...row, op: "LIKE" }]] })).toBeNull();
  });

  it("rejects wrong shapes", () => {
    expect(parseSpec(null)).toBeNull();
    expect(parseSpec({ ...spec, targetKind: "table" })).toBeNull();
    expect(parseSpec({ ...spec, target: 1 })).toBeNull();
    expect(parseSpec({ ...spec, limit: 0 })).toBeNull();
    expect(parseSpec({ ...spec, limit: "5" })).toBeNull();
    expect(parseSpec({ ...spec, where: [{ field: "a", op: "LIKE", valueType: "string", value: "" }] })).toBeNull();
    expect(parseSpec({ ...spec, where: [{ field: "a", op: "==", valueType: "date", value: "" }] })).toBeNull();
    expect(parseSpec({ ...spec, orderBy: [{ field: "a", direction: "up" }] })).toBeNull();
  });
});

describe("export and import", () => {
  it("round-trips through the file format", () => {
    const list = upsertSavedQuery([], "Errors", spec, at(0), ids());
    const text = JSON.stringify(toFile(list));
    expect(JSON.parse(text)).toEqual({
      format: "irori-desk/saved-queries",
      version: 1,
      queries: [{ name: "Errors", spec }],
    });
    expect(parseFile(text)).toEqual({ ok: true, queries: [{ name: "Errors", spec }], skipped: 0 });
  });

  it("reports files that are not saved queries", () => {
    expect(parseFile("{oops")).toEqual({ ok: false, reason: "notJson" });
    expect(parseFile("[]")).toEqual({ ok: false, reason: "wrongFormat" });
    expect(parseFile(JSON.stringify({ format: "other", queries: [] }))).toEqual({ ok: false, reason: "wrongFormat" });
  });

  it("skips broken entries and counts them", () => {
    const text = JSON.stringify({
      format: "irori-desk/saved-queries",
      version: 1,
      queries: [{ name: "ok", spec }, { name: "", spec }, { name: "bad", spec: { target: 1 } }, "x"],
    });
    expect(parseFile(text)).toEqual({ ok: true, queries: [{ name: "ok", spec }], skipped: 3 });
  });

  it("merges by name", () => {
    const newId = ids();
    const list = upsertSavedQuery([], "Errors", spec, at(0), newId);
    const r = mergeImported(
      list,
      [
        { name: "Errors", spec: { ...spec, limit: 50 } },
        { name: "New", spec },
      ],
      at(5),
      newId,
    );
    expect([r.added, r.updated]).toEqual([1, 1]);
    expect(r.list.map((q) => [q.name, q.spec.limit, q.id])).toEqual([
      ["Errors", 50, "id-1"],
      ["New", 5, "id-2"],
    ]);
  });
});
