import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import fx from "./fixtures/real-responses.json" with { type: "json" };
import { adapt, createClient } from "../src/kiten-client/index.ts";
import { DEFAULTS, isReady, parseConfig, parseUrl, serialize, suggestMapping, validate, type FieldInfo, type KintoneConfig } from "../src/config-model.ts";
import { applyToRecord, summaryJa, valuesFor } from "../src/apply.ts";
import { buildUpdates, chunk, selectTargets, summarize, uniqueAddresses } from "../src/bulk.ts";
import { proxyFetch } from "../src/transport.ts";
import { register } from "../src/desktop.ts";

const R = fx as Record<string, any>;
const A = (key: string, input = "x") => adapt(R[key], input);

const cfg = (over: Partial<KintoneConfig> = {}): KintoneConfig => ({
  ...DEFAULTS,
  addressField: "addr",
  keyUrl: parseUrl(DEFAULTS.baseUrl),
  rps: 100,
  mapping: { normalized: "norm", lat: "lat", lon: "lon", level: "lvl", review: "rev" },
  ...over,
});

// ---------------------------------------------------------------- config
test("config: serialise and parse round trip", () => {
  const c = cfg({ autoOnSave: true, reviewBelow: 5, maxBulk: 1000 });
  assert.deepEqual(parseConfig(serialize(c)), c);
});

test("config: garbage and missing values fall back to the defaults", () => {
  assert.deepEqual(parseConfig(undefined), DEFAULTS);
  const c = parseConfig({ mapping: "{not json", rps: "-4", maxBulk: "abc", reviewBelow: "9", autoOnSave: "yes" });
  assert.deepEqual(c.mapping, {});
  assert.equal(c.rps, DEFAULTS.rps);
  assert.equal(c.maxBulk, DEFAULTS.maxBulk);
  assert.equal(c.reviewBelow, DEFAULTS.reviewBelow);
  assert.equal(c.autoOnSave, false);
});

test("config: a stored base URL that is not https is never used", () => {
  assert.equal(parseConfig({ baseUrl: "http://evil.example" }).baseUrl, DEFAULTS.baseUrl);
  assert.equal(parseConfig({ baseUrl: "https://api.example.jp/" }).baseUrl, "https://api.example.jp");
});

test("config: ready only with an address field and a key stored for the URL in use", () => {
  assert.equal(isReady(cfg()), true);
  assert.equal(isReady(cfg({ addressField: "" })), false);
  assert.equal(isReady(cfg({ keyUrl: "" })), false);
  assert.equal(isReady(cfg({ baseUrl: "https://other.example", keyUrl: parseUrl(DEFAULTS.baseUrl) })), false);
});

const FIELDS: FieldInfo[] = [
  { code: "addr", label: "住所", type: "SINGLE_LINE_TEXT" },
  { code: "norm", label: "正規化した住所", type: "SINGLE_LINE_TEXT" },
  { code: "lat", label: "緯度", type: "NUMBER" },
  { code: "lon", label: "経度", type: "NUMBER" },
  { code: "lvl", label: "検証レベル", type: "SINGLE_LINE_TEXT" },
  { code: "rev", label: "要確認", type: "SINGLE_LINE_TEXT" },
  { code: "memo", label: "メモ", type: "MULTI_LINE_TEXT" },
  { code: "when", label: "日付", type: "DATE" },
];

test("config: validate", () => {
  assert.deepEqual(validate(cfg(), FIELDS), []);
  assert.match(validate(cfg({ addressField: "" }), FIELDS).join(), /住所が入っている/);
  assert.match(validate(cfg({ addressField: "when" }), FIELDS).join(), /文字列/);
  assert.match(validate(cfg({ mapping: { lat: "norm" } }), FIELDS).join(), /数値/, "a number needs a number field");
  assert.match(validate(cfg({ mapping: { normalized: "lat" } }), FIELDS).join(), /文字列/, "a text needs a text field");
  assert.match(validate(cfg({ mapping: { normalized: "norm", level: "norm" } }), FIELDS).join(), /同じフィールド/);
  assert.match(validate(cfg({ mapping: { normalized: "addr" } }), FIELDS).join(), /住所のフィールドは選べません/);
  assert.match(validate(cfg({ mapping: { normalized: "gone" } }), FIELDS).join(), /見つかりません/);
  assert.match(validate(cfg({ mapping: {} }), FIELDS).join(), /1つ以上/);
});

test("config: a field with the same label is suggested", () => {
  assert.deepEqual(suggestMapping(FIELDS), { normalized: "norm", lat: "lat", lon: "lon", level: "lvl", review: "rev" });
});

