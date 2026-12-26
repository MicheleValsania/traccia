import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { fetchHaccpColdPoints, fetchHaccpSchedules, fetchInventorySessions, fetchTemperatureReadings } from "../api";
import { cleaningWindow, isDue, isLate, localDay } from "../cleaning";
import { Icon, IconName } from "../components/Icon";
import { ScreenHeader } from "../components/ScreenHeader";
import { formatLongDay } from "../format";
import { useI18n } from "../i18n";
import { recentLabels, RecentLabel } from "../recentLabels";
import { appStyles, COLORS } from "../styles";
import { isOutOfLimits } from "../temperature";
import { TabKey, TemperatureReading } from "../types";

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
  /** Points whose latest reading of the day is outside their limits. */
  pointsOut: number;
  inventoryOpen: string | null;
};

type Tone = "ok" | "todo" | "late" | "muted";

/** The whole tile takes the colour of its state: readable from the other side of the kitchen. */
const TONES: Record<Tone, { ground: string; ink: string }> = {
  ok: { ground: COLORS.ok, ink: COLORS.text },
  todo: { ground: COLORS.todo, ink: COLORS.text },
  late: { ground: COLORS.late, ink: "#ffffff" },
  muted: { ground: COLORS.surface, ink: COLORS.text },
};

/**
 * What the kitchen has to do today, at a glance: cleanings due (and late), cold points not yet read today,
 * an inventory in progress, and the label templates last used on this phone. Each line opens its screen.
 * Read only: every figure comes from the screens' own data (same requests, same rules).
 */
