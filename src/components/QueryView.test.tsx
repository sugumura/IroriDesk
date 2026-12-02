// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuerySpec } from "@/lib/api";
import { EMULATOR_CONNECTION, type FakeBackend, installFakeBackend, PROD_CONNECTION } from "@/test/fakeBackend";

/**
 * クエリの画面の操作のテスト。Tauri の呼び出しは偽物のバックエンド（src/test/fakeBackend.ts）が答える。
 * 見た目（並びや折り返し）は e2e/ のブラウザのテストで確かめる
 */

let backend: FakeBackend;
let useStore: typeof import("@/store").useStore;
let QueryView: typeof import("./QueryView").QueryView;

/** ストアは状態をモジュールに持つので、テストごとに読み込み直してから画面を出す */
async function setup(options: { connectionId?: string; spec?: Partial<QuerySpec>; openFile?: () => string | null } = {}) {
  vi.resetModules();
  backend = installFakeBackend({
    settings: {
      connections: [PROD_CONNECTION, EMULATOR_CONNECTION],
      activeConnectionId: options.connectionId ?? PROD_CONNECTION.id,
      appearance: { language: "ja" },
    },
    openFile: options.openFile,
  });
  ({ useStore } = await import("@/store"));
  ({ QueryView } = await import("./QueryView"));
  const { emptyQuerySpec } = await import("@/store");
  await useStore.getState().init();
  useStore.getState().openQuery({ ...emptyQuerySpec("logs"), ...options.spec });

  function Host() {
    const tab = useStore((s) => s.tabs.find((t) => t.kind === "query"));
    return tab?.kind === "query" ? <QueryView tab={tab} /> : null;
  }
  render(<Host />);
  return userEvent.setup();
}

const queryTab = () => {
  const tab = useStore.getState().tabs.find((t) => t.kind === "query");
  if (tab?.kind !== "query") throw new Error("no query tab");
  return tab;
};
const lastCall = (cmd: string) => backend.calls.filter((c) => c.cmd === cmd).pop();
const error = { field: "level", op: "==", valueType: "string", value: "error" } as const;

beforeEach(() => {
  localStorage.clear();
});

describe("クエリの実行と Query Explain", () => {
  it("実行すると、件数の行に読み取りの回数と実行時間が出て、押すと詳細が開く", async () => {
    const user = await setup({ spec: { where: [error] } });
    await user.click(screen.getByRole("button", { name: "実行" }));

    const info = await screen.findByRole("button", { name: /読み取り 10 回 · 12 ms/ });
    expect(screen.getByText(/10 件/)).toBeInTheDocument();
    // 結果より上に、Query Explain の行を増やさない
    expect(screen.queryByText("Query Explain")).not.toBeInTheDocument();

    await user.click(info);
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("Query Explain")).toBeInTheDocument();
    expect(within(panel).getByText("Collection (level ASC, __name__ ASC)")).toBeInTheDocument();
    expect(within(panel).getByText("インデックス 10 件 / ドキュメント 10 件")).toBeInTheDocument();
    expect(within(panel).getByText("送信した structuredQuery")).toBeInTheDocument();
  });

  it("Explain を押すと、クエリを実行せずに計画のパネルが自動で開く", async () => {
    const user = await setup({ spec: { where: [error] } });
    await user.click(screen.getByRole("button", { name: "Explain" }));

    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("Query Explain（計画のみ・未実行）")).toBeInTheDocument();
    expect(within(panel).getByText("Collection (level ASC, __name__ ASC)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /計画のみ/ })).toBeInTheDocument();
    expect(lastCall("run_query")).toBeUndefined();
    expect(queryTab().docs).toHaveLength(0);
  });

  it("実行したあとに Explain を押しても、実行したときの統計は残る。次に実行すると計画は消える", async () => {
    const user = await setup({ spec: { where: [error] } });
    await user.click(screen.getByRole("button", { name: "実行" }));
    await screen.findByRole("button", { name: /読み取り 10 回/ });

    await user.click(screen.getByRole("button", { name: "Explain" }));
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("Query Explain（計画のみ・未実行）")).toBeInTheDocument();
    expect(within(panel).getByText("Query Explain")).toBeInTheDocument();
    expect(queryTab().explain?.analyzed).toBe(true);

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "実行" }));
    await waitFor(() => expect(queryTab().loading).toBe(false));
    expect(queryTab().plan).toBeNull();
  });

  it("Emulator では Explain を押せず、実行しても Explain は出ない。送信したクエリは見られる", async () => {
    const user = await setup({ connectionId: EMULATOR_CONNECTION.id });
    const explain = screen.getByRole("button", { name: "Explain" });
    expect(explain).toBeDisabled();
    expect(explain).toHaveAttribute("title", "Firestore Emulator は Query Explain に対応していません");

    await user.click(screen.getByRole("button", { name: "実行" }));
    await user.click(await screen.findByRole("button", { name: "クエリの情報" }));
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("送信した structuredQuery")).toBeInTheDocument();
    expect(within(panel).queryByText("Query Explain")).not.toBeInTheDocument();
  });
});

