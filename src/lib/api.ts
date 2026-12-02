import { invoke } from "@tauri-apps/api/core";
import { track } from "./connectionStatus";

export type ConnectionKind = "production" | "emulator";

export interface ConnectionConfig {
  id: string;
  name: string;
  projectId: string;
  databaseId?: string;
  quotaProject?: string;
  readOnly: boolean;
  kind: ConnectionKind;
  emulatorHost?: string;
  /** Firebase Auth Emulator のホスト（Emulator 接続のみ） */
  authEmulatorHost?: string;
  /** 本番接続で使う gcloud のアカウント。未指定なら ADC */
  account?: string;
  /** AI エージェント（MCP）からの利用を許可するか（docs/MCP.md）。既定はオフ */
  agentAccess?: boolean;
  /** AI エージェントに返す Authentication の個人情報。既定は一部を伏せる */
  agentAuthPii?: "masked" | "full";
}

/** Rust 側 AppError のシリアライズ形式 */
export interface AppError {
  code: "AUTH" | "API" | "NETWORK" | "INVALID_INPUT" | "DECODE" | "FILE" | "INTERNAL";
  message: string;
  detail: string | null;
}

export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    return e as AppError;
  }
  return { code: "INTERNAL", message: String(e), detail: null };
}

/** 表示用JSON（規則は src-tauri/src/firestore/value.rs） */
export type DisplayValue =
  | null
  | boolean
  | number
  | string
  | DisplayValue[]
  | { [key: string]: DisplayValue };

export interface DisplayDocument {
  id: string;
  /** `users/alice` のような相対パス */
  path: string;
  /** `projects/.../documents/users/alice` */
  name: string;
  fields: Record<string, DisplayValue>;
  createTime: string | null;
  updateTime: string | null;
  /** 実体がなく、サブコレクションだけを持つドキュメント */
  missing: boolean;
}

export interface DocumentPage {
  documents: DisplayDocument[];
  nextPageToken: string | null;
}

export function listCollectionIds(
  connection: ConnectionConfig,
  parentPath?: string,
): Promise<string[]> {
  return track(invoke("list_collection_ids", { connection, parentPath }));
}

export function getDocument(connection: ConnectionConfig, path: string): Promise<DisplayDocument> {
  return track(invoke("get_document", { connection, path }));
}

export function listDocuments(
  connection: ConnectionConfig,
  collectionPath: string,
  pageSize: number,
  pageToken?: string | null,
): Promise<DocumentPage> {
  return track(invoke("list_documents", { connection, collectionPath, pageSize, pageToken }));
}

export type WhereOp =
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "in"
  | "not-in"
  | "array-contains"
  | "array-contains-any";

export type QueryValueType =
  | "string"
  | "integer"
  | "double"
  | "boolean"
  | "null"
  | "timestamp"
  | "reference";

export interface WhereClause {
  field: string;
  op: WhereOp;
  valueType: QueryValueType;
  /** in / not-in / array-contains-any はカンマ区切り */
  value: string;
}

export interface OrderClause {
  field: string;
  direction: "asc" | "desc";
}

export interface QuerySpec {
  targetKind: "collection" | "collectionGroup";
  /** collection ならコレクションパス、collectionGroup ならコレクションID */
  target: string;
  where: WhereClause[];
  /**
   * OR でつなぐ、追加の条件グループ（グループの中は AND）。
   * 全体は (where) OR (orWhere[0]) OR (orWhere[1]) ... になる。以前に保存したクエリには無い
   */
  orWhere?: WhereClause[][];
  orderBy: OrderClause[];
  limit: number | null;
}

/** Query Explain：クエリが使うインデックスと、実行したときの統計 */
export interface QueryExplain {
  /** true ならクエリを実行した結果（統計あり）。false なら計画だけ */
  analyzed: boolean;
  indexesUsed: { queryScope: string | null; properties: string | null }[];
  stats: {
    resultsReturned: number | null;
    /** 課金される読み取りの回数 */
    readOperations: number | null;
    executionDurationMs: number | null;
    indexEntriesScanned: number | null;
    documentsScanned: number | null;
  } | null;
  /** Firestore が返した explainMetrics そのまま */
  raw: unknown;
}

export interface QueryResult {
  documents: DisplayDocument[];
  readTime: string | null;
  structuredQuery: unknown;
  /** Emulator では null */
  explain: QueryExplain | null;
}

/** クエリを実行せずに、計画（使うインデックス）だけを取得する。読み取り1回分が課金される */
export function explainQuery(connection: ConnectionConfig, spec: QuerySpec): Promise<QueryExplain> {
  return track(invoke("explain_query", { connection, spec }));
}

export function runQuery(connection: ConnectionConfig, spec: QuerySpec): Promise<QueryResult> {
  return track(invoke("run_query", { connection, spec }));
}

/** 保存ダイアログで選んだファイルに書き込む。キャンセル時は null */
export function saveTextFile(
  defaultName: string,
  filterName: string,
  extension: string,
  contents: string,
): Promise<string | null> {
  return invoke("save_text_file", { defaultName, filterName, extension, contents });
}

