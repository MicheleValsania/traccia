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
import { displayProductName, formatQuantity } from "../format";
import { useI18n } from "../i18n";
import { appStyles } from "../styles";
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
};

/**
 * Blind count: the phone only records what is physically there, point by point.
 * No theoretical stock, no differences, no closing: the chef reviews and closes in CookOps.
 */

const UNPLACED = "__unplaced__";
type SaveState = "saving" | "saved" | "error";

const productKey = (product: { supplier_product: string; qty_unit: string }) => `${product.supplier_product}|${product.qty_unit.toLowerCase()}`;
const lineKey = (point: string | null, product: { supplier_product: string; qty_unit: string }) => `${point ?? UNPLACED}|${productKey(product)}`;

export function InventoryScreen(props: Props) {
  const { t, language } = useI18n();
  const [loading, setLoading] = React.useState(true);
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
  const inputs = React.useRef<Record<string, TextInput | null>>({});

  const loadSession = React.useCallback(
    async (target: InventorySession) => {
      const [detail, nextSuggestions] = await Promise.all([
        fetchInventorySessionDetail(props.token, props.siteCode, target.id),
        fetchInventorySessionSuggestions(props.token, props.siteCode, target.id),
      ]);
      const next: Record<string, InventorySessionLine> = {};
      for (const line of detail.lines ?? []) next[lineKey(line.stock_point ?? null, line)] = line;
      setSession(detail);
      setLines(next);
      setSuggestions(nextSuggestions);
      setDrafts({});
      setSaveStates({});
      setAdded({});
    },
    [props.token, props.siteCode],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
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
      props.setError(e instanceof Error ? e.message : t("inventory.load_error"));
    } finally {
      setLoading(false);
    }
  }, [props.token, props.siteCode, loadSession]);

  React.useEffect(() => {
    void load();
  }, [load]);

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
  const countedHere = rows.filter((product) => lines[lineKey(currentPoint, product)]).length;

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

  async function saveRow(product: InventorySuggestedProduct) {
    if (!session) return;
    const key = lineKey(currentPoint, product);
    const raw = drafts[key];
    if (raw === undefined) return;
    const existing = lines[key];
    const trimmed = raw.trim();
    if (trimmed === "") {
      clearDraft(key);
      if (!existing?.id) return;
      setState(key, "saving");
      try {
        await deleteInventorySessionLine({ token: props.token, siteCode: props.siteCode, sessionId: session.id, lineId: existing.id });
        setLines((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setState(key, null);
      } catch (e) {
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
    if (existing && Number(existing.qty_value) === qty) {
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
      const saved = result.lines[0];
      if (saved) setLines((prev) => ({ ...prev, [key]: saved }));
      clearDraft(key);
      setState(key, "saved");
    } catch (e) {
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
      <View style={appStyles.card}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!session) {
    return (
      <View style={appStyles.card}>
        <Text style={appStyles.sectionTitle}>{t("inventory.title")}</Text>
        <Text style={appStyles.muted}>{points.length ? t("inv.none_open") : t("inv.no_structure")}</Text>
        {points.length ? (
          <Pressable style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined]} onPress={() => void startInventory()} disabled={creating}>
            <Text style={appStyles.buttonText}>{creating ? t("inventory.processing") : t("inv.start")}</Text>
          </Pressable>
        ) : null}
        {/* Zones and points are set up in CookOps: reload them without leaving the screen. */}
        <Pressable
          style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
          onPress={() => void load()}
        >
          <Text style={appStyles.buttonSecondaryText}>{t("inv.refresh")}</Text>
        </Pressable>
      </View>
    );
  }

  const chip = (active: boolean) => ({ pressed }: { pressed: boolean }) => [
    appStyles.tabButton,
    active ? appStyles.tabButtonActive : undefined,
    pressed ? appStyles.tabButtonPressed : undefined,
  ];

  return (
    <View style={appStyles.card}>
      <Text style={appStyles.sectionTitle} numberOfLines={1}>
        {session.label || t("inventory.title")}
      </Text>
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
      {session.sector ? <Text style={appStyles.warn}>{t("inv.partial_session")}</Text> : null}
        <Pressable
          style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
          onPress={() => void load()}
        >
          <Text style={appStyles.buttonSecondaryText}>{t("inv.refresh")}</Text>
        </Pressable>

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
            <Text style={[appStyles.tabText, pointId === point.id ? appStyles.tabTextActive : undefined]}>{point.name}</Text>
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
          <Text style={appStyles.infoText}>{t("inv.progress", { done: countedHere, total: rows.length })}</Text>
          {/* Search above the list: below it, the suggestions ended up under the keyboard. */}
          <Text style={appStyles.label}>{t("inv.add_product")}</Text>
          <TextInput
            style={appStyles.input}
            value={search}
            onChangeText={setSearch}
            placeholder={t("inv.search_placeholder")}
            placeholderTextColor="#8aa29e"
          />
          {results.map((product) => (
            <Pressable key={productKey(product)} style={({ pressed }) => [appStyles.listItem, pressed ? appStyles.tabButtonPressed : undefined]} onPress={() => addProduct(product)}>
              <View style={{ flex: 1 }}>
                <Text style={appStyles.listTitle}>{displayProductName(product.product_name)}</Text>
                <Text style={appStyles.listMeta}>{[product.supplier_code, product.supplier_name, product.qty_unit].filter(Boolean).join(" · ")}</Text>
              </View>
              <Text style={appStyles.linkText}>+</Text>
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
                  style={[appStyles.input, { width: 86, textAlign: "right", fontSize: 18 }]}
                  value={value}
                  onChangeText={(text) => setDrafts((prev) => ({ ...prev, [key]: text }))}
                  onEndEditing={() => void saveRow(product)}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  placeholder="–"
                  placeholderTextColor="#8aa29e"
                  selectTextOnFocus
                />
                <Text style={[appStyles.listMeta, { width: 26 }]}>{product.qty_unit}</Text>
                <Text style={[state === "error" ? appStyles.critical : appStyles.success, { width: 16, fontSize: 16, fontWeight: "700" }]}>
                  {state === "saving" ? "…" : state === "error" ? "!" : state === "saved" ? "✓" : ""}
                </Text>
              </View>
            );
          })}

        </>
      ) : (
        <Text style={appStyles.muted}>{t("inv.choose_point")}</Text>
      )}

    </View>
  );
}
