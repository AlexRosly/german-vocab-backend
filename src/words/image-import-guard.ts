import { createHash } from "node:crypto";

type InventoryWord = {
  german: string; article: string; grammaticalNumber: string;
  translations: { language: string; text: string }[];
};
export function wordImageFingerprint(word: InventoryWord): string {
  return createHash("sha256").update(JSON.stringify({
    german: word.german, article: word.article, grammaticalNumber: word.grammaticalNumber,
    translations: word.translations.map(({ language, text }) => ({ language, text })).sort((a, b) => a.language.localeCompare(b.language)),
  })).digest("hex");
}
