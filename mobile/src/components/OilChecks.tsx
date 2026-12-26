import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ControlPoint, ControlRecord, fetchControlPoints, fetchControlRecords, recordOilCheck } from "../api";
import { readableError } from "../format";
import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";

type Level = "green" | "orange" | "red";
type Action = "none" | "filtered" | "changed";

const LEVELS: Array<{ key: Level; color: string }> = [
  { key: "green", color: "#2f7d32" },
  { key: "orange", color: "#c25e00" },
  { key: "red", color: COLORS.late },
];
const ACTIONS: Action[] = ["none", "filtered", "changed"];

function localDay(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isToday(iso: string): boolean {
  return localDay(new Date(iso)) === localDay();
}

/**
 * Frying oil, one check a day per fryer (chef's decision of 17/12): the tester light, then what was done.
 * Shown on the home screen only when the site has fryers.
 */
export function OilChecks({ token, siteCode }: { token: string; siteCode: string }) {
  const { t } = useI18n();
  const [points, setPoints] = React.useState<ControlPoint[]>([]);
  const [records, setRecords] = React.useState<ControlRecord[]>([]);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [level, setLevel] = React.useState<Level | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");

  async function load() {
    try {
      const [pointRows, recordRows] = await Promise.all([
        fetchControlPoints(token, siteCode, "oil"),
        fetchControlRecords(token, siteCode, "oil", localDay()),
      ]);
      setPoints(pointRows);
      setRecords(recordRows.filter((row) => isToday(row.starts_at)));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("oil.load_error"));
    }
  }

  React.useEffect(() => {
    void load();
  }, [token, siteCode]);

  async function save(pointId: string, chosenLevel: Level, action: Action) {
    setSaving(true);
    setError("");
    try {
      const record = await recordOilCheck(token, { siteCode, pointId, level: chosenLevel, action });
      setOpenId(null);
      setLevel(null);
      setMessage(record.outcome === "nonconform" ? t("oil.saved_nc") : t("oil.saved"));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("oil.save_error"));
    } finally {
      setSaving(false);
    }
  }

  if (!points.length && !error) return null;

  return (
    <View style={appStyles.section}>
      <Text style={appStyles.sectionTitle}>{t("oil.title")}</Text>
      <Text style={appStyles.muted}>{t("oil.subtitle")}</Text>
      {points.map((point) => {
        const last = records.filter((row) => row.control_point === point.id).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
        const isOpen = openId === point.id;
        return (
          <View key={point.id} style={styles.point}>
            <Pressable
              accessibilityRole="button"
              style={appStyles.listItem}
              onPress={() => {
                setOpenId(isOpen ? null : point.id);
                setLevel(null);
                setMessage("");
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={appStyles.listTitle}>{point.name}</Text>
                <Text style={appStyles.listMeta}>
                  {last
                    ? t("oil.done_today", {
                        level: t(`oil.level.${last.result.level ?? "green"}`),
                        action: t(`oil.action.${last.result.action ?? "none"}`),
                        name: last.completed_by_name || "-",
                      })
                    : t("oil.to_do")}
                </Text>
              </View>
              <View style={[appStyles.statusPill, last ? appStyles.statusResolved : appStyles.statusPending]}>
                <Text style={last ? appStyles.statusResolvedText : appStyles.statusPendingText}>{last ? t("oil.checked") : t("oil.check")}</Text>
              </View>
            </Pressable>
            {isOpen ? (
              <View style={styles.form}>
                <Text style={appStyles.listTitle}>{t("oil.which_light")}</Text>
                <View style={styles.row}>
                  {LEVELS.map((item) => (
                    <Pressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: level === item.key }}
                      style={[styles.light, { borderColor: item.color }, level === item.key ? { backgroundColor: item.color } : undefined]}
                      onPress={() => setLevel(item.key)}
                    >
                      <Text style={[styles.lightText, { color: level === item.key ? "#ffffff" : item.color }]}>{t(`oil.level.${item.key}`)}</Text>
                    </Pressable>
                  ))}
                </View>
                {level ? (
                  <>
                    <Text style={appStyles.listTitle}>{t("oil.what_done")}</Text>
                    {level === "red" ? <Text style={appStyles.critical}>{t("oil.red_hint")}</Text> : null}
                    {ACTIONS.map((action) => (
                      <Pressable
                        key={action}
                        disabled={saving}
                        accessibilityRole="button"
                        style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined, saving ? appStyles.disabled : undefined]}
                        onPress={() => void save(point.id, level, action)}
                      >
                        <Text style={appStyles.buttonSecondaryText}>{t(`oil.action.${action}`)}</Text>
                      </Pressable>
                    ))}
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {message ? (
        <View style={appStyles.boxOk}>
          <Text style={appStyles.success}>{message}</Text>
        </View>
      ) : null}
      {error ? <Text style={appStyles.critical}>{readableError(error, t)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  point: { backgroundColor: COLORS.surface, borderRadius: 12 },
  form: { gap: 10, paddingHorizontal: 14, paddingBottom: 14 },
  row: { flexDirection: "row", gap: 10 },
  light: { flex: 1, minHeight: 64, borderRadius: 12, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  lightText: { fontSize: 17, fontWeight: "700" },
});