/** ファイルを選ぶダイアログを出して、テキストとして読む。キャンセル時は null */
export function openTextFile(filterName: string, extension: string): Promise<string | null> {
  return invoke("open_text_file", { filterName, extension });
}

/** Firebase Authentication のユーザー（パスワードのハッシュ等は Rust 側で除去済み） */
export interface DisplayUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  phoneNumber: string | null;
  photoUrl: string | null;
  disabled: boolean;
  providers: string[];
  createdAt: string | null;
  lastLoginAt: string | null;
  lastRefreshAt: string | null;
  customClaims: unknown;
  tenantId: string | null;
  raw: Record<string, unknown>;
}

export interface UserPage {
  users: DisplayUser[];
  nextPageToken: string | null;
}

export type UserLookupKind = "uid" | "email" | "phone";

export function listAuthUsers(
  connection: ConnectionConfig,
  pageSize: number,
  pageToken?: string | null,
): Promise<UserPage> {
  return track(invoke("list_auth_users", { connection, pageSize, pageToken }));
}

export function lookupAuthUsers(
  connection: ConnectionConfig,
  kind: UserLookupKind,
  value: string,
): Promise<DisplayUser[]> {
  return track(invoke("lookup_auth_users", { connection, kind, value }));
}

export interface GcloudAccount {
  account: string;
  /** gcloud CLI で現在有効なアカウント */
  active: boolean;
}

export function listGcloudAccounts(): Promise<GcloudAccount[]> {
  return invoke("list_gcloud_accounts");
}

/** ブラウザで Google にログインして gcloud にアカウントを追加する（account 指定で再ログイン） */
export function gcloudLogin(account?: string): Promise<GcloudAccount[]> {
  return invoke("gcloud_login", { account });
}

/** 同梱したサードパーティのライセンス一覧を開く */
export function openLicenses(): Promise<void> {
  return invoke("open_licenses");
}

export interface GcloudStatus {
  /** 使う gcloud の場所（見つからなければ null） */
  path: string | null;
  /** 設定で指定した場所か */
  custom: boolean;
  /** `gcloud --version` の1行目 */
  version: string | null;
  error: string | null;
}

/** 設定で指定した gcloud の場所を Rust 側に反映する（null なら自動で探す） */
export function setGcloudPath(path: string | null): Promise<void> {
  return invoke("set_gcloud_path", { path });
}

export function gcloudStatus(): Promise<GcloudStatus> {
  return invoke("gcloud_status");
}

/** gcloud の実行ファイルを選ぶ。キャンセル時は null */
export function pickGcloudPath(): Promise<string | null> {
  return invoke("pick_gcloud_path");
}

export interface AgentInfo {
  /** MCP サーバーとして起動するときの実行ファイル（`<command> mcp`） */
  command: string;
  logPath: string | null;
}

export function agentInfo(): Promise<AgentInfo> {
  return invoke("agent_info");
}

/** AI エージェントの記録（agent-log.jsonl）を開く */
export function openAgentLog(): Promise<void> {
  return invoke("open_agent_log");
}

export interface TokenStatus {
  source: "adc" | "gcloud" | "emulator";
  account: string | null;
  /** アクセストークンの残り秒数（自動で更新されるため、切れても接続は続く） */
  expiresInSecs: number | null;
}

export function tokenStatus(connection: ConnectionConfig): Promise<TokenStatus> {
  return invoke("token_status", { connection });
}

/** ブラウザで Google にログインして ADC を作り直す */
export function adcLogin(): Promise<void> {
  return invoke("adc_login");
}

/** ADC を読み直し、gcloud のトークンキャッシュを捨てる */
export function reloadCredentials(): Promise<void> {
  return invoke("reload_credentials");
}

export interface IndexField {
  fieldPath: string;
  mode: "asc" | "desc" | "array-contains" | "vector";
}

export interface CompositeIndex {
  id: string;
  collectionGroup: string;
  queryScope: "COLLECTION" | "COLLECTION_GROUP" | string;
  fields: IndexField[];
  state: "READY" | "CREATING" | "NEEDS_REPAIR" | string;
}

export interface FieldOverride {
  fieldPath: string;
  /** 空なら自動インデックスを無効にしている */
  indexes: { queryScope: string; mode: IndexField["mode"]; state: string }[];
  ttl: boolean;
}

export interface CollectionIndexes {
  collectionGroup: string;
  composite: CompositeIndex[];
  fieldOverrides: FieldOverride[];
}

/** コレクションID（コレクショングループ）単位のインデックス情報 */
export function listIndexes(connection: ConnectionConfig, collectionId: string): Promise<CollectionIndexes> {
  return track(invoke("list_indexes", { connection, collectionId }));
}

/** 条件に一致するドキュメント数（集計クエリ。limit は無視） */
export function countDocuments(connection: ConnectionConfig, spec: QuerySpec): Promise<number> {
  return track(invoke("count_documents", { connection, spec }));
}
