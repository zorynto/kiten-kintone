// The part that runs inside the kintone app (desktop). Three places:
//  1. add / edit screen: a button that fills the result fields; optionally the same when the record is saved
//  2. detail screen: a button that fills them and saves
//  3. list: a button that does it for the records of the current list (with a confirmation that shows how many requests it will use)
// The API key is never here: it lives in the plugin's proxy settings.
import { createClient, describeError, KitenError, type Client } from "./kiten-client/index.ts";
import { applyToRecord, summaryJa, toRestRecord, valuesFor, type KRecord } from "./apply.ts";
import { buildUpdates, chunk, selectTargets, summarize, uniqueAddresses } from "./bulk.ts";
import { isReady, parseConfig } from "./config-model.ts";
import { proxyFetch } from "./transport.ts";
import { mountBar, type Bar } from "./ui.ts";

const errorText = (e: unknown): string => (e instanceof KitenError ? describeError(e) : "予期しないエラーが起きました。もう一度お試しください。");
const kintoneMessage = (e: any): string => (e && typeof e.message === "string" ? e.message : "");

export function register(k: any, pluginId: string, win: Window = window, doc: Document = document): void {
  const cfg = parseConfig(k.plugin.app.getConfig(pluginId));
  // not set up (no address field, or no key stored for the URL in use): the plugin does nothing at all
  if (!isReady(cfg)) return;

  let client: Client | null = null;
  const getClient = (): Client =>
    (client ??= createClient({
      apiKey: "",
      keyless: true,
      baseUrl: cfg.baseUrl,
      rps: cfg.rps,
      fetch: proxyFetch((...a) => k.plugin.app.proxy(...a), pluginId),
    }));

  const addressOf = (rec: KRecord): string => String(rec[cfg.addressField]?.value ?? "").trim();
  let editStart = "";
  let warned = false;

  // 1. add / edit ---------------------------------------------------------------------------------
  async function fillCurrent(bar: Bar): Promise<void> {
    const text = addressOf(k.app.record.get().record);
    if (!text) return bar.say("住所が入力されていません。");
    bar.busy(true);
    bar.say("確認しています…");
    try {
      const a = await getClient().parse(text);
      const cur = k.app.record.get(); // read again: the person may have typed while the request was running
      applyToRecord(cur.record, a, cfg);
      k.app.record.set(cur);
      bar.say(summaryJa(a, cfg));
    } catch (e) {
      bar.say(errorText(e));
    } finally {
      bar.busy(false);
    }
  }

  k.events.on(["app.record.create.show", "app.record.edit.show"], (event: any) => {
    editStart = addressOf(event.record);
    const bar = mountBar(doc, k.app.record.getHeaderMenuSpaceElement(), [{ label: "住所を整える", onClick: () => void fillCurrent(bar as Bar) }]);
    return event;
  });

  // saving: never blocks the save. If the request fails, the record is saved as it is.
  k.events.on(["app.record.create.submit", "app.record.edit.submit"], async (event: any) => {
    if (!cfg.autoOnSave) return event;
    const text = addressOf(event.record);
    if (!text) return event;
    if (event.type === "app.record.edit.submit" && text === editStart) return event; // unchanged: no request, no charge
    try {
      applyToRecord(event.record, await getClient().parse(text), cfg);
    } catch (e) {
      if (!warned && e instanceof KitenError && e.fatal) {
        warned = true;
        win.alert(`住所を自動で整えられませんでした。${errorText(e)}\nレコードは、そのまま保存されます。`);
      }
    }
    return event;
  });

  // 2. detail -------------------------------------------------------------------------------------
  k.events.on("app.record.detail.show", (event: any) => {
    const bar: Bar | null = mountBar(doc, k.app.record.getHeaderMenuSpaceElement(), [
      {
        label: "住所を整えて保存",
        onClick: async () => {
          const text = addressOf(event.record);
          if (!bar) return;
          if (!text) return bar.say("住所が入力されていません。");
          bar.busy(true);
          bar.say("確認しています…");
          try {
            const a = await getClient().parse(text);
            const values = valuesFor(a, cfg);
            for (const code of Object.keys(values)) if (!event.record[code]) delete values[code];
            await k.api(k.api.url("/k/v1/record", true), "PUT", { app: k.app.getId(), id: event.recordId, record: toRestRecord(values) });
            bar.say(`${summaryJa(a, cfg)}保存しました。`);
            win.setTimeout(() => win.location.reload(), 1200);
          } catch (e) {
            bar.say(e instanceof KitenError ? errorText(e) : `保存できませんでした。${kintoneMessage(e)}`);
            bar.busy(false);
          }
        },
      },
    ]);
    return event;
  });

  // 3. list (bulk) --------------------------------------------------------------------------------
  async function fetchRecords(): Promise<{ records: KRecord[]; tooMany: boolean }> {
    const cond: string = (k.app.getQueryCondition() || "").trim();
    const fields = ["$id", cfg.addressField, ...Object.values(cfg.mapping)];
    const all: KRecord[] = [];
    for (let offset = 0; all.length <= cfg.maxBulk; offset += 100) {
      const query = `${cond} order by $id asc limit 100 offset ${offset}`.trim();
      const res = await k.api(k.api.url("/k/v1/records", true), "GET", { app: k.app.getId(), query, fields });
      all.push(...res.records);
      if (res.records.length < 100) break;
    }
    return { records: all.slice(0, cfg.maxBulk), tooMany: all.length > cfg.maxBulk };
  }

  async function bulk(bar: Bar): Promise<void> {
    bar.busy(true);
    try {
      bar.say("レコードを読み込んでいます…");
      const { records, tooMany } = await fetchRecords();
      if (tooMany) return bar.say(`対象が${cfg.maxBulk.toLocaleString("ja-JP")}件を超えています。一覧を絞り込んでから、もう一度お試しください。`);
      const targets = selectTargets(records, cfg);
      if (!targets.length) return bar.say(cfg.skipDone ? "対象のレコードがありません（住所が空、または結果が入力済みです）。" : "対象のレコードがありません。");
      const n = uniqueAddresses(targets);
      const ok = win.confirm(`${targets.length.toLocaleString("ja-JP")}件のレコードを整えます。\nAPI の利用は最大${n.toLocaleString("ja-JP")}回です（同じ住所は1回にまとめます）。\nよろしいですか。`);
      if (!ok) return bar.say("中止しました。");

      const outcomes = await getClient().parseMany(targets.map((t) => t.address), {
        onProgress: (d, t) => bar.say(`確認しています… ${d.toLocaleString("ja-JP")} / ${t.toLocaleString("ja-JP")}`),
      });
      const updates = buildUpdates(targets, outcomes, cfg);
      let saved = 0;
      let saveError = "";
      for (const part of chunk(updates, 100)) {
        bar.say(`保存しています… ${saved.toLocaleString("ja-JP")} / ${updates.length.toLocaleString("ja-JP")}`);
        try {
          await k.api(k.api.url("/k/v1/records", true), "PUT", { app: k.app.getId(), records: part });
          saved += part.length;
        } catch (e) {
          saveError = kintoneMessage(e);
          break;
        }
      }
      const s = summarize(targets, outcomes, cfg);
      const parts = [`${saved.toLocaleString("ja-JP")}件を更新しました。`];
      if (s.review) parts.push(`要確認は${s.review.toLocaleString("ja-JP")}件です。`);
      if (s.failed) parts.push(`${s.failed.toLocaleString("ja-JP")}件は、住所を送れませんでした。`);
      if (s.notSent) parts.push(`${errorText(new KitenError((s.stoppedBy ?? "aborted") as any))}残り${s.notSent.toLocaleString("ja-JP")}件は処理していません。`);
      if (saveError) parts.push(`保存でエラーが起きました。${saveError}`);
      bar.say(parts.join(""));
      if (saved) win.setTimeout(() => win.location.reload(), 2500);
    } catch (e) {
      bar.say(e instanceof KitenError ? errorText(e) : `処理できませんでした。${kintoneMessage(e)}`);
    } finally {
      bar.busy(false);
    }
  }

  k.events.on("app.record.index.show", (event: any) => {
    if (event.viewType !== "list") return event;
    const bar: Bar | null = mountBar(doc, k.app.getHeaderMenuSpaceElement(), [{ label: "一覧の住所を整える", onClick: () => void bulk(bar as Bar) }]);
    return event;
  });
}

// in the browser, with kintone present, start. In Node (tests) the module is only imported.
if (typeof kintone !== "undefined" && kintone.$PLUGIN_ID) register(kintone, kintone.$PLUGIN_ID);
