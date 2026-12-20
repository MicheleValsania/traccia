import AsyncStorage from "@react-native-async-storage/async-storage";

import { ApiStatusError, deleteInventorySessionLine, saveInventorySessionLines } from "./api";
import { KitchenCancelled } from "./kitchen";
import { isNetworkError } from "./labelQueue";
import { InventorySessionLine } from "./types";

/**
 * Inventory counts typed without network (cold rooms, reserve): kept on the phone and sent when the
 * network is back. One entry per (session, stock point, product, unit): typing the same line again
 * replaces the waiting value, so the last value typed is the one sent.
 *
 * The server upserts on the same key, so sending a value twice is harmless. qtyValue null = remove the line.
 */
export type QueuedCount = {
  key: string;
  sessionId: string;
  siteCode: string;
  stockPoint: string | null;
  supplierProduct: string;
  qtyUnit: string;
  qtyValue: string | null;
  lineId: string | null;
  productName: string;
  supplierCode: string | null;
  supplierName: string;
  queuedAt: string;
};

const STORAGE_KEY = "traccia_inventory_queue_v1";

async function read(): Promise<QueuedCount[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const rows = raw ? (JSON.parse(raw) as QueuedCount[]) : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function write(rows: QueuedCount[]): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
}

export function queueKey(sessionId: string, stockPoint: string | null, supplierProduct: string, qtyUnit: string): string {
  return `${sessionId}|${stockPoint ?? "-"}|${supplierProduct}|${qtyUnit.toLowerCase()}`;
}

export async function queuedCounts(siteCode: string, sessionId: string): Promise<QueuedCount[]> {
  return (await read()).filter((row) => row.siteCode === siteCode && row.sessionId === sessionId);
}

export async function queueCount(row: Omit<QueuedCount, "key" | "queuedAt">): Promise<void> {
  const key = queueKey(row.sessionId, row.stockPoint, row.supplierProduct, row.qtyUnit);
  const rows = (await read()).filter((item) => item.key !== key);
  rows.push({ ...row, key, queuedAt: new Date().toISOString() });
  await write(rows);
}

/** A value saved directly replaces a waiting one: the waiting one must not be sent after it. */
export async function dropQueuedCount(key: string): Promise<void> {
  const rows = await read();
  if (rows.some((row) => row.key === key)) await write(rows.filter((row) => row.key !== key));
}

export type CountFlushResult = {
  saved: { row: QueuedCount; line: InventorySessionLine | null }[];
  refused: { row: QueuedCount; message: string }[];
  remaining: number;
};

/**
 * Sends the waiting counts of one session: the values in one request, then the removals one by one.
 * Stops at the first network failure (the rest stays queued). A refusal of the server (inventory closed
 * in the meantime…) drops the rows concerned and reports them.
 */
export async function flushInventoryQueue(token: string, siteCode: string, sessionId: string): Promise<CountFlushResult> {
  const all = await read();
  const mine = all.filter((row) => row.siteCode === siteCode && row.sessionId === sessionId);
  const saved: CountFlushResult["saved"] = [];
  const refused: CountFlushResult["refused"] = [];
  const kept: QueuedCount[] = [];
  let offline = false;

  const values = mine.filter((row) => row.qtyValue !== null);
  if (values.length) {
    try {
      const result = await saveInventorySessionLines({
        token,
        siteCode,
        sessionId,
        lines: values.map((row) => ({
          stock_point: row.stockPoint,
          supplier_product: row.supplierProduct,
          qty_value: row.qtyValue as string,
          qty_unit: row.qtyUnit,
        })),
      });
      for (const row of values) {
        const line =
          result.lines.find(
            (item) =>
              (item.stock_point ?? null) === row.stockPoint &&
              item.supplier_product === row.supplierProduct &&
              item.qty_unit.toLowerCase() === row.qtyUnit.toLowerCase(),
          ) ?? null;
        saved.push({ row, line });
      }
    } catch (error) {
      if (isNetworkError(error) || error instanceof KitchenCancelled) {
        offline = true;
        kept.push(...values);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        refused.push(...values.map((row) => ({ row, message })));
      }
    }
  }

  for (const row of mine.filter((item) => item.qtyValue === null)) {
    if (offline) {
      kept.push(row);
      continue;
    }
    if (!row.lineId) {
      saved.push({ row, line: null });
      continue;
    }
    try {
      await deleteInventorySessionLine({ token, siteCode, sessionId, lineId: row.lineId });
      saved.push({ row, line: null });
    } catch (error) {
      if (isNetworkError(error) || error instanceof KitchenCancelled) {
        offline = true;
        kept.push(row);
      } else if (error instanceof ApiStatusError && error.status === 404) {
        saved.push({ row, line: null }); // already removed (by someone else or a previous attempt)
      } else {
        refused.push({ row, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  // Re-read: a value typed while sending replaces the one sent and stays queued.
  const sentAt = new Map(mine.map((row) => [row.key, row.queuedAt]));
  const keptKeys = new Set(kept.map((row) => row.key));
  const next = (await read()).filter((row) => {
    if (sentAt.get(row.key) !== row.queuedAt) return true; // another session, or typed again meanwhile
    return keptKeys.has(row.key);
  });
  await write(next);
  return { saved, refused, remaining: next.filter((row) => row.siteCode === siteCode && row.sessionId === sessionId).length };
}