export function TodayScreen(props: Props) {
  const { t, language } = useI18n();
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
    // Latest reading of the day of each point (the server gives the newest first).
    const readToday = new Map<string, TemperatureReading>();
    for (const row of readings.status === "fulfilled" ? readings.value : []) {
      if (!row.cold_point_id || readToday.has(row.cold_point_id)) continue;
      if (row.observed_at && localDay(new Date(row.observed_at)) === today) readToday.set(row.cold_point_id, row);
    }
    const open = sessions.status === "fulfilled" ? sessions.value.find((row) => row.status === "draft" || row.status === "in_progress") : undefined;
    setSummary({
      cleaningDue: due ? due.length : null,
      cleaningLate: due ? due.filter(isLate).length : 0,
      pointsTotal: activePoints ? activePoints.length : null,
      pointsDone: activePoints ? activePoints.filter((point) => readToday.has(point.id)).length : 0,
      pointsOut: (activePoints ?? []).filter((point) => {
        const reading = readToday.get(point.id);
        return reading ? isOutOfLimits(point, Number(reading.temperature_celsius)) : false;
      }).length,
      inventoryOpen: open ? open.label || t("inventory.title") : null,
    });
    setLabels(recent.status === "fulfilled" ? recent.value : []);
    setLoading(false);
  }, [props.token, props.siteCode, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const tile = (tab: TabKey, icon: IconName, tone: Tone, figure: string, detail: string, progress?: number) => {
    const { ground, ink } = TONES[tone];
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[t(`tab.${tab}`), figure, detail].filter(Boolean).join(", ")}
        style={({ pressed }) => [styles.tile, { backgroundColor: ground }, pressed ? appStyles.tabButtonPressed : undefined]}
        onPress={() => props.onNavigate(tab)}
      >
        <View style={styles.tileHead}>
          <Icon name={icon} size={22} color={ink} />
          <Text style={[styles.tileTitle, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {t(`tab.${tab}`)}
          </Text>
        </View>
        <View style={styles.tileFigure}>
          {tone === "ok" ? <Icon name="check" size={52} color={ink} weight={3} /> : <Text style={[styles.figure, { color: ink }]}>{figure || "–"}</Text>}
        </View>
        {progress === undefined ? null : (
          <View style={styles.track}>
            <View style={[styles.trackDone, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        )}
        <Text style={[styles.tileDetail, { color: ink }]}>{detail}</Text>
      </Pressable>
    );
  };

  const row = (tab: TabKey, icon: IconName, title: string, detail: string) => (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [appStyles.listItem, pressed ? appStyles.tabButtonPressed : undefined]}
      onPress={() => props.onNavigate(tab)}
    >
      <Icon name={icon} size={28} />
      <View style={{ flex: 1 }}>
        <Text style={appStyles.listTitle}>{title}</Text>
        {detail ? <Text style={appStyles.listMeta}>{detail}</Text> : null}
      </View>
      <Icon name="chevron" size={20} color={COLORS.textMuted} />
    </Pressable>
  );

  const due = summary?.cleaningDue ?? null;
  const late = summary?.cleaningLate ?? 0;
  const total = summary?.pointsTotal ?? null;
  const done = summary?.pointsDone ?? 0;
  const out = summary?.pointsOut ?? 0;

  return (
    <>
      <ScreenHeader title={t("today.title")} subtitle={formatLongDay(new Date(), language)} onRefresh={() => void load()} refreshing={loading}>
        <View style={styles.tiles}>
          {!summary ? (
            <View style={[styles.tile, styles.loading]}>
              <ActivityIndicator color={COLORS.primary} />
            </View>
          ) : (
            <>
              {due === null
                ? tile("cleaning", "cleaning", "muted", "", t("today.unavailable"))
                : due === 0
                  ? tile("cleaning", "cleaning", "ok", "", t("today.cleaning_done"))
                  : tile("cleaning", "cleaning", late ? "late" : "todo", String(due), late ? t("today.cleaning_late", { late }) : t("today.cleaning_due"))}
              {total === null
                ? tile("temperatures", "temperature", "muted", "", t("today.unavailable"))
                : total === 0
                  ? tile("temperatures", "temperature", "muted", "", t("today.no_points"))
                  : tile("temperatures", "temperature", out ? "late" : done >= total ? "ok" : "todo", `${done}/${total}`, out ? t("today.points_out", { count: out }) : t("today.points"), done / total)}
            </>
          )}
        </View>
      </ScreenHeader>

      {summary?.inventoryOpen ? row("inventory", "inventory", summary.inventoryOpen, t("today.inventory_open")) : null}
      {row("camera", "delivery", t("reception.title"), "")}

      <View style={appStyles.section}>
        <Text style={appStyles.sectionTitle}>{t("today.recent_labels")}</Text>
        {labels.length ? (
          <View style={appStyles.tabsRow}>
            {labels.map((label) => (
              <Pressable
                key={label.id}
                accessibilityRole="button"
                style={({ pressed }) => [appStyles.tabButton, styles.recent, pressed ? appStyles.tabButtonPressed : undefined]}
                onPress={() => props.onOpenLabel(label.id)}
              >
                <Icon name="label" size={20} />
                <Text style={[appStyles.tabText, { flexShrink: 1 }]} numberOfLines={1}>
                  {label.name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <Text style={appStyles.muted}>{t("today.no_recent_labels")}</Text>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: "row", gap: 12 },
  tile: { flex: 1, minHeight: 172, borderRadius: 14, padding: 14, gap: 8 },
  loading: { alignItems: "center", justifyContent: "center", backgroundColor: COLORS.surface },
  tileHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  tileTitle: { flex: 1, fontSize: 16, fontWeight: "700" },
  tileFigure: { flex: 1, justifyContent: "center", minHeight: 56 },
  figure: { fontSize: 52, lineHeight: 58, fontWeight: "800", letterSpacing: -1.5, fontVariant: ["tabular-nums"] },
  tileDetail: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  track: { height: 8, borderRadius: 4, backgroundColor: "rgba(15, 38, 68, 0.2)", overflow: "hidden" },
  trackDone: { height: 8, backgroundColor: COLORS.primary },
  recent: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" },
});
