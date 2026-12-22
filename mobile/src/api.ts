import {
  ActiveLotSearchItem,
  AlertItem,
  ColdPoint,
  ColdSector,
  FreezeCycle,
  FreezeLimits,
  HaccpSchedule,
  InventoryProduct,
  InventorySector,
  InventorySession,
  InventorySessionLine,
  InventoryStockPoint,
  InventorySuggestions,
  LabelPrintJob,
  LabelProfile,
  MeResponse,
  ReceptionDelivery,
  TemperatureCaptureResponse,
  TemperaturePreviewResponse,
  TemperatureReading,
  TemperatureRoute,
} from "./types";
import { Platform } from "react-native";

import { translate } from "./i18n";
import { clearPerson, isKitchenMode, requirePerson } from "./kitchen";

export type AlertResolutionReason = Exclude<AlertItem["resolved_reason"], "" | undefined | null>;

function buildApiBase(): string {
  const raw = (process.env.EXPO_PUBLIC_API_BASE || "").trim();
  if (!raw) {
    console.warn(
      "EXPO_PUBLIC_API_BASE non impostato: uso fallback locale http://127.0.0.1:8000/api",
    );
    return "http://127.0.0.1:8000/api";
  }
  const normalized = raw.replace(/\/+$/, "");
  // A bare host gets "/api"; an address whose path already goes through /api (".../api" or the merged
  // CookOps backend ".../api/traccia") is used as is.
  const path = normalized.replace(/^[a-z]+:\/\/[^/]+/i, "");
  return /^\/api(\/|$)/.test(path) ? normalized : `${normalized}/api`;
}

export const API_BASE = buildApiBase();

function buildCookOpsApiBase(): string {
  return (process.env.EXPO_PUBLIC_COOKOPS_API_BASE || "https://api.chefside.fr/api/v1")
    .trim()
    .replace(/\/+$/, "");
}

export const COOKOPS_API_BASE = buildCookOpsApiBase();

function withAuth(token: string, init?: RequestInit): RequestInit {
  return {
    ...(init || {}),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((init?.headers as Record<string, string>) || {}),
    },
  };
}

/**
 * Every call to Traccia goes through here. On the shared kitchen phone, a change (anything but a read)
 * is signed by a person: their short session replaces the phone's own, which can only read.
 */
async function request(url: string, init?: RequestInit): Promise<Response> {
  const method = String(init?.method || "GET").toUpperCase();
  if (!isKitchenMode() || method === "GET" || method === "HEAD") {
    return fetch(url, init);
  }
  const person = await requirePerson();
  const headers = { ...((init?.headers as Record<string, string>) || {}), Authorization: `Bearer ${person.token}` };
  const response = await fetch(url, { ...(init || {}), headers });
  if (response.status === 401) {
    // Session over or person deactivated: the next change asks for the PIN again.
    clearPerson();
  }
  return response;
}

/** Error carrying the HTTP status, so callers can tell an expired session (401) from a network problem. */
export class ApiStatusError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function loginToken(email: string, password: string, remember = false): Promise<string> {
  let response: Response;
  try {
    response = await fetch(
      `${COOKOPS_API_BASE}/auth/login`,
      withAuth("", { method: "POST", body: JSON.stringify({ email: email.trim(), password, remember }) }),
    );
  } catch (error) {
    throw new Error(translate("api.login_unreachable", { value: `${COOKOPS_API_BASE}/auth/login` }));
  }
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { detail?: string; non_field_errors?: string[] };
      detail = body.detail || (body.non_field_errors && body.non_field_errors[0]) || "";
    } catch {
      detail = (await response.text()).trim();
    }
    throw new Error(translate("api.login_failed", { status: response.status, detail: detail ? `: ${detail}` : "" }));
  }
  const body = (await response.json()) as { token: string };
  return body.token;
}

export async function fetchMe(token: string): Promise<MeResponse> {
  const response = await request(`${API_BASE}/auth/me`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new ApiStatusError(details || translate("api.me_failed"), response.status);
  }
  return (await response.json()) as MeResponse;
}

export async function fetchInventorySectors(token: string, siteCode: string): Promise<InventorySector[]> {
  const response = await request(`${API_BASE}/inventory/sectors?site_code=${encodeURIComponent(siteCode)}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento settori inventario fallito.");
  }
  return (await response.json()) as InventorySector[];
}

export async function fetchInventoryStockPoints(token: string, siteCode: string, sectorId?: string): Promise<InventoryStockPoint[]> {
  const query = new URLSearchParams({ site_code: siteCode });
  if (sectorId) query.set("sector_id", sectorId);
  const response = await request(`${API_BASE}/inventory/stock-points?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento punti stock fallito.");
  }
  return (await response.json()) as InventoryStockPoint[];
}

