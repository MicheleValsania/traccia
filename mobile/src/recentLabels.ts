import AsyncStorage from "@react-native-async-storage/async-storage";

/** Label templates last used on this phone, per site, newest first: shortcuts on the home screen. */
export type RecentLabel = { id: string; name: string };

const STORAGE_KEY = "traccia_recent_labels_v1";
const KEEP = 4;

async function readAll(): Promise<Record<string, RecentLabel[]>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const value = raw ? JSON.parse(raw) : {};
    return value && typeof value === "object" ? (value as Record<string, RecentLabel[]>) : {};
  } catch {
    return {};
  }
}

export async function recentLabels(siteCode: string): Promise<RecentLabel[]> {
  const rows = (await readAll())[siteCode];
  return Array.isArray(rows) ? rows : [];
}

export async function rememberLabel(siteCode: string, label: RecentLabel): Promise<void> {
  const all = await readAll();
  const rows = (all[siteCode] ?? []).filter((row) => row.id !== label.id);
  all[siteCode] = [label, ...rows].slice(0, KEEP);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