// ---------------------------------------------------------------- apply
test("apply: values for a real L5 address", () => {
  const v = valuesFor(A("l5_isj"), cfg());
  assert.equal(v.lvl, "L5");
  assert.equal(v.rev, "");
  assert.match(v.lat as string, /^35\.5521\d\d$/);
  assert.match(v.lon as string, /^139\.4306\d\d$/);
  assert.equal(v.norm, "東京都町田市森野6丁目");
});

test("apply: no point found → the old point is CLEARED, never kept and never 0,0", () => {
  const rec: any = { addr: { value: "x" }, norm: { value: "" }, lat: { value: "35.000000" }, lon: { value: "139.000000" }, lvl: { value: "L5" }, rev: { value: "" } };
  const changed = applyToRecord(rec, A("l3_none"), cfg());
  assert.equal(rec.lat.value, "");
  assert.equal(rec.lon.value, "");
  assert.equal(rec.lvl.value, "L3");
  assert.equal(rec.rev.value, "要確認");
  assert.ok(changed.includes("lat") && changed.includes("rev"));
});

test("apply: the person's own input is replaced only when asked, and never from a failed parse", () => {
  assert.equal(valuesFor(A("l5_isj"), cfg()).addr, undefined);
  assert.equal(valuesFor(A("l5_isj"), cfg({ replaceInput: true })).addr, "東京都町田市森野6丁目");
  const failed = adapt({ success: false }, "x");
  assert.equal(valuesFor(failed, cfg({ replaceInput: true })).addr, undefined);
});

test("apply: a field that is no longer on the form is skipped; unchanged values are not reported", () => {
  const rec: any = { addr: { value: "x" }, lvl: { value: "L5" } };
  const changed = applyToRecord(rec, A("l5_isj"), cfg());
  assert.deepEqual(changed, []);
});

test("apply: summary in Japanese", () => {
  assert.match(summaryJa(A("l5_isj"), cfg()), /L5（全階層）。座標を入れました。/);
  assert.match(summaryJa(A("l5_centroid"), cfg()), /代表点/);
  assert.match(summaryJa(A("l3_none"), cfg()), /要確認です。座標は得られませんでした。/);
  assert.match(summaryJa(adapt({ success: false }, "x"), cfg()), /解析できませんでした/);
});

// ---------------------------------------------------------------- bulk
const rec = (id: string, addr: string, lvl = "") => ({ $id: { value: id }, addr: { value: addr }, lvl: { value: lvl } });

test("bulk: targets skip empty addresses and records that already have a level", () => {
  const records: any[] = [rec("1", "東京都千代田区永田町1-7-1"), rec("2", ""), rec("3", "大阪府大阪市北区梅田2-5-25", "L5"), rec("4", "  ")];
  assert.deepEqual(selectTargets(records, cfg()).map((t) => t.id), ["1"]);
  assert.deepEqual(selectTargets(records, cfg({ skipDone: false })).map((t) => t.id), ["1", "3"]);
  assert.equal(uniqueAddresses([{ id: "1", address: "a" }, { id: "2", address: "a" }, { id: "3", address: "b" }]), 2);
});

