/**
 * テスト用の偽物のバックエンド。Tauri の呼び出し（invoke）に、手元のデータで答える。
 *
 * - コンポーネントのテスト（Vitest）と、ブラウザで画面を出すとき（`pnpm dev:mock`、Playwright）で使う
 * - アプリの本体には入らない（`VITE_MOCK_BACKEND` を付けて起動したときだけ読み込む）
 * - クエリの評価は画面のテストに必要な範囲だけで、Firestore の動きを正確に再現するものではない
 */
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type {
  ConnectionConfig,
  DisplayDocument,
  DisplayValue,
  QueryExplain,
  QuerySpec,
  WhereClause,
} from "@/lib/api";

export const PROD_CONNECTION: ConnectionConfig = {
  id: "mock-prod",
  name: "mock-prod",
  projectId: "mock-project",
  databaseId: "(default)",
  readOnly: true,
  kind: "production",
};

export const EMULATOR_CONNECTION: ConnectionConfig = {
  id: "mock-emulator",
  name: "Emulator (mock)",
  projectId: "demo-firestore-viewer",
  databaseId: "(default)",
  readOnly: true,
  kind: "emulator",
  emulatorHost: "127.0.0.1:8080",
  authEmulatorHost: "127.0.0.1:9099",
};

function doc(path: string, fields: Record<string, DisplayValue>): DisplayDocument {
  return {
    id: path.split("/").pop() ?? "",
    path,
    name: `projects/mock-project/databases/(default)/documents/${path}`,
    fields,
    createTime: "2026-01-01T00:00:00.000000Z",
    updateTime: "2026-01-02T00:00:00.000000Z",
    missing: false,
  };
}

const LEVELS = ["info", "warn", "error"];

/** コレクションのパス → ドキュメント */
export function defaultData(): Record<string, DisplayDocument[]> {
  return {
    users: [
      doc("users/alice", {
        name: "Alice",
        age: 30,
        active: true,
        tags: ["admin", "beta"],
        createdAt: { $timestamp: "2026-01-01T09:00:00.123456Z" },
        profile: { address: { city: "Tokyo", zip: "100-0005" } },
      }),
      doc("users/bob", { name: "Bob", age: 25, active: false, tags: ["beta"], createdAt: { $timestamp: "2026-02-01T09:00:00Z" } }),
      doc("users/carol", { name: "Carol", age: 41, active: true, tags: [], createdAt: { $timestamp: "2026-03-01T09:00:00Z" } }),
    ],
    logs: Array.from({ length: 30 }, (_, i) =>
      doc(`logs/log-${String(i).padStart(3, "0")}`, {
        seq: i,
        level: LEVELS[i % 3],
        message: `message ${i}`,
      }),
    ),
  };
}

function fieldValue(d: DisplayDocument, path: string): DisplayValue | undefined {
  if (path === "__name__") return d.id;
  let v: DisplayValue | undefined = d.fields;
  for (const key of path.split(".")) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
    v = (v as Record<string, DisplayValue>)[key];
  }
  return v;
}

function parseValue(w: WhereClause, raw: string): DisplayValue {
  switch (w.valueType) {
    case "integer":
    case "double":
      return Number(raw);
    case "boolean":
      return raw === "true";
    case "null":
      return null;
    default:
      return raw;
  }
}

function matches(d: DisplayDocument, w: WhereClause): boolean {
  const actual = fieldValue(d, w.field.trim());
  const list = () => w.value.split(",").map((s) => parseValue(w, s.trim()));
  const expected = parseValue(w, w.value);
  switch (w.op) {
    case "==":
      return actual === expected;
    case "!=":
      return actual !== undefined && actual !== expected;
    case "<":
      return actual != null && expected != null && actual < expected;
    case "<=":
      return actual != null && expected != null && actual <= expected;
    case ">":
      return actual != null && expected != null && actual > expected;
    case ">=":
      return actual != null && expected != null && actual >= expected;
    case "in":
      return list().includes(actual as DisplayValue);
    case "not-in":
      return actual !== undefined && !list().includes(actual);
    case "array-contains":
      return Array.isArray(actual) && actual.includes(expected);
    case "array-contains-any":
      return Array.isArray(actual) && list().some((v) => actual.includes(v));
  }
}

