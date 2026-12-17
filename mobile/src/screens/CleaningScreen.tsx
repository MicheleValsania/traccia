import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { ReportProblem } from "../components/ReportProblem";
import { fetchHaccpSchedules, fetchHaccpSectors, updateHaccpScheduleStatus } from "../api";
import { useI18n } from "../i18n";
import { appStyles } from "../styles";
import { HaccpSchedule } from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
};

// A cleaning is due when it is planned for today (any time of the day) or earlier and not done yet.
// The previous rule compared with the start of today, so today's cleanings never showed up.
const WINDOW_DAYS = 7;

function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Tasks of the last WINDOW_DAYS days up to today: enough for late cleanings and the register. */
function cleaningWindow(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today);
  from.setDate(today.getDate() - WINDOW_DAYS);
  return { from: localDay(from), to: localDay(today) };
}

function isDue(row: HaccpSchedule): boolean {
  if (row.status !== "planned" || !row.starts_at) return false;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const startsAt = new Date(row.starts_at);
  return !Number.isNaN(startsAt.getTime()) && startsAt <= endOfToday;
}

type SiteProduct = { product?: string; dilution?: string; contact_time?: string };

// The cleaning sheet CookOps sends with each task: steps, products, who does it and who checks it.
function sheetOf(row: HaccpSchedule) {
  const meta = row.metadata || {};
  const steps = Array.isArray(meta.cleaning_steps) ? meta.cleaning_steps.map(String).filter(Boolean) : [];
  const products = Array.isArray(meta.cleaning_products) ? meta.cleaning_products.map(String).filter(Boolean) : [];
  const siteProducts = (meta.cleaning_site_products && typeof meta.cleaning_site_products === "object"
    ? meta.cleaning_site_products
    : {}) as Record<string, SiteProduct>;
  return {
    procedure: String(meta.cleaning_procedure || ""),
    steps,
    products,
    siteProducts,
    executedBy: String(meta.cleaning_executed_by || ""),
    checkedBy: String(meta.cleaning_checked_by || ""),
  };
}

function officeValidator(row: HaccpSchedule): string {
  const stamp = (row.metadata || {}).office_validation as { validated_by?: unknown } | undefined;
  return String(stamp?.validated_by || "");
}

function formatDateTime(value: string | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleString();
}

