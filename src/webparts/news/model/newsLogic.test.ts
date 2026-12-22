import {
  buildNewsKql, collapseTranslations, filterSource, getDisplayDate, getGroupId, getNextChange, getPublicationState, getSearchWords, matchesAudience, matchesFilter,
  parseSiteUrls, sortAndPin, sortNews, toExclusiveEnd, uniqueCategories
} from './newsLogic';
import { CATEGORY_COLOR_NAMES, getCategoryColors, getCategoryKey, getImportantColors, ITagColors } from './colors';
import { INewsItem } from './types';

const now: Date = new Date('2026-12-22T09:00:00Z');
const at = (iso: string): Date => new Date(iso);
const item = (id: number, over: Partial<INewsItem> = {}): INewsItem => ({
  key: `s|${id}`, id, siteUrl: 'https://t/sites/s', siteTitle: 'S', isOrgNews: false, title: `Titel ${id}`, description: '', url: '/x', pageUrl: 'https://t/x', isExternal: false,
  author: '', authorSearch: '', firstPublished: new Date(now.getTime() - id * 86400000), audiences: [], filterValues: [], categories: [], uniqueId: `u${id}`, ...over
});
const ids = (items: INewsItem[]): number[] => items.map(i => i.id);

describe('Von/Bis', () => {
  it('ist ohne Von und Bis sichtbar', () => expect(getPublicationState({}, now)).toBe('visible'));
  it('kommt mit nur einem der beiden Daten zurecht', () => {
    expect(getPublicationState({ from: at('2026-12-01T00:00:00Z') }, now)).toBe('visible');
    expect(getPublicationState({ until: at('2027-01-01T00:00:00Z') }, now)).toBe('visible');
  });
  it('beachtet das Von inklusive', () => {
    expect(getPublicationState({ from: at('2026-12-22T09:00:01Z') }, now)).toBe('scheduled');
    expect(getPublicationState({ from: now }, now)).toBe('visible');
  });
  it('beachtet das Bis exklusive', () => {
    expect(getPublicationState({ until: at('2026-12-22T09:00:01Z') }, now)).toBe('visible');
    expect(getPublicationState({ until: now }, now)).toBe('expired');
  });
  it('schliesst bei Datum ohne Uhrzeit den ganzen Tag ein', () => {
    const day: Date = new Date(2026, 11, 22);
    const end: Date | undefined = toExclusiveEnd(day, true);
    expect(getPublicationState({ until: end }, new Date(2026, 11, 22, 23, 59))).toBe('visible');
    expect(getPublicationState({ until: end }, new Date(2026, 11, 23))).toBe('expired');
    expect(toExclusiveEnd(day, false)).toBe(day);
  });
  it('findet den nächsten Wechsel und ignoriert Abgelaufenes', () => {
    const next = at('2026-12-23T00:00:00Z');
    expect(getNextChange([{ from: at('2026-12-25T00:00:00Z') }, { until: next }, { from: at('2026-12-22T10:00:00Z'), until: at('2026-01-01T00:00:00Z') }], now)).toEqual(next);
    expect(getNextChange([{}], now)).toBeUndefined();
  });
  it('nimmt ein späteres Von als Anzeigedatum', () => {
    expect(getDisplayDate(item(5, { from: now }))).toBe(now);
  });
});

describe('Sortierung und Anheften', () => {
  it('sortiert neueste zuerst', () => expect(ids(sortAndPin([item(3), item(1), item(2)], []))).toEqual([1, 2, 3]));
  it('setzt Angeheftete an ihre Position und füllt auf', () => {
    expect(ids(sortAndPin([item(1), item(2), item(3), item(4)], ['', 's|4']))).toEqual([1, 4, 2, 3]);
    expect(ids(sortAndPin([item(1)], ['', '', 's|1', 's|9']))).toEqual([1]);
  });
});