/** QuerySpec を手元のデータに当てはめる（グループの中は AND、グループどうしは OR） */
export function evaluate(data: Record<string, DisplayDocument[]>, spec: QuerySpec, withLimit = true): DisplayDocument[] {
  const target = spec.target.trim().replace(/^\/+|\/+$/g, "");
  const source =
    spec.targetKind === "collectionGroup"
      ? Object.entries(data)
          .filter(([path]) => path.split("/").pop() === target)
          .flatMap(([, docs]) => docs)
      : (data[target] ?? []);
  const groups = [spec.where, ...(spec.orWhere ?? [])].filter((g) => g.length > 0);
  let out = groups.length === 0 ? [...source] : source.filter((d) => groups.some((g) => g.every((w) => matches(d, w))));
  for (const o of [...spec.orderBy].reverse()) {
    const sign = o.direction === "desc" ? -1 : 1;
    out = [...out].sort((a, b) => {
      const x = fieldValue(a, o.field.trim());
      const y = fieldValue(b, o.field.trim());
      return x === y ? 0 : (x ?? "") < (y ?? "") ? -sign : sign;
    });
  }
  return withLimit && spec.limit ? out.slice(0, spec.limit) : out;
}

function explainFor(spec: QuerySpec, results: number | null): QueryExplain {
  const fields = [...spec.where.map((w) => w.field), ...spec.orderBy.map((o) => o.field)].filter((f) => f.trim());
  const properties = `(${[...new Set(fields), "__name__"].map((f) => `${f} ASC`).join(", ")})`;
  const indexesUsed = [{ queryScope: spec.targetKind === "collectionGroup" ? "Collection group" : "Collection", properties }];
  const raw: Record<string, unknown> = {
    planSummary: { indexesUsed: [{ query_scope: indexesUsed[0].queryScope, properties }] },
  };
  if (results === null) return { analyzed: false, indexesUsed, stats: null, raw };
  const reads = Math.max(1, results);
  raw.executionStats = {
    resultsReturned: String(results),
    executionDuration: "0.012300s",
    readOperations: String(reads),
    debugStats: { index_entries_scanned: String(results), documents_scanned: String(results) },
  };
  return {
    analyzed: true,
    indexesUsed,
    stats: {
      resultsReturned: results,
      readOperations: reads,
      executionDurationMs: 12.3,
      indexEntriesScanned: results,
      documentsScanned: results,
    },
    raw,
  };
}

export interface FakeBackendOptions {
  /** 設定ファイル（settings.json）の最初の中身。既定は、本番と Emulator の2つの接続 */
  settings?: Record<string, unknown>;
  data?: Record<string, DisplayDocument[]>;
  /** open_text_file が返すファイルの中身（null はキャンセル） */
  openFile?: () => string | null;
}

export interface FakeBackend {
  /** 呼ばれたコマンドの記録 */
  calls: { cmd: string; args: Record<string, unknown> }[];
  /** 設定ファイル（settings.json）の今の中身 */
  settings: Record<string, unknown>;
  /** save_text_file で書き出されたファイル */
  savedFiles: { name: string; contents: string }[];
}

