import React from "react";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AlertResolutionReason, fetchAlerts, reportCsvUrl, reportPdfUrl, reportTemperatureCsvUrl, updateAlertStatus } from "../api";
import { Icon } from "../components/Icon";
import { readableError } from "../format";
import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";
import { AlertItem } from "../types";

type Props = {
  siteCode: string;
  token: string;
  /** Shown between the alerts and the registers. */
  children?: React.ReactNode;
};

function formatDateFr(dateIso: string | null): string {
  if (!dateIso) return "-";
  const [year, month, day] = dateIso.split("-");
  if (!year || !month || !day) return dateIso;
  return `${day}-${month}-${year}`;
}

function groupAlertBucket(alert: AlertItem): "today" | "d1" | "d2" | "d3" | "other" {
  const days = alert.days_to_expiry;
  if (days === null) return "other";
  if (days <= 0) return "today";
  if (days === 1) return "d1";
  if (days === 2) return "d2";
  if (days === 3) return "d3";
  return "other";
}

function AlertRow({
  alert,
  canAct,
  onMark,
}: {
  alert: AlertItem;
  canAct: boolean;
  onMark: (alertId: string, reason: AlertResolutionReason) => void;
}) {
  const { t } = useI18n();
  const days = alert.days_to_expiry;
  const expired = days !== null && days <= 0;
  const actions: Array<{ reason: AlertResolutionReason; label: string }> = [
    { reason: "CONSUMED", label: t("reports.resolve.consumed") },
    { reason: "TRANSFORMED", label: t("reports.resolve.transformed") },
    { reason: "DISCARDED", label: t("reports.resolve.discarded") },
  ];
  const typeDays = { EXPIRY_D3: 3, EXPIRY_D2: 2, EXPIRY_D1: 1, EXPIRED: 0 }[alert.alert_type];
  const shown = days ?? typeDays;
  return (
    <View style={[appStyles.card, { gap: 8 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Text style={[appStyles.listTitle, { flexGrow: 1 }]}>{alert.lot_code}</Text>
        <View style={[appStyles.statusPill, expired ? appStyles.statusLate : appStyles.statusPending]}>
          <Text style={expired ? appStyles.statusLateText : appStyles.statusPendingText}>
            {shown < 0 ? t("reports.expired", { days: Math.abs(shown) }) : shown === 0 ? t("reports.expires_today") : t("reports.expires_in", { days: shown })}
          </Text>
        </View>
      </View>
      <View>
        <Text style={appStyles.listMeta}>{t("reports.dlc", { value: formatDateFr(alert.dlc_date) })}</Text>
        <Text style={appStyles.listMeta}>{t("reports.supplier", { value: alert.supplier_name || "-" })}</Text>
        <Text style={appStyles.listMeta}>{t("reports.supplier_lot", { value: alert.supplier_lot_code || "-" })}</Text>
      </View>
      <Text style={appStyles.label}>{t("reports.close_as")}</Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {actions.map((action) => (
          <Pressable
            key={action.reason}
            accessibilityRole="button"
            style={({ pressed }) => [appStyles.buttonSecondary, { flex: 1 }, pressed ? appStyles.buttonSecondaryPressed : undefined]}
            onPress={() => onMark(alert.id, action.reason)}
            disabled={!canAct}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[appStyles.buttonSecondaryText, { fontSize: 15 }, action.reason === "DISCARDED" ? appStyles.buttonDangerText : undefined]}
            >
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ReportsScreen(props: Props) {
  const { t } = useI18n();
  const [alerts, setAlerts] = React.useState<AlertItem[]>([]);
  const [loadingAlerts, setLoadingAlerts] = React.useState(true);
  const [downloadingReport, setDownloadingReport] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const csv = reportCsvUrl(props.siteCode);
  const pdf = reportPdfUrl(props.siteCode);
  const tempCsv = reportTemperatureCsvUrl(props.siteCode);

  async function openAuthenticatedReport(url: string, filename: string, mimeType: string) {
    if (!props.token || !FileSystem.cacheDirectory) return;
    setDownloadingReport(filename);
    setError("");
    try {
      const result = await FileSystem.downloadAsync(url, `${FileSystem.cacheDirectory}${filename}`, {
        headers: {
          Accept: mimeType,
          Authorization: `Bearer ${props.token}`,
        },
      });
      if (result.status < 200 || result.status >= 300) {
        throw new Error(`HTTP ${result.status}`);
      }
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error(t("reports.sharing_unavailable"));
      }
      await Sharing.shareAsync(result.uri, {
        dialogTitle: t("reports.share_title"),
        mimeType,
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : "";
      setError(t("reports.export_error", { detail: detail ? ` (${detail})` : "" }));
    } finally {
      setDownloadingReport(null);
    }
  }

  async function refreshAlerts() {
    if (!props.token) return;
    setLoadingAlerts(true);
    setError("");
    try {
      const next = await fetchAlerts(props.token, props.siteCode);
      setAlerts(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("reports.alert_error"));
    } finally {
      setLoadingAlerts(false);
    }
  }

  async function markAlert(alertId: string, reason: AlertResolutionReason) {
    try {
      await updateAlertStatus(props.token, alertId, "RESOLVED", reason);
      await refreshAlerts();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("reports.update_error"));
    }
  }

  React.useEffect(() => {
    void refreshAlerts();
  }, [props.token, props.siteCode]);

  const grouped = alerts.reduce(
    (acc, alert) => {
      const key = groupAlertBucket(alert);
      acc[key].push(alert);
      return acc;
    },
    { today: [] as AlertItem[], d1: [] as AlertItem[], d2: [] as AlertItem[], d3: [] as AlertItem[], other: [] as AlertItem[] },
  );

  const buckets = [
    { key: "today", rows: grouped.today, label: t("reports.today_short"), ground: COLORS.late, ink: "#ffffff" },
    { key: "d1", rows: grouped.d1, label: t("reports.day_short", { n: 1 }), ground: COLORS.todo, ink: COLORS.text },
    { key: "d2", rows: grouped.d2, label: t("reports.day_short", { n: 2 }), ground: COLORS.todoSoft, ink: COLORS.text },
    { key: "d3", rows: grouped.d3, label: t("reports.day_short", { n: 3 }), ground: COLORS.todoSoft, ink: COLORS.text },
  ];
  const reports = [
    { url: csv, file: "lots_report.csv", type: "text/csv", label: t("reports.open_csv") },
    { url: pdf, file: "lots_report.pdf", type: "application/pdf", label: t("reports.open_pdf") },
    { url: tempCsv, file: "temperature_register.csv", type: "text/csv", label: t("reports.open_temp_csv") },
  ];

  return (
    <>
      <View style={appStyles.section}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={[appStyles.sectionTitle, { flex: 1 }]}>{t("reports.dashboard")}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={loadingAlerts ? t("reports.loading") : t("reports.refresh_alerts")}
            style={({ pressed }) => [appStyles.topBarButton, pressed || loadingAlerts ? appStyles.tabButtonPressed : undefined]}
            onPress={refreshAlerts}
            disabled={!props.token || loadingAlerts}
          >
            <Icon name="refresh" />
          </Pressable>
        </View>
        {error ? (
          <View style={appStyles.boxLate}>
            <Text style={appStyles.error}>{readableError(error, t)}</Text>
          </View>
        ) : null}
        {alerts.length ? (
          <View style={{ flexDirection: "row", gap: 8 }}>
            {buckets.map((bucket) => {
              const some = bucket.rows.length > 0;
              return (
                <View key={bucket.key} style={[styles.bucket, bucket.key === "today" ? { flex: 1.4 } : undefined, some ? { backgroundColor: bucket.ground } : undefined]}>
                  <Text style={[appStyles.figure, { color: some ? bucket.ink : COLORS.textMuted }]}>{bucket.rows.length}</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[appStyles.infoText, { color: some ? bucket.ink : COLORS.textMuted }]}>
                    {bucket.label}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : !error && !loadingAlerts ? (
          // Only once the server has answered: a failed load is not "no alert".
          <View style={appStyles.boxOk}>
            <Text style={appStyles.success}>{t("reports.no_alerts")}</Text>
          </View>
        ) : null}
        {[...buckets.flatMap((bucket) => bucket.rows), ...grouped.other].map((alert) => (
          <AlertRow key={alert.id} alert={alert} canAct={!!props.token} onMark={markAlert} />
        ))}
      </View>

      {props.children}

      <View style={appStyles.section}>
        <Text style={appStyles.sectionTitle}>{t("reports.report")}</Text>
        {reports.map((report) => (
          <Pressable
            key={report.file}
            accessibilityRole="button"
            style={({ pressed }) => [appStyles.listItem, pressed ? appStyles.tabButtonPressed : undefined]}
            onPress={() => void openAuthenticatedReport(report.url, report.file, report.type)}
            disabled={!props.token || !!downloadingReport}
          >
            <Icon name="file" />
            <Text style={[appStyles.listTitle, { flex: 1 }]}>{downloadingReport === report.file ? t("reports.preparing") : report.label}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bucket: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 6, alignItems: "center", backgroundColor: COLORS.surface },
});
