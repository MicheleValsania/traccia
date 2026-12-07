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
