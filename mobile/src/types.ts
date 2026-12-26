export type OcrWarning = {
  code: string;
  severity: string;
  message: string;
};

export type ActiveLotSearchItem = {
  id: string;
  internal_lot_code: string;
  display_product_name: string;
  supplier_name: string;
  supplier_lot_code: string;
  received_date: string;
  dlc_date: string | null;
  quantity_value: string | null;
  quantity_unit: string;
  status: string;
  category_snapshot: string;
  /** Multisite: the site holding the lot (the reception site for a point of sale). */
  site_code?: string;
  site_name?: string;
  /** DLC (use-by) or DDM (best before: still offered when past, with a warning). */
  date_kind?: "DLC" | "DDM";
  best_before_passed?: boolean;
  to_check?: string[];
};

export type FreezeLimits = { core_temp_max_c: number | null; max_cycle_minutes: number | null };

export type FreezeCycle = {
  id: string;
  template_type: string;
  label_name: string;
  produced_at: string;
  lot_code: string;
  origin_lot_codes: string[];
  freeze: { cycle_start: string; status: "open" | "ok" | "out_of_limits"; core_temp_c?: string; minutes?: number; problems?: string[] } | null;
};

export type AlertItem = {
  id: string;
  lot: string;
  lot_code: string;
  lot_status: string;
  supplier_name: string;
  supplier_lot_code: string;
  dlc_date: string | null;
  days_to_expiry: number | null;
  alert_type: "EXPIRY_D3" | "EXPIRY_D2" | "EXPIRY_D1" | "EXPIRED";
  trigger_at: string;
  status: "PENDING" | "SENT" | "ACKED" | "RESOLVED";
  resolved_at?: string | null;
  resolved_reason?: "" | "CONSUMED" | "DISCARDED" | "TRANSFORMED";
};

export type TemperatureReading = {
  id: string;
  site_code: string;
  cold_point_id?: string;
  cold_point_name?: string;
  sector_id?: string;
  sector_name?: string;
  device_type: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  device_label: string;
  temperature_celsius: string;
  unit: string;
  observed_at: string;
  source: string;
  ocr_provider: string;
  confidence: number | null;
  created_at: string;
};

export type TemperatureCaptureResponse = {
  reading: TemperatureReading;
  privacy: { photo_persisted: boolean };
};

export type TemperaturePreviewResponse = {
  requires_confirmation: boolean;
  preview: {
    site_code: string;
    cold_point_id: string;
    device_type: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
    device_label: string;
    suggested_temperature_celsius: number;
    ocr_provider: string;
    ocr_confidence: number | null;
    warnings: string[];
    observed_at: string;
  };
  privacy: { photo_persisted: boolean };
};

