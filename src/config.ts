// The settings screen of the plugin (what an app administrator sees). Japanese, plain DOM, text through textContent.
import { checkBaseUrl, cleanKey, OUTPUT_FIELDS, type FieldId, type Level } from "./kiten-client/index.ts";
import { BULK_LIMITS, DEFAULTS, isAddressType, isCompatible, parseConfig, parseUrl, serialize, suggestMapping, validate, type FieldInfo, type KintoneConfig } from "./config-model.ts";

type El = HTMLElement;
function h<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, props: Record<string, string> = {}, ...kids: (El | string)[]): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids) e.append(c);
  return e;
}

function select(doc: Document, id: string, options: { value: string; label: string }[], value: string): HTMLSelectElement {
  const s = h(doc, "select", { id, class: "zk-input" });
  for (const o of options) {
    const opt = h(doc, "option", { value: o.value, text: o.label });
    if (o.value === value) opt.selected = true;
    s.append(opt);
  }
  return s;
}

const setProxy = (k: any, url: string, key: string): Promise<void> =>
  new Promise((resolve, reject) => k.plugin.app.setProxyConfig(url, "POST", { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, {}, () => resolve(), () => reject(new Error("proxy"))));

export async function initConfig(k: any, pluginId: string, doc: Document = document): Promise<void> {
  const root = doc.getElementById("zk-root");
  if (!root) return;
  const stored = parseConfig(k.plugin.app.getConfig(pluginId));

  let fields: FieldInfo[] = [];
  try {
    const res = await k.api(k.api.url("/k/v1/preview/app/form/fields", true), "GET", { app: k.app.getId() });
    fields = Object.values(res.properties as Record<string, FieldInfo>).map((f) => ({ code: f.code, label: f.label, type: f.type }));
  } catch {
    root.textContent = "アプリのフィールドを読み込めませんでした。ページを再読み込みしてください。";
    return;
  }
  const first = !stored.addressField && !Object.keys(stored.mapping).length;
  const mapping: Partial<Record<FieldId, string>> = first ? suggestMapping(fields) : stored.mapping;
  const fieldLabel = (f: FieldInfo) => `${f.label}（${f.code}）`;
  const none = { value: "", label: "使わない" };

  root.textContent = "";
  root.append(h(doc, "h1", { text: "Zorynto Kiten 住所整形" }));
  root.append(h(doc, "p", { class: "zk-lead", text: "住所を Kiten で分解・検証し、正規化した住所と座標を、レコードのフィールドに入れます。住所の文字列は Zorynto の API に送られます。Zorynto は、住所の本文を保存しません。" }));

  // --- connection
  const key = h(doc, "input", { id: "zk-key", type: "password", class: "zk-input", autocomplete: "off", spellcheck: "false", placeholder: stored.keyUrl ? "設定済みです。変えるときだけ入力してください" : "APIキー（kiten_ で始まる文字列）" });
  const base = h(doc, "input", { id: "zk-base", type: "url", class: "zk-input", value: stored.baseUrl });
  const rps = h(doc, "input", { id: "zk-rps", type: "number", class: "zk-input zk-narrow", min: "1", max: "100", value: String(stored.rps) });
  root.append(
    h(doc, "h2", { text: "接続" }),
    h(doc, "label", { for: "zk-key", text: "APIキー" }), key,
    h(doc, "p", { class: "zk-note", text: "キーは kintone のサーバー側に保存され、利用者のブラウザには渡りません。保存後は、画面に表示されません。" }),
    h(doc, "label", { for: "zk-rps", text: "1秒あたりのリクエスト数の上限" }), rps,
    h(doc, "p", { class: "zk-note", text: "ご契約のプランの上限（料金ページ）に合わせてください。大きすぎると、制限（429）で待たされます。" }),
  );
  const adv = h(doc, "details", {}, h(doc, "summary", { text: "接続先（通常は変更不要）" }), base);
  root.append(adv);

  // --- fields
  const addr = select(doc, "zk-addr", [{ value: "", label: "選んでください" }, ...fields.filter((f) => isAddressType(f.type)).map((f) => ({ value: f.code, label: fieldLabel(f) }))], stored.addressField);
  root.append(h(doc, "h2", { text: "住所" }), h(doc, "label", { for: "zk-addr", text: "住所が入っているフィールド" }), addr);

  root.append(h(doc, "h2", { text: "結果を入れるフィールド" }), h(doc, "p", { class: "zk-note", text: "使うものだけ選んでください。選んだフィールドは、実行のたびに上書きされます。座標のフィールドは、数値で、小数点以下の桁数を6以上にしてください。" }));
  const maps: [FieldId, HTMLSelectElement][] = OUTPUT_FIELDS.map((o) => {
    const sel = select(doc, `zk-map-${o.id}`, [none, ...fields.filter((f) => isCompatible(o.id, f.type)).map((f) => ({ value: f.code, label: fieldLabel(f) }))], mapping[o.id] ?? "");
    const row = h(doc, "div", { class: "zk-row" }, h(doc, "label", { for: sel.id, text: o.label }), sel);
    root.append(row);
    return [o.id, sel];
  });

  // --- options
  const chk = (id: string, text: string, on: boolean, note = "") => {
    const c = h(doc, "input", { id, type: "checkbox" });
    c.checked = on;
    const wrap = h(doc, "div", { class: "zk-check" }, c, h(doc, "label", { for: id, text }));
    if (note) wrap.append(h(doc, "p", { class: "zk-note", text: note }));
    root.append(wrap);
    return c;
  };
  root.append(h(doc, "h2", { text: "動き" }));
  const auto = chk("zk-auto", "レコードを保存するときに、自動で整える", stored.autoOnSave, "住所を変えたときだけ実行します。失敗しても、保存は止まりません。");
  const repl = chk("zk-repl", "住所の入力欄を、正規化した住所に置き換える", stored.replaceInput, "元に戻せません。結果を確かめてから使ってください。");
  const skip = chk("zk-skip", "一覧の一括実行では、結果が入力済みのレコードを飛ばす", stored.skipDone, "「検証レベル」（なければ「正規化した住所」）のフィールドが空でないレコードを、入力済みとみなします。");
  const review = select(doc, "zk-review", [{ value: "5", label: "L5 だけを確認済みとする" }, { value: "4", label: "L4 以上を確認済みとする（標準）" }, { value: "3", label: "L3 以上を確認済みとする" }], String(stored.reviewBelow));
  const bulkMax = select(doc, "zk-bulk", BULK_LIMITS.map((n) => ({ value: String(n), label: `${n.toLocaleString("ja-JP")}件` })), String(stored.maxBulk));
  root.append(
    h(doc, "label", { for: "zk-review", text: "「要確認」の基準" }), review,
    h(doc, "label", { for: "zk-bulk", text: "一覧の一括実行で扱う、最大の件数" }), bulkMax,
  );

  // --- save
  const msg = h(doc, "div", { class: "zk-msg", role: "alert" });
  const save = h(doc, "button", { type: "button", class: "zk-btn zk-primary", text: "保存" });
  const cancel = h(doc, "button", { type: "button", class: "zk-btn", text: "キャンセル" });
  root.append(msg, h(doc, "div", { class: "zk-actions" }, cancel, save));
  const say = (lines: string[]) => {
    msg.textContent = "";
    for (const l of lines) msg.append(h(doc, "p", { text: `※ ${l}` }));
  };

  cancel.addEventListener("click", () => history.back());
  save.addEventListener("click", async () => {
    const cfg: KintoneConfig = {
      ...DEFAULTS,
      baseUrl: base.value.trim() || DEFAULTS.baseUrl,
      keyUrl: stored.keyUrl,
      addressField: addr.value,
      mapping: Object.fromEntries(maps.filter(([, s]) => s.value).map(([id, s]) => [id, s.value])) as Partial<Record<FieldId, string>>,
      autoOnSave: auto.checked,
      replaceInput: repl.checked,
      skipDone: skip.checked,
      reviewBelow: Number(review.value) as Level,
      rps: Math.max(1, Math.min(100, Math.floor(Number(rps.value)) || DEFAULTS.rps)),
      maxBulk: Number(bulkMax.value),
    };
    const errs = validate(cfg, fields);
    let url = "";
    try {
      cfg.baseUrl = checkBaseUrl(cfg.baseUrl); // https only; the key is never sent in the clear
      url = parseUrl(cfg.baseUrl);
    } catch {
      errs.push("接続先は、https で始まる正しい URL にしてください。");
    }
    const newKey = cleanKey(key.value);
    if (newKey && !newKey.startsWith("kiten_")) errs.push("APIキーの形式が正しくありません。kiten_ で始まる文字列を入力してください。");
    if (url && !newKey && stored.keyUrl !== url) errs.push(stored.keyUrl ? "接続先を変えたときは、APIキーも入力し直してください。" : "APIキーを入力してください。");
    if (errs.length) return say(errs);

    save.disabled = true;
    try {
      if (newKey) {
        await setProxy(k, url, newKey);
        cfg.keyUrl = url;
        key.value = "";
      }
      k.plugin.app.setConfig(serialize(cfg)); // goes back to the plugin list by itself
    } catch {
      say(["保存できませんでした。もう一度お試しください。"]);
      save.disabled = false;
    }
  });
}

if (typeof kintone !== "undefined" && kintone.$PLUGIN_ID) void initConfig(kintone, kintone.$PLUGIN_ID);
