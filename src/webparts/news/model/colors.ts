/** Farben für Kategorien, alle mit weisser Schrift gut lesbar. Rot bleibt den wichtigen Meldungen vorbehalten. */
export const CATEGORY_COLORS: Record<string, string> = {
  blue: '#005a9e',
  teal: '#00666d',
  green: '#0b6a0b',
  orange: '#a14000',
  purple: '#5c2e91',
  pink: '#9b0062',
  brown: '#6b4226',
  gray: '#4a4846'
};

/** Kategorienamen als Eigenschaftsname: Punkte, Klammern und Leerzeichen sind in Pfaden nicht erlaubt. */
export function getCategoryKey(category: string): string {
  return `c${category.trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, c => `_${c.charCodeAt(0).toString(16)}_`)}`;
}

/** Hex-Farbe einer Kategorie, leer = keine eigene Farbe */
export function getCategoryColor(colors: Record<string, string> | undefined, category: string): string | undefined {
  return CATEGORY_COLORS[(colors || {})[getCategoryKey(category)]];
}
