import React from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

import {
  createInventorySession,
  deleteInventorySessionLine,
  fetchInventoryProducts,
  fetchInventorySectors,
  fetchInventorySessionDetail,
  fetchInventorySessions,
  fetchInventorySessionSuggestions,
  fetchInventoryStockPoints,
  saveInventorySessionLines,
} from "../api";
import { ChoiceSelect } from "../components/ChoiceSelect";
import { Icon } from "../components/Icon";
import { ScreenHeader } from "../components/ScreenHeader";
import { displayProductName, formatQuantity } from "../format";
import { useI18n } from "../i18n";
import { dropQueuedCount, flushInventoryQueue, queueCount, queueKey, queuedCounts, QueuedCount } from "../inventoryQueue";
import { isNetworkError } from "../labelQueue";
import { appStyles, COLORS } from "../styles";
import {
  InventorySector,
  InventorySession,
  InventorySessionLine,
  InventoryStockPoint,
  InventorySuggestedProduct,
  InventorySuggestions,
} from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
  scrollToTop?: () => void;
};

/**
 * Blind count: the phone only records what is physically there, point by point.
 * No theoretical stock, no differences, no closing: the chef reviews and closes in CookOps.
 * Guided: each point shows its progress, «Point suivant» goes through them in order, and «Terminer»
 * lists what is left. Counts typed without network wait on the phone (inventoryQueue) and are sent
 * when the network is back.
 */

const UNPLACED = "__unplaced__";
type SaveState = "saving" | "saved" | "pending" | "error";
const RETRY_MS = 30_000;

const productKey = (product: { supplier_product: string; qty_unit: string }) => `${product.supplier_product}|${product.qty_unit.toLowerCase()}`;
const lineKey = (point: string | null, product: { supplier_product: string; qty_unit: string }) => `${point ?? UNPLACED}|${productKey(product)}`;

