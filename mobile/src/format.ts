import type { Language } from "./i18n";

const UNITS = new Set(["kg", "g", "l", "cl", "ml", "pc", "pcs", "x"]);
const SMALL_WORDS = new Set(["de", "du", "des", "la", "le", "les", "et", "en", "au", "aux", "a", "à", "d", "l", "di", "del", "e", "con"]);

/**
 * Supplier names arrive in capitals ("1KG AUBERGINES GRILLES MAGDA"). On screen only,
 * turn mostly-uppercase names into "1kg Aubergines Grilles Magda"; mixed-case names are kept.
 */
export function displayProductName(name: string | null | undefined): string {
  const value = String(name ?? "").trim();
  const letters = value.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
  if (!letters) return value;
  const upper = letters.replace(/[^A-ZÀ-ÖØ-Þ]/g, "").length;
  if (upper / letters.length < 0.8) return value;
  return value
    .toLowerCase()
    .split(/(\s+)/)
    .map((word, index) => {
      if (!word.trim() || /\d/.test(word)) return word;
      if (UNITS.has(word) || (index > 0 && SMALL_WORDS.has(word))) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join("");
}

/** "12.500" → "12,5" (fr/it) or "12.5" (en); empty when not a number. */
export function formatQuantity(value: string | number | null | undefined, language: Language): string {
  const number = typeof value === "number" ? value : Number(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(number)) return "";
  const text = String(Number(number.toFixed(3)));
  return language === "en" ? text : text.replace(".", ",");
}

const LOCALES: Record<Language, string> = { fr: "fr-FR", en: "en-GB", it: "it-IT" };

/** "ven. 26 déc., 15:00" in the language of the app (not the phone's). */
export function formatMoment(iso: string | null | undefined, language: Language): string {
  const date = new Date(iso ?? "");
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString(LOCALES[language], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "Samedi 26 décembre" in the language of the app. */
export function formatLongDay(date: Date, language: Language): string {
  const text = date.toLocaleDateString(LOCALES[language], { weekday: "long", day: "numeric", month: "long" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "3.00" → "3 °C", "-18.50" → "-18,5 °C". */
export function formatTemperature(value: string | number, language: Language): string {
  return `${formatQuantity(value, language) || "-"} °C`;
}

/** fetch without network fails with a technical text that changes by platform. */
const NO_NETWORK = /^(network request failed|failed to fetch|load failed|networkerror)/i;

/** Text of an error as the cook should read it: the lack of network is said in plain words. */
export function readableError(message: string, t: (key: string) => string): string {
  return NO_NETWORK.test(message.trim()) ? t("app.no_network") : message;
}
