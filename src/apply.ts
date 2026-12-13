// Pure rules: what is written into a kintone record from a result. No kintone calls here, so it is all tested in Node.
import { FIELD_BY_ID, OUTPUT_FIELDS, LEVEL_NAME_JA, type ParsedAddress } from "./kiten-client/index.ts";
import type { KintoneConfig } from "./config-model.ts";

export type KRecord = Record<string, { value?: unknown; type?: string } | undefined>;

/** kintone's NUMBER field takes a string. 6 decimals is about 0.1 m; the field itself needs enough decimal places (the settings screen says so). */
export function fmtNumber(n: number): string {
  return n.toFixed(6);
}

/**
 * field code → the value to write. Every mapped field is written, an empty one as "":
 * if the address changes and no point is found this time, the old point must not stay behind.
 */
export function valuesFor(a: ParsedAddress, c: KintoneConfig): Record<string, string> {
  const out: Record<string, string> = {};
  for (const o of OUTPUT_FIELDS) {
    const code = c.mapping[o.id];
    if (!code) continue;
    const v = o.get(a, c.reviewBelow);
    out[code] = v === null || v === "" ? "" : typeof v === "number" ? fmtNumber(v) : v;
  }
  // only when the API understood the address; a failed parse never overwrites what the person typed
  if (c.replaceInput && c.addressField && a.ok && a.normalized) out[c.addressField] = a.normalized;
  return out;
}

/** Set the values on a record object (the one kintone.app.record.get() returns, or an event's record). Returns the codes it changed. */
export function applyToRecord(rec: KRecord, a: ParsedAddress, c: KintoneConfig): string[] {
  const changed: string[] = [];
  for (const [code, value] of Object.entries(valuesFor(a, c))) {
    const f = rec[code];
    if (!f) continue; // the field is not on this form (deleted since the settings were saved)
    if (f.value !== value) {
      f.value = value;
      changed.push(code);
    }
  }
  return changed;
}

/** The body for a REST update: { code: { value } } */
export function toRestRecord(values: Record<string, string>): Record<string, { value: string }> {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v }]));
}

/** One short Japanese line for the person, after one address. */
export function summaryJa(a: ParsedAddress, c: KintoneConfig): string {
  if (!a.ok) return "住所を解析できませんでした。要確認です。";
  const lv = a.level === null ? "" : `L${a.level}（${LEVEL_NAME_JA[a.level]}）`;
  const review = FIELD_BY_ID.review.get(a, c.reviewBelow) === "要確認";
  const point = a.location ? (a.location.approximate ? "座標は代表点です。" : "座標を入れました。") : "座標は得られませんでした。";
  return [lv && `${lv}。`, review ? "要確認です。" : "", point].filter(Boolean).join("");
}
