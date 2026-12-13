// What the plugin remembers. kintone stores a plugin's settings as a flat map of strings, so everything is serialised and parsed here, in one place.
import { DEFAULT_BASE_URL, DEFAULT_REVIEW_BELOW, FIELD_BY_ID, OUTPUT_FIELDS, checkBaseUrl, type FieldId, type Level } from "./kiten-client/index.ts";

export interface KintoneConfig {
  baseUrl: string;
  /** The URL the API key was stored for (kintone's proxy keeps the key per URL). Empty = no key stored yet. */
  keyUrl: string;
  addressField: string;
  /** output id → field code */
  mapping: Partial<Record<FieldId, string>>;
  /** Fill the fields when a record is saved. */
  autoOnSave: boolean;
  /** Also write the normalised address into the address field. Off by default: the person's own input is never changed unasked. */
  replaceInput: boolean;
  /** Bulk: leave out records that already have a result. */
  skipDone: boolean;
  reviewBelow: Level;
  /** Requests started per second: the plan's limit. */
  rps: number;
  maxBulk: number;
}

export const PARSE_PATH = "/v1/parse";
export const parseUrl = (base: string) => base.replace(/\/+$/, "") + PARSE_PATH;

export const DEFAULTS: KintoneConfig = {
  baseUrl: DEFAULT_BASE_URL,
  keyUrl: "",
  addressField: "",
  mapping: {},
  autoOnSave: false,
  replaceInput: false,
  skipDone: true,
  reviewBelow: DEFAULT_REVIEW_BELOW,
  rps: 2,
  maxBulk: 500,
};

export const BULK_LIMITS = [100, 500, 1000, 2000] as const;

const bool = (v: string | undefined, d: boolean) => (v === "true" ? true : v === "false" ? false : d);
const int = (v: string | undefined, d: number, lo: number, hi: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : d;
};

export function serialize(c: KintoneConfig): Record<string, string> {
  return {
    baseUrl: c.baseUrl,
    keyUrl: c.keyUrl,
    addressField: c.addressField,
    mapping: JSON.stringify(c.mapping),
    autoOnSave: String(c.autoOnSave),
    replaceInput: String(c.replaceInput),
    skipDone: String(c.skipDone),
    reviewBelow: String(c.reviewBelow),
    rps: String(c.rps),
    maxBulk: String(c.maxBulk),
  };
}

export function parseConfig(raw: Record<string, string> | null | undefined): KintoneConfig {
  const r = raw ?? {};
  let mapping: Partial<Record<FieldId, string>> = {};
  try {
    const m = JSON.parse(r.mapping ?? "{}");
    if (m && typeof m === "object") {
      for (const f of OUTPUT_FIELDS) {
        const v = (m as Record<string, unknown>)[f.id];
        if (typeof v === "string" && v) mapping[f.id] = v;
      }
    }
  } catch {
    mapping = {};
  }
  let baseUrl = DEFAULTS.baseUrl;
  try {
    baseUrl = checkBaseUrl(r.baseUrl || DEFAULTS.baseUrl);
  } catch {
    /* keep the default: a stored URL that is not https is never used */
  }
  const rb = int(r.reviewBelow, DEFAULTS.reviewBelow, 2, 5) as Level;
  return {
    baseUrl,
    keyUrl: r.keyUrl ?? "",
    addressField: r.addressField ?? "",
    mapping,
    autoOnSave: bool(r.autoOnSave, DEFAULTS.autoOnSave),
    replaceInput: bool(r.replaceInput, DEFAULTS.replaceInput),
    skipDone: bool(r.skipDone, DEFAULTS.skipDone),
    reviewBelow: rb,
    rps: int(r.rps, DEFAULTS.rps, 1, 100),
    maxBulk: int(r.maxBulk, DEFAULTS.maxBulk, 1, 5000),
  };
}

/** The plugin can run: an address field and a stored key for the URL in use. */
export function isReady(c: KintoneConfig): boolean {
  return !!c.addressField && c.keyUrl === parseUrl(c.baseUrl);
}

export interface FieldInfo { code: string; label: string; type: string }

const TEXT_TYPES = ["SINGLE_LINE_TEXT", "MULTI_LINE_TEXT"];
export const isAddressType = (t: string) => TEXT_TYPES.includes(t);
export const isCompatible = (id: FieldId, type: string) => (FIELD_BY_ID[id].kind === "number" ? type === "NUMBER" : TEXT_TYPES.includes(type));

/** Japanese messages for the settings screen. Empty = good to save. */
export function validate(c: KintoneConfig, fields: FieldInfo[]): string[] {
  const errs: string[] = [];
  const byCode = new Map(fields.map((f) => [f.code, f]));
  const addr = byCode.get(c.addressField);
  if (!c.addressField) errs.push("住所が入っているフィールドを選んでください。");
  else if (!addr) errs.push("選んだ住所のフィールドが、アプリに見つかりません。");
  else if (!isAddressType(addr.type)) errs.push("住所のフィールドは、文字列（1行）または文字列（複数行）を選んでください。");

  const used = new Map<string, FieldId>();
  for (const f of OUTPUT_FIELDS) {
    const code = c.mapping[f.id];
    if (!code) continue;
    const info = byCode.get(code);
    if (!info) { errs.push(`「${f.label}」に選んだフィールドが、アプリに見つかりません。`); continue; }
    if (!isCompatible(f.id, info.type)) errs.push(`「${f.label}」には、${f.kind === "number" ? "数値" : "文字列"}のフィールドを選んでください。`);
    if (code === c.addressField) errs.push(`「${f.label}」に、住所のフィールドは選べません。入力欄を置き換えるときは、下の設定を使ってください。`);
    const other = used.get(code);
    if (other) errs.push(`「${FIELD_BY_ID[other].label}」と「${f.label}」に、同じフィールドが選ばれています。`);
    used.set(code, f.id);
  }
  if (!c.autoOnSave && !Object.keys(c.mapping).length && !c.replaceInput) errs.push("結果を入れるフィールドを、1つ以上選んでください。");
  return errs;
}

/** Suggest a field for an output when the app already has one with the same label. */
export function suggestMapping(fields: FieldInfo[]): Partial<Record<FieldId, string>> {
  const out: Partial<Record<FieldId, string>> = {};
  for (const o of OUTPUT_FIELDS) {
    const hit = fields.find((f) => f.label === o.label && isCompatible(o.id, f.type));
    if (hit) out[o.id] = hit.code;
  }
  return out;
}
