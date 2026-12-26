import { CameraView, useCameraPermissions } from "expo-camera";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { fetchReceptionDelivery } from "../api";
import { ScreenHeader } from "../components/ScreenHeader";
import { useI18n } from "../i18n";
import {
  CurrentDelivery,
  currentDelivery,
  dropPhotos,
  endDelivery,
  flushReceptionQueue,
  keepPhoto,
  queueReception,
  queuedReception,
  startDelivery,
} from "../receptionQueue";
import { appStyles, COLORS } from "../styles";
import { ReceptionDelivery, ReceptionLabel } from "../types";

type Props = { token: string; siteCode: string; setError: (value: string) => void };
type Mode = "note" | "labels";

const POLL_MS = 8000;

function isoDayText(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/**
 * Reception of a delivery: after checking the goods and the temperatures, the delivery note (all its pages),
 * then the label of each lot of a sensitive product (frozen goods: the outside of the carton). Each label
 * photo is a lot in CookOps at once; what was read shows below. Without network the photos wait on the phone.
 */
export function ReceptionScreen(props: Props) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [delivery, setDelivery] = useState<CurrentDelivery | null>(null);
  const [mode, setMode] = useState<Mode>("note");
  const [pages, setPages] = useState<string[]>([]);
  const [shooting, setShooting] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [summary, setSummary] = useState<ReceptionDelivery | null>(null);
  const [notice, setNotice] = useState("");

  const { token, siteCode, setError } = props;

  const refresh = useCallback(
    async (current: CurrentDelivery | null) => {
      if (!current) return;
      try {
        setSummary(await fetchReceptionDelivery(token, siteCode, current.deliveryId));
      } catch {
        // Offline: what was sent shows when the network is back.
      }
    },
    [token, siteCode],
  );

  const send = useCallback(
    async (current: CurrentDelivery | null) => {
      const result = await flushReceptionQueue(token, siteCode);
      setWaiting(result.remaining);
      if (result.refused.length) {
        setError(t("reception.refused", { count: result.refused.length, detail: (result.refused[0]?.message ?? "").slice(0, 160) }));
      }
      if (result.sent) await refresh(current);
    },
    [token, siteCode, setError, refresh, t],
  );

  useEffect(() => {
    void (async () => {
      const current = await currentDelivery(siteCode);
      setDelivery(current);
      setWaiting((await queuedReception(siteCode)).length);
      await send(current);
      await refresh(current);
    })();
  }, [siteCode, send, refresh]);

  // While CookOps is still reading (or photos wait), look again now and then.
  const reading = Boolean(
    summary && [...summary.delivery_notes, ...summary.labels].some((row) => row.status === "uploaded" || row.status === "processing"),
  );
  useEffect(() => {
    if (!delivery || (!reading && !waiting)) return;
    const timer = setInterval(() => {
      if (waiting) void send(delivery);
      else void refresh(delivery);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [delivery, reading, waiting, send, refresh]);

  async function begin() {
    setNotice("");
    setSummary(null);
    setPages([]);
    setMode("note");
    setDelivery(await startDelivery(siteCode));
  }

  async function finish() {
    await endDelivery();
    setDelivery(null);
    setSummary(null);
    setNotice(waiting ? t("reception.finished_waiting", { count: waiting }) : t("reception.finished"));
  }

  async function shoot(): Promise<string | null> {
    if (!cameraRef.current || shooting) return null;
    setShooting(true);
    setError("");
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.7 });
      return photo?.uri ? await keepPhoto(photo.uri) : null;
    } catch (e) {
      setError(e instanceof Error ? e.message : t("capture.shot_error"));
      return null;
    } finally {
      setShooting(false);
    }
  }

  async function shootPage() {
    const uri = await shoot();
    if (uri) setPages((current) => [...current, uri]);
  }

  async function sendNote() {
    if (!delivery || !pages.length) return;
    await queueReception({ siteCode, deliveryId: delivery.deliveryId, kind: "note", uris: pages });
    setPages([]);
    setNotice(t("reception.note_queued"));
    setMode("labels");
    setWaiting((n) => n + 1);
    await send(delivery);
  }

  async function shootLabel() {
    if (!delivery) return;
    const uri = await shoot();
    if (!uri) return;
    await queueReception({ siteCode, deliveryId: delivery.deliveryId, kind: "label", uris: [uri] });
    setNotice(t("reception.label_queued"));
    setWaiting((n) => n + 1);
    await send(delivery);
  }

  function labelLine(row: ReceptionLabel): string {
    if (row.status === "uploaded" || row.status === "processing") return t("reception.reading");
    if (row.merged_into) return t("reception.merged", { lot: row.merged_into });
    if (row.lot_status === "DRAFT") return t("reception.unread");
    const parts = [row.supplier_lot_code ? t("reception.lot", { lot: row.supplier_lot_code }) : "", row.dlc_date ? `DLC ${isoDayText(row.dlc_date)}` : ""];
    return parts.filter(Boolean).join(" · ");
  }

  const button = (onPress: () => void, label: string, disabled = false, secondary = false) => (
    <Pressable
      style={({ pressed }) => [
        secondary ? appStyles.buttonSecondary : appStyles.button,
        pressed ? (secondary ? appStyles.buttonSecondaryPressed : appStyles.buttonPressed) : undefined,
        disabled ? appStyles.disabled : undefined,
      ]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={secondary ? appStyles.buttonSecondaryText : appStyles.buttonText}>{label}</Text>
    </Pressable>
  );

  return (
    <>
      <ScreenHeader title={t("reception.title")} />
      {notice ? (
        <View style={appStyles.boxOk}>
          <Text style={appStyles.success}>{notice}</Text>
        </View>
      ) : null}
      {waiting ? (
        <Pressable accessibilityRole="button" style={appStyles.boxTodo} onPress={() => void send(delivery)}>
          <Text style={appStyles.warn}>{t("reception.waiting", { count: waiting })}</Text>
        </Pressable>
      ) : null}
      <View style={appStyles.card}>

      {!delivery ? (
        <>
          {t("reception.steps").split("\n").map((step) => {
            const [number, ...rest] = step.split(". ");
            return (
              <View key={step} style={{ flexDirection: "row", gap: 12 }}>
                <Text style={appStyles.figure}>{number}</Text>
                <Text style={[appStyles.listEmpty, { flex: 1, paddingTop: 3 }]}>{rest.join(". ")}</Text>
              </View>
            );
          })}
          {button(() => void begin(), t("reception.start"))}
        </>
      ) : !permission?.granted ? (
        button(() => void requestPermission(), t("capture.enable_camera"))
      ) : (
        <>
          <View style={[appStyles.segment, { backgroundColor: COLORS.sunken }]}>
            {(["note", "labels"] as Mode[]).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === key }}
                style={[appStyles.segmentItem, mode === key ? appStyles.segmentItemActive : undefined]}
                onPress={() => setMode(key)}
              >
                <Text style={[appStyles.segmentText, mode === key ? appStyles.tabTextActive : undefined]}>{t(`reception.mode.${key}`)}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={appStyles.muted}>{t(`reception.hint.${mode}`)}</Text>
          <View style={appStyles.cameraPreview}>
            <CameraView ref={cameraRef} style={{ flex: 1 }} facing="back" />
          </View>
          {mode === "note" ? (
            <>
              {button(() => void shootPage(), shooting ? t("capture.taking") : t("reception.shoot_page", { n: pages.length + 1 }), shooting)}
              {pages.length ? button(() => void sendNote(), t("reception.send_note", { count: pages.length }), shooting, true) : null}
              {pages.length ? (
                <Pressable
                  accessibilityRole="button"
                  style={appStyles.linkButton}
                  onPress={() => {
                    void dropPhotos(pages);
                    setPages([]);
                  }}
                >
                  <Text style={appStyles.linkText}>{t("reception.restart_note")}</Text>
                </Pressable>
              ) : null}
            </>
          ) : (
            button(() => void shootLabel(), shooting ? t("capture.taking") : t("reception.shoot_label"), shooting)
          )}

          {summary?.delivery_notes.map((note) => (
            <View key={note.document_id} style={appStyles.draftRow}>
              <Text style={appStyles.listTitle}>{t("reception.note_row", { count: note.page_count })}</Text>
              <Text style={appStyles.listMeta}>
                {note.status === "extracted" ? t("reception.note_read") : note.status === "failed" ? t("reception.note_failed") : t("reception.reading")}
              </Text>
            </View>
          ))}
          {summary?.labels.map((row) => (
            <View key={row.document_id} style={appStyles.draftRow}>
              <Text style={appStyles.listTitle}>{[row.internal_lot_code, row.product].filter(Boolean).join(" · ")}</Text>
              <Text style={appStyles.listMeta}>{labelLine(row)}</Text>
              {row.to_check.length && !row.merged_into ? <Text style={appStyles.critical}>{t("reception.to_check")}</Text> : null}
            </View>
          ))}

          {/* Pages taken but not sent: send the note (or start it again) first. */}
          {button(() => void finish(), t("reception.finish"), shooting || pages.length > 0, true)}
        </>
      )}
      </View>
    </>
  );
}