describe("OR のグループ", () => {
  it("グループを足して実行すると、orWhere として送られる", async () => {
    const user = await setup({ spec: { where: [error] } });
    expect(screen.queryByText("OR（このグループの中は AND）")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "OR のグループを追加" }));
    expect(screen.getByText("OR（このグループの中は AND）")).toBeInTheDocument();
    expect(queryTab().spec.orWhere).toEqual([[{ field: "", op: "==", valueType: "string", value: "" }]]);

    // 画面からの入力の代わりに、足したグループの条件をストアに入れる
    useStore.getState().patchQuerySpec(queryTab().id, {
      orWhere: [[{ field: "seq", op: "==", valueType: "integer", value: "0" }]],
    });
    await user.click(screen.getByRole("button", { name: "実行" }));

    // level == error の 10 件と、seq == 0 の 1 件
    await screen.findByText(/11 件/);
    const sent = lastCall("run_query")?.args.spec as QuerySpec;
    expect(sent.where).toEqual([error]);
    expect(sent.orWhere).toEqual([[{ field: "seq", op: "==", valueType: "integer", value: "0" }]]);
  });

  it("グループの中に条件を足せて、グループごと消せる", async () => {
    const user = await setup({ spec: { where: [error], orWhere: [[{ ...error, value: "warn" }]] } });
    const addButtons = screen.getAllByRole("button", { name: "条件を追加" });
    // 1つ目は where、2つ目は OR のグループの中
    await user.click(addButtons[1]);
    expect(queryTab().spec.where).toHaveLength(1);
    expect(queryTab().spec.orWhere?.[0]).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "この OR のグループを削除" }));
    expect(queryTab().spec.orWhere).toEqual([]);
    expect(screen.queryByText("OR（このグループの中は AND）")).not.toBeInTheDocument();
  });
});

describe("保存したクエリ", () => {
  const openPanel = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: /保存済み・履歴/ }));
    return screen.findByRole("dialog");
  };

  it("名前を付けて保存すると一覧に出て、設定ファイルにも入る。選ぶと読み込んで実行する", async () => {
    const user = await setup({ spec: { where: [error] } });
    let panel = await openPanel(user);
    expect(within(panel).getByText("まだありません")).toBeInTheDocument();
    const save = within(panel).getByRole("button", { name: "保存" });
    expect(save).toBeDisabled();

    await user.type(within(panel).getByPlaceholderText("入力中のクエリに名前を付けて保存"), "エラーのログ");
    await user.click(save);
    expect(within(panel).getByText("エラーのログ")).toBeInTheDocument();
    // 保存した直後は「保存済み」になり、もう一度は押せない
    expect(within(panel).getByRole("button", { name: "保存済み" })).toBeDisabled();
    await waitFor(() => {
      const saved = backend.settings.savedQueries as Record<string, { name: string }[]>;
      expect(saved[PROD_CONNECTION.id].map((q) => q.name)).toEqual(["エラーのログ"]);
    });

    // 条件を変えてから、保存したクエリを選ぶ
    await user.keyboard("{Escape}");
    useStore.getState().patchQuerySpec(queryTab().id, { where: [] });
    panel = await openPanel(user);
    await user.click(within(panel).getByText("エラーのログ"));
    await screen.findByText(/10 件/);
    expect(queryTab().spec.where).toEqual([error]);
  });

  it("同じ名前は上書きになる", async () => {
    const user = await setup({ spec: { where: [error] } });
    let panel = await openPanel(user);
    await user.type(within(panel).getByPlaceholderText("入力中のクエリに名前を付けて保存"), "ログ");
    await user.click(within(panel).getByRole("button", { name: "保存" }));

    await user.keyboard("{Escape}");
    useStore.getState().patchQuerySpec(queryTab().id, { limit: 3 });
    panel = await openPanel(user);
    await user.type(within(panel).getByPlaceholderText("入力中のクエリに名前を付けて保存"), "ログ");
    await user.click(within(panel).getByRole("button", { name: "上書き" }));

    const saved = useStore.getState().savedQueries[PROD_CONNECTION.id];
    expect(saved).toHaveLength(1);
    expect(saved[0].spec.limit).toBe(3);
  });

  it("エクスポートしたファイルを、別の接続でインポートできる", async () => {
    let exported: string | null = null;
    const user = await setup({ spec: { where: [error] }, openFile: () => exported });
    const panel = await openPanel(user);
    expect(within(panel).getByRole("button", { name: /エクスポート/ })).toBeDisabled();
    await user.type(within(panel).getByPlaceholderText("入力中のクエリに名前を付けて保存"), "エラーのログ");
    await user.click(within(panel).getByRole("button", { name: "保存" }));

    await user.click(within(panel).getByRole("button", { name: /エクスポート/ }));
    await within(panel).findByText(/書き出しました/);
    expect(backend.savedFiles[0].name).toBe("irori-desk-queries_mock-project.json");
    exported = backend.savedFiles[0].contents;
    // ファイルに入るのは、名前とクエリの条件だけ
    expect(JSON.parse(exported)).toEqual({
      format: "irori-desk/saved-queries",
      version: 1,
      queries: [{ name: "エラーのログ", spec: queryTab().spec }],
    });

    // 別の接続に切り替えて読み込む
    useStore.setState({ activeConnectionId: EMULATOR_CONNECTION.id });
    expect(await within(panel).findByText("まだありません")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: /インポート/ }));
    await within(panel).findByText("追加 1 件、上書き 0 件");
    expect(useStore.getState().savedQueries[EMULATOR_CONNECTION.id].map((q) => q.name)).toEqual(["エラーのログ"]);
    // 元の接続の保存したクエリは、そのまま
    expect(useStore.getState().savedQueries[PROD_CONNECTION.id]).toHaveLength(1);
  });

  it("保存したクエリのファイルでなければ、理由を出して何も足さない", async () => {
    const user = await setup({ openFile: () => '{"hello": 1}' });
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole("button", { name: /インポート/ }));
    await within(panel).findByText("保存したクエリのファイルではありません");
    expect(useStore.getState().savedQueries[PROD_CONNECTION.id] ?? []).toHaveLength(0);
  });
});
