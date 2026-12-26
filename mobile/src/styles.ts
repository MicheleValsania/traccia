import { PixelRatio, Platform, StatusBar, StyleSheet, TextStyle } from "react-native";

// Respect the phone's text-size setting, but cap it: beyond 1.3x the screens
// become one word per line (product names, buttons, navigation).
const MAX_FONT_SCALE = 1.3;
const fontCap = Math.min(1, MAX_FONT_SCALE / PixelRatio.getFontScale());
const fs = (size: number) => Math.round(size * fontCap * 10) / 10;

/**
 * ChefSide navy frames the screen, everything to read sits on white over a light steel ground.
 * Full colour is kept for states only: ok (done), todo (to do), late (late, expired, out of limits).
 * Every text/ground pair below is at least 4.5:1.
 */
export const COLORS = {
  bg: "#e4eaf1",
  surface: "#ffffff",
  sunken: "#f0f4f8",
  border: "#8090a6",
  borderSoft: "#cfd8e3",
  text: "#0f2644",
  textMuted: "#475a73",
  placeholder: "#64768d",

  primary: "#0f2644",
  primaryPressed: "#21406b",
  primarySoft: "#dbe5f1",
  onPrimary: "#ffffff",
  onPrimaryMuted: "#b9c8dc",
  link: "#1a5596",

  ok: "#9cc666",
  okSoft: "#e5f1d5",
  okText: "#33691a",
  todo: "#ffc233",
  todoSoft: "#fff0c7",
  todoText: "#7a4b00",
  late: "#c4232f",
  latePressed: "#9f1a25",
  lateSoft: "#fde4e4",
  lateText: "#ad1a26",
};

const FONT = Platform.select({ ios: "System", android: "sans-serif", default: "System" });

// Typography system
const TYPOGRAPHY = {
  h1: {
    fontSize: fs(30),
    fontWeight: "800",
    lineHeight: fs(36),
    letterSpacing: -0.5,
  },
  h2: {
    fontSize: fs(26),
    fontWeight: "700",
    lineHeight: fs(32),
    letterSpacing: -0.3,
  },
  h3: {
    fontSize: fs(20),
    fontWeight: "700",
    lineHeight: fs(26),
    letterSpacing: -0.2,
  },
  subtitle1: {
    fontSize: fs(17),
    fontWeight: "600",
    lineHeight: fs(24),
  },
  subtitle2: {
    fontSize: fs(16),
    fontWeight: "600",
    lineHeight: fs(22),
  },
  body1: {
    fontSize: fs(16),
    fontWeight: "400",
    lineHeight: fs(23),
  },
  body2: {
    fontSize: fs(14),
    fontWeight: "400",
    lineHeight: fs(20),
  },
  caption: {
    fontSize: fs(14),
    fontWeight: "600",
    lineHeight: fs(20),
  },
  overline: {
    fontSize: fs(12),
    fontWeight: "700",
    lineHeight: fs(16),
  },
} satisfies Record<string, TextStyle>;

// Spacing system
const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
};

