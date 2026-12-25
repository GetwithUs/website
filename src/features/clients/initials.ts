/**
 * Up to two capital letters standing in for a client's logo: the first letter or digit of
 * each of the first two words ("Matasree Super Masale" gives "MS"), or the first two of a
 * one-word name ("Acme" gives "AC").
 */
export function clientInitials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return "";
  const letters =
    words.length === 1 ? [...words[0]].slice(0, 2) : words.slice(0, 2).map((w) => [...w][0]);
  return letters.join("").toLocaleUpperCase("en");
}