describe('Wichtige Meldungen', () => {
  const soon: Date = at('2026-12-23T00:00:00Z');
  it('stehen bis zu ihrem Datum vor angehefteten Beiträgen', () => {
    const items: INewsItem[] = [item(1), item(2), item(9, { importantUntil: soon }), item(5, { importantUntil: soon }), item(3, { importantUntil: now })];
    expect(ids(sortNews(items, ['s|2'], now))).toEqual([5, 9, 2, 1, 3]);
  });
  it('bleiben trotz Altersfilter stehen und lösen beim Ablauf eine Aktualisierung aus', () => {
    expect(matchesFilter(item(30, { importantUntil: soon }), { lastDays: 7 }, now)).toBe(true);
    expect(matchesFilter(item(30, { importantUntil: now }), { lastDays: 7 }, now)).toBe(false);
    expect(getNextChange([{ importantUntil: soon }], now)).toEqual(soon);
  });
});

describe('Suche in «Alle anzeigen» und Kategoriefarben', () => {
  it('verlangt alle Wörter, auch über mehrere Felder', () => {
    const post: INewsItem = item(1, { title: 'Neue Kantine', categories: ['HR'] });
    expect(matchesFilter(post, { search: 'kant hr' }, now)).toBe(true);
    expect(matchesFilter(post, { search: 'kantine it' }, now)).toBe(false);
  });
  it('entfernt KQL-Syntax', () => {
    expect(getSearchWords('Grösse) OR Path:"x" -b*')).toEqual(['grösse', 'or', 'path', 'x', 'b']);
    expect(buildNewsKql({ search: 'Neue Kantine' })).toContain(' AND "neue*" AND "kantine*"');
  });
  it('macht aus Kategorienamen gültige, eindeutige Schlüssel', () => {
    expect(getCategoryKey('Bau & Umwelt')).toMatch(/^[a-z0-9_]+$/);
    expect(getCategoryKey('A.B')).not.toBe(getCategoryKey('A B'));
    expect(getCategoryColors({ [getCategoryKey('HR')]: 'green' }, 'hr', false)?.background).toBe('#0b6a0b');
    expect(getCategoryColors(undefined, 'HR', false)).toBeUndefined();
  });
  it('erreicht in hellen und dunklen Bereichen den Kontrast 4.5:1 (WCAG AA)', () => {
    const luminance = (hex: string): number => [1, 3, 5]
      .map(i => parseInt(hex.substring(i, i + 2), 16) / 255)
      .map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = ({ background, color }: ITagColors): number => {
      const [low, high] = [luminance(background), luminance(color)].sort((a, b) => a - b);
      return (high + 0.05) / (low + 0.05);
    };
    for (const dark of [false, true]) {
      expect(contrast(getImportantColors(dark))).toBeGreaterThanOrEqual(4.5);
      for (const name of CATEGORY_COLOR_NAMES) {
        expect(contrast(getCategoryColors({ chr: name }, 'HR', dark)!)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('Filter und Zielgruppen', () => {
  it('filtert nach Titel, Autor, Alter und Eigenschaft', () => {
    expect(matchesFilter(item(1), { title: 'TITEL' }, now)).toBe(true);
    expect(matchesFilter(item(1, { authorSearch: 'Anna a@x.ch' }), { author: 'x.ch' }, now)).toBe(true);
    expect(matchesFilter(item(8), { lastDays: 7 }, now)).toBe(false);
    expect(matchesFilter(item(1, { filterValues: ['IT'] }), { fieldValue: 'HR; it' }, now)).toBe(true);
    expect(matchesFilter(item(1), { fieldValue: 'HR' }, now)).toBe(false);
  });
  it('zeigt Beiträge ohne Zielgruppe allen, sonst nur Mitgliedern', () => {
    expect(matchesAudience({ audiences: [] }, new Set())).toBe(true);
    expect(matchesAudience({ audiences: ['a', 'b'] }, new Set(['b']))).toBe(true);
    expect(matchesAudience({ audiences: ['a'] }, new Set())).toBe(false);
  });
  it('liest die Gruppen-ID aus dem Claim', () => {
    expect(getGroupId('c:0o.c|federateddirectoryclaimprovider|47060B5D-eb3a-4f7b-a1c0-421fc86cd0f6_o')).toBe('47060b5d-eb3a-4f7b-a1c0-421fc86cd0f6');
    expect(getGroupId('c:0(.s|true')).toBeUndefined();
  });
});

describe('Kategorien und Filter pro Quelle', () => {
  it('filtert nach gewählter Kategorie', () => {
    expect(matchesFilter(item(1, { categories: ['IT', 'HR'] }), { category: 'hr' }, now)).toBe(true);
    expect(matchesFilter(item(1), { category: 'HR' }, now)).toBe(false);
  });
  it('fasst Kategorien zusammen', () => expect(uniqueCategories(['IT', ' HR', 'it', ''])).toEqual(['HR', 'IT']));
  it('wendet den Filter der Quelle an und behält Übersetzungen passender Originale', () => {
    const items: INewsItem[] = [item(1), item(2), item(3, { translationSourceId: 'U1' }), item(4, { translationSourceId: 'u2' })];
    const values: Map<string, string[]> = new Map([['s|1', ['IT']], ['s|2', ['HR']]] as [string, string[]][]);
    expect(ids(filterSource(items, values, { fieldValue: 'it' }, now))).toEqual([1, 3]);
    expect(ids(filterSource(items, values, {}, now))).toEqual([1, 2, 3, 4]);
  });
});

describe('Übersetzungen', () => {
  const until: Date = at('2026-12-01T00:00:00Z');
  const translation = (id: number, language: string): INewsItem => item(id, { translationSourceId: 'U1', translationLanguage: language });
  it('ersetzt das Original durch die Benutzersprache und erbt das Bis', () => {
    const [result, ...rest] = collapseTranslations([item(1, { until }), translation(2, 'fr-fr'), translation(3, 'de-de')], 'de-CH');
    expect(rest).toEqual([]);
    expect([result.id, result.until, result.key]).toEqual([3, until, 's|1']);
  });
  it('zeigt das Original, wenn keine passende Übersetzung da ist', () => {
    expect(ids(collapseTranslations([item(1), translation(2, 'fr-fr')], 'de-DE'))).toEqual([1]);
  });
});

describe('Suche und Website-URLs', () => {
  const hub: string = '47060b5d-eb3a-4f7b-a1c0-421fc86cd0f6';
  it('baut die Abfrage für Tenant, Hubs und Ausschlüsse', () => {
    const base: string = 'PromotedState:2 AND ContentTypeId:0x0101009D1CB255DA76424F860D91F20E6C4118*';
    expect(buildNewsKql({})).toBe(base);
    expect(buildNewsKql({ hubIds: [hub, 'ungültig'] })).toBe(`${base} AND (DepartmentId:${hub} OR DepartmentId:{${hub}})`);
    expect(buildNewsKql({ excludedSites: ['https://t/sites/a', 'https://t'] })).toBe(`${base} NOT Path:"https://t/sites/a/" NOT Path:"https://t/SitePages/"`);
  });
  it('verknüpft bei Empfehlungen Websites und Personen mit ODER', () => {
    expect(buildNewsKql({ siteIds: [hub], siteUrls: ['https://t/sites/a'], authorEmails: ['a"@x.ch'] }))
      .toContain(` AND (SiteId:${hub} OR Path:"https://t/sites/a/" OR AuthorOWSUSER:"a@x.ch")`);
  });
  it('bereinigt Eingaben und verwirft fremde Domänen', () => {
    expect(parseSiteUrls('https://t.sharepoint.com/sites/A/SitePages/Home.aspx\n/sites/a/\n/teams/b;https://boese.ch/sites/c\nhttps://t.sharepoint.com', 'https://t.sharepoint.com'))
      .toEqual(['https://t.sharepoint.com/sites/A', 'https://t.sharepoint.com/teams/b', 'https://t.sharepoint.com']);
  });
});