test("bulk: only answered addresses are written back; the rest of a stopped run is left alone", () => {
  const targets = [{ id: "1", address: "a" }, { id: "2", address: "b" }, { id: "3", address: "c" }];
  const outcomes: any[] = [
    { status: "ok", input: "a", address: A("l5_isj") },
    { status: "error", input: "b", error: { code: "bad_request" } },
    { status: "stopped", input: "c", error: { code: "quota" } },
  ];
  const ups = buildUpdates(targets, outcomes, cfg());
  assert.deepEqual(ups.map((u) => u.id), ["1"]);
  assert.equal(ups[0]?.record.lvl?.value, "L5");
  const s = summarize(targets, outcomes, cfg());
  assert.deepEqual({ w: s.written, f: s.failed, n: s.notSent, by: s.stoppedBy }, { w: 1, f: 1, n: 1, by: "quota" });
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

// ---------------------------------------------------------------- transport
const proxyReply = (body: unknown, status = 200, headers: Record<string, string> = {}): [string, number, Record<string, string>] => [typeof body === "string" ? body : JSON.stringify(body), status, headers];

test("transport: the Authorization header never leaves the page, the body goes as an object", async () => {
  let seen: any = null;
  const f = proxyFetch(async (id, url, method, headers, data) => { seen = { id, url, method, headers, data }; return proxyReply(R.l5_isj); }, "PLUGIN");
  const res = await f("https://api.zorynto.com/v1/parse", { method: "POST", headers: { Authorization: "Bearer SECRET", "Content-Type": "application/json" }, body: JSON.stringify({ address: "x" }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).quality.validity_level, 5);
  assert.deepEqual(seen.headers, { "Content-Type": "application/json" });
  assert.deepEqual(seen.data, { address: "x" });
  assert.equal(seen.id, "PLUGIN");
  assert.ok(!JSON.stringify(seen).includes("SECRET"));
});

test("transport: through the shared client, a 429 is retried and the key header is absent", async () => {
  let calls = 0;
  const headersSeen: Record<string, string>[] = [];
  const f = proxyFetch(async (_i, _u, _m, headers) => { headersSeen.push(headers); return ++calls < 2 ? proxyReply({ retry_after: 1 }, 429) : proxyReply(R.l5_isj); }, "P");
  const c = createClient({ apiKey: "", keyless: true, fetch: f, sleep: async () => {}, rps: 100 });
  const a = await c.parse("x");
  assert.equal(a.level, 5);
  assert.equal(calls, 2);
  assert.ok(headersSeen.every((h) => !("Authorization" in h)));
});

test("transport: abort and odd statuses", async () => {
  const ctl = new AbortController();
  const f = proxyFetch(() => new Promise(() => {}), "P"); // never answers
  const p = f("https://x", { method: "POST", body: "{}", signal: ctl.signal });
  ctl.abort();
  await assert.rejects(p, (e: any) => e.name === "AbortError");
  const odd = proxyFetch(async () => proxyReply("", 0), "P");
  assert.equal((await odd("https://x", { method: "POST", body: "{}" })).status, 502);
  const nb = proxyFetch(async () => proxyReply("", 204), "P");
  assert.equal((await nb("https://x", { method: "POST", body: "{}" })).status, 204);
});

// ---------------------------------------------------------------- desktop (with a fake kintone and a real DOM)
function world(config: Partial<KintoneConfig> = {}, reply: (data: any) => [string, number, Record<string, string>] = () => proxyReply(R.l5_isj)) {
  const { document } = parseHTML("<html><body><div id='menu'></div></body></html>");
  const menu = document.getElementById("menu") as any;
  const handlers = new Map<string, (e: any) => any>();
  const proxied: any[] = [];
  const store: any = { record: { addr: { value: "東京都町田市森野6丁目" }, norm: { value: "" }, lat: { value: "" }, lon: { value: "" }, lvl: { value: "" }, rev: { value: "" } } };
  const api: any[] = [];
  const alerts: string[] = [];
  const reloads: number[] = [];
  const c = cfg(config);
  const k: any = {
    $PLUGIN_ID: "PLUGIN",
    events: { on: (names: string | string[], fn: any) => { for (const n of ([] as string[]).concat(names)) handlers.set(n, fn); } },
    plugin: { app: { getConfig: () => serialize(c), proxy: async (_id: string, _url: string, _m: string, _h: any, data: any) => { proxied.push(data); return reply(data); } } },
    app: {
      getId: () => 7,
      record: { get: () => ({ record: store.record }), set: (r: any) => { store.record = r.record; }, getHeaderMenuSpaceElement: () => menu },
      getHeaderMenuSpaceElement: () => menu,
      getQueryCondition: () => 'prefecture = "東京都"',
    },
    api: Object.assign(async (url: string, method: string, body: any) => {
      api.push({ url, method, body });
      if (method === "GET") return { records: (k.__records ?? []) };
      return {};
    }, { url: (p: string) => p }),
    __records: [] as any[],
  };
  const win: any = { alert: (m: string) => alerts.push(m), confirm: () => true, setTimeout: (fn: any) => { reloads.push(1); return 0; }, location: { reload: () => {} } };
  register(k, "PLUGIN", win, document as any);
  const button = () => menu.querySelector("button") as any;
  const status = () => (menu.querySelector(".zk-status")?.textContent ?? "") as string;
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { k, handlers, proxied, store, api, alerts, win, menu, button, status, flush };
}

test("desktop: not set up → the plugin does nothing", () => {
  const w = world({ keyUrl: "" });
  assert.equal(w.handlers.size, 0);
});

test("desktop: add screen button fills the fields from a real response", async () => {
  const w = world();
  w.handlers.get("app.record.create.show")?.({ record: w.store.record });
  w.button().click();
  await w.flush();
  assert.equal(w.store.record.lvl.value, "L5");
  assert.match(w.store.record.lat.value, /^35\.55/);
  assert.match(w.status(), /L5（全階層）/);
  assert.equal(w.proxied.length, 1);
  assert.deepEqual(w.proxied[0], { address: "東京都町田市森野6丁目" });
});

test("desktop: a failed request says why, in Japanese, and changes nothing", async () => {
  const w = world({}, () => proxyReply({}, 401));
  w.handlers.get("app.record.create.show")?.({ record: w.store.record });
  w.button().click();
  await w.flush();
  assert.match(w.status(), /APIキー/);
  assert.equal(w.store.record.lvl.value, "");
});

test("desktop: saving fills the fields only when asked, and only when the address changed", async () => {
  const off = world({ autoOnSave: false });
  const ev0: any = { type: "app.record.create.submit", record: off.store.record };
  await off.handlers.get("app.record.create.submit")?.(ev0);
  assert.equal(off.proxied.length, 0);

  const on = world({ autoOnSave: true });
  const ev1: any = { type: "app.record.create.submit", record: on.store.record };
  assert.equal(await on.handlers.get("app.record.create.submit")?.(ev1), ev1);
  assert.equal(on.store.record.lvl.value, "L5");
  assert.equal(on.proxied.length, 1);

  // edit, address not changed since the screen opened: no request
  const ed = world({ autoOnSave: true });
  ed.handlers.get("app.record.edit.show")?.({ record: ed.store.record });
  await ed.handlers.get("app.record.edit.submit")?.({ type: "app.record.edit.submit", record: ed.store.record });
  assert.equal(ed.proxied.length, 0);
  ed.store.record.addr.value = "東京都千代田区永田町1-7-1";
  await ed.handlers.get("app.record.edit.submit")?.({ type: "app.record.edit.submit", record: ed.store.record });
  assert.equal(ed.proxied.length, 1);
});

test("desktop: saving is NEVER blocked by a failed request (one notice at most)", async () => {
  const w = world({ autoOnSave: true }, () => proxyReply({}, 402));
  const ev: any = { type: "app.record.create.submit", record: w.store.record };
  assert.equal(await w.handlers.get("app.record.create.submit")?.(ev), ev, "the event comes back, so kintone saves");
  await w.handlers.get("app.record.create.submit")?.(ev);
  assert.equal(w.alerts.length, 1);
  assert.match(w.alerts[0] as string, /上限/);
  assert.match(w.alerts[0] as string, /そのまま保存/);
});

test("desktop: the list button reads the records, asks first, writes only what was answered", async () => {
  const w = world();
  w.k.__records = [
    { $id: { value: "1" }, addr: { value: "東京都町田市森野6丁目" }, lvl: { value: "" }, norm: { value: "" }, lat: { value: "" }, lon: { value: "" }, rev: { value: "" } },
    { $id: { value: "2" }, addr: { value: "東京都町田市森野6丁目" }, lvl: { value: "" }, norm: { value: "" }, lat: { value: "" }, lon: { value: "" }, rev: { value: "" } },
    { $id: { value: "3" }, addr: { value: "大阪府" }, lvl: { value: "L5" }, norm: { value: "" }, lat: { value: "" }, lon: { value: "" }, rev: { value: "" } },
  ];
  let asked = "";
  w.win.confirm = (m: string) => { asked = m; return true; };
  w.handlers.get("app.record.index.show")?.({ viewType: "list" });
  w.button().click();
  await w.flush();
  assert.match(asked, /2件のレコード/);
  assert.match(asked, /最大1回/, "the same address is sent once");
  assert.equal(w.proxied.length, 1);
  const get = w.api.find((c) => c.method === "GET");
  assert.match(get.body.query, /prefecture = "東京都" order by \$id asc limit 100 offset 0/);
  assert.ok(get.body.fields.includes("$id") && get.body.fields.includes("addr"));
  const put = w.api.find((c) => c.method === "PUT");
  assert.deepEqual(put.body.records.map((r: any) => r.id), ["1", "2"]);
  assert.equal(put.body.records[0].record.lvl.value, "L5");
  assert.match(w.status(), /2件を更新しました/);
});

test("desktop: the list button does nothing when the person says no, and refuses a list that is too long", async () => {
  const w = world();
  w.k.__records = [{ $id: { value: "1" }, addr: { value: "東京都町田市森野6丁目" }, lvl: { value: "" } }];
  w.win.confirm = () => false;
  w.handlers.get("app.record.index.show")?.({ viewType: "list" });
  w.button().click();
  await w.flush();
  assert.equal(w.proxied.length, 0);
  assert.equal(w.api.filter((c) => c.method === "PUT").length, 0);
  assert.match(w.status(), /中止/);

  const big = world({ maxBulk: 100 });
  big.k.__records = Array.from({ length: 100 }, (_, i) => ({ $id: { value: String(i) }, addr: { value: `a${i}` } }));
  // the fake returns 100 on every page, so the list never ends and is over the limit
  big.handlers.get("app.record.index.show")?.({ viewType: "list" });
  big.button().click();
  await big.flush();
  assert.match(big.status(), /超えています/);
  assert.equal(big.proxied.length, 0);
});

test("desktop: calendar and custom views get no button", () => {
  const w = world();
  w.handlers.get("app.record.index.show")?.({ viewType: "calendar" });
  assert.equal(w.button(), null);
});
