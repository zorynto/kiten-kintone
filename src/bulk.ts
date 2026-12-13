// Bulk run over the records of a list: who is a target, what is written back. Pure, so it is tested in Node.
import { FIELD_BY_ID, type Outcome } from "./kiten-client/index.ts";
import type { KintoneConfig } from "./config-model.ts";
import { valuesFor, toRestRecord, type KRecord } from "./apply.ts";

export interface Target { id: string; address: string }

const text = (f: KRecord[string]): string => (typeof f?.value === "string" ? f.value : "");

/** A record already has a result when its level field (or, if there is none, its normalised-address field) is not empty. */
export function isDone(rec: KRecord, c: KintoneConfig): boolean {
  const code = c.mapping.level ?? c.mapping.normalized;
  return !!code && text(rec[code]).trim() !== "";
}

export function selectTargets(records: KRecord[], c: KintoneConfig): Target[] {
  const out: Target[] = [];
  for (const rec of records) {
    const id = text(rec["$id"]);
    const address = text(rec[c.addressField]).trim();
    if (!id || !address) continue;
    if (c.skipDone && isDone(rec, c)) continue;
    out.push({ id, address });
  }
  return out;
}

export const uniqueAddresses = (t: Target[]): number => new Set(t.map((x) => x.address)).size;

export interface Update { id: string; record: Record<string, { value: string }> }

/** Only what the API answered is written; an error or a stopped run leaves the record as it is. */
export function buildUpdates(targets: Target[], outcomes: Outcome[], c: KintoneConfig): Update[] {
  const ups: Update[] = [];
  targets.forEach((t, i) => {
    const o = outcomes[i];
    if (!o || o.status !== "ok") return;
    const v = valuesFor(o.address, c);
    if (Object.keys(v).length) ups.push({ id: t.id, record: toRestRecord(v) });
  });
  return ups;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface BulkSummary { targets: number; written: number; review: number; failed: number; notSent: number; stoppedBy: string | null }

export function summarize(targets: Target[], outcomes: Outcome[], c: KintoneConfig): BulkSummary {
  let review = 0, failed = 0, notSent = 0, ok = 0;
  let stoppedBy: string | null = null;
  outcomes.forEach((o) => {
    if (o.status === "ok") { ok++; if (FIELD_BY_ID.review.get(o.address, c.reviewBelow) === "要確認") review++; }
    else if (o.status === "error") failed++;
    else if (o.status === "stopped") { notSent++; stoppedBy ??= o.error.code; }
  });
  return { targets: targets.length, written: ok, review, failed, notSent, stoppedBy };
}
