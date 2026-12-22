export interface ITagColors {
  background: string;
  color: string;
}

const WHITE: string = '#ffffff';
const BLACK: string = '#1b1a19';

/** Pro Farbe eine Fassung für helle und eine für dunkle Bereiche. Rot bleibt den wichtigen Meldungen vorbehalten. */
const PALETTE: Record<string, { light: string; dark: string }> = {
  blue: { light: '#005a9e', dark: '#82c7ff' },
  teal: { light: '#00666d', dark: '#6fd6dc' },
  green: { light: '#0b6a0b', dark: '#8fd48f' },
  orange: { light: '#a14000', dark: '#ffb27a' },
  purple: { light: '#5c2e91', dark: '#cba8f0' },
  pink: { light: '#9b0062', dark: '#f5a1d4' },
  brown: { light: '#6b4226', dark: '#d8b095' },
  gray: { light: '#4a4846', dark: '#c8c6c4' }
};

export const CATEGORY_COLOR_NAMES: string[] = Object.keys(PALETTE);

export function getImportantColors(dark: boolean): ITagColors {
  return dark ? { background: '#f1707b', color: BLACK } : { background: '#a4262c', color: WHITE };
}

/** Kategorienamen als Eigenschaftsname: Punkte, Klammern und Leerzeichen sind in Pfaden nicht erlaubt. */
export function getCategoryKey(category: string): string {
  return `c${category.trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, c => `_${c.charCodeAt(0).toString(16)}_`)}`;
}

/** Farben einer Kategorie, leer = keine eigene Farbe */
export function getCategoryColors(colors: Record<string, string> | undefined, category: string, dark: boolean): ITagColors | undefined {
  const entry: { light: string; dark: string } | undefined = PALETTE[(colors || {})[getCategoryKey(category)]];
  return entry && (dark ? { background: entry.dark, color: BLACK } : { background: entry.light, color: WHITE });
}
