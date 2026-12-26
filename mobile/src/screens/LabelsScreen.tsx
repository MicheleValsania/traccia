import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { closeLot, fetchActiveLotsSearch, fetchLabelProfiles, requestLabelPrint } from "../api";
import { rememberLabel } from "../recentLabels";
import { ChoiceSelect } from "../components/ChoiceSelect";
import { Icon } from "../components/Icon";
import { ScreenHeader } from "../components/ScreenHeader";
import { FreezeCycles } from "../components/FreezeCycles";
import { useI18n } from "../i18n";
import { KitchenCancelled } from "../kitchen";
import { flushLabelQueue, isNetworkError, queueLabelPrint, queuedLabelPrints } from "../labelQueue";
import { appStyles, COLORS } from "../styles";
import { ActiveLotSearchItem, LabelPrintJob, LabelProfile } from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
  /** Template chosen from the home screen's recent labels. */
  initialProfileId?: string;
  /** The result shows at the top of the screen, the button is at the bottom. */
  scrollToTop: () => void;
};

/** Kinds where the origin lot matters (raw material packed, frozen, thawed): the lot search opens by itself. */
const ORIGIN_KINDS = new Set(["VACUUM", "FREEZE", "THAW", "RAW_MATERIAL", "TRANSFORMATION"]);
const THAW_MODES = ["fridge", "cooking", "other"];
/** A label entered more than an hour after it was made is a late entry: the cook can say why. */
const LATE_AFTER_MS = 3600_000;

/** Server codes of a refused label that have their own message. */
const REFUSAL_MESSAGES: Record<string, string> = {
  origin_lot_expired: "labels.origin_expired",
  origin_lot_blocked: "labels.origin_blocked",
  origin_lot_required: "labels.origin_required",
};

type PrintWarning = { code: string; lot?: string; lots?: string[]; older_lots?: string[] };

/** The server answers a refused label with {"detail", "code"}: the code, or "". */
function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return "";
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return typeof body.code === "string" ? body.code : "";
  } catch {
    return "";
  }
}

