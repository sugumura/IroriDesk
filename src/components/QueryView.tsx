import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Play, Plus, ScanSearch, X } from "lucide-react";
import type { OrderClause, QueryExplain, QuerySpec, QueryValueType, WhereClause, WhereOp } from "@/lib/api";
import { formatTimestamp } from "@/lib/display";
import type { FieldInfo } from "@/lib/fields";
import { useFieldSuggestions } from "@/lib/useFieldSuggestions";
import { activeConnection, type QueryTab, useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { sharedLayout } from "@/lib/layoutStorage";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { type TFunction, useT } from "@/i18n";
import { ErrorBox } from "./ErrorBox";
import { columnScope } from "@/lib/columns";
import { useColumnLayout } from "@/lib/useColumnLayout";
import { ColumnSettings } from "./ColumnSettings";
import { ExportMenu } from "./ExportMenu";
import { FieldInput } from "./FieldInput";
import { JsonCode } from "./JsonCode";
import { HistoryButton, HistoryList } from "./QueryHistory";
import { ResultsView, ViewToggle } from "./ResultsView";
import { filterDocs } from "@/lib/localView";
import { FilterInput } from "./FilterInput";

const OPS: WhereOp[] = [
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "in",
  "not-in",
  "array-contains",
  "array-contains-any",
];
const LIST_OPS = new Set<WhereOp>(["in", "not-in", "array-contains-any"]);
const VALUE_TYPES: QueryValueType[] = [
  "string",
  "integer",
  "double",
  "boolean",
  "null",
  "timestamp",
  "reference",
];

function placeholder(w: WhereClause, t: TFunction): string {
  const list = LIST_OPS.has(w.op);
  if (w.field.trim() === "__name__") return list ? "alice, users/bob" : t("query.namePlaceholder");
  switch (w.valueType) {
    case "timestamp":
      return list ? "2026-01-01T00:00:00Z, ..." : "2026-01-01T00:00:00Z / +09:00";
    case "reference":
      return list ? "users/alice, users/bob" : "users/alice";
    case "double":
      return list ? "1.5, 2.5" : "1.5 / NaN";
    default:
      return list ? t("query.listPlaceholder") : t("query.valuePlaceholder");
  }
}

function SmallSelect<T extends string>({
  value,
  options,
  onChange,
  className,
  label,
}: {
  value: T;
  options: readonly T[] | { value: T; label: string }[];
  onChange: (v: T) => void;
  className?: string;
  label?: (v: T) => string;
}) {
  const items = options.map((o) => (typeof o === "string" ? { value: o, label: label?.(o) ?? o } : o));
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger size="sm" className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface SuggestionProps {
  fields: FieldInfo[];
  loading: boolean;
}

/** 候補を選んだとき、値が未入力なら型と演算子をサンプルに合わせる */
function applyPickedField(clause: WhereClause, f: FieldInfo): WhereClause {
  const next = { ...clause, field: f.path };
  if (clause.value.trim() !== "") return next;
  if (f.valueType && f.valueType !== "null") next.valueType = f.valueType;
  if (f.typeLabel === "array" && clause.op === "==") next.op = "array-contains";
  return next;
}

function WhereRow({
  clause,
  onChange,
  onRemove,
  suggestions,
}: {
  clause: WhereClause;
  onChange: (c: WhereClause) => void;
  onRemove: () => void;
  suggestions: SuggestionProps;
}) {
  const t = useT();
  const set = <K extends keyof WhereClause>(k: K, v: WhereClause[K]) => onChange({ ...clause, [k]: v });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <FieldInput
        value={clause.field}
        onChange={(v) => set("field", v)}
        onPick={(f) => onChange(applyPickedField(clause, f))}
        suggestions={suggestions.fields}
        loading={suggestions.loading}
        placeholder={t("query.fieldPlaceholder")}
        className="h-7 w-56 font-mono text-xs"
      />
      <SmallSelect value={clause.op} options={OPS} onChange={(v) => set("op", v)} className="w-40 font-mono" />
      <SmallSelect
        value={clause.valueType}
        options={VALUE_TYPES}
        onChange={(v) => set("valueType", v)}
        className="w-28"
      />
      {clause.valueType === "null" ? (
        <span className="flex-1 px-2 text-xs text-muted-foreground">{t("query.nullOnly")}</span>
      ) : clause.valueType === "boolean" && !LIST_OPS.has(clause.op) ? (
        <SmallSelect
          value={clause.value === "false" ? "false" : "true"}
          options={["true", "false"] as const}
          onChange={(v) => set("value", v)}
          className="w-28"
        />
      ) : (
        <Input
          value={clause.value}
          onChange={(e) => set("value", e.target.value)}
          placeholder={placeholder(clause, t)}
          className="h-7 min-w-48 flex-1 font-mono text-xs"
        />
      )}
      <Button variant="ghost" size="icon-xs" onClick={onRemove} title={t("query.removeWhere")}>
        <X />
      </Button>
    </div>
  );
}

function OrderRow({
  clause,
  onChange,
  onRemove,
  suggestions,
}: {
  clause: OrderClause;
  onChange: (c: OrderClause) => void;
  onRemove: () => void;
  suggestions: SuggestionProps;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <FieldInput
        value={clause.field}
        onChange={(v) => onChange({ ...clause, field: v })}
        suggestions={suggestions.fields}
        loading={suggestions.loading}
        placeholder={t("query.fieldPlaceholderShort")}
        className="h-7 w-56 font-mono text-xs"
      />
      <SmallSelect
        value={clause.direction}
        options={[
          { value: "asc", label: t("query.asc") },
          { value: "desc", label: t("query.desc") },
        ]}
        onChange={(v) => onChange({ ...clause, direction: v })}
        className="w-32"
      />
      <Button variant="ghost" size="icon-xs" onClick={onRemove} title={t("query.removeOrder")}>
        <X />
      </Button>
    </div>
  );
}

function QueryForm({ tab }: { tab: QueryTab }) {
  const t = useT();
  const patch = useStore((s) => s.patchQuerySpec);
  const execute = useStore((s) => s.executeQuery);
  const explain = useStore((s) => s.explainQuery);
  const isEmulator = useStore((s) => activeConnection(s)?.kind === "emulator");
  const spec = tab.spec;
  const set = (p: Partial<QuerySpec> | ((s: QuerySpec) => Partial<QuerySpec>)) => patch(tab.id, p);

  const replaceAt = <T,>(arr: T[], i: number, v: T) => arr.map((x, j) => (j === i ? v : x));
  const removeAt = <T,>(arr: T[], i: number) => arr.filter((_, j) => j !== i);
  const suggestions = useFieldSuggestions(tab);
  const orWhere = spec.orWhere ?? [];
  const newClause = (): WhereClause => ({ field: "", op: "==", valueType: "string", value: "" });
  const addOrGroup = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="text-muted-foreground"
      title={t("query.addOrGroupTitle")}
      onClick={() => set((s) => ({ orWhere: [...(s.orWhere ?? []), [newClause()]] }))}
    >
      <Plus /> {t("query.addOrGroup")}
    </Button>
  );

  return (
    <form
      className="@container space-y-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void execute(tab.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void execute(tab.id);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <SmallSelect
          value={spec.targetKind}
          options={[
            { value: "collection", label: t("query.targetCollection") },
            { value: "collectionGroup", label: "collectionGroup" },
          ]}
          onChange={(v) => set({ targetKind: v })}
          className="w-40"
        />
        <Input
          value={spec.target}
          onChange={(e) => set({ target: e.target.value })}
          placeholder={spec.targetKind === "collection" ? t("query.targetPathPlaceholder") : t("query.targetIdPlaceholder")}
          className="h-7 min-w-48 flex-1 font-mono text-xs"
        />
        <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          limit
          <Input
            type="number"
            min={1}
            value={spec.limit ?? ""}
            onChange={(e) => set({ limit: e.target.value === "" ? null : Number(e.target.value) })}
            placeholder={t("query.limitNone")}
            className="h-7 w-20 text-xs text-foreground"
          />
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <HistoryButton tab={tab} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isEmulator || tab.loading || tab.explaining || !spec.target.trim()}
          title={isEmulator ? t("query.explain.emulatorTitle") : t("query.explain.buttonTitle")}
          onClick={() => void explain(tab.id)}
        >
          {tab.explaining ? <Loader2 className="animate-spin" /> : <ScanSearch />}
          {t("query.explain.button")}
        </Button>
        <Button type="submit" size="sm" disabled={tab.loading || !spec.target.trim()} title={t("query.runTitle")}>
          {tab.loading ? <Loader2 className="animate-spin" /> : <Play />}
          {t("query.run")}
        </Button>
        </div>
      </div>

      <div className="space-y-1">
        <div className="text-xs font-medium text-muted-foreground">{t("query.whereLabel")}</div>
        {spec.where.map((w, i) => (
          <WhereRow
            key={i}
            clause={w}
            onChange={(c) => set((s) => ({ where: replaceAt(s.where, i, c) }))}
            onRemove={() => set((s) => ({ where: removeAt(s.where, i) }))}
            suggestions={suggestions}
          />
        ))}
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => set((s) => ({ where: [...s.where, newClause()] }))}
          >
            <Plus /> {t("query.addWhere")}
          </Button>
          {orWhere.length === 0 && addOrGroup}
        </div>
      </div>

      {/* OR でつなぐ追加のグループ。グループの中は AND */}
      {orWhere.map((group, gi) => (
        <div key={gi} className="space-y-1 border-t border-dashed pt-1.5">
          <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            {t("query.orLabel")}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={t("query.removeOrGroup")}
              onClick={() => set((s) => ({ orWhere: removeAt(s.orWhere ?? [], gi) }))}
            >
              <X />
            </Button>
          </div>
          {group.map((w, i) => (
            <WhereRow
              key={i}
              clause={w}
              onChange={(c) => set((s) => ({ orWhere: replaceAt(s.orWhere ?? [], gi, replaceAt(group, i, c)) }))}
              onRemove={() => set((s) => ({ orWhere: replaceAt(s.orWhere ?? [], gi, removeAt(group, i)) }))}
              suggestions={suggestions}
            />
          ))}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => set((s) => ({ orWhere: replaceAt(s.orWhere ?? [], gi, [...group, newClause()]) }))}
            >
              <Plus /> {t("query.addWhere")}
            </Button>
            {gi === orWhere.length - 1 && addOrGroup}
          </div>
        </div>
      ))}

      <div className="space-y-1">
        <div className="text-xs font-medium text-muted-foreground">orderBy</div>
        {spec.orderBy.map((o, i) => (
          <OrderRow
            key={i}
            clause={o}
            onChange={(c) => set((s) => ({ orderBy: replaceAt(s.orderBy, i, c) }))}
            onRemove={() => set((s) => ({ orderBy: removeAt(s.orderBy, i) }))}
            suggestions={suggestions}
          />
        ))}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => set((s) => ({ orderBy: [...s.orderBy, { field: "", direction: "asc" }] }))}
        >
          <Plus /> {t("query.addOrder")}
        </Button>
      </div>
    </form>
  );
}