export function InventoryScreen(props: Props) {
  const { t, language } = useI18n();
  const [loading, setLoading] = React.useState(true);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [sectors, setSectors] = React.useState<InventorySector[]>([]);
  const [points, setPoints] = React.useState<InventoryStockPoint[]>([]);
  const [session, setSession] = React.useState<InventorySession | null>(null);
  const [openSessions, setOpenSessions] = React.useState<InventorySession[]>([]);
  const [suggestions, setSuggestions] = React.useState<InventorySuggestions | null>(null);
  const [lines, setLines] = React.useState<Record<string, InventorySessionLine>>({});
  const [added, setAdded] = React.useState<Record<string, InventorySuggestedProduct[]>>({});
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [saveStates, setSaveStates] = React.useState<Record<string, SaveState>>({});
  const [zoneId, setZoneId] = React.useState("");
  const [pointId, setPointId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [results, setResults] = React.useState<InventorySuggestedProduct[]>([]);
  const [creating, setCreating] = React.useState(false);
  const [pendingCount, setPendingCount] = React.useState(0);
  const [finishing, setFinishing] = React.useState(false);
  const inputs = React.useRef<Record<string, TextInput | null>>({});

  /** Sends the waiting counts; reports the refused ones. Returns what is still waiting. */
  const sendQueue = React.useCallback(
    async (sessionId: string): Promise<QueuedCount[]> => {
      const result = await flushInventoryQueue(props.token, props.siteCode, sessionId);
      if (result.saved.length) {
        setLines((prev) => {
          const next = { ...prev };
          for (const { row, line } of result.saved) {
            const key = lineKey(row.stockPoint, { supplier_product: row.supplierProduct, qty_unit: row.qtyUnit });
            if (line) next[key] = line;
            else if (row.qtyValue === null) delete next[key];
          }
          return next;
        });
        setSaveStates((prev) => {
          const next = { ...prev };
          for (const { row } of result.saved) {
            const key = lineKey(row.stockPoint, { supplier_product: row.supplierProduct, qty_unit: row.qtyUnit });
            if (next[key] === "pending") {
              if (row.qtyValue === null) delete next[key];
              else next[key] = "saved";
            }
          }
          return next;
        });
      }
      if (result.refused.length) {
        props.setError(
          t("inv.queue_refused", {
            products: result.refused.map(({ row }) => displayProductName(row.productName)).join(", "),
            message: result.refused[0]?.message ?? "",
          }),
        );
      }
      const waiting = await queuedCounts(props.siteCode, sessionId);
      setPendingCount(waiting.length);
      return waiting;
    },
    [props.token, props.siteCode],
  );

  const loadSession = React.useCallback(
    async (target: InventorySession) => {
      // Waiting counts first, so the lines read below include them.
      await sendQueue(target.id).catch(() => undefined);
      const [detail, nextSuggestions] = await Promise.all([
        fetchInventorySessionDetail(props.token, props.siteCode, target.id),
        fetchInventorySessionSuggestions(props.token, props.siteCode, target.id),
      ]);
      const next: Record<string, InventorySessionLine> = {};
      for (const line of detail.lines ?? []) next[lineKey(line.stock_point ?? null, line)] = line;
      // Still waiting (no network): shown as typed, marked «en attente».
      const waiting = await queuedCounts(props.siteCode, target.id);
      const states: Record<string, SaveState> = {};
      for (const row of waiting) {
        const key = lineKey(row.stockPoint, { supplier_product: row.supplierProduct, qty_unit: row.qtyUnit });
        if (row.qtyValue === null) {
          delete next[key];
          continue;
        }
        next[key] = {
          ...(next[key] ?? {}),
          stock_point: row.stockPoint,
          supplier_product: row.supplierProduct,
          supplier_product_name: row.productName,
          supplier_code: row.supplierCode,
          supplier_name: row.supplierName,
          qty_value: row.qtyValue,
          qty_unit: row.qtyUnit,
        };
        states[key] = "pending";
      }
      setPendingCount(waiting.length);
      setSession(detail);
      setLines(next);
      setSuggestions(nextSuggestions);
      setDrafts({});
      setSaveStates(states);
      setAdded({});
      setFinishing(false);
    },
    [props.token, props.siteCode, sendQueue],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [sectorRows, pointRows, sessionRows] = await Promise.all([
        fetchInventorySectors(props.token, props.siteCode),
        fetchInventoryStockPoints(props.token, props.siteCode),
        fetchInventorySessions(props.token, props.siteCode),
      ]);
      const activeSectors = sectorRows.filter((row) => row.is_active !== false);
      const activePoints = pointRows.filter((row) => row.is_active !== false);
      setSectors(activeSectors);
      setPoints(activePoints);
      const open = sessionRows.filter((row) => row.status === "draft" || row.status === "in_progress");
      setOpenSessions(open);
      const firstZone = activeSectors[0]?.id ?? "";
      setZoneId((prev) => (prev && activeSectors.some((row) => row.id === prev) ? prev : firstZone));
      setPointId((prev) => (prev && activePoints.some((row) => row.id === prev) ? prev : activePoints.find((row) => row.sector === firstZone)?.id ?? ""));
      const first = open[0];
      if (first) await loadSession(first);
      else setSession(null);
    } catch (e) {
      setLoadFailed(true);
      props.setError(e instanceof Error ? e.message : t("inventory.load_error"));
    } finally {
      setLoading(false);
    }
  }, [props.token, props.siteCode, loadSession]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Waiting counts are retried every 30 s while the screen is open.
  React.useEffect(() => {
    if (!session || pendingCount === 0) return;
    const timer = setInterval(() => void sendQueue(session.id).catch(() => undefined), RETRY_MS);
    return () => clearInterval(timer);
  }, [session, pendingCount, sendQueue]);

  React.useEffect(() => {
    const query = search.trim();
    if (query.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const rows = await fetchInventoryProducts(props.token, props.siteCode, { q: query });
        setResults(
          rows.slice(0, 15).map((row) => ({
            supplier_product: row.supplier_product_id,
            product_name: row.product_name,
            supplier_code: row.supplier_code ?? null,
            supplier_name: row.supplier_name,
            qty_unit: String(row.qty_unit || "").toLowerCase(),
          })),
        );
      } catch (e) {
        props.setError(e instanceof Error ? e.message : t("inventory.products_error"));
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [search, props.token, props.siteCode]);

  const zonePoints = points.filter((point) => point.sector === zoneId);
  const currentPoint = pointId === UNPLACED ? null : pointId || null;

  const rowsFor = React.useCallback(
    (target: string | null): InventorySuggestedProduct[] => {
      const rows = new Map<string, InventorySuggestedProduct>();
      const bucket = target ?? UNPLACED;
      const source = target ? suggestions?.by_point[target] ?? [] : suggestions?.unplaced ?? [];
      for (const product of [...source, ...(added[bucket] ?? [])]) rows.set(productKey(product), product);
      for (const line of Object.values(lines)) {
        if ((line.stock_point ?? UNPLACED) !== bucket) continue;
        const key = productKey(line);
        if (!rows.has(key)) {
          rows.set(key, {
            supplier_product: line.supplier_product,
            product_name: line.supplier_product_name || "-",
            supplier_code: line.supplier_code ?? null,
            supplier_name: line.supplier_name ?? "",
            qty_unit: line.qty_unit,
          });
        }
      }
      if (!target) {
        const countedElsewhere = new Set(Object.values(lines).filter((line) => line.stock_point).map((line) => productKey(line)));
        for (const key of [...rows.keys()]) {
          if (countedElsewhere.has(key) && !lines[`${UNPLACED}|${key}`]) rows.delete(key);
        }
      }
      return [...rows.values()];
    },
    [suggestions, added, lines],
  );

  const rows = pointId ? rowsFor(currentPoint) : [];
  const unplacedCount = rowsFor(null).length;

  const progressOf = (target: string | null) => {
    const targetRows = rowsFor(target);
    const done = targetRows.filter((product) => lines[lineKey(target, product)]).length;
    return { done, total: targetRows.length, missing: targetRows.filter((product) => !lines[lineKey(target, product)]) };
  };
  const countedHere = rows.filter((product) => lines[lineKey(currentPoint, product)]).length;

  // Every point in order (zone by zone), then «À placer» when it has products: the path of the count.
  const route: { zone: string; point: string; name: string }[] = [
    ...sectors.flatMap((sector) =>
      points.filter((point) => point.sector === sector.id).map((point) => ({ zone: sector.id, point: point.id, name: `${sector.name} · ${point.name}` })),
    ),
    ...(unplacedCount > 0 ? [{ zone: zoneId, point: UNPLACED, name: t("inv.unplaced", { count: unplacedCount }) }] : []),
  ];
  const routeIndex = route.findIndex((step) => step.point === pointId);
  const nextStep = routeIndex >= 0 ? route[routeIndex + 1] : route[0];

  function goTo(step: { zone: string; point: string }) {
    setFinishing(false);
    if (step.point !== UNPLACED) setZoneId(step.zone);
    setPointId(step.point);
    setSearch("");
    props.scrollToTop?.();
  }

  function pointLabel(target: string, name: string) {
    const progress = progressOf(target);
    if (!progress.total) return name;
    return `${name} ${progress.done}/${progress.total}${progress.done === progress.total ? " ✓" : ""}`;
  }

  async function startInventory() {
    setCreating(true);
    try {
      const created = await createInventorySession({
        token: props.token,
        siteCode: props.siteCode,
        countScope: "site",
        label: t("inv.default_label", { date: new Date().toLocaleDateString() }),
      });
      setOpenSessions((prev) => [created, ...prev]);
      await loadSession(created);
    } catch (e) {
      props.setError(e instanceof Error ? e.message : t("inventory.session_create_error"));
    } finally {
      setCreating(false);
    }
  }

  function selectZone(nextZone: string) {
    setZoneId(nextZone);
    setPointId(points.find((point) => point.sector === nextZone)?.id ?? "");
    setSearch("");
  }

  function setState(key: string, state: SaveState | null) {
    setSaveStates((prev) => {
      const next = { ...prev };
      if (state) next[key] = state;
      else delete next[key];
      return next;
    });
  }

  function clearDraft(key: string) {
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  /** No network: the value waits on the phone and is shown as typed («en attente»). */
  async function keepForLater(product: InventorySuggestedProduct, qtyValue: string | null, lineId: string | null) {
    if (!session) return;
    const key = lineKey(currentPoint, product);
    await queueCount({
      sessionId: session.id,
      siteCode: props.siteCode,
      stockPoint: currentPoint,
      supplierProduct: product.supplier_product,
      qtyUnit: product.qty_unit,
      qtyValue,
      lineId,
      productName: product.product_name,
      supplierCode: product.supplier_code ?? null,
      supplierName: product.supplier_name ?? "",
    });
    setLines((prev) => {
      const next = { ...prev };
      if (qtyValue === null) delete next[key];
      else
        next[key] = {
          ...(prev[key] ?? {}),
          stock_point: currentPoint,
          supplier_product: product.supplier_product,
          supplier_product_name: product.product_name,
          supplier_code: product.supplier_code ?? null,
          supplier_name: product.supplier_name ?? "",
          qty_value: qtyValue,
          qty_unit: product.qty_unit,
        };
      return next;
    });
    setState(key, qtyValue === null ? null : "pending");
    setPendingCount((await queuedCounts(props.siteCode, session.id)).length);
  }

  async function saveRow(product: InventorySuggestedProduct) {
    if (!session) return;
    const key = lineKey(currentPoint, product);
    const waitingKey = queueKey(session.id, currentPoint, product.supplier_product, product.qty_unit);
    const raw = drafts[key];
    if (raw === undefined) return;
    const existing = lines[key];
    const trimmed = raw.trim();
    if (trimmed === "") {
      clearDraft(key);
      if (!existing) return;
      if (!existing.id) {
        // Typed without network and never sent: removing it is enough.
        await keepForLater(product, null, null);
        return;
      }
      setState(key, "saving");
      try {
        await deleteInventorySessionLine({ token: props.token, siteCode: props.siteCode, sessionId: session.id, lineId: existing.id });
        await dropQueuedCount(waitingKey);
        setLines((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setState(key, null);
      } catch (e) {
        if (isNetworkError(e)) {
          await keepForLater(product, null, existing.id);
          return;
        }
        setState(key, "error");
        props.setError(e instanceof Error ? e.message : t("inventory.lines_save_error"));
      }
      return;
    }
    const qty = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(qty) || qty < 0) {
      setState(key, "error");
      props.setError(t("inv.invalid_qty", { product: product.product_name }));
      return;
    }
    if (existing && Number(existing.qty_value) === qty && saveStates[key] !== "error") {
      clearDraft(key);
      return;
    }
    setState(key, "saving");
    try {
      const result = await saveInventorySessionLines({
        token: props.token,
        siteCode: props.siteCode,
        sessionId: session.id,
        lines: [{ stock_point: currentPoint, supplier_product: product.supplier_product, qty_value: qty.toFixed(3), qty_unit: product.qty_unit }],
      });
      // An older value waiting for the network must not be sent after this one.
      await dropQueuedCount(waitingKey);
      setPendingCount((await queuedCounts(props.siteCode, session.id)).length);
      const saved = result.lines[0];
      if (saved) setLines((prev) => ({ ...prev, [key]: saved }));
      clearDraft(key);
      setState(key, "saved");
      // The network is back: send what was waiting.
      if (pendingCount > 0) void sendQueue(session.id).catch(() => undefined);
    } catch (e) {
      if (isNetworkError(e)) {
        clearDraft(key);
        await keepForLater(product, qty.toFixed(3), existing?.id ?? null);
        return;
      }
      setState(key, "error");
      props.setError(e instanceof Error ? e.message : t("inventory.lines_save_error"));
    }
  }

  function addProduct(product: InventorySuggestedProduct) {
    const bucket = currentPoint ?? UNPLACED;
    setAdded((prev) => {
      const current = prev[bucket] ?? [];
      if (current.some((item) => productKey(item) === productKey(product))) return prev;
      return { ...prev, [bucket]: [...current, product] };
    });
    setSearch("");
    setResults([]);
    setTimeout(() => inputs.current[lineKey(currentPoint, product)]?.focus(), 150);
  }

  if (loading) {
    return (
      <>
        <ScreenHeader title={t("inventory.title")} />
        <ActivityIndicator color={COLORS.primary} style={{ marginTop: 24 }} />
      </>
    );
  }

  if (!session) {
    return (
      <>
        {/* Zones and points are set up in CookOps: reload them without leaving the screen. */}
        <ScreenHeader title={t("inventory.title")} onRefresh={() => void load()} />
      <View style={appStyles.card}>
        <Text style={appStyles.listEmpty}>{loadFailed ? t("inventory.load_error") : points.length ? t("inv.none_open") : t("inv.no_structure")}</Text>
        {points.length && !loadFailed ? (
          <Pressable style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined]} onPress={() => void startInventory()} disabled={creating}>
            <Text style={appStyles.buttonText}>{creating ? t("inventory.processing") : t("inv.start")}</Text>
          </Pressable>
        ) : null}
      </View>
      </>
    );
  }

  const chip = (active: boolean) => ({ pressed }: { pressed: boolean }) => [
    appStyles.tabButton,
    active ? appStyles.tabButtonActive : undefined,
    pressed ? appStyles.tabButtonPressed : undefined,
  ];

  return (
    <>
      <ScreenHeader title={t("inventory.title")} subtitle={session.label || undefined} onRefresh={() => void load()} />
      {openSessions.length > 1 ? (
        <View style={appStyles.tabsRow}>
          {openSessions.map((row) => (
            <Pressable key={row.id} style={chip(row.id === session.id)} onPress={() => void loadSession(row)}>
              <Text style={[appStyles.tabText, row.id === session.id ? appStyles.tabTextActive : undefined]}>
                {row.label || new Date(row.started_at).toLocaleDateString()}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {session.sector ? (
        <View style={appStyles.boxTodo}>
          <Text style={appStyles.warn}>{t("inv.partial_session")}</Text>
        </View>
      ) : null}
      {pendingCount > 0 ? (
        <Pressable accessibilityRole="button" style={appStyles.boxTodo} onPress={() => void sendQueue(session.id).catch(() => undefined)}>
          <Text style={appStyles.warn}>{t("inv.pending", { count: pendingCount })}</Text>
        </Pressable>
      ) : null}
      <View style={appStyles.card}>
      {finishing ? (
        <>
          <Text style={appStyles.sectionTitle}>{t("inv.summary_title")}</Text>
          {route.map((step) => {
            const progress = progressOf(step.point === UNPLACED ? null : step.point);
            const complete = progress.total > 0 && progress.done === progress.total;
            return (
              <Pressable
                key={step.point}
                style={({ pressed }) => [appStyles.listItem, appStyles.listItemInCard, pressed ? appStyles.tabButtonPressed : undefined]}
                onPress={() => goTo(step)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={appStyles.listTitle}>{step.name}</Text>
                  {progress.missing.length ? (
                    <Text style={appStyles.listMeta} numberOfLines={2}>
                      {t("inv.summary_missing", {
                        count: progress.missing.length,
                        products: progress.missing.slice(0, 3).map((product) => displayProductName(product.product_name)).join(", "),
                      })}
                    </Text>
                  ) : null}
                </View>
                <Text style={[complete ? appStyles.success : progress.total ? appStyles.warn : appStyles.muted, { fontWeight: "700" }]}>
                  {progress.total ? `${progress.done}/${progress.total}${complete ? " ✓" : ""}` : "–"}
                </Text>
              </Pressable>
            );
          })}
          <Text style={appStyles.muted}>{t("inv.summary_zero")}</Text>
          {pendingCount > 0 ? <Text style={appStyles.warn}>{t("inv.summary_pending", { count: pendingCount })}</Text> : null}
          <Text style={appStyles.infoText}>{t("inv.summary_close")}</Text>
          <Pressable
            style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
            onPress={() => setFinishing(false)}
          >
            <Text style={appStyles.buttonSecondaryText}>{t("inv.summary_back")}</Text>
          </Pressable>
        </>
      ) : (
        <>

      <Text style={appStyles.label}>{t("inv.zone")}</Text>
      {/* One line whatever the number of zones (buttons pushed the count far down the screen). */}
      <ChoiceSelect
        value={zoneId}
        options={sectors.map((sector) => ({ value: sector.id, label: sector.name }))}
        onChange={selectZone}
        title={t("inv.zone")}
        placeholder={t("inv.choose_zone")}
        cancelLabel={t("inv.cancel")}
      />

      <Text style={appStyles.label}>{t("inv.point")}</Text>
      <View style={appStyles.tabsRow}>
        {zonePoints.map((point) => (
          <Pressable key={point.id} style={chip(pointId === point.id)} onPress={() => setPointId(point.id)}>
            <Text style={[appStyles.tabText, pointId === point.id ? appStyles.tabTextActive : undefined]}>{pointLabel(point.id, point.name)}</Text>
          </Pressable>
        ))}
        {unplacedCount > 0 ? (
          <Pressable style={chip(pointId === UNPLACED)} onPress={() => setPointId(UNPLACED)}>
            <Text style={[appStyles.tabText, pointId === UNPLACED ? appStyles.tabTextActive : undefined]}>{t("inv.unplaced", { count: unplacedCount })}</Text>
          </Pressable>
        ) : null}
      </View>

      {pointId ? (
        <>
          <View style={{ gap: 6 }}>
            <Text style={appStyles.listTitle}>{t("inv.progress", { done: countedHere, total: rows.length })}</Text>
            <View style={{ height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: COLORS.primarySoft }}>
              <View style={{ height: 8, backgroundColor: COLORS.ok, width: `${rows.length ? Math.round((countedHere / rows.length) * 100) : 0}%` }} />
            </View>
          </View>
          {/* Search above the list: below it, the suggestions ended up under the keyboard. */}
          <Text style={appStyles.label}>{t("inv.add_product")}</Text>
          <TextInput
            style={appStyles.input}
            value={search}
            onChangeText={setSearch}
            placeholder={t("inv.search_placeholder")}
            placeholderTextColor={COLORS.placeholder}
          />
          {results.map((product) => (
            <Pressable key={productKey(product)} style={({ pressed }) => [appStyles.listItem, appStyles.listItemInCard, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => addProduct(product)}>
              <View style={{ flex: 1 }}>
                <Text style={appStyles.listTitle}>{displayProductName(product.product_name)}</Text>
                <Text style={appStyles.listMeta}>{[product.supplier_code, product.supplier_name, product.qty_unit].filter(Boolean).join(" · ")}</Text>
              </View>
              <Icon name="plus" size={22} />
            </Pressable>
          ))}

          {rows.length === 0 ? <Text style={appStyles.muted}>{t("inv.point_empty")}</Text> : null}
          {rows.map((product) => {
            const key = lineKey(currentPoint, product);
            const line = lines[key];
            const value = drafts[key] ?? (line ? formatQuantity(line.qty_value, language) : "");
            const state = drafts[key] !== undefined ? undefined : saveStates[key] ?? (line ? "saved" : undefined);
            return (
              <View key={key} style={[appStyles.draftRow, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={appStyles.listTitle} numberOfLines={2}>
                    {displayProductName(product.product_name)}
                  </Text>
                  {product.supplier_code ? (
                    <Text style={appStyles.listMeta} numberOfLines={1}>
                      {product.supplier_code}
                    </Text>
                  ) : null}
                </View>
                <TextInput
                  ref={(ref) => {
                    inputs.current[key] = ref;
                  }}
                  style={[appStyles.input, { width: 92, minHeight: 56, textAlign: "right", fontSize: 22, fontWeight: "700", paddingHorizontal: 10 }]}
                  value={value}
                  onChangeText={(text) => setDrafts((prev) => ({ ...prev, [key]: text }))}
                  onBlur={() => void saveRow(product)}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  placeholder="–"
                  placeholderTextColor={COLORS.placeholder}
                  selectTextOnFocus
                />
                <Text style={[appStyles.listTitle, { width: 28 }]}>{product.qty_unit}</Text>
                <Text style={[state === "error" ? appStyles.critical : state === "pending" ? appStyles.warn : appStyles.success, { width: 18, fontSize: 16, fontWeight: "700" }]}>
                  {state === "saving" ? "…" : state === "error" ? "!" : state === "pending" ? "⏳" : state === "saved" ? "✓" : ""}
                </Text>
              </View>
            );
          })}

          {nextStep ? (
            <Pressable style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined]} onPress={() => goTo(nextStep)}>
              <Text style={appStyles.buttonText}>{t("inv.next_point", { point: nextStep.name })}</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <Text style={appStyles.muted}>{t("inv.choose_point")}</Text>
      )}

      <Pressable
        style={({ pressed }) =>
          nextStep && pointId
            ? [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]
            : [appStyles.button, pressed ? appStyles.buttonPressed : undefined]
        }
        onPress={() => {
          setFinishing(true);
          props.scrollToTop?.();
        }}
      >
        <Text style={nextStep && pointId ? appStyles.buttonSecondaryText : appStyles.buttonText}>{t("inv.finish")}</Text>
      </Pressable>
        </>
      )}
      </View>
    </>
  );
}