const pad = (n: number) => String(n).padStart(2, "0");
function dayText(date: Date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}
function momentText(date: Date) {
  return `${dayText(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function isoDayText(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/** Same rule as the server (apps/traccia/labels.py), for the preview only: the server's answer is what counts. */
function previewUseBy(producedAt: Date, profile: LabelProfile): { date: Date; withTime: boolean } {
  const value = profile.shelf_life_value || 1;
  if (profile.shelf_life_unit === "hours") return { date: new Date(producedAt.getTime() + value * 3600_000), withTime: true };
  const date = new Date(producedAt.getFullYear(), producedAt.getMonth(), producedAt.getDate());
  if (profile.shelf_life_unit === "months") {
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + value);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, last));
  } else {
    date.setDate(date.getDate() + value);
  }
  return { date, withTime: false };
}

export function LabelsScreen(props: Props) {
  const { t } = useI18n();
  const [profiles, setProfiles] = useState<LabelProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [profileId, setProfileId] = useState("");
  const presetRef = useRef(props.initialProfileId);
  const [labelName, setLabelName] = useState("");
  const [producedAt, setProducedAt] = useState(() => new Date());
  const [copies, setCopies] = useState(1);
  const [lotQuery, setLotQuery] = useState("");
  const [lotResults, setLotResults] = useState<ActiveLotSearchItem[]>([]);
  const [origins, setOrigins] = useState<ActiveLotSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  // Lot proposed by the phone (first expired first out): shown as such, the cook confirms or changes it.
  const [proposedId, setProposedId] = useState("");
  const [lotsRound, setLotsRound] = useState(0);
  const [saving, setSaving] = useState(false);
  const [lastJob, setLastJob] = useState<LabelPrintJob | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [notice, setNotice] = useState("");
  // Origin lots whose last pieces this label takes (finished for this point, not everywhere).
  const [lastPieces, setLastPieces] = useState<string[]>([]);
  // Two taps to say a lot is finished everywhere: the first arms, the second sends.
  const [closingId, setClosingId] = useState("");
  const [thawMode, setThawMode] = useState("");
  const [lateReason, setLateReason] = useState("");
  const [warnings, setWarnings] = useState<PrintWarning[]>([]);
  const [printedRound, setPrintedRound] = useState(0);

  const activeProfiles = useMemo(() => profiles.filter((item) => item.is_active !== false), [profiles]);
  const profile = useMemo(() => activeProfiles.find((item) => item.id === profileId) ?? null, [activeProfiles, profileId]);
  const showOrigins = Boolean(profile && (profile.creates_production_lot || ORIGIN_KINDS.has(profile.template_type)));

  const ruleText = useCallback(
    (item: LabelProfile) => t(`labels.rule.${item.shelf_life_unit}`, { n: item.shelf_life_value }),
    [t],
  );

  const refreshQueue = useCallback(async () => {
    setQueuedCount((await queuedLabelPrints(props.siteCode)).length);
  }, [props.siteCode]);

  const sendQueue = useCallback(async () => {
    const result = await flushLabelQueue(props.token, props.siteCode);
    setQueuedCount(result.remaining);
    if (result.sent.length) setNotice(t("labels.queue_sent", { count: result.sent.length }));
    if (result.refused.length) {
      props.setError(t("labels.queue_refused", { count: result.refused.length, detail: (result.refused[0]?.message ?? "").slice(0, 160) }));
    }
  }, [props, t]);

  const load = useCallback(async () => {
    setLoading(true);
    props.setError("");
    try {
      const rows = await fetchLabelProfiles(props.token, props.siteCode);
      setProfiles(rows);
      setLoadFailed(false);
      // A template chosen on the home screen wins; otherwise keep the current one or take the first.
      const preset = presetRef.current;
      presetRef.current = undefined; // used once: a later refresh keeps the cook's choice
      setProfileId((current) => {
        if (preset && rows.some((row) => row.id === preset && row.is_active !== false)) return preset;
        return rows.some((row) => row.id === current && row.is_active !== false) ? current : rows.find((row) => row.is_active !== false)?.id ?? "";
      });
    } catch (e) {
      setLoadFailed(true);
      props.setError(e instanceof Error ? e.message : t("labels.load_error"));
    } finally {
      setLoading(false);
    }
    await refreshQueue();
    // Back online: what was recorded without network goes out now.
    if ((await queuedLabelPrints(props.siteCode)).length) await sendQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.token, props.siteCode]);

  useEffect(() => {
    if (!props.token) return;
    void load();
  }, [props.token, props.siteCode, load]);

  // When the model asks for origin lots, the usable ones come at once, first expired first out (the server
  // hides expired lots). With a product on the model, its first lot is proposed; without, the cook picks.
  const showOriginsFor = showOrigins && profile ? profile.id : "";
  const ficheProduct = showOrigins ? profile?.fiche_product || "" : "";
  useEffect(() => {
    if (!showOriginsFor || !props.token) return;
    let stale = false;
    setSearching(true);
    fetchActiveLotsSearch({ token: props.token, siteCode: props.siteCode, ficheProduct: ficheProduct || undefined, limit: 15 })
      .then((rows) => {
        if (stale) return;
        setLotResults(rows);
        const first = ficheProduct ? rows[0] : undefined;
        if (first) {
          setOrigins((current) => (current.length ? current : [first]));
          setProposedId(first.id);
        }
      })
      .catch(() => undefined) // offline: the cook can still search or print without origin
      .finally(() => {
        if (!stale) setSearching(false);
      });
    return () => {
      stale = true;
    };
  }, [showOriginsFor, ficheProduct, props.token, props.siteCode, lotsRound]);

  function chooseProfile(id: string) {
    setProfileId(id);
    setLabelName("");
    setOrigins([]);
    setProposedId("");
    setLotResults([]);
    setLastJob(null);
    setLastPieces([]);
    setThawMode("");
    setWarnings([]);
  }

  function toggleLastPieces(lotId: string) {
    setLastPieces((current) => (current.includes(lotId) ? current.filter((id) => id !== lotId) : [...current, lotId]));
  }

  function removeOrigin(lotId: string) {
    setOrigins((prev) => prev.filter((item) => item.id !== lotId));
    setLastPieces((current) => current.filter((id) => id !== lotId));
  }

  async function finishEverywhere(lot: ActiveLotSearchItem) {
    if (closingId !== lot.id) {
      setClosingId(lot.id);
      return;
    }
    setClosingId("");
    props.setError("");
    try {
      await closeLot(props.token, props.siteCode, lot.id, "consumed");
      removeOrigin(lot.id);
      setLotResults((rows) => rows.filter((row) => row.id !== lot.id));
      setNotice(t("labels.lot_finished", { lot: lot.internal_lot_code }));
    } catch (e) {
      if (e instanceof KitchenCancelled) return;
      props.setError(e instanceof Error ? e.message : t("labels.close_error"));
    }
  }

  function lotMeta(lot: ActiveLotSearchItem) {
    const kind = lot.date_kind ?? "DLC";
    return [
      lot.internal_lot_code,
      lot.supplier_lot_code,
      lot.supplier_name,
      lot.dlc_date ? `${kind} ${isoDayText(lot.dlc_date)}` : t("labels.no_date"),
      lot.site_code && lot.site_code !== props.siteCode ? lot.site_name || lot.site_code : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function lotWarnings(lot: ActiveLotSearchItem) {
    const lines = [];
    if (lot.best_before_passed) lines.push(t("labels.ddm_passed"));
    if (lot.to_check?.includes("dlc_date")) lines.push(t("labels.date_to_check"));
    return lines;
  }

  function warningText(warning: PrintWarning) {
    if (warning.code === "older_lot_open") return t("labels.warning.older_lot_open", { lot: warning.lot ?? "", older: (warning.older_lots ?? []).join(", ") });
    if (warning.code === "best_before_passed") return t("labels.warning.best_before_passed", { lots: (warning.lots ?? []).join(", ") });
    return warning.code;
  }

  function shiftTime(minutes: number) {
    setProducedAt((current) => {
      const next = new Date(current.getTime() + minutes * 60_000);
      return next.getTime() > Date.now() ? new Date() : next;
    });
  }

  async function searchLots() {
    setSearching(true);
    props.setError("");
    try {
      setLotResults(await fetchActiveLotsSearch({ token: props.token, siteCode: props.siteCode, q: lotQuery.trim() || undefined, limit: 15 }));
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("labels.search_error"));
    } finally {
      setSearching(false);
    }
  }

  async function record() {
    if (!profile) {
      props.setError(t("labels.select_profile"));
      return;
    }
    setSaving(true);
    setNotice("");
    props.setError("");
    const request = {
      profileId: profile.id,
      copies,
      producedAt: producedAt.toISOString(),
      labelName: labelName.trim(),
      originLotIds: origins.map((lot) => lot.id),
      lastPiecesLotIds: lastPieces.filter((id) => origins.some((lot) => lot.id === id)),
      thawMode: profile.template_type === "THAW" ? thawMode : "",
      lateEntryReason: isLate ? lateReason.trim() : "",
    };
    try {
      void rememberLabel(props.siteCode, { id: profile.id, name: profile.name });
      const job = await requestLabelPrint({ token: props.token, siteCode: props.siteCode, ...request });
      setLastJob(job);
      setNotice(t("labels.recorded", { count: job.copies }));
      setWarnings(Array.isArray(job.payload?.warnings) ? (job.payload.warnings as PrintWarning[]) : []);
      setLabelName("");
      setOrigins([]);
      setLastPieces([]);
      setLateReason("");
      setPrintedRound((n) => n + 1);
      setProposedId("");
      setLotsRound((n) => n + 1); // the next label gets a fresh proposal
      setCopies(1);
      setProducedAt(new Date());
      props.scrollToTop();
    } catch (e) {
      if (e instanceof KitchenCancelled) return;
      if (isNetworkError(e)) {
        await queueLabelPrint({ siteCode: props.siteCode, profileName: profile.name, ...request });
        await refreshQueue();
        setNotice(t("labels.queued"));
        props.scrollToTop();
      } else if (REFUSAL_MESSAGES[errorCode(e)]) {
        props.setError(t(REFUSAL_MESSAGES[errorCode(e)] ?? ""));
      } else {
        props.setError(e instanceof Error ? e.message : t("labels.print_error"));
      }
    } finally {
      setSaving(false);
    }
  }

  const isLate = Date.now() - producedAt.getTime() > LATE_AFTER_MS;
  const useBy = profile ? previewUseBy(producedAt, profile) : null;
  const madeKey = profile && ["FREEZE", "THAW", "OPENING", "VACUUM"].includes(profile.template_type) ? `labels.made.${profile.template_type}` : "labels.made.default";

  return (
    <>
      <ScreenHeader title={t("labels.title")} onRefresh={() => void load()} refreshing={loading} />
      {/* Result first: what was just recorded, then what to check. */}
      {notice || lastJob ? (
        <View style={[appStyles.boxOk, { gap: 4 }]}>
          {notice ? <Text style={appStyles.success}>{notice}</Text> : null}
          {lastJob ? (
            <>
              <Text style={appStyles.listTitle}>{lastJob.label_name || lastJob.profile_name}</Text>
              <Text style={appStyles.listTitle}>
                {t(lastJob.template_type === "FREEZE" ? "labels.use_by.FREEZE" : "labels.use_by.default", {
                  when: lastJob.dlc_at ? momentText(new Date(lastJob.dlc_at)) : isoDayText(lastJob.dlc_date),
                })}
              </Text>
              {lastJob.production_lot_code ? <Text style={appStyles.listTitle}>{t("labels.lot", { lot: lastJob.production_lot_code })}</Text> : null}
            </>
          ) : null}
        </View>
      ) : null}
      {warnings.map((warning, index) => (
        <View key={`${warning.code}-${index}`} style={appStyles.boxLate}>
          <Text style={appStyles.critical}>{warningText(warning)}</Text>
        </View>
      ))}
      {queuedCount ? (
        <Pressable accessibilityRole="button" style={({ pressed }) => [appStyles.boxTodo, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => void sendQueue()}>
          <Text style={appStyles.warn}>{t("labels.queue_pending", { count: queuedCount })}</Text>
        </Pressable>
      ) : null}
      <FreezeCycles token={props.token} siteCode={props.siteCode} setError={props.setError} refreshKey={printedRound} />

      <View style={appStyles.card}>
      <Text style={appStyles.label}>{t("labels.model")}</Text>
      {activeProfiles.length ? (
        <ChoiceSelect
          value={profileId}
          options={[...activeProfiles]
            // By category, models without one last.
            .sort((a, b) => Number(!a.category) - Number(!b.category) || (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name))
            .map((item) => ({ value: item.id, label: `${item.name} · ${ruleText(item)}`, group: item.category || t("labels.uncategorized") }))}
          onChange={chooseProfile}
          title={t("labels.model")}
          placeholder={t("labels.choose_model")}
          cancelLabel={t("inv.cancel")}
        />
      ) : (
        <Text style={appStyles.muted}>{loading ? t("labels.loading_profiles") : loadFailed ? t("labels.load_error") : t("labels.no_models")}</Text>
      )}

      {profile ? (
        <>
          <Text style={appStyles.label}>{t("labels.name")}</Text>
          <TextInput
            style={appStyles.input}
            value={labelName}
            onChangeText={setLabelName}
            placeholder={profile.name}
            placeholderTextColor={COLORS.placeholder}
          />

          <Text style={appStyles.label}>{t(`labels.when.${["FREEZE", "THAW", "OPENING", "VACUUM"].includes(profile.template_type) ? profile.template_type : "default"}`)}</Text>
          <Text style={appStyles.figure}>{momentText(producedAt)}</Text>
          <View style={styles.row}>
            {[
              { label: "−1 h", onPress: () => shiftTime(-60) },
              { label: "−15 min", onPress: () => shiftTime(-15) },
              { label: t("labels.now"), onPress: () => setProducedAt(new Date()) },
            ].map((item) => (
              <Pressable key={item.label} accessibilityRole="button" style={({ pressed }) => [appStyles.tabButton, styles.grow, pressed ? appStyles.tabButtonPressed : undefined]} onPress={item.onPress}>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={appStyles.tabText}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {isLate ? (
            <TextInput
              style={appStyles.input}
              value={lateReason}
              onChangeText={setLateReason}
              placeholder={t("labels.late_reason")}
              placeholderTextColor={COLORS.placeholder}
            />
          ) : null}

          {profile.template_type === "THAW" ? (
            <>
              <Text style={appStyles.label}>{t("labels.thaw_mode")}</Text>
              <ChoiceSelect
                value={thawMode}
                options={THAW_MODES.map((mode) => ({ value: mode, label: t(`labels.thaw.${mode}`) }))}
                onChange={setThawMode}
                title={t("labels.thaw_mode")}
                placeholder={t("labels.thaw_choose")}
                cancelLabel={t("inv.cancel")}
              />
            </>
          ) : null}

          <Text style={appStyles.label}>{t("labels.copies")}</Text>
          <View style={[styles.row, { alignItems: "center" }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="−1" style={({ pressed }) => [appStyles.tabButton, styles.step, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => setCopies((n) => Math.max(1, n - 1))}>
              <Icon name="minus" />
            </Pressable>
            <Text style={styles.copies}>{copies}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="+1" style={({ pressed }) => [appStyles.tabButton, styles.step, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => setCopies((n) => Math.min(200, n + 1))}>
              <Icon name="plus" />
            </Pressable>
          </View>

          {showOrigins ? (
            <>
              <Text style={appStyles.label}>{t("labels.origin_lots")}</Text>
              {origins.map((lot) => (
                <View key={lot.id} style={{ gap: 8 }}>
                  <Pressable accessibilityRole="button" style={[appStyles.listItem, appStyles.listItemSelected]} onPress={() => removeOrigin(lot.id)}>
                    <View style={{ flex: 1 }}>
                      <Text style={appStyles.listTitle}>{lot.display_product_name || lot.internal_lot_code}</Text>
                      <Text style={appStyles.listMeta}>{lotMeta(lot)}</Text>
                      {lotWarnings(lot).map((line) => (
                        <Text key={line} style={appStyles.critical}>
                          {line}
                        </Text>
                      ))}
                      {lot.id === proposedId ? <Text style={appStyles.listMeta}>{t("labels.origin_proposed")}</Text> : null}
                    </View>
                    <Icon name="close" size={22} />
                  </Pressable>
                  <View style={appStyles.tabsRow}>
                    <Pressable
                      style={({ pressed }) => [appStyles.tabButton, lastPieces.includes(lot.id) ? appStyles.tabButtonActive : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
                      onPress={() => toggleLastPieces(lot.id)}
                    >
                      <Text style={[appStyles.tabText, lastPieces.includes(lot.id) ? appStyles.tabTextActive : undefined]}>
                        {lastPieces.includes(lot.id) ? `✓ ${t("labels.last_pieces")}` : t("labels.last_pieces")}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [appStyles.tabButton, pressed ? appStyles.tabButtonPressed : undefined]}
                      onPress={() => void finishEverywhere(lot)}
                    >
                      <Text style={closingId === lot.id ? appStyles.critical : appStyles.tabText}>
                        {closingId === lot.id ? t("labels.finish_confirm") : t("labels.finish_everywhere")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ))}
              <View style={{ gap: 8 }}>
                <TextInput
                  style={appStyles.input}
                  value={lotQuery}
                  onChangeText={setLotQuery}
                  onSubmitEditing={() => void searchLots()}
                  placeholder={t("labels.search_lot_placeholder")}
                  placeholderTextColor={COLORS.placeholder}
                  returnKeyType="search"
                />
                <Pressable style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]} onPress={() => void searchLots()} disabled={searching}>
                  <Text style={appStyles.buttonSecondaryText}>{searching ? t("labels.searching") : t("labels.search_lots")}</Text>
                </Pressable>
              </View>
              {lotResults
                .filter((lot) => !origins.some((item) => item.id === lot.id))
                .map((lot) => (
                  <Pressable
                    key={lot.id}
                    style={({ pressed }) => [appStyles.listItem, appStyles.listItemInCard, pressed ? appStyles.tabButtonPressed : undefined]}
                    onPress={() => setOrigins((prev) => [...prev, lot])}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={appStyles.listTitle}>{lot.display_product_name || lot.internal_lot_code}</Text>
                      <Text style={appStyles.listMeta}>{lotMeta(lot)}</Text>
                      {lotWarnings(lot).map((line) => (
                        <Text key={line} style={appStyles.critical}>
                          {line}
                        </Text>
                      ))}
                    </View>
                    <Icon name="plus" size={22} />
                  </Pressable>
                ))}
            </>
          ) : null}

          {/* What the label will say (the server confirms the use-by date and gives the lot). */}
          <View style={styles.sticker}>
            <Text style={styles.stickerName}>{labelName.trim() || profile.name}</Text>
            {profile.template_type === "TAKEAWAY" ? (
              <Text style={appStyles.listMeta}>{t("labels.allergens", { list: profile.allergen_text || t("labels.no_allergens") })}</Text>
            ) : (
              <Text style={appStyles.listMeta}>{t(madeKey, { when: momentText(producedAt) })}</Text>
            )}
            {useBy ? (
              <Text style={styles.stickerDate}>
                {t(profile.template_type === "FREEZE" ? "labels.use_by.FREEZE" : "labels.use_by.default", {
                  when: useBy.withTime ? momentText(useBy.date) : dayText(useBy.date),
                })}
              </Text>
            ) : null}
            {profile.storage_instructions ? <Text style={appStyles.listMeta}>{profile.storage_instructions}</Text> : null}
            {profile.creates_production_lot ? <Text style={appStyles.listMeta}>{t("labels.lot_on_save")}</Text> : null}
          </View>

          <Pressable style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined, saving ? appStyles.disabled : undefined]} onPress={() => void record()} disabled={saving}>
            <Text style={appStyles.buttonText}>{saving ? t("inventory.processing") : t("labels.record")}</Text>
          </Pressable>
          <Text style={appStyles.muted}>{t("labels.printer_soon")}</Text>
        </>
      ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8 },
  grow: { flex: 1, alignItems: "center", paddingHorizontal: 6 },
  step: { width: 72, minHeight: 56, alignItems: "center" },
  copies: { flex: 1, textAlign: "center", fontSize: 32, fontWeight: "800", color: COLORS.text, fontVariant: ["tabular-nums"] },
  // Black on white with square corners, like the sticker that will go on the tub.
  sticker: { borderWidth: 2, borderColor: COLORS.text, borderRadius: 3, padding: 14, gap: 4, backgroundColor: COLORS.surface, marginTop: 4 },
  stickerName: { fontSize: 20, lineHeight: 26, fontWeight: "700", color: COLORS.text },
  stickerDate: { fontSize: 26, lineHeight: 32, fontWeight: "800", color: COLORS.text, fontVariant: ["tabular-nums"] },
});
