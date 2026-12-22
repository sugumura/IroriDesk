import { useState } from "react";
import { Bookmark, BookmarkCheck, Download, History, Play, Trash2, Upload, X } from "lucide-react";
import { cleanName } from "@/lib/savedQueries";
import { formatTimestamp } from "@/lib/display";
import { sameQuery, summarizeQuery } from "@/lib/queryHistory";
import { MAX_NAME_LENGTH } from "@/lib/savedQueries";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { type QueryTab, useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const EMPTY: never[] = [];

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">{children}</div>;
}

/** 入力中のクエリに名前を付けて保存する欄。同じ名前があれば上書きする */
function SaveCurrent({ tab }: { tab: QueryTab }) {
  const saved = useStore((s) => (s.activeConnectionId && s.savedQueries[s.activeConnectionId]) || EMPTY);
  const save = useStore((s) => s.saveQueryAs);
  const t = useT();
  // 入力中のクエリと同じものが保存済みなら、その名前を最初から入れておく
  const current = saved.find((q) => sameQuery(q.spec, tab.spec));
  const [name, setName] = useState(current?.name ?? "");
  const clean = cleanName(name);
  const overwrites = saved.some((q) => q.name === clean);
  const unchanged = current !== undefined && current.name === clean;
  const disabled = !clean || !tab.spec.target.trim() || unchanged;
  const submit = () => {
    if (!disabled) save(tab.id, clean);
  };
  return (
    <div className="flex items-center gap-1.5 px-2 py-1">
      {current ? <BookmarkCheck className="size-3 shrink-0 text-primary" /> : <Bookmark className="size-3 shrink-0 text-muted-foreground" />}
      <Input
        value={name}
        maxLength={MAX_NAME_LENGTH}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={t("query.saved.namePlaceholder")}
        title={summarizeQuery(tab.spec, t("query.history.noTarget"))}
        className="h-7 min-w-0 flex-1 text-xs"
      />
      <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={submit} title={overwrites && !unchanged ? t("query.saved.overwrites") : t("query.saved.saveTitle")}>
        {unchanged ? t("query.saved.saved") : overwrites ? t("query.saved.overwrite") : t("query.saved.save")}
      </Button>
    </div>
  );
}