export function CleaningScreen(props: Props) {
  const { t } = useI18n();
  const [loading, setLoading] = React.useState(false);
  const [schedules, setSchedules] = React.useState<HaccpSchedule[]>([]);
  // Tasks whose cleaning sheet is unfolded.
  const [openSheets, setOpenSheets] = React.useState<Record<string, boolean>>({});
  const [reportingId, setReportingId] = React.useState<string | null>(null);
  const [selectedSector, setSelectedSector] = React.useState<string>("all");
  const [selectedIds, setSelectedIds] = React.useState<Record<string, boolean>>({});
  const [saving, setSaving] = React.useState(false);
  const [infoMessage, setInfoMessage] = React.useState("");
  const [sectorOptions, setSectorOptions] = React.useState<Array<{ id: string; name: string }>>([]);

  React.useEffect(() => {
    if (!props.token) return;
    void loadData();
  }, [props.token, props.siteCode]);

  async function loadData() {
    setLoading(true);
    try {
      const [sectorResult, scheduleResult] = await Promise.allSettled([
        fetchHaccpSectors(props.token, props.siteCode),
        // Only the last days: late tasks and the register, not the whole history of the site.
        fetchHaccpSchedules(props.token, props.siteCode, "cleaning", cleaningWindow()),
      ]);

      if (sectorResult.status === "fulfilled") {
        setSectorOptions(sectorResult.value.map((row) => ({ id: row.id, name: row.name })));
      }

      if (scheduleResult.status === "fulfilled") {
        setSchedules(scheduleResult.value);
        // Nothing is ticked in advance: each person ticks what they actually cleaned.
        setSelectedIds({});
        setInfoMessage(t("cleaning.loaded", { count: scheduleResult.value.length }));
      } else {
        setSchedules([]);
        setSelectedIds({});
        props.setError(scheduleResult.reason instanceof Error ? scheduleResult.reason.message : t("cleaning.schedule_error"));
        setInfoMessage(t("cleaning.unavailable"));
      }

      if (sectorResult.status === "rejected") {
        props.setError(sectorResult.reason instanceof Error ? sectorResult.reason.message : t("cleaning.sectors_error"));
      }
    } finally {
      setLoading(false);
    }
  }

  const dueRows = React.useMemo(() => {
    return schedules.filter(isDue);
  }, [schedules]);

  const filteredRows = React.useMemo(() => {
    if (selectedSector === "all") return dueRows;
    return dueRows.filter((row) => row.sector === selectedSector);
  }, [dueRows, selectedSector]);

  const groupedRows = React.useMemo(() => {
    const groups = new Map<string, HaccpSchedule[]>();
    for (const row of filteredRows) {
      const key = row.sector || row.sector_label || row.area || "site";
      const label = row.sector_label || row.area || t("cleaning.site_label");
      const bucket = groups.get(key) || [];
      bucket.push({ ...row, sector_label: label });
      groups.set(key, bucket);
    }
    return Array.from(groups.values());
  }, [filteredRows]);

  const completedRows = React.useMemo(() => {
    const rows = schedules
      .filter((row) => row.status === "done" && row.completed_at)
      .filter((row) => (selectedSector === "all" ? true : row.sector === selectedSector))
      .sort((a, b) => {
        const left = a.completed_at ? new Date(a.completed_at).getTime() : 0;
        const right = b.completed_at ? new Date(b.completed_at).getTime() : 0;
        return right - left;
      });
    return rows.slice(0, 20);
  }, [schedules, selectedSector]);

  function toggleSelected(id: string) {
    setSelectedIds((current) => ({ ...current, [id]: !current[id] }));
  }

  const selectedCount = filteredRows.filter((row) => selectedIds[row.id]).length;

  // ids: the tasks to validate, already chosen by the person (ticked rows, or a whole sector on purpose).
  async function markSchedulesDone(ids: string[], message: string) {
    const uniqueIds = Array.from(new Set(ids));
    if (!uniqueIds.length) {
      setInfoMessage(t("cleaning.select_none"));
      return;
    }
    setSaving(true);
    try {
      await Promise.all(uniqueIds.map((id) => updateHaccpScheduleStatus(props.token, id, "done")));
      setInfoMessage(message);
      await loadData();
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("cleaning.validation_error"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={appStyles.container}>
      <View style={appStyles.card}>
        <Text style={appStyles.sectionTitle}>{t("cleaning.title")}</Text>
        <Text style={appStyles.muted}>{t("cleaning.subtitle")}</Text>
        <View style={appStyles.tabsRow}>
          <Pressable
            style={({ pressed }) => [appStyles.tabButton, selectedSector === "all" ? appStyles.tabButtonActive : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
            onPress={() => setSelectedSector("all")}
          >
            <Text style={[appStyles.tabText, selectedSector === "all" ? appStyles.tabTextActive : undefined]}>{t("cleaning.site")}</Text>
          </Pressable>
          {sectorOptions.map((sector) => (
            <Pressable
              key={sector.id}
              style={({ pressed }) => [appStyles.tabButton, selectedSector === sector.id ? appStyles.tabButtonActive : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
              onPress={() => setSelectedSector(sector.id)}
            >
              <Text style={[appStyles.tabText, selectedSector === sector.id ? appStyles.tabTextActive : undefined]}>{sector.name}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined, saving || !selectedCount ? { opacity: 0.5 } : undefined]}
          disabled={saving || !selectedCount}
          onPress={() => void markSchedulesDone(filteredRows.filter((row) => selectedIds[row.id]).map((row) => row.id), t("cleaning.validated"))}
        >
          <Text style={appStyles.buttonText}>{saving ? t("cleaning.validating") : t("cleaning.validate_selected", { count: selectedCount })}</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
          onPress={() => void loadData()}
        >
          <Text style={appStyles.buttonSecondaryText}>{loading ? t("cleaning.refreshing") : t("cleaning.refresh")}</Text>
        </Pressable>
        {infoMessage ? <Text style={appStyles.muted}>{infoMessage}</Text> : null}
      </View>

      {groupedRows.length === 0 ? (
        <View style={appStyles.card}>
          <Text style={appStyles.listEmpty}>{t("cleaning.none_due")}</Text>
        </View>
      ) : null}

      {groupedRows.map((rows) => {
        const groupLabel = rows[0]?.sector_label || rows[0]?.area || t("cleaning.site_label");
        const groupIds = rows.map((row) => row.id);
        return (
          <View key={groupIds.join("-")} style={appStyles.card}>
            <Text style={appStyles.sectionTitle}>{groupLabel}</Text>
            <Pressable
              style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined, saving ? { opacity: 0.6 } : undefined]}
              disabled={saving}
              onPress={() => void markSchedulesDone(groupIds, t("cleaning.validated_group", { value: groupLabel }))}
            >
              <Text style={appStyles.buttonSecondaryText}>{t("cleaning.validate_sector", { count: groupIds.length })}</Text>
            </Pressable>
            {rows.map((row) => {
              const selected = !!selectedIds[row.id];
              const sheet = sheetOf(row);
              const hasSheet = sheet.steps.length > 0 || sheet.products.length > 0 || Boolean(sheet.executedBy || sheet.checkedBy);
              const isOpen = !!openSheets[row.id];
              return (
                <View key={row.id}>
                  <Pressable style={appStyles.listItem} onPress={() => toggleSelected(row.id)}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={appStyles.listTitle}>{row.title}</Text>
                      <Text style={appStyles.listMeta}>{row.area || row.cold_point_label || row.sector_label || t("cleaning.site_label")}</Text>
                      <Text style={appStyles.listMeta}>{t("cleaning.planned", { value: formatDateTime(row.starts_at) })}</Text>
                    </View>
                    <View style={[appStyles.statusPill, selected ? appStyles.statusResolved : appStyles.statusPending]}>
                      <Text style={selected ? appStyles.statusResolvedText : appStyles.statusPendingText}>{selected ? t("cleaning.selected") : t("cleaning.excluded")}</Text>
                    </View>
                  </Pressable>
                  {hasSheet ? (
                    <Pressable
                      style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
                      onPress={() => setOpenSheets((current) => ({ ...current, [row.id]: !current[row.id] }))}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: isOpen }}
                    >
                      <Text style={appStyles.buttonSecondaryText}>{isOpen ? t("cleaning.sheet_hide") : t("cleaning.sheet_show")}</Text>
                    </Pressable>
                  ) : null}
                  {reportingId === row.id ? (
                    <ReportProblem
                      token={props.token}
                      siteCode={props.siteCode}
                      title={row.title}
                      scheduleId={row.id}
                      onCancel={() => setReportingId(null)}
                      onDone={(message) => {
                        setReportingId(null);
                        setInfoMessage(message);
                      }}
                    />
                  ) : (
                    <Pressable accessibilityRole="button" style={{ paddingVertical: 6 }} onPress={() => setReportingId(row.id)}>
                      <Text style={appStyles.linkText}>{t("problem.open")}</Text>
                    </Pressable>
                  )}
                  {hasSheet && isOpen ? (
                    <View style={{ gap: 6, paddingVertical: 8 }}>
                      {sheet.procedure ? <Text style={appStyles.listTitle}>{sheet.procedure}</Text> : null}
                      {sheet.steps.map((step, index) => (
                        <Text key={`${row.id}-step-${index}`} style={appStyles.listMeta}>{`${index + 1}. ${step}`}</Text>
                      ))}
                      {sheet.products.length ? (
                        <View style={{ gap: 2 }}>
                          <Text style={appStyles.listTitle}>{t("cleaning.sheet_products")}</Text>
                          {sheet.products.map((type) => {
                            const used = sheet.siteProducts[type] || {};
                            const details = [used.dilution, used.contact_time].filter(Boolean).join(", ");
                            const label = t(`cleaning.product.${type}`);
                            return (
                              <Text key={`${row.id}-product-${type}`} style={appStyles.listMeta}>
                                {`• ${label === `cleaning.product.${type}` ? type : label}${used.product ? ` : ${used.product}` : ""}${details ? ` (${details})` : ""}`}
                              </Text>
                            );
                          })}
                        </View>
                      ) : null}
                      {sheet.executedBy || sheet.checkedBy ? (
                        <Text style={appStyles.listMeta}>
                          {t("cleaning.sheet_roles", { executed: sheet.executedBy || "-", checked: sheet.checkedBy || "-" })}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        );
      })}

      <View style={appStyles.card}>
        <Text style={appStyles.sectionTitle}>{t("cleaning.register")}</Text>
        <Text style={appStyles.muted}>{t("cleaning.register_subtitle")}</Text>
        {completedRows.length === 0 ? (
          <Text style={appStyles.listEmpty}>{t("cleaning.register_empty")}</Text>
        ) : (
          completedRows.map((row) => (
            <View key={`done-${row.id}`} style={appStyles.listItem}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={appStyles.listTitle}>{row.title}</Text>
                <Text style={appStyles.listMeta}>{row.area || row.cold_point_label || row.sector_label || t("cleaning.site_label")}</Text>
                <Text style={appStyles.listMeta}>
                  {row.completed_by_name
                    ? t("cleaning.validated_by", { name: row.completed_by_name, value: formatDateTime(row.completed_at) })
                    : officeValidator(row)
                      ? t("cleaning.validated_office", { name: officeValidator(row), value: formatDateTime(row.completed_at) })
                      : t("cleaning.validated_at", { value: formatDateTime(row.completed_at) })}
                </Text>
              </View>
              <View style={[appStyles.statusPill, appStyles.statusResolved]}>
                <Text style={appStyles.statusResolvedText}>{t("cleaning.done")}</Text>
              </View>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}
