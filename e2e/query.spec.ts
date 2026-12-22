import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * クエリの画面を、実際の描画で確かめる。
 * 操作の細かい動きは src/components/QueryView.test.tsx、ここでは並びや折り返しなどの見た目を見る。
 * スクリーンショットは比較には使わず（フォントが OS で違うため）、e2e/screenshots/ に出して目で確かめる
 */

/** 幅が狭いとき（詳細のペインを開いたノート PC くらい）と、広いとき */
const SIZES = [
  { name: "narrow", width: 1300, height: 850 },
  { name: "wide", width: 1800, height: 950 },
] as const;

async function openQuery(page: Page, target: string) {
  await page.goto("/");
  await page.getByTitle("新しいクエリタブ").click();
  await page.getByPlaceholder("コレクションパス（users/alice/orders）").fill(target);
}

/** n 番目の条件の行に、フィールドと値を入れる（型は string のまま） */
async function fillCondition(page: Page, index: number, field: string, value: string) {
  await page.getByPlaceholder("フィールド（profile.city / __name__）").nth(index).fill(field);
  await page.keyboard.press("Escape");
  await page.getByPlaceholder("値", { exact: true }).nth(index).fill(value);
}

const top = async (l: Locator) => Math.round((await l.boundingBox())!.y);
const bottom = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return Math.round(b.y + b.height);
};

async function shot(page: Page, name: string) {
  const project = test.info().project.name;
  await page.screenshot({ path: `e2e/screenshots/${project}-${name}.png` });
}

for (const size of SIZES) {
  test.describe(`クエリの画面（${size.name}）`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("フォームのボタンは1行にまとまり、limit のラベルと入力欄は離れない", async ({ page }) => {
      await openQuery(page, "logs");
      const history = page.getByRole("button", { name: "保存済み・履歴" });
      const explain = page.getByRole("button", { name: "Explain" });
      const run = page.getByRole("button", { name: "実行", exact: true });
      // 3つのボタンは、折り返しても必ず同じ行に並ぶ
      expect(await top(explain)).toBe(await top(run));
      expect(Math.abs((await top(history)) - (await top(run)))).toBeLessThanOrEqual(2);

      const limit = page.getByLabel("limit");
      const label = page.locator("label", { hasText: "limit" });
      const lb = (await label.boundingBox())!;
      const ib = (await limit.boundingBox())!;
      expect(ib.y).toBeGreaterThanOrEqual(lb.y - 1);
      expect(ib.y + ib.height).toBeLessThanOrEqual(lb.y + lb.height + 1);
      await shot(page, `${size.name}-1-form`);
    });

    test("実行すると、結果の表がフォームのすぐ下に出て、Query Explain は件数の行にまとまる", async ({ page }) => {
      await openQuery(page, "logs");
      await page.getByRole("button", { name: "条件を追加" }).click();
      await fillCondition(page, 0, "level", "error");
      await page.getByRole("button", { name: "実行", exact: true }).click();

      const info = page.getByRole("button", { name: /読み取り 10 回/ });
      await expect(info).toBeVisible();
      // 件数は、幅が狭くても切れずに全部見える
      const count = page.getByText("10 件 / 全 10 件");
      await expect(count).toBeVisible();
      expect(await count.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      // 表の見出しと件数の行の間に、ほかの行が無い（データが主）
      const header = page.getByText("Doc ID", { exact: true });
      await expect(header).toBeVisible();
      await expect(page.getByText("Query Explain", { exact: true })).toHaveCount(0);
      await expect(page.getByText("送信した structuredQuery")).toHaveCount(0);
      // 件数の行は画面のいちばん下にあり、1行に収まっている
      const footer = info.locator("xpath=..");
      expect((await footer.boundingBox())!.height).toBeLessThanOrEqual(40);
      expect(await bottom(footer)).toBeGreaterThan(size.height - 60);
      await shot(page, `${size.name}-2-results`);

      await info.click();
      const panel = page.getByRole("dialog");
      await expect(panel.getByText("Collection (level ASC, __name__ ASC)")).toBeVisible();
      await expect(panel.getByText("インデックス 10 件 / ドキュメント 10 件")).toBeVisible();
      // パネルは画面からはみ出さない
      const pb = (await panel.boundingBox())!;
      expect(pb.x).toBeGreaterThanOrEqual(0);
      expect(pb.x + pb.width).toBeLessThanOrEqual(size.width);
      expect(pb.y).toBeGreaterThanOrEqual(0);
      await shot(page, `${size.name}-3-explain-details`);
    });

    test("Explain を押すと、計画のパネルが自動で開く", async ({ page }) => {
      await openQuery(page, "logs");
      await page.getByRole("button", { name: "Explain" }).click();
      const panel = page.getByRole("dialog");
      await expect(panel.getByText("Query Explain（計画のみ・未実行）")).toBeVisible();
      await expect(page.getByText("Doc ID", { exact: true })).toHaveCount(0);
      await shot(page, `${size.name}-4-explain-plan`);
    });

    test("OR のグループを足して実行できる", async ({ page }) => {
      await openQuery(page, "logs");
      await page.getByRole("button", { name: "条件を追加" }).click();
      await fillCondition(page, 0, "level", "error");
      // 「OR のグループを追加」は「条件を追加」と同じ行にある
      const addOr = page.getByRole("button", { name: "OR のグループを追加" });
      expect(await top(addOr)).toBe(await top(page.getByRole("button", { name: "条件を追加" })));
      await addOr.click();
      await expect(page.getByText("OR（このグループの中は AND）")).toBeVisible();
      await fillCondition(page, 1, "level", "warn");
      await page.getByRole("button", { name: "実行", exact: true }).click();

      // error の 10 件と warn の 10 件
      await expect(page.getByText(/^20 件/)).toBeVisible();
      await shot(page, `${size.name}-5-or`);

      await page.getByRole("button", { name: "この OR のグループを削除" }).click();
      await expect(page.getByText("OR（このグループの中は AND）")).toHaveCount(0);
    });

    test("クエリに名前を付けて保存し、一覧から実行できる", async ({ page }) => {
      await openQuery(page, "logs");
      await page.getByRole("button", { name: "条件を追加" }).click();
      await fillCondition(page, 0, "level", "error");
      await page.getByRole("button", { name: "実行", exact: true }).click();
      await expect(page.getByText(/^10 件/)).toBeVisible();

      await page.getByRole("button", { name: "保存済み・履歴" }).click();
      const panel = page.getByRole("dialog");
      await panel.getByPlaceholder("入力中のクエリに名前を付けて保存").fill("エラーのログ");
      await panel.getByRole("button", { name: "保存", exact: true }).click();
      await expect(panel.getByText("エラーのログ")).toBeVisible();
      await expect(panel.getByRole("button", { name: "保存済み" })).toBeDisabled();
      // 履歴にも、実行したクエリが出ている
      await expect(panel.getByText('logs · level == "error" · limit 100').first()).toBeVisible();
      await shot(page, `${size.name}-6-saved`);
    });
  });
}