export async function fetchInventoryProducts(
  token: string,
  siteCode: string,
  params?: { q?: string; category?: string; supplierId?: string },
): Promise<InventoryProduct[]> {
  const query = new URLSearchParams({ site_code: siteCode });
  if (params?.q) query.set("q", params.q);
  if (params?.category) query.set("category", params.category);
  if (params?.supplierId) query.set("supplier_id", params.supplierId);
  const response = await request(`${API_BASE}/inventory/products?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento prodotti inventario fallito.");
  }
  const body = (await response.json()) as { results?: InventoryProduct[] };
  return Array.isArray(body.results) ? body.results : [];
}

export async function fetchInventorySessions(token: string, siteCode: string): Promise<InventorySession[]> {
  const response = await request(`${API_BASE}/inventory/sessions?site_code=${encodeURIComponent(siteCode)}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento sessioni inventario fallito.");
  }
  return (await response.json()) as InventorySession[];
}

export async function createInventorySession(params: {
  token: string;
  siteCode: string;
  sectorId?: string;
  label?: string;
  countScope?: "site" | "sector" | "point";
}): Promise<InventorySession> {
  const response = await request(
    `${API_BASE}/inventory/sessions`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        sector_id: params.sectorId || null,
        label: params.label || null,
        count_scope: params.countScope || "sector",
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Creazione sessione inventario fallita.");
  }
  return (await response.json()) as InventorySession;
}

export async function fetchInventorySessionDetail(token: string, siteCode: string, sessionId: string): Promise<InventorySession> {
  const response = await request(
    `${API_BASE}/inventory/sessions/${encodeURIComponent(sessionId)}?site_code=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento dettaglio sessione inventario fallito.");
  }
  return (await response.json()) as InventorySession;
}

export async function saveInventorySessionLines(params: {
  token: string;
  siteCode: string;
  sessionId: string;
  lines: Array<{
    stock_point?: string | null;
    supplier_product: string;
    qty_value: string;
    qty_unit: string;
    line_order?: number;
  }>;
}): Promise<{ saved_count: number; lines: InventorySessionLine[] }> {
  const response = await request(
    `${API_BASE}/inventory/sessions/${encodeURIComponent(params.sessionId)}/lines/bulk-upsert`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        lines: params.lines,
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Salvataggio righe inventario fallito.");
  }
  return (await response.json()) as { saved_count: number; lines: InventorySessionLine[] };
}

export async function fetchInventorySessionSuggestions(token: string, siteCode: string, sessionId: string): Promise<InventorySuggestions> {
  const response = await request(
    `${API_BASE}/inventory/sessions/${encodeURIComponent(sessionId)}/suggestions?site_code=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || translate("inventory.load_error"));
  }
  return (await response.json()) as InventorySuggestions;
}

