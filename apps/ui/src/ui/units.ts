/** The unit alone ("µA", "/ 8", "issues"), for places with no room for the headline's description. */
export function shortUnit(unit: string): string {
  const words = unit.trim().split(/\s+/);
  if (words[0] === '/') return words.slice(0, 2).join(' ');
  if (/[µ°%]|^(m|u|k|M)?(V|A|W|Ω|K|s|Hz)$|^mm$|^dB/.test(words[0] ?? '')) return words[0]!;
  // "parts short" → "short": the cell's title already says what is counted.
  return words.length > 1 ? words.at(-1)! : unit;
}