/** 接続ごとの、名前を付けて保存したクエリ。選ぶとこのタブに読み込んで実行する */
function SavedList({ tab, onRun }: { tab: QueryTab; onRun?: () => void }) {
  const saved = useStore((s) => (s.activeConnectionId && s.savedQueries[s.activeConnectionId]) || EMPTY);
  const run = useStore((s) => s.runSavedQuery);
  const remove = useStore((s) => s.removeSavedQuery);
  const exportAll = useStore((s) => s.exportSavedQueries);
  const importFile = useStore((s) => s.importSavedQueries);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const t = useT();

  const onExport = async () => {
    try {
      const path = await exportAll();
      if (path) setMessage({ text: t("query.saved.exported", { path }) });
    } catch (e) {
      setMessage({ text: String((e as { message?: string })?.message ?? e), error: true });
    }
  };
  const onImport = async () => {
    try {
      const r = await importFile();
      if (!r) return;
      if (!r.ok) {
        setMessage({ text: t(r.reason === "notJson" ? "query.saved.importNotJson" : "query.saved.importWrongFormat"), error: true });
        return;
      }
      setMessage({
        text:
          t("query.saved.imported", { added: r.added, updated: r.updated }) +
          (r.skipped > 0 ? t("query.saved.importSkipped", { skipped: r.skipped }) : ""),
      });
    } catch (e) {
      setMessage({ text: String((e as { message?: string })?.message ?? e), error: true });
    }
  };

  return (
    <div>
      <SectionTitle>{t("query.saved.title")}</SectionTitle>
      <SaveCurrent tab={tab} />
      {saved.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">{t("query.saved.empty")}</div>}
      {saved.map((q) => (
        <div
          key={q.id}
          className="group flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"
          title={t("query.saved.runTitle")}
          onClick={() => {
            run(tab.id, q);
            onRun?.();
          }}
        >
          <Bookmark className="size-3 shrink-0 text-muted-foreground" />
          <span className="max-w-[45%] shrink-0 truncate text-xs font-medium">{q.name}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
            {summarizeQuery(q.spec, t("query.history.noTarget"))}
          </span>
          <button
            type="button"
            className="rounded p-0.5 opacity-0 group-hover:opacity-60 hover:bg-accent hover:opacity-100"
            title={t("query.saved.remove")}
            onClick={(e) => {
              e.stopPropagation();
              remove(q.id);
            }}
          >
            <X className="size-3" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-1 px-2 pt-1">
        {message && (
          <span className={cn("min-w-0 flex-1 truncate text-[11px]", message.error ? "text-destructive" : "text-muted-foreground")} title={message.text}>
            {message.text}
          </span>
        )}
        <div className="flex-1" />
        <Button variant="ghost" size="xs" className="text-muted-foreground" title={t("query.saved.importTitle")} onClick={() => void onImport()}>
          <Upload /> {t("query.saved.import")}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className="text-muted-foreground"
          title={t("query.saved.exportTitle")}
          disabled={saved.length === 0}
          onClick={() => void onExport()}
        >
          <Download /> {t("query.saved.export")}
        </Button>
      </div>
    </div>
  );
}

/** 接続ごとの保存したクエリと、クエリの履歴。選ぶとこのタブに読み込んで実行する */
export function HistoryList({ tab, onRun, className }: { tab: QueryTab; onRun?: () => void; className?: string }) {
  const history = useStore((s) => (s.activeConnectionId && s.queryHistory[s.activeConnectionId]) || EMPTY);
  const run = useStore((s) => s.runHistoryEntry);
  const remove = useStore((s) => s.removeHistoryEntry);
  const clear = useStore((s) => s.clearHistory);
  const [confirmClear, setConfirmClear] = useState(false);
  const t = useT();

  return (
    <div className={className}>
      <SavedList tab={tab} onRun={onRun} />
      <div className="mt-1 border-t pt-1">
        <SectionTitle>{t("query.history.title")}</SectionTitle>
        {history.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">{t("query.history.empty")}</div>}
        {history.map((h) => (
          <div
            key={h.ranAt}
            className="group flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"
            title={t("query.history.runTitle")}
            onClick={() => {
              run(tab.id, h);
              onRun?.();
            }}
          >
            <Play className="size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{summarizeQuery(h.spec, t("query.history.noTarget"))}</span>
            <span className="shrink-0 text-[10px] text-muted-foreground">{formatTimestamp(h.ranAt).slice(5, 16)}</span>
            <button
              type="button"
              className="rounded p-0.5 opacity-0 group-hover:opacity-60 hover:bg-accent hover:opacity-100"
              title={t("query.history.remove")}
              onClick={(e) => {
                e.stopPropagation();
                remove(h.ranAt);
              }}
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        {history.length > 0 && (
          <div className="flex justify-end px-2 pt-1">
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                clear();
                setConfirmClear(false);
              }}
            >
              <Trash2 /> {confirmClear ? t("query.history.clearConfirm") : t("query.history.clearAll")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function HistoryButton({ tab }: { tab: QueryTab }) {
  const count = useStore((s) =>
    s.activeConnectionId
      ? (s.queryHistory[s.activeConnectionId]?.length ?? 0) + (s.savedQueries[s.activeConnectionId]?.length ?? 0)
      : 0,
  );
  const [open, setOpen] = useState(false);
  const t = useT();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* 幅が狭いとラベルを隠すので、名前は aria-label で付ける */}
        <Button type="button" variant="ghost" size="sm" aria-label={t("query.history.button")} title={t("query.history.buttonTitle")}>
          <History /> <span className="hidden @lg:inline">{t("query.history.button")}</span>
          {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-96 w-[32rem] overflow-auto p-1">
        <HistoryList tab={tab} onRun={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