/** Tauri の呼び出しを、偽物のバックエンドに差し替える */
export function installFakeBackend(options: FakeBackendOptions = {}): FakeBackend {
  const data = options.data ?? defaultData();
  const backend: FakeBackend = {
    calls: [],
    settings: options.settings ?? {
      connections: [PROD_CONNECTION, EMULATOR_CONNECTION],
      activeConnectionId: PROD_CONNECTION.id,
    },
    savedFiles: [],
  };

  const handlers: Record<string, (a: Record<string, unknown>) => unknown> = {
    // --- 設定ファイル（tauri-plugin-store）
    "plugin:store|load": () => 1,
    "plugin:store|get_store": () => 1,
    "plugin:store|get": (a) => {
      const key = a.key as string;
      return [backend.settings[key] ?? null, key in backend.settings];
    },
    "plugin:store|set": (a) => {
      backend.settings[a.key as string] = a.value;
    },
    "plugin:store|delete": (a) => delete backend.settings[a.key as string],
    "plugin:store|save": () => undefined,

    // --- アプリの情報、更新、ウィンドウ
    "plugin:app|version": () => "0.0.0-mock",
    "plugin:updater|check": () => null,
    set_locale: () => undefined,
    set_gcloud_path: () => undefined,
    gcloud_status: () => ({ path: null, custom: false, version: null, error: null }),
    list_gcloud_accounts: () => [],
    reload_credentials: () => undefined,
    agent_info: () => ({ command: "/mock/irori-desk", logPath: null }),
    token_status: (a) => {
      const conn = a.connection as ConnectionConfig;
      return conn.kind === "emulator"
        ? { source: "emulator", account: null, expiresInSecs: null }
        : { source: "adc", account: "mock@example.com", expiresInSecs: 3000 };
    },

    // --- Firestore
    list_collection_ids: (a) => {
      const parent = ((a.parentPath as string | undefined) ?? "").replace(/^\/+|\/+$/g, "");
      const depth = parent ? parent.split("/").length + 1 : 1;
      const ids = Object.keys(data)
        .filter((p) => p.split("/").length === depth && (parent === "" || p.startsWith(`${parent}/`)))
        .map((p) => p.split("/").pop() as string);
      return [...new Set(ids)].sort();
    },
    list_documents: (a) => {
      const path = (a.collectionPath as string).replace(/^\/+|\/+$/g, "");
      return { documents: data[path] ?? [], nextPageToken: null };
    },
    get_document: (a) => {
      const path = a.path as string;
      const found = Object.values(data)
        .flat()
        .find((d) => d.path === path);
      if (!found) throw { code: "API", message: `Firestore API error 404 NOT_FOUND: ${path}`, detail: null };
      return found;
    },
    run_query: (a) => {
      const spec = a.spec as QuerySpec;
      const conn = a.connection as ConnectionConfig;
      const documents = evaluate(data, spec);
      return {
        documents,
        readTime: "2026-01-03T00:00:00.000000Z",
        structuredQuery: { structuredQuery: { from: [{ collectionId: spec.target }], mock: true } },
        explain: conn.kind === "emulator" ? null : explainFor(spec, documents.length),
      };
    },
    explain_query: (a) => {
      const conn = a.connection as ConnectionConfig;
      if (conn.kind === "emulator") {
        throw { code: "INVALID_INPUT", message: "The Firestore Emulator does not support Query Explain", detail: null };
      }
      return explainFor(a.spec as QuerySpec, null);
    },
    count_documents: (a) => evaluate(data, a.spec as QuerySpec, false).length,
    list_indexes: (a) => ({ collectionGroup: a.collectionId, composite: [], fieldOverrides: [] }),

    // --- Authentication
    list_auth_users: () => ({ users: [], nextPageToken: null }),
    lookup_auth_users: () => [],

    // --- ファイル
    save_text_file: (a) => {
      backend.savedFiles.push({ name: a.defaultName as string, contents: a.contents as string });
      return `/mock/${a.defaultName as string}`;
    },
    open_text_file: () => (options.openFile ? options.openFile() : null),
  };

  mockWindows("main");
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      backend.calls.push({ cmd, args });
      const handler = handlers[cmd];
      if (handler) return handler(args);
      // ウィンドウやテーマなど、画面のテストに関係のない呼び出しは何もしない
      return null;
    },
    { shouldMockEvents: true },
  );
  return backend;
}
