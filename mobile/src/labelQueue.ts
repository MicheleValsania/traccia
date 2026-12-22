import AsyncStorage from "@react-native-async-storage/async-storage";

import { requestLabelPrint } from "./api";
import { KitchenCancelled } from "./kitchen";
import { LabelPrintJob } from "./types";

/**
 * Label prints made without network: kept on the phone and sent when the network is back, with the time
 * of the preparation chosen at that moment (the server computes the use-by date from it).
 *
 * A print refused by the server (unknown model, time too old…) is not retried forever: it is dropped from
 * the queue and reported. The server refuses a preparation time older than 7 days.
 */
export type QueuedLabelPrint = {
  key: string;
  siteCode: string;
  profileId: string;
  profileName: string;
  labelName: string;
  copies: number;
  producedAt: string;
  originLotIds: string[];
  lastPiecesLotIds?: string[];
  thawMode?: string;
  lateEntryReason?: string;
  queuedAt: string;
};

const STORAGE_KEY = "traccia_label_queue_v1";

async function read(): Promise<QueuedLabelPrint[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const rows = raw ? (JSON.parse(raw) as QueuedLabelPrint[]) : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function write(rows: QueuedLabelPrint[]): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
}

export async function queuedLabelPrints(siteCode: string): Promise<QueuedLabelPrint[]> {
  return (await read()).filter((row) => row.siteCode === siteCode);
}

export async function queueLabelPrint(row: Omit<QueuedLabelPrint, "key" | "queuedAt">): Promise<void> {
  const rows = await read();
  rows.push({ ...row, key: `${Date.now()}-${Math.random().toString(16).slice(2)}`, queuedAt: new Date().toISOString() });
  await write(rows);
}

/** fetch() rejects with a TypeError when there is no network; the server's answers are other errors. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

export type FlushResult = { sent: LabelPrintJob[]; refused: { row: QueuedLabelPrint; message: string }[]; remaining: number };

/** Sends the queued prints of a site, oldest first; stops at the first network failure. */
export async function flushLabelQueue(token: string, siteCode: string): Promise<FlushResult> {
  const rows = await read();
  const sent: LabelPrintJob[] = [];
  const refused: FlushResult["refused"] = [];
  const kept: QueuedLabelPrint[] = [];
  let offline = false;
  for (const row of rows) {
    if (row.siteCode !== siteCode || offline) {
      kept.push(row);
      continue;
    }
    try {
      sent.push(
        await requestLabelPrint({
          token,
          siteCode: row.siteCode,
          profileId: row.profileId,
          copies: row.copies,
          producedAt: row.producedAt,
          labelName: row.labelName,
          originLotIds: row.originLotIds,
          lastPiecesLotIds: row.lastPiecesLotIds,
          thawMode: row.thawMode,
          lateEntryReason: row.lateEntryReason,
        }),
      );
    } catch (error) {
      if (isNetworkError(error) || error instanceof KitchenCancelled) {
        offline = true;
        kept.push(row);
      } else {
        refused.push({ row, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  await write(kept);
  return { sent, refused, remaining: kept.filter((row) => row.siteCode === siteCode).length };
}