export type ColdSector = {
  id: string;
  site_code: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ColdPoint = {
  id: string;
  site_code: string;
  sector_id: string;
  sector_name: string;
  name: string;
  device_type: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  sort_order: number;
  min_temp_celsius: string | null;
  max_temp_celsius: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type TemperatureRouteStep = {
  id: string;
  route: string;
  cold_point: string;
  cold_point_name: string;
  cold_point_device_type: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER";
  sector_name: string;
  step_order: number;
  is_required: boolean;
  created_at: string;
  updated_at: string;
};

export type TemperatureRoute = {
  id: string;
  site_code: string;
  sector_id?: string;
  sector_name?: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  steps: TemperatureRouteStep[];
  created_at: string;
  updated_at: string;
};


export type HaccpSchedule = {
  id: string;
  site: string;
  site_code: string;
  task_type: "label_print" | "temperature_register" | "cleaning";
  title: string;
  area: string | null;
  sector: string | null;
  sector_code: string;
  sector_label: string;
  cold_point: string | null;
  cold_point_code: string;
  cold_point_label: string;
  equipment_type: "FRIDGE" | "FREEZER" | "COLD_ROOM" | "OTHER" | "";
  starts_at: string;
  ends_at: string | null;
  recurrence_rule: Record<string, unknown>;
  status: "planned" | "done" | "skipped" | "cancelled";
  metadata: Record<string, unknown>;
  completed_at: string | null;
  // Who validated it, from the session on the server; null for older tasks or office validation.
  completed_by_name?: string | null;
};

export type MeResponse = {
  username: string;
  is_superuser: boolean;
  memberships: Array<{ site_code: string; site_name: string; role: string }>;
};

export type MeMembership = MeResponse["memberships"][number];

export type LabelTemplateType =
  | "PREPARATION"
  | "VACUUM"
  | "FREEZE"
  | "THAW"
  | "OPENING"
  | "TAKEAWAY"
  | "RAW_MATERIAL"
  | "TRANSFORMATION";
export type LabelShelfLifeUnit = "hours" | "days" | "months";

export type LabelProfile = {
  id: string;
  site_code: string;
  name: string;
  category: string;
  template_type: LabelTemplateType;
  shelf_life_value: number;
  shelf_life_unit: LabelShelfLifeUnit;
  packaging: string;
  storage_instructions: string;
  show_internal_lot: boolean;
  show_supplier_lot: boolean;
  allergen_text: string;
  /** Sensitive product: each print creates a production lot (CookOps). */
  creates_production_lot?: boolean;
  /** Product of the model (CookOps): origin lots of this product are offered, first expired first out. */
  fiche_product?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type LabelPrintJob = {
  id: string;
  site_code: string;
  profile: string;
  profile_name: string;
  lot: string | null;
  lot_internal_code: string;
  production_date: string;
  dlc_date: string;
  produced_at?: string | null;
  dlc_at?: string | null;
  label_name?: string;
  template_type?: string;
  production_lot_code?: string;
  origin_lot_codes?: string[];
  copies: number;
  payload: Record<string, unknown>;
  created_at: string;
};

export type InventorySector = {
  id: string;
  site: string;
  site_name?: string;
  name: string;
  code?: string | null;
  sort_order: number;
  is_active: boolean;
};

export type InventoryStockPoint = {
  id: string;
  site: string;
  site_name?: string;
  sector: string;
  sector_name?: string;
  name: string;
  code?: string | null;
  sort_order: number;
  is_active: boolean;
};

export type InventoryProduct = {
  supplier_product_id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_code?: string | null;
  product_name: string;
  category?: string | null;
  qty_unit: string;
  current_stock: string;
  last_movement_at?: string | null;
  active: boolean;
};

export type InventorySessionLine = {
  id?: string;
  session?: string;
  stock_point?: string | null;
  stock_point_name?: string | null;
  supplier_product: string;
  supplier_product_name?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  supplier_code?: string | null;
  qty_value: string;
  qty_unit: string;
  expected_qty?: string;
  delta_qty?: string;
  line_order?: number;
  counted_at?: string | null;
};

/** A product proposed for counting (from the previous inventory of the point, or stocked but not placed). */
export type InventorySuggestedProduct = {
  supplier_product: string;
  product_name: string;
  supplier_code: string | null;
  supplier_name: string;
  qty_unit: string;
};

export type InventorySuggestions = {
  previous_session: { id: string; label: string | null; closed_at: string } | null;
  by_point: Record<string, InventorySuggestedProduct[]>;
  unplaced: InventorySuggestedProduct[];
};

export type InventorySession = {
  id: string;
  site: string;
  site_name?: string;
  sector?: string | null;
  sector_name?: string | null;
  label?: string | null;
  status: "draft" | "in_progress" | "closed" | "cancelled";
  source_app: string;
  count_scope: "site" | "sector" | "point";
  notes?: string | null;
  started_at: string;
  closed_at?: string | null;
  lines?: InventorySessionLine[];
};

/** A delivery photographed at reception, as CookOps has read it so far. */
export type ReceptionLabel = {
  document_id: string;
  status: string;
  created_at: string;
  lot_id: string | null;
  internal_lot_code: string;
  lot_status: string;
  product: string;
  supplier_lot_code: string;
  dlc_date: string | null;
  to_check: string[];
  merged_into: string;
};

export type ReceptionDelivery = {
  delivery_id: string;
  delivery_notes: { document_id: string; status: string; created_at: string; page_count: number }[];
  labels: ReceptionLabel[];
};

export type TabKey = "camera" | "dashboard" | "temperatures" | "cleaning" | "labels" | "inventory" | "settings";

/** Main action of a screen, shown above the navigation. */
export type ScreenAction = { label: string; onPress: () => void; disabled?: boolean };
