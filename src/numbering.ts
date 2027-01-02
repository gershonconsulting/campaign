/** Every campaign name starts with its number: "79 - Client, topic" (Olivier, 2026-12-25).
 * The database applies the same rule to campaigns created outside the app. */
const NUMBER = /^\s*(\d{1,4})\s*-\s+/;
export const campaignNumber = (name: string): number | null => {
  const m = NUMBER.exec(name);
  return m ? Number(m[1]) : null;
};
/** One more than the highest number in use. */
export const nextNumber = (names: string[]) =>
  Math.max(0, ...names.map((x) => campaignNumber(x) ?? 0)) + 1;
/** Puts this number in front, replacing the one the name already has. */
export const withNumber = (name: string, number: number) =>
  `${number} - ${name.replace(NUMBER, '').trim()}`;
/** A renamed campaign keeps its number unless a new one was typed. */
export const keepNumber = (name: string, before: string) => {
  const n = campaignNumber(before);
  return campaignNumber(name) === null && n !== null ? withNumber(name, n) : name;
};
