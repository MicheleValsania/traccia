import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";

import { ApiStatusError, sendReceptionDeliveryNote, sendReceptionLabel } from "./api";

/**
 * Reception photos waiting to be sent: the delivery note (all its pages at once) and each label photo.
 *
 * The photos are kept as files in the app's folder (they survive the app being closed), the list in
 * AsyncStorage. They leave oldest first as soon as the network allows; the server recognises a photo sent
 * twice (client_ref = key), so a lost answer is harmless. Only a photo the server refuses as such (400:
 * unreadable, too large) is dropped and reported; a session to renew or a server down keeps everything.
 */
export type ReceptionItem = {
  key: string;
  siteCode: string;
  deliveryId: string;
  kind: "note" | "label";
  uris: string[];
  takenAt: string;
};

export type CurrentDelivery = { siteCode: string; deliveryId: string; startedAt: string };

const QUEUE_KEY = "traccia_reception_queue_v1";
const DELIVERY_KEY = "traccia_reception_delivery_v1";
const PHOTO_DIR = FileSystem.documentDirectory ? `${FileSystem.documentDirectory}reception/` : "";

function newKey(): string {
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
}

/** A random UUID (v4): the delivery number the photos of one delivery share. */
export function newDeliveryId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function readQueue(): Promise<ReceptionItem[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const rows = raw ? (JSON.parse(raw) as ReceptionItem[]) : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function writeQueue(rows: ReceptionItem[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(rows));
}

/** Moves the camera's photo (a cache file the system may clear) into the app's folder. */
export async function keepPhoto(uri: string): Promise<string> {
  if (!PHOTO_DIR) return uri; // web: no app folder, the photo stays where it is
  await FileSystem.makeDirectoryAsync(PHOTO_DIR, { intermediates: true }).catch(() => undefined);
  const target = `${PHOTO_DIR}${newKey()}.jpg`;
  await FileSystem.moveAsync({ from: uri, to: target });
  return target;
}

export async function dropPhotos(uris: string[]): Promise<void> {
  if (!PHOTO_DIR) return;
  await Promise.all(uris.filter((uri) => uri.startsWith(PHOTO_DIR)).map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined)));
}

export async function queueReception(item: Omit<ReceptionItem, "key" | "takenAt">): Promise<void> {
  const rows = await readQueue();
  rows.push({ ...item, key: newKey(), takenAt: new Date().toISOString() });
  await writeQueue(rows);
}

export async function queuedReception(siteCode: string): Promise<ReceptionItem[]> {
  return (await readQueue()).filter((row) => row.siteCode === siteCode);
}

export type ReceptionFlush = { sent: number; refused: { item: ReceptionItem; message: string }[]; remaining: number };

let flushing: Promise<ReceptionFlush> | null = null;

/** Sends the waiting photos of a site, oldest first; stops at the first network failure. One flush at a time. */
export function flushReceptionQueue(token: string, siteCode: string): Promise<ReceptionFlush> {
  if (!flushing) {
    flushing = flush(token, siteCode).finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

async function flush(token: string, siteCode: string): Promise<ReceptionFlush> {
  let sent = 0;
  const refused: ReceptionFlush["refused"] = [];
  const done = new Set<string>();
  for (const item of await readQueue()) {
    if (item.siteCode !== siteCode) continue;
    try {
      if (item.kind === "note") {
        await sendReceptionDeliveryNote({ token, siteCode, deliveryId: item.deliveryId, clientRef: item.key, pageUris: item.uris, capturedAt: item.takenAt });
      } else {
        await sendReceptionLabel({ token, siteCode, deliveryId: item.deliveryId, clientRef: item.key, photoUri: item.uris[0] ?? "", capturedAt: item.takenAt });
      }
      sent += 1;
      done.add(item.key);
    } catch (error) {
      if (!(error instanceof ApiStatusError) || error.status !== 400) break; // offline, PIN cancelled, session, server
      refused.push({ item, message: error instanceof Error ? error.message : String(error) });
      done.add(item.key);
    }
  }
  // Re-read: photos taken during the flush are kept.
  const rows = await readQueue();
  await writeQueue(rows.filter((row) => !done.has(row.key)));
  await dropPhotos(rows.filter((row) => done.has(row.key)).flatMap((row) => row.uris));
  return { sent, refused, remaining: rows.filter((row) => row.siteCode === siteCode && !done.has(row.key)).length };
}

export async function currentDelivery(siteCode: string): Promise<CurrentDelivery | null> {
  try {
    const raw = await AsyncStorage.getItem(DELIVERY_KEY);
    const value = raw ? (JSON.parse(raw) as CurrentDelivery) : null;
    return value && value.siteCode === siteCode ? value : null;
  } catch {
    return null;
  }
}

export async function startDelivery(siteCode: string): Promise<CurrentDelivery> {
  const value = { siteCode, deliveryId: newDeliveryId(), startedAt: new Date().toISOString() };
  await AsyncStorage.setItem(DELIVERY_KEY, JSON.stringify(value));
  return value;
}

export async function endDelivery(): Promise<void> {
  await AsyncStorage.removeItem(DELIVERY_KEY);
}
