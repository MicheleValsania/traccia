import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { Icon } from "../components/Icon";
import { ReportProblem } from "../components/ReportProblem";
import { ScreenHeader } from "../components/ScreenHeader";
import { fetchHaccpSchedules, fetchHaccpSectors, updateHaccpScheduleStatus } from "../api";
import { cleaningWindow, isDue, isLate } from "../cleaning";
import { formatMoment } from "../format";
import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";
import { HaccpSchedule, ScreenAction } from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setAction: (action: ScreenAction | null) => void;
};

// A cleaning is due when it is planned for today (any time of the day) or earlier and not done yet.
// The previous rule compared with the start of today, so today's cleanings never showed up.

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

export function CleaningScreen(props: Props) {
  const { t, language } = useI18n();
  const [loading, setLoading] = React.useState(true);
  const [schedules, setSchedules] = React.useState<HaccpSchedule[]>([]);
  // Tasks whose cleaning sheet is unfolded.
  const [openSheets, setOpenSheets] = React.useState<Record<string, boolean>>({});
  const [reportingId, setReportingId] = React.useState<string | null>(null);
  const [selectedSector, setSelectedSector] = React.useState<string>("all");
  const [selectedIds, setSelectedIds] = React.useState<Record<string, boolean>>({});
  const [saving, setSaving] = React.useState(false);
  const [unavailable, setUnavailable] = React.useState(false);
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
        setUnavailable(false);
      } else {
        setSchedules([]);
        setSelectedIds({});
        props.setError(scheduleResult.reason instanceof Error ? scheduleResult.reason.message : t("cleaning.schedule_error"));
        setUnavailable(true);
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

  function setTicked(ids: string[], ticked: boolean) {
    setSelectedIds((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, ticked])) }));
  }

  // ids: the tasks to validate, always the rows ticked by the person.
  async function markSchedulesDone(ids: string[], message: string) {
    const uniqueIds = Array.from(new Set(ids));
    if (!uniqueIds.length) {
      props.setNotice(t("cleaning.select_none"));
      return;
    }
    setSaving(true);
    try {
      await Promise.all(uniqueIds.map((id) => updateHaccpScheduleStatus(props.token, id, "done")));
      props.setNotice(message);
      await loadData();
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("cleaning.validation_error"));
    } finally {
      setSaving(false);
    }
  }

  // The validation stays in reach above the navigation as soon as something is ticked.
  const { setAction } = props;
  React.useEffect(() => {
    const ids = filteredRows.filter((row) => selectedIds[row.id]).map((row) => row.id);
    setAction(
      ids.length
        ? {
            label: saving ? t("cleaning.validating") : t("cleaning.validate_selected", { count: ids.length }),
            disabled: saving,
            onPress: () => void markSchedulesDone(ids, t("cleaning.validated")),
          }
        : null,
    );
    return () => setAction(null);
  }, [filteredRows, selectedIds, saving, t, setAction]);

  const placeOf = (row: HaccpSchedule) => row.area || row.cold_point_label || row.sector_label || t("cleaning.site_label");

  return (
    <>
      <ScreenHeader title={t("cleaning.title")} subtitle={t("cleaning.subtitle")} onRefresh={() => void loadData()} refreshing={loading} />
      <View style={appStyles.tabsRow}>
        {[{ id: "all", name: t("cleaning.site") }, ...sectorOptions].map((sector) => (
          <Pressable
            key={sector.id}
            accessibilityRole="button"
            accessibilityState={{ selected: selectedSector === sector.id }}
            style={({ pressed }) => [appStyles.tabButton, selectedSector === sector.id ? appStyles.tabButtonActive : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
            onPress={() => setSelectedSector(sector.id)}
          >
            <Text style={[appStyles.tabText, selectedSector === sector.id ? appStyles.tabTextActive : undefined]}>{sector.name}</Text>
          </Pressable>
        ))}
      </View>

      {/* Never "nothing to do" before the plan is really there. */}
      {unavailable ? (
        <View style={appStyles.boxTodo}>
          <Text style={appStyles.warn}>{t("cleaning.unavailable")}</Text>
        </View>
      ) : loading && !schedules.length ? (
        <ActivityIndicator color={COLORS.primary} />
      ) : groupedRows.length === 0 ? (
        <View style={appStyles.boxOk}>
          <Text style={appStyles.success}>{t("cleaning.none_due")}</Text>
        </View>
      ) : null}

      {groupedRows.map((rows) => {
        const groupLabel = rows[0]?.sector_label || rows[0]?.area || t("cleaning.site_label");
        const groupIds = rows.map((row) => row.id);
        const allTicked = groupIds.every((id) => selectedIds[id]);
        return (
          <View key={groupIds.join("-")} style={appStyles.section}>
            <Text style={appStyles.sectionTitle}>{groupLabel}</Text>
            {rows.map((row) => {
              const selected = !!selectedIds[row.id];
              const sheet = sheetOf(row);
              const hasSheet = sheet.steps.length > 0 || sheet.products.length > 0 || Boolean(sheet.executedBy || sheet.checkedBy);
              const isOpen = !!openSheets[row.id];
              return (
                <View key={row.id} style={[appStyles.card, { padding: 0, gap: 0, borderWidth: 2, borderColor: selected ? COLORS.primary : COLORS.surface }]}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={row.title}
                    style={[appStyles.listItem, { borderWidth: 0, backgroundColor: "transparent" }]}
                    onPress={() => toggleSelected(row.id)}
                  >
                    <View style={[appStyles.checkbox, selected ? appStyles.checkboxChecked : undefined]}>
                      {selected ? <Icon name="check" size={24} color={COLORS.onPrimary} weight={3} /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={appStyles.listTitle}>{row.title}</Text>
                      {placeOf(row) === groupLabel ? null : <Text style={appStyles.listMeta}>{placeOf(row)}</Text>}
                      <Text style={appStyles.listMeta}>{t("cleaning.planned", { value: formatMoment(row.starts_at, language) })}</Text>
                    </View>
                    {isLate(row) ? (
                      <View style={[appStyles.statusPill, appStyles.statusLate]}>
                        <Text style={appStyles.statusLateText}>{t("cleaning.late")}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: COLORS.borderSoft }}>
                    {hasSheet ? (
                      <Pressable
                        style={({ pressed }) => [appStyles.linkButton, pressed ? appStyles.tabButtonPressed : undefined]}
                        onPress={() => setOpenSheets((current) => ({ ...current, [row.id]: !current[row.id] }))}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isOpen }}
                      >
                        <Text style={appStyles.linkText}>{isOpen ? t("cleaning.sheet_hide") : t("cleaning.sheet_show")}</Text>
                      </Pressable>
                    ) : (
                      <View />
                    )}
                    {reportingId === row.id ? null : (
                      <Pressable accessibilityRole="button" style={({ pressed }) => [appStyles.linkButton, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => setReportingId(row.id)}>
                        <Text style={appStyles.linkText}>{t("problem.open")}</Text>
                      </Pressable>
                    )}
                  </View>
                  {reportingId === row.id ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
                    <ReportProblem
                      token={props.token}
                      siteCode={props.siteCode}
                      title={row.title}
                      scheduleId={row.id}
                      onCancel={() => setReportingId(null)}
                      onDone={(message) => {
                        setReportingId(null);
                        props.setNotice(message);
                      }}
                    />
                    </View>
                  ) : null}
                  {hasSheet && isOpen ? (
                    <View style={{ gap: 6, paddingHorizontal: 14, paddingBottom: 14 }}>
                      {sheet.procedure ? <Text style={appStyles.listTitle}>{sheet.procedure}</Text> : null}
                      {sheet.steps.map((step, index) => (
                        <Text key={`${row.id}-step-${index}`} style={appStyles.listEmpty}>{`${index + 1}. ${step}`}</Text>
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
            {/* Ticks only: the signature always takes a second tap, on the button above the navigation. */}
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined, saving ? appStyles.disabled : undefined]}
              disabled={saving}
              onPress={() => setTicked(groupIds, !allTicked)}
            >
              <Text style={appStyles.buttonSecondaryText}>{t(allTicked ? "cleaning.untick_sector" : "cleaning.tick_sector", { count: groupIds.length })}</Text>
            </Pressable>
          </View>
        );
      })}

      <View style={appStyles.section}>
        <Text style={appStyles.sectionTitle}>{t("cleaning.register")}</Text>
        <Text style={appStyles.muted}>{t("cleaning.register_subtitle")}</Text>
        {completedRows.length === 0 ? (
          <Text style={appStyles.listEmpty}>{t("cleaning.register_empty")}</Text>
        ) : (
          completedRows.map((row) => (
            <View key={`done-${row.id}`} style={appStyles.listItem}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={appStyles.listTitle}>{row.title}</Text>
                <Text style={appStyles.listMeta}>{placeOf(row)}</Text>
                <Text style={appStyles.listMeta}>
                  {row.completed_by_name
                    ? t("cleaning.validated_by", { name: row.completed_by_name, value: formatMoment(row.completed_at, language) })
                    : officeValidator(row)
                      ? t("cleaning.validated_office", { name: officeValidator(row), value: formatMoment(row.completed_at, language) })
                      : t("cleaning.validated_at", { value: formatMoment(row.completed_at, language) })}
                </Text>
              </View>
              <View style={[appStyles.statusPill, appStyles.statusResolved]}>
                <Text style={appStyles.statusResolvedText}>{t("cleaning.done")}</Text>
              </View>
            </View>
          ))
        )}
      </View>
    </>
  );
}