export async function deleteInventorySessionLine(params: { token: string; siteCode: string; sessionId: string; lineId: string }): Promise<void> {
  const response = await request(
    `${API_BASE}/inventory/sessions/${encodeURIComponent(params.sessionId)}/lines/${encodeURIComponent(params.lineId)}?site_code=${encodeURIComponent(params.siteCode)}`,
    withAuth(params.token, { method: "DELETE" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new ApiStatusError(details || translate("inventory.lines_save_error"), response.status);
  }
}

export async function fetchHaccpSectors(token: string, siteCode: string): Promise<ColdSector[]> {
  const response = await request(
    `${API_BASE}/v1/haccp/sectors/?site=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento settori HACCP fallito.");
  }
  const body = (await response.json()) as { results?: Array<Record<string, unknown>> };
  return Array.isArray(body.results)
    ? body.results.map((row) => ({
        id: String(row.id ?? ""),
        site_code: String(row.site_code ?? siteCode),
        name: String(row.name ?? ""),
        sort_order: Number(row.sort_order ?? 0),
        is_active: row.is_active !== false,
        created_at: "",
        updated_at: "",
      }))
    : [];
}

export async function fetchHaccpColdPoints(token: string, siteCode: string, sectorId?: string): Promise<ColdPoint[]> {
  const query = new URLSearchParams({ site: siteCode });
  if (sectorId) query.set("sector", sectorId);
  const response = await request(`${API_BASE}/v1/haccp/cold-points/?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento punti freddo HACCP fallito.");
  }
  const body = (await response.json()) as { results?: Array<Record<string, unknown>> };
  return Array.isArray(body.results)
    ? body.results.map((row) => ({
        id: String(row.id ?? ""),
        site_code: String(row.site_code ?? siteCode),
        sector_id: String(row.sector ?? ""),
        sector_name: String(row.sector_label ?? ""),
        name: String(row.name ?? row.cold_point_label ?? ""),
        device_type: String(row.equipment_type ?? "OTHER") as ColdPoint["device_type"],
        sort_order: Number(row.sort_order ?? 0),
        min_temp_celsius: row.min_temp_celsius == null ? null : String(row.min_temp_celsius),
        max_temp_celsius: row.max_temp_celsius == null ? null : String(row.max_temp_celsius),
        is_active: row.is_active !== false,
        created_at: "",
        updated_at: "",
      }))
    : [];
}

export async function fetchHaccpSchedules(
  token: string,
  siteCode: string,
  taskType?: "label_print" | "temperature_register" | "cleaning",
  window?: { from: string; to: string },
): Promise<HaccpSchedule[]> {
  const query = new URLSearchParams({ site: siteCode, ...(window ?? {}) });
  if (taskType) query.set("task_type", taskType);
  const response = await request(`${API_BASE}/v1/haccp/schedules/?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento planning HACCP fallito.");
  }
  const body = (await response.json()) as { results?: Array<Record<string, unknown>> };
  return Array.isArray(body.results)
    ? body.results.map((row) => ({
        id: String(row.id ?? ""),
        site: String(row.site ?? ""),
        site_code: String(row.site_code ?? siteCode),
        task_type: String(row.task_type ?? "cleaning") as HaccpSchedule["task_type"],
        title: String(row.title ?? ""),
        area: row.area == null ? null : String(row.area),
        sector: row.sector == null ? null : String(row.sector),
        sector_code: String(row.sector_code ?? ""),
        sector_label: String(row.sector_label ?? ""),
        cold_point: row.cold_point == null ? null : String(row.cold_point),
        cold_point_code: String(row.cold_point_code ?? ""),
        cold_point_label: String(row.cold_point_label ?? ""),
        equipment_type: String(row.equipment_type ?? "") as HaccpSchedule["equipment_type"],
        starts_at: String(row.starts_at ?? ""),
        ends_at: row.ends_at == null ? null : String(row.ends_at),
        recurrence_rule: (row.recurrence_rule ?? {}) as Record<string, unknown>,
        status: String(row.status ?? "planned") as HaccpSchedule["status"],
        metadata: (row.metadata ?? {}) as Record<string, unknown>,
        completed_at: row.completed_at == null ? null : String(row.completed_at),
        completed_by_name: row.completed_by_name == null ? null : String(row.completed_by_name),
      }))
    : [];
}

export async function updateHaccpScheduleStatus(
  token: string,
  scheduleId: string,
  statusValue: HaccpSchedule["status"],
): Promise<HaccpSchedule> {
  const response = await request(
    `${API_BASE}/v1/haccp/schedules/${scheduleId}/`,
    withAuth(token, { method: "PATCH", body: JSON.stringify({ status: statusValue }) }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Aggiornamento schedule HACCP fallito.");
  }
  return (await response.json()) as HaccpSchedule;
}

/** Report a problem (non-conformity). On the kitchen phone it is signed by the person who types their PIN. */
export async function reportNonConformity(
  token: string,
  params: { siteCode: string; source: "cleaning" | "manual"; title: string; description: string; immediateAction: string; scheduleId?: string },
): Promise<{ id: string }> {
  const response = await request(
    `${API_BASE}/v1/haccp/non-conformities/`,
    withAuth(token, {
      method: "POST",
      body: JSON.stringify({
        site: params.siteCode,
        source: params.source,
        title: params.title,
        description: params.description,
        immediate_action: params.immediateAction,
        schedule: params.scheduleId,
      }),
    }),
  );
  if (!response.ok) {
    throw new ApiStatusError(translate("problem.error"), response.status);
  }
  return (await response.json()) as { id: string };
}

export async function fetchActiveLotsSearch(params: {
  token: string;
  siteCode: string;
  q?: string;
  fromDate?: string;
  toDate?: string;
  category?: string;
  /** Only lots of this product (the label model's). */
  ficheProduct?: string;
  limit?: number;
}): Promise<ActiveLotSearchItem[]> {
  const query = new URLSearchParams({ site_code: params.siteCode });
  if (params.q) query.set("q", params.q);
  if (params.ficheProduct) query.set("fiche_product", params.ficheProduct);
  if (params.fromDate) query.set("from_date", params.fromDate);
  if (params.toDate) query.set("to_date", params.toDate);
  if (params.category) query.set("category", params.category);
  query.set("limit", String(params.limit ?? 30));

  const response = await request(`${API_BASE}/lots/active-search?${query.toString()}`, withAuth(params.token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Ricerca lotti attivi fallita.");
  }
  return (await response.json()) as ActiveLotSearchItem[];
}

export async function fetchLabelProfiles(token: string, siteCode: string): Promise<LabelProfile[]> {
  const response = await request(
    `${API_BASE}/labels/profiles?site_code=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento profili etichetta fallito.");
  }
  return (await response.json()) as LabelProfile[];
}

export async function createLabelProfile(params: {
  token: string;
  siteCode: string;
  name: string;
  category?: string;
  templateType?: "RAW_MATERIAL" | "PREPARATION" | "TRANSFORMATION";
  shelfLifeValue?: number;
  shelfLifeUnit?: "hours" | "days" | "months";
  packaging?: string;
  storageInstructions?: string;
  allergenText?: string;
  isActive?: boolean;
}): Promise<LabelProfile> {
  const response = await request(
    `${API_BASE}/labels/profiles`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        name: params.name,
        category: params.category || "",
        template_type: params.templateType || "PREPARATION",
        shelf_life_value: params.shelfLifeValue ?? 1,
        shelf_life_unit: params.shelfLifeUnit || "days",
        packaging: params.packaging || "",
        storage_instructions: params.storageInstructions || "",
        allergen_text: params.allergenText || "",
        is_active: params.isActive ?? true,
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Creazione profilo etichetta fallita.");
  }
  return (await response.json()) as LabelProfile;
}

export async function updateLabelProfile(params: {
  token: string;
  profileId: string;
  name?: string;
  category?: string;
  templateType?: "RAW_MATERIAL" | "PREPARATION" | "TRANSFORMATION";
  shelfLifeValue?: number;
  shelfLifeUnit?: "hours" | "days" | "months";
  packaging?: string;
  storageInstructions?: string;
  allergenText?: string;
  isActive?: boolean;
}): Promise<LabelProfile> {
  const body: Record<string, unknown> = {};
  if (params.name !== undefined) body.name = params.name;
  if (params.category !== undefined) body.category = params.category;
  if (params.templateType !== undefined) body.template_type = params.templateType;
  if (params.shelfLifeValue !== undefined) body.shelf_life_value = params.shelfLifeValue;
  if (params.shelfLifeUnit !== undefined) body.shelf_life_unit = params.shelfLifeUnit;
  if (params.packaging !== undefined) body.packaging = params.packaging;
  if (params.storageInstructions !== undefined) body.storage_instructions = params.storageInstructions;
  if (params.allergenText !== undefined) body.allergen_text = params.allergenText;
  if (params.isActive !== undefined) body.is_active = params.isActive;

  const response = await request(
    `${API_BASE}/labels/profiles/${params.profileId}`,
    withAuth(params.token, { method: "PUT", body: JSON.stringify(body) }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Aggiornamento profilo etichetta fallito.");
  }
  return (await response.json()) as LabelProfile;
}

export async function requestLabelPrint(params: {
  token: string;
  siteCode: string;
  profileId: string;
  lotId?: string;
  copies: number;
  /** ISO time of the preparation (default: now, on the server). */
  producedAt?: string;
  labelName?: string;
  originLotIds?: string[];
  /** Origin lots whose last pieces this label takes (finished for this point). */
  lastPiecesLotIds?: string[];
  /** THAW labels: fridge, cooking, other. */
  thawMode?: string;
  /** Entered after the fact (paper record, handwritten label): why. */
  lateEntryReason?: string;
}): Promise<LabelPrintJob> {
  const response = await request(
    `${API_BASE}/labels/print`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        profile_id: params.profileId,
        lot_id: params.lotId || undefined,
        copies: params.copies,
        produced_at: params.producedAt || undefined,
        label_name: params.labelName || undefined,
        origin_lot_ids: params.originLotIds?.length ? params.originLotIds : undefined,
        last_pieces_lot_ids: params.lastPiecesLotIds?.length ? params.lastPiecesLotIds : undefined,
        thaw_mode: params.thawMode || undefined,
        late_entry_reason: params.lateEntryReason || undefined,
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Richiesta stampa etichette fallita.");
  }
  const body = (await response.json()) as { print_job: LabelPrintJob };
  return body.print_job;
}

/** «Finished» everywhere: no piece left (consumed), thrown away or sent back. */
export async function closeLot(token: string, siteCode: string, lotId: string, outcome: "consumed" | "discarded" | "returned") {
  const response = await request(
    `${API_BASE}/lots/${lotId}/close`,
    withAuth(token, { method: "POST", body: JSON.stringify({ site_code: siteCode, outcome }) }),
  );
  if (!response.ok) throw new Error((await response.text()) || translate("labels.close_error"));
  return response.json();
}

/** Freezing cycles of the site still open (FREEZE labels of the last 7 days without an end). */
export async function fetchOpenFreezeCycles(token: string, siteCode: string): Promise<{ results: FreezeCycle[]; limits: FreezeLimits }> {
  const response = await request(
    `${API_BASE}/labels/freeze-cycles?site_code=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) throw new Error((await response.text()) || translate("freeze.load_error"));
  return response.json();
}

/** End of a freezing cycle with the core temperature read by hand. */
export async function endFreezeCycle(params: { token: string; siteCode: string; jobId: string; coreTempC: string; immediateAction?: string }) {
  const response = await request(
    `${API_BASE}/labels/jobs/${params.jobId}/freeze-cycle`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({ site_code: params.siteCode, core_temp_c: params.coreTempC, immediate_action: params.immediateAction || undefined }),
    }),
  );
  if (!response.ok) throw new Error((await response.text()) || translate("freeze.save_error"));
  return (await response.json()) as { id: string; freeze: FreezeCycle["freeze"] };
}

export function reportCsvUrl(siteCode: string): string {
  return `${API_BASE}/reports/lots.csv?site_code=${encodeURIComponent(siteCode)}`;
}

export function reportPdfUrl(siteCode: string): string {
  return `${API_BASE}/reports/lots.pdf?site_code=${encodeURIComponent(siteCode)}`;
}

export function reportTemperatureCsvUrl(siteCode: string): string {
  return `${API_BASE}/reports/temperatures.csv?site_code=${encodeURIComponent(siteCode)}`;
}

export async function fetchAlerts(token: string, siteCode: string): Promise<AlertItem[]> {
  const response = await request(
    `${API_BASE}/alerts?site_code=${siteCode}&due_only=1&include_resolved=0`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    throw new Error("Caricamento alert fallito.");
  }
  return (await response.json()) as AlertItem[];
}

export async function captureTemperaturePreview(params: {
  token: string;
  siteCode: string;
  fileName: string;
  fileMimeType: string;
  fileBase64: string;
  deviceLabel?: string;
  deviceType?: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  coldPointId?: string;
}): Promise<TemperaturePreviewResponse> {
  const payload = {
    site_code: params.siteCode,
    file_name: params.fileName,
    file_mime_type: params.fileMimeType,
    file_b64: params.fileBase64,
    device_label: params.deviceLabel || "",
    device_type: params.deviceType || undefined,
    cold_point_id: params.coldPointId || undefined,
  };
  const response = await request(
    `${API_BASE}/temperatures/capture-preview`,
    withAuth(params.token, { method: "POST", body: JSON.stringify(payload) }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Anteprima OCR temperatura fallita.");
  }
  return (await response.json()) as TemperaturePreviewResponse;
}

export async function confirmTemperatureReading(params: {
  token: string;
  siteCode: string;
  coldPointId?: string;
  deviceLabel?: string;
  deviceType?: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  confirmedTemperatureCelsius: string;
  source?: "OCR_PHOTO_CONFIRMED" | "MANUAL_PRESET" | "MANUAL_OUT_OF_RANGE";
  observedAt?: string;
  ocrProvider?: string;
  ocrConfidence?: number | null;
  ocrSuggestedTemperatureCelsius?: number;
  ocrWarnings?: string[];
  manualDeviationReason?: string;
  correctiveAction?: string;
}): Promise<TemperatureCaptureResponse> {
  const payload = {
    site_code: params.siteCode,
    cold_point_id: params.coldPointId || undefined,
    device_label: params.deviceLabel || "",
    device_type: params.deviceType || undefined,
    confirmed_temperature_celsius: params.confirmedTemperatureCelsius,
    source: params.source || undefined,
    observed_at: params.observedAt || undefined,
    ocr_provider: params.ocrProvider || "",
    ocr_confidence: params.ocrConfidence ?? undefined,
    ocr_suggested_temperature_celsius: params.ocrSuggestedTemperatureCelsius ?? undefined,
    ocr_warnings: params.ocrWarnings || [],
    manual_deviation_reason: params.manualDeviationReason || "",
    corrective_action: params.correctiveAction || "",
  };
  const response = await request(
    `${API_BASE}/temperatures/confirm`,
    withAuth(params.token, { method: "POST", body: JSON.stringify(payload) }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Conferma operatore fallita.");
  }
  return (await response.json()) as TemperatureCaptureResponse;
}

export async function fetchTemperatureReadings(
  token: string,
  siteCode: string,
  limit = 20,
  options?: { sectorId?: string; coldPointId?: string },
): Promise<TemperatureReading[]> {
  const query = new URLSearchParams({
    site_code: siteCode,
    limit: String(limit),
  });
  if (options?.sectorId) query.set("sector_id", options.sectorId);
  if (options?.coldPointId) query.set("cold_point_id", options.coldPointId);
  const response = await request(
    `${API_BASE}/temperatures?${query.toString()}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento storico temperature fallito.");
  }
  return (await response.json()) as TemperatureReading[];
}

export async function fetchColdSectors(token: string, siteCode: string): Promise<ColdSector[]> {
  const response = await request(
    `${API_BASE}/cold-sectors?site_code=${encodeURIComponent(siteCode)}`,
    withAuth(token, { method: "GET" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento settori freddo fallito.");
  }
  return (await response.json()) as ColdSector[];
}

export async function createColdSector(params: {
  token: string;
  siteCode: string;
  name: string;
  sortOrder?: number;
}): Promise<ColdSector> {
  const response = await request(
    `${API_BASE}/cold-sectors`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        name: params.name,
        sort_order: params.sortOrder ?? 0,
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Creazione settore fallita.");
  }
  return (await response.json()) as ColdSector;
}

export async function updateColdSector(params: {
  token: string;
  sectorId: string;
  name?: string;
  sortOrder?: number;
  isActive?: boolean;
}): Promise<ColdSector> {
  const response = await request(
    `${API_BASE}/cold-sectors/${params.sectorId}`,
    withAuth(params.token, {
      method: "PUT",
      body: JSON.stringify({
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.sortOrder !== undefined ? { sort_order: params.sortOrder } : {}),
        ...(params.isActive !== undefined ? { is_active: params.isActive } : {}),
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Modifica settore fallita.");
  }
  return (await response.json()) as ColdSector;
}

export async function fetchColdPoints(token: string, siteCode: string, sectorId?: string): Promise<ColdPoint[]> {
  const query = new URLSearchParams({ site_code: siteCode });
  if (sectorId) query.set("sector_id", sectorId);
  const response = await request(`${API_BASE}/cold-points?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento punti freddo fallito.");
  }
  return (await response.json()) as ColdPoint[];
}

export async function createColdPoint(params: {
  token: string;
  siteCode: string;
  sectorId: string;
  name: string;
  deviceType: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  sortOrder?: number;
}): Promise<ColdPoint> {
  const response = await request(
    `${API_BASE}/cold-points`,
    withAuth(params.token, {
      method: "POST",
      body: JSON.stringify({
        site_code: params.siteCode,
        sector_id: params.sectorId,
        name: params.name,
        device_type: params.deviceType,
        sort_order: params.sortOrder ?? 0,
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Creazione punto freddo fallita.");
  }
  return (await response.json()) as ColdPoint;
}

export async function updateColdPoint(params: {
  token: string;
  pointId: string;
  sectorId?: string;
  name?: string;
  deviceType?: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  sortOrder?: number;
  isActive?: boolean;
}): Promise<ColdPoint> {
  const response = await request(
    `${API_BASE}/cold-points/${params.pointId}`,
    withAuth(params.token, {
      method: "PUT",
      body: JSON.stringify({
        ...(params.sectorId !== undefined ? { sector_id: params.sectorId } : {}),
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.deviceType !== undefined ? { device_type: params.deviceType } : {}),
        ...(params.sortOrder !== undefined ? { sort_order: params.sortOrder } : {}),
        ...(params.isActive !== undefined ? { is_active: params.isActive } : {}),
      }),
    }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Modifica punto freddo fallita.");
  }
  return (await response.json()) as ColdPoint;
}

export async function deleteColdPoint(token: string, pointId: string): Promise<void> {
  const response = await request(
    `${API_BASE}/cold-points/${pointId}`,
    withAuth(token, { method: "DELETE" }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Eliminazione punto freddo fallita.");
  }
}

export async function fetchTemperatureRoutes(token: string, siteCode: string, sectorId?: string): Promise<TemperatureRoute[]> {
  const query = new URLSearchParams({ site_code: siteCode });
  if (sectorId) query.set("sector_id", sectorId);
  const response = await request(`${API_BASE}/temperature-routes?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento sequenze temperature fallito.");
  }
  return (await response.json()) as TemperatureRoute[];
}

export async function fetchTemperatureRouteSequence(token: string, routeId: string): Promise<TemperatureRoute> {
  const response = await request(`${API_BASE}/temperature-routes/${routeId}/sequence`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Caricamento sequenza route fallito.");
  }
  return (await response.json()) as TemperatureRoute;
}

export async function updateAlertStatus(
  token: string,
  alertId: string,
  status: "RESOLVED",
  resolvedReason: AlertResolutionReason,
): Promise<void> {
  const response = await request(
    `${API_BASE}/alerts/${alertId}/status`,
    withAuth(token, { method: "POST", body: JSON.stringify({ status, resolved_reason: resolvedReason }) }),
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(details || "Aggiornamento alert fallito.");
  }
}




// --- Shared kitchen phone (CookOps) ------------------------------------------------------------------

export type KitchenPeopleResponse = {
  device: { id: string; label: string; site_name: string | null };
  people: Array<{ id: string; first_name: string; last_name: string }>;
};

async function cookopsError(response: Response, fallbackKey: string): Promise<Error> {
  let code = "";
  try {
    const body = (await response.json()) as { code?: string };
    code = body.code || "";
  } catch {
    // Not JSON: keep the generic message.
  }
  const known = ["pin_invalid", "pin_locked", "role_forbidden", "unknown_site"];
  return new ApiStatusError(translate(known.includes(code) ? `kitchen.error.${code}` : fallbackKey), response.status);
}

/** Pair this phone as the kitchen phone, with the session of the manager signed in now. Returns the phone token. */
export async function pairKitchenPhone(token: string, siteCode: string, label: string): Promise<{ token: string; label: string }> {
  let response: Response;
  try {
    response = await fetch(
      `${COOKOPS_API_BASE}/kitchen/devices/`,
      withAuth(token, { method: "POST", body: JSON.stringify({ site_code: siteCode, label }) }),
    );
  } catch {
    throw new Error(translate("kitchen.error.offline"));
  }
  if (!response.ok) throw await cookopsError(response, "kitchen.error.pair_failed");
  const body = (await response.json()) as { token: string; device: { label: string } };
  return { token: body.token, label: body.device.label };
}

export async function fetchKitchenPeople(deviceToken: string): Promise<KitchenPeopleResponse> {
  let response: Response;
  try {
    response = await fetch(`${COOKOPS_API_BASE}/kitchen/people`, withAuth(deviceToken, { method: "GET" }));
  } catch {
    throw new Error(translate("kitchen.error.offline"));
  }
  if (!response.ok) throw await cookopsError(response, "kitchen.error.people_failed");
  return (await response.json()) as KitchenPeopleResponse;
}

export async function identifyKitchenPerson(
  deviceToken: string,
  memberId: string,
  pin: string,
): Promise<{ token: string; expiresIn: number; person: { id: string; first_name: string; last_name: string } }> {
  let response: Response;
  try {
    response = await fetch(
      `${COOKOPS_API_BASE}/kitchen/identify`,
      withAuth(deviceToken, { method: "POST", body: JSON.stringify({ member_id: memberId, pin }) }),
    );
  } catch {
    throw new Error(translate("kitchen.error.offline"));
  }
  if (!response.ok) throw await cookopsError(response, "kitchen.error.pin_invalid");
  const body = (await response.json()) as { token: string; expires_in: number; person: { id: string; first_name: string; last_name: string } };
  return { token: body.token, expiresIn: body.expires_in, person: body.person };
}

// --- Regular checks (frying oil) -------------------------------------------------------------------

export type ControlPoint = { id: string; kind: "oil"; name: string };
export type ControlRecord = {
  id: string;
  control_point: string | null;
  starts_at: string;
  completed_by_name: string | null;
  result: { level?: "green" | "orange" | "red"; action?: "none" | "filtered" | "changed" };
  outcome: "ok" | "warning" | "nonconform" | "";
};

export async function fetchControlPoints(token: string, siteCode: string, kind: "oil"): Promise<ControlPoint[]> {
  const query = new URLSearchParams({ site: siteCode, kind });
  const response = await request(`${API_BASE}/v1/haccp/control-points/?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) throw new ApiStatusError(translate("oil.load_error"), response.status);
  const body = (await response.json()) as { results?: ControlPoint[] };
  return body.results ?? [];
}

export async function fetchControlRecords(token: string, siteCode: string, kind: "oil", day: string): Promise<ControlRecord[]> {
  const query = new URLSearchParams({ site: siteCode, kind, from: day, to: day });
  const response = await request(`${API_BASE}/v1/haccp/controls/?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) throw new ApiStatusError(translate("oil.load_error"), response.status);
  const body = (await response.json()) as { results?: ControlRecord[] };
  return body.results ?? [];
}

/** One oil check: tester light and what was done. The server decides the outcome and opens a non-conformity if needed. */
export async function recordOilCheck(
  token: string,
  params: { siteCode: string; pointId: string; level: "green" | "orange" | "red"; action: "none" | "filtered" | "changed" },
): Promise<ControlRecord> {
  const response = await request(
    `${API_BASE}/v1/haccp/controls/`,
    withAuth(token, {
      method: "POST",
      body: JSON.stringify({ site: params.siteCode, control_point: params.pointId, result: { level: params.level, action: params.action } }),
    }),
  );
  if (!response.ok) throw new ApiStatusError(translate("oil.save_error"), response.status);
  return (await response.json()) as ControlRecord;
}

// --- Reception: delivery note pages and label photos, sent as files (multipart) -------------------------

async function appendPhoto(form: FormData, field: string, uri: string, name: string): Promise<void> {
  if (Platform.OS === "web") {
    form.append(field, await (await fetch(uri)).blob(), name);
    return;
  }
  // React Native sends a file named by its uri.
  form.append(field, { uri, name, type: "image/jpeg" } as unknown as Blob);
}

async function postReception(path: string, token: string, form: FormData): Promise<{ document_id: string; internal_lot_code?: string }> {
  // No Content-Type: fetch sets the multipart boundary itself.
  const response = await request(`${API_BASE}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  if (!response.ok) {
    throw new ApiStatusError((await response.text()) || translate("reception.send_error"), response.status);
  }
  return response.json();
}

export async function sendReceptionDeliveryNote(params: {
  token: string;
  siteCode: string;
  deliveryId: string;
  clientRef: string;
  pageUris: string[];
  /** When the photo was taken (ISO): a photo sent late from the queue keeps its time. */
  capturedAt?: string;
}) {
  const form = new FormData();
  form.append("site_code", params.siteCode);
  form.append("delivery_id", params.deliveryId);
  form.append("client_ref", params.clientRef);
  if (params.capturedAt) form.append("captured_at", params.capturedAt);
  for (const [index, uri] of params.pageUris.entries()) {
    await appendPhoto(form, "pages", uri, `page-${index + 1}.jpg`);
  }
  return postReception("/reception/delivery-notes", params.token, form);
}

export async function sendReceptionLabel(params: {
  token: string;
  siteCode: string;
  deliveryId: string;
  clientRef: string;
  photoUri: string;
  capturedAt?: string;
}) {
  const form = new FormData();
  form.append("site_code", params.siteCode);
  form.append("delivery_id", params.deliveryId);
  form.append("client_ref", params.clientRef);
  if (params.capturedAt) form.append("captured_at", params.capturedAt);
  await appendPhoto(form, "photo", params.photoUri, "label.jpg");
  return postReception("/reception/labels", params.token, form);
}

export async function fetchReceptionDelivery(token: string, siteCode: string, deliveryId: string): Promise<ReceptionDelivery> {
  const query = new URLSearchParams({ site_code: siteCode, delivery_id: deliveryId });
  const response = await request(`${API_BASE}/reception/delivery?${query.toString()}`, withAuth(token, { method: "GET" }));
  if (!response.ok) {
    throw new Error((await response.text()) || translate("reception.load_error"));
  }
  return response.json();
}