export const appStyles = StyleSheet.create({
  // Navy behind the status bar and the home indicator; the steel ground belongs to the scroll view.
  safe: { flex: 1, backgroundColor: COLORS.primary, paddingTop: Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0 },
  ground: { flex: 1, backgroundColor: COLORS.bg },
  container: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: SPACING.xxl },

  authLanding: { flexGrow: 1, minHeight: 640, justifyContent: "center", gap: SPACING.lg, paddingVertical: SPACING.xxl },
  authLogoCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    paddingTop: 10,
    paddingLeft: 12,
    alignSelf: "flex-start",
  },
  authTitle: { ...TYPOGRAPHY.h1, color: COLORS.onPrimary, fontFamily: FONT },
  authSubtitle: { ...TYPOGRAPHY.body1, color: COLORS.onPrimaryMuted, fontFamily: FONT },
  authCard: { backgroundColor: COLORS.surface, borderRadius: 16, padding: SPACING.lg, gap: SPACING.md },
  authRememberRow: { flexDirection: "row", alignItems: "center", gap: SPACING.md, paddingVertical: SPACING.sm },
  authLanguage: { minHeight: 48, paddingHorizontal: SPACING.md, justifyContent: "center", borderRadius: 10 },
  authLanguageActive: { backgroundColor: COLORS.primaryPressed },
  authLanguageText: { ...TYPOGRAPHY.subtitle2, color: COLORS.onPrimaryMuted, fontFamily: FONT },
  authLanguageTextActive: { color: COLORS.onPrimary },

  /** Navy band at the top of each screen (ScreenHeader): it cancels the container's padding. */
  header: {
    marginHorizontal: -SPACING.lg,
    marginTop: -SPACING.lg,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.lg,
    backgroundColor: COLORS.primary,
    overflow: "hidden",
    gap: SPACING.md,
  },
  headerRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  headerTitle: { ...TYPOGRAPHY.h1, color: COLORS.onPrimary, fontFamily: FONT },
  headerSubtitle: { ...TYPOGRAPHY.body2, color: COLORS.onPrimaryMuted, fontFamily: FONT },

  tabsRow: { flexDirection: "row", gap: SPACING.sm, flexWrap: "wrap" },
  tabButton: {
    paddingHorizontal: 14,
    paddingVertical: SPACING.sm,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.borderSoft,
    backgroundColor: COLORS.surface,
    minHeight: 48,
    justifyContent: "center",
  },
  tabButtonPressed: { opacity: 0.7 },
  tabButtonActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { color: COLORS.text, ...TYPOGRAPHY.subtitle2, fontFamily: FONT },
  tabTextActive: { color: COLORS.onPrimary },

  /** One choice among two or three, side by side. */
  segment: { flexDirection: "row", backgroundColor: COLORS.surface, borderRadius: 12, padding: 4, gap: 4 },
  segmentItem: { flex: 1, minHeight: 48, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  segmentItemActive: { backgroundColor: COLORS.primary },
  segmentText: { ...TYPOGRAPHY.subtitle2, fontSize: fs(15), textAlign: "center", color: COLORS.text, fontFamily: FONT },

  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs,
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.sm,
    minHeight: 56,
    backgroundColor: COLORS.primary,
  },
  topBarTitle: { flex: 1, color: COLORS.onPrimaryMuted, ...TYPOGRAPHY.subtitle2, fontFamily: FONT },
  topBarButton: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  topBarButtonActive: { backgroundColor: COLORS.surface },
  kitchenChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: 160,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    backgroundColor: COLORS.primaryPressed,
  },
  kitchenChipText: { flexShrink: 1, color: COLORS.onPrimary, ...TYPOGRAPHY.subtitle2, fontFamily: FONT },

  /** Title and rows directly on the steel ground; card: a form, on white. */
  section: { gap: SPACING.sm, marginTop: SPACING.xs },
  card: { backgroundColor: COLORS.surface, borderRadius: 14, padding: SPACING.lg, gap: SPACING.md },

  label: { ...TYPOGRAPHY.subtitle2, fontSize: fs(15), color: COLORS.text, marginTop: SPACING.xs, marginBottom: -4, fontFamily: FONT },
  input: {
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    minHeight: 52,
    backgroundColor: COLORS.surface,
    fontSize: fs(17),
    color: COLORS.text,
    fontFamily: FONT,
  },

  button: {
    backgroundColor: COLORS.primary,
    paddingVertical: 14,
    paddingHorizontal: SPACING.md,
    borderRadius: 12,
    minHeight: 56,
    justifyContent: "center",
  },
  buttonPressed: { backgroundColor: COLORS.primaryPressed },
  buttonText: { color: COLORS.onPrimary, textAlign: "center", ...TYPOGRAPHY.subtitle1, fontWeight: "700", fontFamily: FONT },
  buttonSecondary: {
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    paddingVertical: 12,
    paddingHorizontal: SPACING.sm,
    borderRadius: 12,
    minHeight: 52,
    justifyContent: "center",
  },
  buttonSecondaryPressed: { backgroundColor: COLORS.primarySoft },
  buttonSecondaryText: { color: COLORS.text, textAlign: "center", ...TYPOGRAPHY.subtitle2, fontFamily: FONT },
  buttonDangerText: { color: COLORS.lateText },
  disabled: { opacity: 0.45 },

  sectionTitle: { ...TYPOGRAPHY.h3, color: COLORS.text, fontFamily: FONT },
  infoText: { color: COLORS.text, ...TYPOGRAPHY.caption, fontFamily: FONT },
  muted: { color: COLORS.textMuted, ...TYPOGRAPHY.body2, fontFamily: FONT },
  listEmpty: { color: COLORS.textMuted, ...TYPOGRAPHY.body1, fontFamily: FONT },
  listItem: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: SPACING.md,
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  /** listItem inside a white card: it needs its own edge. */
  listItemInCard: { borderColor: COLORS.borderSoft },
  listItemSelected: { borderColor: COLORS.primary },
  listTitle: { color: COLORS.text, ...TYPOGRAPHY.subtitle1, fontFamily: FONT },
  listMeta: { color: COLORS.textMuted, ...TYPOGRAPHY.body2, fontFamily: FONT },
  figure: { color: COLORS.text, fontSize: fs(22), lineHeight: fs(28), fontWeight: "800", fontVariant: ["tabular-nums"], fontFamily: FONT },

  statusPill: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: SPACING.xs },
  statusResolved: { backgroundColor: COLORS.ok },
  statusResolvedText: { color: COLORS.text, ...TYPOGRAPHY.caption, fontFamily: FONT },
  statusPending: { backgroundColor: COLORS.todo },
  statusPendingText: { color: COLORS.text, ...TYPOGRAPHY.caption, fontFamily: FONT },
  statusLate: { backgroundColor: COLORS.late },
  statusLateText: { color: "#ffffff", ...TYPOGRAPHY.caption, fontFamily: FONT },

  checkbox: { width: 32, height: 32, borderRadius: 8, borderWidth: 2, borderColor: COLORS.border, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.surface },
  checkboxChecked: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },

  linkButton: { minHeight: 48, justifyContent: "center" },
  linkText: { color: COLORS.link, ...TYPOGRAPHY.subtitle2, fontSize: fs(15), fontFamily: FONT },

  draftRow: { borderTopWidth: 1, borderTopColor: COLORS.borderSoft, paddingTop: SPACING.md, gap: SPACING.xs },

  // Messages that need attention sit on their own ground; short states inside a row stay plain text.
  error: { color: COLORS.lateText, ...TYPOGRAPHY.caption, fontFamily: FONT },
  warn: { color: COLORS.todoText, ...TYPOGRAPHY.caption, fontFamily: FONT },
  critical: { color: COLORS.lateText, ...TYPOGRAPHY.caption, fontFamily: FONT },
  success: { color: COLORS.okText, ...TYPOGRAPHY.caption, fontFamily: FONT },
  boxOk: { backgroundColor: COLORS.okSoft, borderRadius: 10, padding: SPACING.md, overflow: "hidden" },
  boxTodo: { backgroundColor: COLORS.todoSoft, borderRadius: 10, padding: SPACING.md, overflow: "hidden" },
  boxLate: { backgroundColor: COLORS.lateSoft, borderRadius: 10, padding: SPACING.md, overflow: "hidden" },

  cameraPreview: { width: "100%", height: 380, borderRadius: 12, overflow: "hidden", backgroundColor: "#0b0f10" },

  /** Above the navigation: the last message, then the action of the screen. */
  banner: { flexDirection: "row", alignItems: "center", gap: SPACING.md, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md, minHeight: 56 },
  bannerText: { flex: 1, ...TYPOGRAPHY.subtitle2, fontFamily: FONT },
  actionBar: { backgroundColor: COLORS.surface, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md, borderTopWidth: 1, borderTopColor: COLORS.borderSoft },

  // Android: 48 px keep the bar clear of the system buttons (the app draws edge to edge).
  bottomNav: { backgroundColor: COLORS.primary, flexDirection: "row", paddingTop: 6, paddingHorizontal: 2, paddingBottom: Platform.select({ android: 48, default: 4 }) },
  bottomNavItem: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 60, gap: 2 },
  bottomNavIcon: { width: 56, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  bottomNavIconActive: { backgroundColor: COLORS.surface },
  bottomNavText: { ...TYPOGRAPHY.overline, fontSize: fs(11.5), letterSpacing: -0.2, fontWeight: "600", color: COLORS.onPrimaryMuted, fontFamily: FONT },
  bottomNavTextActive: { color: COLORS.onPrimary },
});
