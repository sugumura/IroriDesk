import { load, type Store } from "@tauri-apps/plugin-store";
import type { ConnectionConfig } from "./api";
import { type Appearance, normalizeAppearance } from "./appearance";
import type { ColumnConfig } from "./columns";
import type { HistoryEntry } from "./queryHistory";
import type { SavedQuery } from "./savedQueries";
import type { SavedSession } from "./session";

const FILE = "settings.json";

let storePromise: Promise<Store> | null = null;
function store(): Promise<Store> {
  storePromise ??= load(FILE, { defaults: {}, autoSave: 200 }).catch((e: unknown) => {
    // 失敗を記憶せず、次回呼び出しで再試行する
    storePromise = null;
    throw e;
  });
  return storePromise;
}

export interface PersistedSettings {
  connections: ConnectionConfig[];
  activeConnectionId: string | null;
}

/** 初回起動時に用意する Emulator 接続（README の手順と対応） */
export const DEFAULT_EMULATOR_CONNECTION: ConnectionConfig = {
  id: "emulator-demo",
  name: "Emulator (demo)",
  projectId: "demo-firestore-viewer",
  databaseId: "(default)",
  readOnly: true,
  kind: "emulator",
  emulatorHost: "127.0.0.1:8080",
  authEmulatorHost: "127.0.0.1:9099",
};

export async function loadSettings(): Promise<PersistedSettings> {
  const s = await store();
  const connections = await s.get<ConnectionConfig[]>("connections");
  const activeConnectionId = await s.get<string | null>("activeConnectionId");
  if (!connections) {
    return {
      connections: [DEFAULT_EMULATOR_CONNECTION],
      activeConnectionId: DEFAULT_EMULATOR_CONNECTION.id,
    };
  }
  return { connections, activeConnectionId: activeConnectionId ?? null };
}

export async function loadAppearance(): Promise<Appearance> {
  const s = await store();
  return normalizeAppearance(await s.get<Partial<Appearance>>("appearance"));
}

export async function saveAppearance(appearance: Appearance): Promise<void> {
  const s = await store();
  await s.set("appearance", appearance);
}

/** 接続×コレクションごとの列設定 */
export async function loadColumnConfigs(): Promise<Record<string, ColumnConfig>> {
  const s = await store();
  return (await s.get<Record<string, ColumnConfig>>("columns")) ?? {};
}

export async function saveColumnConfigs(configs: Record<string, ColumnConfig>): Promise<void> {
  const s = await store();
  await s.set("columns", configs);
}

/** 接続ごとのクエリ履歴 */
export async function loadQueryHistory(): Promise<Record<string, HistoryEntry[]>> {
  const s = await store();
  return (await s.get<Record<string, HistoryEntry[]>>("queryHistory")) ?? {};
}

export async function saveQueryHistory(history: Record<string, HistoryEntry[]>): Promise<void> {
  const s = await store();
  await s.set("queryHistory", history);
}

/** 接続ごとの、名前を付けて保存したクエリ */
export async function loadSavedQueries(): Promise<Record<string, SavedQuery[]>> {
  const s = await store();
  return (await s.get<Record<string, SavedQuery[]>>("savedQueries")) ?? {};
}

export async function saveSavedQueries(saved: Record<string, SavedQuery[]>): Promise<void> {
  const s = await store();
  await s.set("savedQueries", saved);
}

/** 設定で指定した gcloud CLI の場所（null なら自動で探す） */
export async function loadGcloudPath(): Promise<string | null> {
  const s = await store();
  return (await s.get<string | null>("gcloudPath")) ?? null;
}

export async function saveGcloudPath(path: string | null): Promise<void> {
  const s = await store();
  await s.set("gcloudPath", path);
}

/** AI エージェント（MCP）の読み取りの確認基準（docs/MCP.md）。上限ではなく、超えたら利用者に確認する */
export interface AgentSettings {
  confirmDocsPerCall: number;
  confirmDocsPerSession: number;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = { confirmDocsPerCall: 300, confirmDocsPerSession: 2000 };

export async function loadAgentSettings(): Promise<AgentSettings> {
  const s = await store();
  return { ...DEFAULT_AGENT_SETTINGS, ...((await s.get<Partial<AgentSettings>>("agent")) ?? {}) };
}

export async function saveAgentSettings(agent: AgentSettings): Promise<void> {
  const s = await store();
  await s.set("agent", agent);
}

/** 起動時にアップデートを確認するか（既定はオン） */
export async function loadAutoCheckUpdates(): Promise<boolean> {
  const s = await store();
  return (await s.get<boolean>("autoCheckUpdates")) ?? true;
}

export async function saveAutoCheckUpdates(on: boolean): Promise<void> {
  const s = await store();
  await s.set("autoCheckUpdates", on);
}

/** このアプリからログインした時刻（キーは gcloud のアカウント、または "adc"） */
export async function loadLastLogins(): Promise<Record<string, string>> {
  const s = await store();
  return (await s.get<Record<string, string>>("lastLogins")) ?? {};
}

export async function recordLogin(key: string): Promise<void> {
  const s = await store();
  const all = (await s.get<Record<string, string>>("lastLogins")) ?? {};
  await s.set("lastLogins", { ...all, [key]: new Date().toISOString() });
}

/** 接続ごとに開いていたタブ（再起動・接続の切り替えで復元する） */
export async function loadSessions(): Promise<Record<string, SavedSession>> {
  const s = await store();
  return (await s.get<Record<string, SavedSession>>("sessions")) ?? {};
}

export async function saveSessions(sessions: Record<string, SavedSession>): Promise<void> {
  const s = await store();
  await s.set("sessions", sessions);
}

export async function saveSettings(settings: PersistedSettings): Promise<void> {
  const s = await store();
  await s.set("connections", settings.connections);
  await s.set("activeConnectionId", settings.activeConnectionId);
}
