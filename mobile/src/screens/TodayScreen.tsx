import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { fetchHaccpColdPoints, fetchHaccpSchedules, fetchInventorySessions, fetchTemperatureReadings } from "../api";
import { cleaningWindow, isDue, isLate, localDay } from "../cleaning";
import { useI18n } from "../i18n";
import { recentLabels, RecentLabel } from "../recentLabels";
import { appStyles } from "../styles";
import { TabKey } from "../types";

type Props = {
  token: string;
  siteCode: string;
  onNavigate: (tab: TabKey) => void;
  onOpenLabel: (profileId: string) => void;
};

type Summary = {
  cleaningDue: number | null;
  cleaningLate: number;
  pointsTotal: number | null;
  pointsDone: number;
  inventoryOpen: string | null;
};

/**
 * What the kitchen has to do today, at a glance: cleanings due (and late), cold points not yet read today,
 * an inventory in progress, and the label templates last used on this phone. Each line opens its screen.
 * Read only: every figure comes from the screens' own data (same requests, same rules).
 */
export function TodayScreen(props: Props) {
  const { t } = useI18n();
  const [summary, setSummary] = React.useState<Summary | null>(null);
  const [labels, setLabels] = React.useState<RecentLabel[]>([]);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    const today = localDay(new Date());
    const [cleaning, points, readings, sessions, recent] = await Promise.allSettled([
      fetchHaccpSchedules(props.token, props.siteCode, "cleaning", cleaningWindow()),
      fetchHaccpColdPoints(props.token, props.siteCode),
      fetchTemperatureReadings(props.token, props.siteCode, 200), // server maximum; far more than a day of readings
      fetchInventorySessions(props.token, props.siteCode),
      recentLabels(props.siteCode),
    ]);
    const due = cleaning.status === "fulfilled" ? cleaning.value.filter(isDue) : null;
    const activePoints = points.status === "fulfilled" && readings.status === "fulfilled" ? points.value.filter((point) => point.is_active !== false) : null;
    const readToday = new Set(
      readings.status === "fulfilled"
        ? readings.value.filter((row) => row.observed_at && localDay(new Date(row.observed_at)) === today).map((row) => row.cold_point_id)
        : [],
    );
    const open = sessions.status === "fulfilled" ? sessions.value.find((row) => row.status === "draft" || row.status === "in_progress") : undefined;
    setSummary({
      cleaningDue: due ? due.length : null,
      cleaningLate: due ? due.filter(isLate).length : 0,
      pointsTotal: activePoints ? activePoints.length : null,
      pointsDone: activePoints ? activePoints.filter((point) => readToday.has(point.id)).length : 0,
      inventoryOpen: open ? open.label || t("inventory.title") : null,
    });
    setLabels(recent.status === "fulfilled" ? recent.value : []);
    setLoading(false);
  }, [props.token, props.siteCode, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const row = (icon: string, title: string, detail: string, tone: "ok" | "todo" | "late" | "muted", tab: TabKey) => (
    <Pressable
      key={tab}
      style={({ pressed }) => [appStyles.listItem, pressed ? appStyles.tabButtonPressed : undefined]}
      onPress={() => props.onNavigate(tab)}
    >
      <Text style={{ fontSize: 22, width: 32 }}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={appStyles.listTitle}>{title}</Text>
        <Text style={tone === "late" ? appStyles.critical : tone === "todo" ? appStyles.warn : tone === "ok" ? appStyles.success : appStyles.listMeta}>{detail}</Text>
      </View>
      <Text style={appStyles.linkText}>›</Text>
    </Pressable>
  );

  return (
    <View style={appStyles.card}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={appStyles.sectionTitle}>{t("today.title")}</Text>
        <Pressable onPress={() => void load()} disabled={loading}>
          <Text style={appStyles.linkText}>{loading ? t("today.refreshing") : t("today.refresh")}</Text>
        </Pressable>
      </View>
      {!summary ? (
        <ActivityIndicator />
      ) : (
        <>
          {summary.cleaningDue === null
            ? row("🧽", t("tab.cleaning"), t("today.unavailable"), "muted", "cleaning")
            : row(
                "🧽",
                t("tab.cleaning"),
                summary.cleaningDue === 0
                  ? t("today.cleaning_done")
                  : summary.cleaningLate
                    ? t("today.cleaning_late", { count: summary.cleaningDue, late: summary.cleaningLate })
                    : t("today.cleaning_due", { count: summary.cleaningDue }),
                summary.cleaningDue === 0 ? "ok" : summary.cleaningLate ? "late" : "todo",
                "cleaning",
              )}
          {summary.pointsTotal === null
            ? row("🌡️", t("tab.temperatures"), t("today.unavailable"), "muted", "temperatures")
            : summary.pointsTotal === 0
              ? row("🌡️", t("tab.temperatures"), t("today.no_points"), "muted", "temperatures")
              : row(
                  "🌡️",
                  t("tab.temperatures"),
                  t("today.points", { done: summary.pointsDone, total: summary.pointsTotal }),
                  summary.pointsDone >= summary.pointsTotal ? "ok" : "todo",
                  "temperatures",
                )}
          {summary.inventoryOpen ? row("📦", t("tab.inventory"), t("today.inventory_open", { label: summary.inventoryOpen }), "todo", "inventory") : null}

          <Text style={appStyles.label}>{t("today.recent_labels")}</Text>
          {labels.length ? (
            <View style={appStyles.tabsRow}>
              {labels.map((label) => (
                <Pressable
                  key={label.id}
                  style={({ pressed }) => [appStyles.tabButton, pressed ? appStyles.tabButtonPressed : undefined]}
                  onPress={() => props.onOpenLabel(label.id)}
                >
                  <Text style={appStyles.tabText} numberOfLines={1}>
                    🏷️ {label.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text style={appStyles.muted}>{t("today.no_recent_labels")}</Text>
          )}
        </>
      )}
    </View>
  );
}