const nf = new Intl.NumberFormat();

function indexText(explain: QueryExplain): string[] {
  return explain.indexesUsed.map((i) => [i.queryScope, i.properties].filter(Boolean).join(" ")).filter(Boolean);
}

function InfoRow({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2" title={title}>
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

/** Query Explain の中身（インデックスと統計）。開くと Firestore が返した内容も見られる */
function ExplainDetails({ explain, heading }: { explain: QueryExplain; heading: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const s = explain.stats;
  const indexes = indexText(explain);
  return (
    <div className="space-y-1">
      <div className="font-medium">{heading}</div>
      <InfoRow label={t("query.explain.index")}>
        <span className="font-mono">{indexes.length > 0 ? indexes.join(", ") : t("query.explain.noIndex")}</span>
      </InfoRow>
      {s?.readOperations != null && (
        <InfoRow label={t("query.explain.readsLabel")} title={t("query.explain.readsTitle")}>
          {nf.format(s.readOperations)}
        </InfoRow>
      )}
      {s?.executionDurationMs != null && (
        <InfoRow label={t("query.explain.durationLabel")} title={t("query.explain.durationTitle")}>
          {t("query.explain.duration", { ms: nf.format(Math.round(s.executionDurationMs * 10) / 10) })}
        </InfoRow>
      )}
      {s && (s.indexEntriesScanned != null || s.documentsScanned != null) && (
        <InfoRow label={t("query.explain.scannedLabel")} title={t("query.explain.scannedTitle")}>
          {t("query.explain.scanned", {
            index: s.indexEntriesScanned != null ? nf.format(s.indexEntriesScanned) : "-",
            docs: s.documentsScanned != null ? nf.format(s.documentsScanned) : "-",
          })}
        </InfoRow>
      )}
      <Disclosure label={t("query.explain.raw")} open={open} onToggle={() => setOpen((o) => !o)}>
        <JsonCode text={JSON.stringify(explain.raw, null, 2)} className="max-h-48 overflow-auto" />
      </Disclosure>
    </div>
  );
}

function Disclosure({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
        onClick={onToggle}
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {label}
      </button>
      {open && children}
    </div>
  );
}

/**
 * 件数の行に置く、クエリの情報のボタン。読み取りの回数と実行時間を出し、
 * 押すと Query Explain の詳細と、送信した structuredQuery を見られる。
 * 結果（データ）を主にするため、行を増やさずここにまとめる
 */
function QueryInfo({ tab, ran }: { tab: QueryTab; ran: boolean }) {
  const t = useT();
  const [sentOpen, setSentOpen] = useState(false);
  const [open, setOpen] = useState(false);
  // Explain ボタンで計画が届いたら、結果が目に入るようにパネルを開く（最初の表示では開かない）
  const lastPlan = useRef(tab.plan);
  useEffect(() => {
    if (tab.plan && tab.plan !== lastPlan.current) setOpen(true);
    lastPlan.current = tab.plan;
  }, [tab.plan]);
  const stats = tab.explain?.stats;
  const hasSent = ran && tab.structuredQuery !== null;
  if (!tab.explain && !tab.plan && !hasSent) return null;

  const parts: string[] = [];
  if (stats?.readOperations != null) parts.push(t("query.explain.reads", { count: nf.format(stats.readOperations) }));
  if (stats?.executionDurationMs != null)
    parts.push(t("query.explain.duration", { ms: nf.format(Math.round(stats.executionDurationMs)) }));
  if (parts.length === 0 && tab.plan) parts.push(t("query.explain.planShort"));
  const label = parts.length > 0 ? parts.join(" · ") : t("query.explain.details");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="shrink-0 whitespace-nowrap" title={t("query.explain.detailsTitle")}>
          <ScanSearch />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70vh] w-[28rem] max-w-[90vw] space-y-3 overflow-auto text-xs">
        {tab.plan && <ExplainDetails explain={tab.plan} heading={t("query.explain.planOnly")} />}
        {tab.explain && <ExplainDetails explain={tab.explain} heading={t("query.explain.title")} />}
        {hasSent && (
          <Disclosure label={t("query.sentQuery")} open={sentOpen} onToggle={() => setSentOpen((o) => !o)}>
            <JsonCode text={JSON.stringify(tab.structuredQuery, null, 2)} className="max-h-48 overflow-auto" />
          </Disclosure>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function QueryView({ tab }: { tab: QueryTab }) {
  const ran = tab.ranSpec !== null;
  // 分割表示で複数のクエリタブが同時に出るため、パネル ID はタブごとに一意にする
  const formId = `form-${tab.id}`;
  const resultsId = `results-${tab.id}`;
  const { defaultLayout, onLayoutChanged } = useMemo(
    () => sharedLayout("query", { form: formId, results: resultsId }),
    [formId, resultsId],
  );
  return (
    <ResizablePanelGroup
      id={`query-${tab.id}`}
      orientation="vertical"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
    >
      <ResizablePanel id={formId} defaultSize="35" minSize={60}>
        {/* 条件や OR のグループが増えても、フォームの中でスクロールして全部を見られるようにする */}
        <div className="h-full overflow-auto">
          <QueryForm tab={tab} />
        </div>
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id={resultsId} minSize={120}>
        <QueryResults tab={tab} ran={ran} />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function QueryResults({ tab, ran }: { tab: QueryTab; ran: boolean }) {
  const t = useT();
  // 列設定は実行したクエリの対象ごと（コレクションは閲覧タブと共通）
  const target = tab.ranSpec ?? tab.spec;
  const setTabFilter = useStore((s) => s.setTabFilter);
  const setTabSort = useStore((s) => s.setTabSort);
  const shown = useMemo(() => filterDocs(tab.docs, tab.filter), [tab.docs, tab.filter]);
  const layout = useColumnLayout(
    tab.docs,
    columnScope(
      target.targetKind === "collectionGroup"
        ? { kind: "collectionGroup", id: target.target.trim() }
        : { kind: "collection", path: target.target },
    ),
  );
  return (
    <div className="@container flex h-full min-h-0 flex-col">
      {tab.error && <ErrorBox error={tab.error} className="m-3" />}
      <div className="min-h-0 flex-1">
        {!ran ? (
          <div className="h-full overflow-auto p-3">
            <div className="mb-1 text-muted-foreground">{t("query.emptyPrompt")}</div>
            <HistoryList tab={tab} className="max-w-2xl" />
          </div>
        ) : tab.docs.length === 0 ? (
          <div className="p-4 text-muted-foreground">{t("query.noResults")}</div>
        ) : (
          <ResultsView
            docs={shown}
            fields={layout.visible}
            view={tab.view}
            sort={tab.sort}
            onSortChange={(sort) => setTabSort(tab.id, sort)}
          />
        )}
      </div>
      <div className="flex h-9 shrink-0 items-center gap-3 border-t px-3 text-xs text-muted-foreground">
        {ran && (
          <span className="shrink-0 whitespace-nowrap" title={t("query.totalTitle")}>
            {t("common.count", { count: tab.docs.length })}
            {tab.totalCount !== null && t("query.totalSuffix", { count: tab.totalCount })}
          </span>
        )}
        <QueryInfo tab={tab} ran={ran} />
        {tab.readTime && <span className="hidden shrink-0 whitespace-nowrap @5xl:inline" title={tab.readTime}>readTime: {formatTimestamp(tab.readTime)}</span>}
        {tab.loading && <Loader2 className="size-3.5 animate-spin" />}
        <div className="flex-1" />
        {ran && tab.filter && (
          <span className="shrink-0 text-primary">{t("browse.filtered", { shown: shown.length, total: tab.docs.length })}</span>
        )}
        {ran && <FilterInput className="w-40 min-w-16 shrink" value={tab.filter} onChange={(v) => setTabFilter(tab.id, v)} />}
        <div className="flex shrink-0 items-center gap-3">
          {ran && (
            <ExportMenu
              docs={tab.docs}
              fields={layout.visible}
              baseName={`query_${tab.ranSpec?.targetKind === "collectionGroup" ? "group_" : ""}${tab.ranSpec?.target ?? ""}`}
            />
          )}
          {ran && tab.view === "table" && <ColumnSettings layout={layout} />}
          <ViewToggle tab={tab} />
        </div>
      </div>
    </div>
  );
}
