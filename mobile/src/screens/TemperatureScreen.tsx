import * as ImagePicker from "expo-image-picker";
import { CameraView, useCameraPermissions } from "expo-camera";
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import {
  captureTemperaturePreview,
  confirmTemperatureReading,
  fetchHaccpColdPoints,
  fetchHaccpSectors,
  fetchTemperatureReadings,
} from "../api";
import { localDay } from "../cleaning";
import { Icon } from "../components/Icon";
import { ScreenHeader } from "../components/ScreenHeader";
import { formatMoment, formatTemperature } from "../format";
import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";
import { isOutOfLimits } from "../temperature";
import { ColdPoint, ColdSector, TemperatureCaptureResponse, TemperaturePreviewResponse, TemperatureReading } from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  scrollToTop: () => void;
};

/** Enough for today's reading of every point of a sector, and its recent history. */
const READINGS_LIMIT = 100;
const HISTORY_ROWS = 20;

export function TemperatureScreen(props: Props) {
  const { t, language } = useI18n();
  const [loading, setLoading] = React.useState(false);
  const [mode, setMode] = React.useState<"single" | "sequence" | "manual">("single");

  const [sectors, setSectors] = React.useState<ColdSector[]>([]);
  const [points, setPoints] = React.useState<ColdPoint[]>([]);
  const [selectedSectorId, setSelectedSectorId] = React.useState("");
  const [selectedPointId, setSelectedPointId] = React.useState("");

  const [readings, setReadings] = React.useState<TemperatureReading[]>([]);
  const [lastCapture, setLastCapture] = React.useState<TemperatureCaptureResponse | null>(null);
  const [pendingPreview, setPendingPreview] = React.useState<TemperaturePreviewResponse | null>(null);
  const [confirmTempInput, setConfirmTempInput] = React.useState("");
  const [manualOutOfRangeTempInput, setManualOutOfRangeTempInput] = React.useState("");
  const [manualReasonInput, setManualReasonInput] = React.useState("");
  const [manualActionInput, setManualActionInput] = React.useState("");
  const [savingManual, setSavingManual] = React.useState(false);
  const [emptySite, setEmptySite] = React.useState(false);

  const [sequenceCameraOpen, setSequenceCameraOpen] = React.useState(false);
  const [sequenceStepIndex, setSequenceStepIndex] = React.useState(0);
  const [takingShot, setTakingShot] = React.useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRef = React.useRef<CameraView | null>(null);

  const selectedPoint = points.find((p) => p.id === selectedPointId) || null;
  const sequencePoints = points.slice().sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const currentSequencePoint = sequencePoints[sequenceStepIndex] || null;

  const today = localDay(new Date());
  // The server gives the newest first.
  const readingToday = (pointId: string) => readings.find((row) => row.cold_point_id === pointId && localDay(new Date(row.observed_at)) === today);
  const history = (mode === "single" && selectedPointId ? readings.filter((row) => row.cold_point_id === selectedPointId) : readings).slice(0, HISTORY_ROWS);

  function limitsText(point: ColdPoint): string {
    const { min_temp_celsius: min, max_temp_celsius: max } = point;
    if (min !== null && max !== null) return t("temperature.limits", { min: formatTemperature(min, language).replace(" °C", ""), max: formatTemperature(max, language) });
    if (max !== null) return t("temperature.limit_max", { max: formatTemperature(max, language) });
    if (min !== null) return t("temperature.limit_min", { min: formatTemperature(min, language) });
    return "";
  }

  /** A preset outside the limits of the point is not saved as is: the cause and the action are asked first. */
  function choosePreset(value: number) {
    if (selectedPoint && isOutOfLimits(selectedPoint, value)) {
      setManualOutOfRangeTempInput(String(value));
      props.setError(t("temperature.manual_reason_required"));
      return;
    }
    void saveManualReading(String(value), false);
  }

  React.useEffect(() => {
    if (!props.token) return;
    void loadConfiguration();
  }, [props.token, props.siteCode]);

  React.useEffect(() => {
    if (!props.token) return;
    if (!selectedSectorId) return;
    void refreshReadings();
  }, [props.token, selectedSectorId]);

  async function loadConfiguration() {
    if (!props.token) {
      props.setError(t("temperature.login_required"));
      return;
    }
    setLoading(true);
    try {
      const sectorRows = await fetchHaccpSectors(props.token, props.siteCode);
      setSectors(sectorRows);
      const nextSectorId =
        selectedSectorId && sectorRows.some((s) => s.id === selectedSectorId) ? selectedSectorId : (sectorRows[0]?.id ?? "");
      setSelectedSectorId(nextSectorId);

      if (!nextSectorId) {
        setPoints([]);
        setSelectedPointId("");
        setEmptySite(true);
        return;
      }
      await loadPoints(nextSectorId);
      setEmptySite(false);
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.config_error"));
    } finally {
      setLoading(false);
    }
  }

  async function loadPoints(sectorId: string) {
    const pointRows = await fetchHaccpColdPoints(props.token, props.siteCode, sectorId);
    const sorted = pointRows.slice().sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    setPoints(sorted);
    const nextPointId = selectedPointId && sorted.some((p) => p.id === selectedPointId) ? selectedPointId : (sorted[0]?.id ?? "");
    setSelectedPointId(nextPointId);
    setSequenceStepIndex(0);
  }

  async function refreshReadings() {
    if (!selectedSectorId) return;
    try {
      const rows = await fetchTemperatureReadings(props.token, props.siteCode, READINGS_LIMIT, { sectorId: selectedSectorId });
      setReadings(rows);
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.history_error"));
    }
  }

  async function submitCapture(asset: { base64?: string | null; fileName?: string | null; mimeType?: string | null }, point: ColdPoint) {
    if (!asset.base64) {
      props.setError(t("temperature.invalid_image"));
      return;
    }
    const preview = await captureTemperaturePreview({
      token: props.token,
      siteCode: props.siteCode,
      fileName: asset.fileName || `temperature_${Date.now()}.jpg`,
      fileMimeType: asset.mimeType || "image/jpeg",
      fileBase64: asset.base64,
      coldPointId: point.id,
      deviceLabel: point.name,
      deviceType: point.device_type,
    });
    setPendingPreview(preview);
    props.scrollToTop();
    setConfirmTempInput(String(preview.preview.suggested_temperature_celsius));
  }

  async function confirmPreview() {
    if (!pendingPreview) {
      props.setError(t("temperature.no_preview"));
      return;
    }
    const normalized = confirmTempInput.trim().replace(",", ".");
    const parsed = Number(normalized);
    if (!normalized || Number.isNaN(parsed)) {
      props.setError(t("temperature.enter_confirmed"));
      return;
    }
    try {
      const saved = await confirmTemperatureReading({
        token: props.token,
        siteCode: props.siteCode,
        coldPointId: pendingPreview.preview.cold_point_id || undefined,
        deviceLabel: pendingPreview.preview.device_label,
        deviceType: pendingPreview.preview.device_type,
        confirmedTemperatureCelsius: parsed.toFixed(2),
        observedAt: pendingPreview.preview.observed_at,
        ocrProvider: pendingPreview.preview.ocr_provider,
        ocrConfidence: pendingPreview.preview.ocr_confidence ?? undefined,
        ocrSuggestedTemperatureCelsius: pendingPreview.preview.suggested_temperature_celsius,
        ocrWarnings: pendingPreview.preview.warnings,
      });
      setLastCapture(saved);
      setPendingPreview(null);
      setConfirmTempInput("");
      if (mode === "sequence") {
        let baseIndex = sequenceStepIndex;
        const confirmedPointId = pendingPreview.preview.cold_point_id;
        if (confirmedPointId) {
          const idxById = sequencePoints.findIndex((p) => p.id === confirmedPointId);
          if (idxById >= 0) {
            baseIndex = idxById;
          }
        }
        const nextIndex = baseIndex + 1;
        const isLastStep = nextIndex >= sequencePoints.length;
        if (isLastStep) {
          props.setNotice(t("temperature.sequence_done"));
        } else {
          const nextPoint = sequencePoints[nextIndex];
          setSequenceStepIndex(nextIndex);
          props.setNotice(
            nextPoint
              ? t("temperature.next_point", { value: `${nextPoint.sort_order}. ${nextPoint.name}` })
              : t("temperature.next_generic"),
          );
        }
      }
      try {
        await refreshReadings();
      } catch {
        // Non bloccare la sequenza se il refresh storico fallisce.
      }
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.confirm_error"));
    }
  }

  function manualPresetValues(deviceType: ColdPoint["device_type"] | undefined): number[] {
    if (deviceType === "FREEZER") {
      return [-21, -20, -19, -18, -17, -16, -15];
    }
    return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  }

  async function saveManualReading(rawTemperature: string, outOfRange: boolean) {
    if (!selectedPoint) {
      props.setError(t("temperature.select_point"));
      return;
    }
    const normalized = rawTemperature.trim().replace(",", ".");
    const parsed = Number(normalized);
    if (!normalized || Number.isNaN(parsed)) {
      props.setError(t("temperature.enter_valid"));
      return;
    }
    const reason = manualReasonInput.trim();
    const action = manualActionInput.trim();
    if (outOfRange && (!reason || !action)) {
      props.setError(t("temperature.manual_reason_required"));
      return;
    }

    setSavingManual(true);
    try {
      const saved = await confirmTemperatureReading({
        token: props.token,
        siteCode: props.siteCode,
        coldPointId: selectedPoint.id,
        deviceLabel: selectedPoint.name,
        deviceType: selectedPoint.device_type,
        confirmedTemperatureCelsius: parsed.toFixed(2),
        source: outOfRange ? "MANUAL_OUT_OF_RANGE" : "MANUAL_PRESET",
        observedAt: new Date().toISOString(),
        manualDeviationReason: outOfRange ? reason : "",
        correctiveAction: outOfRange ? action : "",
      });
      setLastCapture(saved);
      setManualOutOfRangeTempInput("");
      setManualReasonInput("");
      setManualActionInput("");
      props.setNotice(outOfRange ? t("temperature.manual_out_saved") : t("temperature.manual_saved"));
      await refreshReadings();
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.manual_save_error"));
    } finally {
      setSavingManual(false);
    }
  }

  async function captureSingle() {
    if (!selectedPoint) {
      props.setError(t("temperature.select_point"));
      return;
    }
    setLoading(true);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        props.setError(t("temperature.camera_denied"));
        return;
      }
      const shot = await ImagePicker.launchCameraAsync({ quality: 0.7, base64: true, mediaTypes: ImagePicker.MediaTypeOptions.Images });
      if (shot.canceled || !shot.assets[0]) return;
      await submitCapture(shot.assets[0], selectedPoint);
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.single_error"));
    } finally {
      setLoading(false);
    }
  }

  async function openSequenceCamera() {
    if (!sequencePoints.length) {
      props.setError(t("temperature.no_points_sector"));
      return;
    }
    if (!cameraPermission?.granted) {
      const permissionResult = await requestCameraPermission();
      if (!permissionResult.granted) {
        props.setError(t("temperature.camera_denied"));
        return;
      }
    }
    setSequenceStepIndex(0);
    setSequenceCameraOpen(true);
  }

  async function takeSequenceShot() {
    if (!cameraRef.current || !currentSequencePoint || takingShot) return;
    setTakingShot(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.6, base64: true });
      if (!photo?.base64) {
        props.setError(t("temperature.photo_read_error"));
        return;
      }
      await submitCapture(
        { base64: photo.base64, fileName: `temperature_${Date.now()}.jpg`, mimeType: "image/jpeg" },
        currentSequencePoint,
      );
      props.setNotice(t("temperature.preview_ready"));
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("temperature.sequence_error"));
    } finally {
      setTakingShot(false);
    }
  }

  const primary = (label: string, onPress: () => void, disabled: boolean, grow = false) => (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [appStyles.button, grow ? { flex: 1 } : undefined, pressed ? appStyles.buttonPressed : undefined, disabled ? appStyles.disabled : undefined]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={appStyles.buttonText}>{label}</Text>
    </Pressable>
  );
  const secondary = (label: string, onPress: () => void, disabled = false, grow = false) => (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [appStyles.buttonSecondary, grow ? { flex: 1 } : undefined, pressed ? appStyles.buttonSecondaryPressed : undefined, disabled ? appStyles.disabled : undefined]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={appStyles.buttonSecondaryText}>{label}</Text>
    </Pressable>
  );

  const lastOut = lastCapture
    ? isOutOfLimits(points.find((point) => point.id === lastCapture.reading.cold_point_id), Number(lastCapture.reading.temperature_celsius))
    : false;
  const cameraOpen = mode === "sequence" && sequenceCameraOpen;

  return (
    <>
      <ScreenHeader title={t("temperature.title")} onRefresh={() => void loadConfiguration().then(refreshReadings)} refreshing={loading && !pendingPreview}>
        <View style={appStyles.segment}>
          {([
            { key: "single", label: t("temperature.mode_single") },
            { key: "sequence", label: t("temperature.mode_sequence") },
            { key: "manual", label: t("temperature.mode_manual") },
          ] as const).map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityState={{ selected: mode === item.key }}
              style={[appStyles.segmentItem, mode === item.key ? appStyles.segmentItemActive : undefined]}
              onPress={() => {
                setMode(item.key);
                props.setError("");
              }}
            >
              <Text style={[appStyles.segmentText, mode === item.key ? appStyles.tabTextActive : undefined]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      </ScreenHeader>

      {pendingPreview ? (
        <View style={appStyles.card}>
          <Text style={appStyles.sectionTitle}>{t("temperature.operator_confirm")}</Text>
          <Text style={appStyles.listTitle}>{pendingPreview.preview.device_label || "-"}</Text>
          <Text style={appStyles.listEmpty}>{t("temperature.ocr_suggested", { value: pendingPreview.preview.suggested_temperature_celsius })}</Text>
          <Text style={appStyles.label}>{t("temperature.confirmed_temp")}</Text>
          <TextInput
            style={[appStyles.input, styles.bigInput]}
            value={confirmTempInput}
            onChangeText={setConfirmTempInput}
            keyboardType="numbers-and-punctuation"
            placeholder="4,5"
            placeholderTextColor={COLORS.placeholder}
            accessibilityLabel={t("temperature.confirmed_temp")}
          />
          {pendingPreview.preview.warnings.length ? (
            <View style={appStyles.boxTodo}>
              <Text style={appStyles.warn}>{t("temperature.ocr_warnings")}</Text>
              {pendingPreview.preview.warnings.map((warn, idx) => (
                <Text key={`${warn}-${idx}`} style={appStyles.warn}>
                  {warn}
                </Text>
              ))}
            </View>
          ) : null}
          {primary(t("temperature.confirm_save"), () => void confirmPreview(), false)}
          {secondary(t("temperature.cancel"), () => {
            setPendingPreview(null);
            setConfirmTempInput("");
          })}
        </View>
      ) : null}

      {cameraOpen ? (
        <View style={appStyles.card}>
          <Text style={appStyles.sectionTitle}>
            {t("temperature.step", {
              current: Math.min(sequenceStepIndex + 1, Math.max(sequencePoints.length, 1)),
              total: Math.max(sequencePoints.length, 1),
              name: currentSequencePoint?.name || t("temperature.completed"),
            })}
          </Text>
          <View style={appStyles.cameraPreview}>
            <CameraView ref={cameraRef} style={{ flex: 1 }} facing="back" />
          </View>
          {primary(takingShot ? t("temperature.taking") : t("temperature.take"), () => void takeSequenceShot(), takingShot || !currentSequencePoint || !!pendingPreview)}
          {secondary(t("temperature.end_session"), () => setSequenceCameraOpen(false))}
        </View>
      ) : (
        <>
          {emptySite ? (
            <View style={appStyles.boxTodo}>
              <Text style={appStyles.warn}>{t("temperature.no_sector", { value: props.siteCode })}</Text>
            </View>
          ) : null}
          <View style={appStyles.tabsRow}>
            {sectors.map((sector) => (
              <Pressable
                key={sector.id}
                accessibilityRole="button"
                accessibilityState={{ selected: selectedSectorId === sector.id }}
                style={({ pressed }) => [
                  appStyles.tabButton,
                  selectedSectorId === sector.id ? appStyles.tabButtonActive : undefined,
                  pressed ? appStyles.tabButtonPressed : undefined,
                ]}
                onPress={() => {
                  setSelectedSectorId(sector.id);
                  void loadPoints(sector.id);
                }}
              >
                <Text style={[appStyles.tabText, selectedSectorId === sector.id ? appStyles.tabTextActive : undefined]}>{sector.name}</Text>
              </Pressable>
            ))}
          </View>

          <View style={appStyles.section}>
            <Text style={appStyles.sectionTitle}>{t("temperature.points")}</Text>
            {loading && !points.length ? <ActivityIndicator color={COLORS.primary} /> : null}
            {!loading && selectedSectorId && !points.length ? (
              <View style={appStyles.boxTodo}>
                <Text style={appStyles.warn}>{t("temperature.no_points_configured")}</Text>
              </View>
            ) : null}
            {sequencePoints.map((point) => {
              const reading = readingToday(point.id);
              const out = reading ? isOutOfLimits(point, Number(reading.temperature_celsius)) : false;
              const selected = mode !== "sequence" && selectedPointId === point.id;
              return (
                <Pressable
                  key={point.id}
                  accessibilityRole={mode === "sequence" ? undefined : "radio"}
                  accessibilityState={mode === "sequence" ? undefined : { checked: selected }}
                  disabled={mode === "sequence"}
                  style={({ pressed }) => [appStyles.listItem, selected ? [appStyles.listItemSelected, styles.selected] : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
                  onPress={() => setSelectedPointId(point.id)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={appStyles.listTitle}>
                      {point.sort_order}. {point.name}
                    </Text>
                    {limitsText(point) ? <Text style={appStyles.listMeta}>{limitsText(point)}</Text> : null}
                  </View>
                  {reading ? (
                    <View style={[styles.reading, { backgroundColor: out ? COLORS.late : COLORS.ok }]}>
                      <Text style={[appStyles.figure, out ? { color: "#ffffff" } : undefined]}>{formatTemperature(reading.temperature_celsius, language)}</Text>
                    </View>
                  ) : (
                    <View style={[appStyles.statusPill, appStyles.statusPending]}>
                      <Text style={appStyles.statusPendingText}>{t("temperature.to_read")}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>

          {mode === "single" ? (
            primary(
              loading && selectedPoint ? t("temperature.processing") : selectedPoint ? t("temperature.single_shot_of", { value: selectedPoint.name }) : t("temperature.select_point_first"),
              () => void captureSingle(),
              loading || !!pendingPreview || !selectedPoint,
            )
          ) : mode === "sequence" ? (
            primary(t("temperature.open_sequence_camera"), () => void openSequenceCamera(), loading || !!pendingPreview || !sequencePoints.length)
          ) : (
            <View style={appStyles.card}>
              <Text style={appStyles.sectionTitle}>{selectedPoint ? selectedPoint.name : t("temperature.select_point_first")}</Text>
              <Text style={appStyles.muted}>
                {selectedPoint && limitsText(selectedPoint)
                  ? limitsText(selectedPoint)
                  : t("temperature.preset", { value: selectedPoint?.device_type === "FREEZER" ? t("temperature.freezer_range") : t("temperature.fridge_range") })}
              </Text>
              <View style={styles.presets}>
                {manualPresetValues(selectedPoint?.device_type).map((value) => {
                  const out = !!selectedPoint && isOutOfLimits(selectedPoint, value);
                  const disabled = !selectedPoint || savingManual;
                  return (
                    <Pressable
                      key={`manual-preset-${value}`}
                      accessibilityRole="button"
                      accessibilityLabel={out ? `${value} °C, ${t("temperature.out_of_range")}` : `${value} °C`}
                      style={({ pressed }) => [styles.preset, out ? styles.presetOut : undefined, pressed ? appStyles.tabButtonPressed : undefined, disabled ? appStyles.disabled : undefined]}
                      onPress={() => choosePreset(value)}
                      disabled={disabled}
                    >
                      <Text style={[appStyles.figure, out ? { color: COLORS.lateText } : undefined]}>{value}°</Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={[appStyles.draftRow, { gap: 10 }]}>
                <Text style={appStyles.listTitle}>{t("temperature.out_of_range")}</Text>
                <TextInput
                  style={appStyles.input}
                  value={manualOutOfRangeTempInput}
                  onChangeText={setManualOutOfRangeTempInput}
                  keyboardType="numbers-and-punctuation"
                  placeholder={t("temperature.out_placeholder")}
                  placeholderTextColor={COLORS.placeholder}
                />
                <TextInput
                  style={appStyles.input}
                  value={manualReasonInput}
                  onChangeText={setManualReasonInput}
                  placeholder={t("temperature.reason_placeholder")}
                  placeholderTextColor={COLORS.placeholder}
                />
                <TextInput
                  style={appStyles.input}
                  value={manualActionInput}
                  onChangeText={setManualActionInput}
                  placeholder={t("temperature.action_placeholder")}
                  placeholderTextColor={COLORS.placeholder}
                />
                {secondary(
                  savingManual ? t("temperature.saving") : t("temperature.save_out_of_range"),
                  () => void saveManualReading(manualOutOfRangeTempInput, true),
                  !selectedPoint || savingManual,
                )}
              </View>
            </View>
          )}
        </>
      )}

      {lastCapture ? (
        <View style={[lastOut ? appStyles.boxLate : appStyles.boxOk, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <Icon name={lastOut ? "alert" : "check"} color={lastOut ? COLORS.lateText : COLORS.okText} />
          <View style={{ flex: 1 }}>
            <Text style={appStyles.listTitle}>
              {`${lastCapture.reading.cold_point_name || lastCapture.reading.device_label || "-"} : ${formatTemperature(lastCapture.reading.temperature_celsius, language)}`}
            </Text>
            <Text style={appStyles.listMeta}>
              {t("temperature.photo_persisted", { value: lastCapture.privacy.photo_persisted ? t("temperature.yes") : t("temperature.no") })}
            </Text>
          </View>
        </View>
      ) : null}

      {history.length > 0 && !cameraOpen ? (
        <View style={appStyles.section}>
          <Text style={appStyles.sectionTitle}>{t("temperature.history")}</Text>
          <View style={[appStyles.card, { gap: 0, paddingVertical: 4 }]}>
            {history.map((row, index) => {
              const out = isOutOfLimits(points.find((point) => point.id === row.cold_point_id), Number(row.temperature_celsius));
              return (
                <View key={row.id} style={[styles.historyRow, index ? styles.historyLine : undefined]}>
                  <View style={{ flex: 1 }}>
                    <Text style={appStyles.listTitle}>{row.cold_point_name || row.device_label || "-"}</Text>
                    <Text style={appStyles.listMeta}>{formatMoment(row.observed_at, language)}</Text>
                  </View>
                  {out ? <Icon name="alert" size={20} color={COLORS.lateText} /> : null}
                  <Text style={[appStyles.figure, out ? { color: COLORS.lateText } : undefined]}>{formatTemperature(row.temperature_celsius, language)}</Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  selected: { borderWidth: 2.5 },
  reading: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 4 },
  bigInput: { fontSize: 28, fontWeight: "700", minHeight: 64 },
  presets: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  preset: {
    flexGrow: 1,
    flexBasis: "22%",
    minHeight: 60,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  presetOut: { borderColor: COLORS.lateSoft, backgroundColor: COLORS.lateSoft },
  historyRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  historyLine: { borderTopWidth: 1, borderTopColor: COLORS.borderSoft },
});
