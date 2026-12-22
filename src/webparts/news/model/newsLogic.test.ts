import {
  buildNewsKql, collapseTranslations, getDisplayDate, getGroupId, getNextChange, getPublicationState, getSearchWords, matchesAudience,
  parseSiteUrls, sortAndPin, sortNews, toExclusiveEnd, uniqueCategories
} from './newsLogic';
import { CATEGORY_COLOR_NAMES, getCategoryColors, getCategoryKey, getImportantColors, ITagColors } from './colors';
import { filterSource, getOldestAllowed, IFilterEntry, matchesFilter as matches, mayMatchTitle, migrateFilter, parseDay, toFilter } from './filters';
import { FilterCombine, INewsFilter, INewsItem, IPerson } from './types';

const now: Date = new Date('2026-12-22T09:00:00Z');
const at = (iso: string): Date => new Date(iso);
const item = (id: number, over: Partial<INewsItem> = {}): INewsItem => ({
  key: `s|${id}`, id, siteUrl: 'https://t/sites/s', siteTitle: 'S', isOrgNews: false, title: `Titel ${id}`, description: '', url: '/x', pageUrl: 'https://t/x', isExternal: false,
  author: '', authorSearch: '', firstPublished: new Date(now.getTime() - id * 86400000), audiences: [], creators: [], editors: [], modified: new Date(now.getTime() - id * 86400000), properties: {}, categories: [], uniqueId: `u${id}`, ...over
});
const me: IPerson = { name: 'Anna Muster', email: 'anna@x.ch', login: 'anna@x.ch' };
const filterOf = (entries: IFilterEntry[], combine?: FilterCombine): INewsFilter => toFilter(entries, combine);
const matchesFilter = (post: INewsItem, filter: Partial<INewsFilter>, date: Date): boolean => matches(post, { ...filterOf([]), ...filter }, date, me);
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
    expect(matchesFilter(item(30, { importantUntil: soon }), filterOf([{ type: 'added', period: '7' }]), now)).toBe(true);
    expect(matchesFilter(item(30, { importantUntil: now }), filterOf([{ type: 'added', period: '7' }]), now)).toBe(false);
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
  const fits = (post: INewsItem, entries: IFilterEntry[], combine?: FilterCombine): boolean => matchesFilter(post, filterOf(entries, combine), now);
  const property = (type: string, ...values: string[]): Partial<INewsItem> => ({ properties: { F: { type, values } } });
  const rule = (operator: IFilterEntry['operator'], value?: string): IFilterEntry[] => [{ type: 'property', field: 'F', operator, value }];

  it('filtert nach Titel, hinzugefügt und geändert', () => {
    expect(fits(item(1), [{ type: 'title', text: ' TITEL ' }])).toBe(true);
    expect(fits(item(8), [{ type: 'added', period: '7' }])).toBe(false);
    expect(fits(item(8), [{ type: 'added', period: 'custom', days: 9 }])).toBe(true);
    expect(fits(item(8, { modified: now }), [{ type: 'changed', period: '0' }])).toBe(true);
    expect(fits(item(1), [{ type: 'changed', period: '0' }])).toBe(false);
  });
  it('filtert nach Person, auch nach dem aktuellen Benutzer', () => {
    const anna: IPerson = { name: 'Anna Muster', email: '', login: 'i:0#.f|membership|Anna@x.ch' };
    const beat: IPerson = { name: 'Beat Beispiel', email: 'beat@x.ch', login: '' };
    const post: INewsItem = item(1, { creators: [anna], editors: [beat] });
    expect(fits(post, [{ type: 'createdBy', person: 'me' }])).toBe(true);
    expect(fits(post, [{ type: 'modifiedBy', person: 'me' }])).toBe(false);
    expect(fits(post, [{ type: 'modifiedBy', text: 'beat@' }])).toBe(true);
    expect(fits(item(1, { creators: [{ name: '', email: '', login: '' }] }), [{ type: 'createdBy', person: 'me' }])).toBe(false);
  });
  it('vergleicht Text und Auswahl', () => {
    const post: INewsItem = item(1, property('MultiChoice', 'IT', 'HR'));
    expect(fits(post, rule('eq', 'Bau; hr'))).toBe(true);
    expect(fits(post, rule('ne', 'IT'))).toBe(false);
    expect(fits(post, rule('contains', 'h'))).toBe(true);
    expect(fits(post, rule('empty'))).toBe(false);
  });
  it('vergleicht Ja/Nein, Zahl und Datum', () => {
    expect(fits(item(1, property('Boolean', 'true')), rule('yes'))).toBe(true);
    expect(fits(item(1, property('Boolean')), rule('no'))).toBe(true);
    expect(fits(item(1, property('Number', '5')), rule('ge', '4,5'))).toBe(true);
    expect(fits(item(1, property('Number', '5')), rule('le', '4'))).toBe(false);
    const noon: string = new Date(2026, 11, 22, 12).toISOString();
    expect(fits(item(1, property('DateTime', noon)), rule('le', 'heute'))).toBe(true);
    expect(fits(item(1, property('DateTime', noon)), rule('eq', '22.12.2026'))).toBe(true);
    expect(fits(item(1, property('DateTime', noon)), rule('ge', '2026-12-23'))).toBe(false);
    expect(parseDay('31.02.2026', now)).toBeUndefined();
  });
  it('behandelt fehlende Spalten als leer und ignoriert unvollständige Filter', () => {
    expect(fits(item(1), rule('eq', 'IT'))).toBe(false);
    expect(fits(item(1), rule('ne', 'IT'))).toBe(true);
    expect(fits(item(1), rule('no'))).toBe(true);
    expect(fits(item(1), [...rule('eq'), { type: 'title' }, { type: 'createdBy' }, {}])).toBe(true);
  });
  it('verknüpft automatisch, mit UND oder mit ODER', () => {
    const post: INewsItem = item(1, { title: 'Skitag', ...property('Choice', 'HR') });
    const titles: IFilterEntry[] = [{ type: 'title', text: 'ski' }, { type: 'title', text: 'velo' }];
    expect(fits(post, titles)).toBe(true);
    expect(fits(post, titles, 'all')).toBe(false);
    expect(fits(post, [...titles, ...rule('eq', 'IT')])).toBe(false);
    expect(fits(post, [...titles, ...rule('eq', 'IT')], 'any')).toBe(true);
    // Ausschlüsse derselben Spalte dürfen sich nicht gegenseitig aufheben
    expect(fits(post, [...rule('ne', 'IT'), ...rule('ne', 'HR')])).toBe(false);
  });
  it('grenzt nur so weit vor, wie es die Verknüpfung zulässt', () => {
    const entries: IFilterEntry[] = [{ type: 'added', period: '7' }, { type: 'added', period: '30' }, { type: 'title', text: 'ski' }];
    const days = (combine: FilterCombine): number | undefined => {
      const date: Date | undefined = getOldestAllowed(filterOf(entries, combine), 'added', now);
      return date && Math.round((now.getTime() - date.getTime()) / 86400000);
    };
    expect([days('auto'), days('all'), days('any')]).toEqual([30, 7, undefined]);
    expect(mayMatchTitle('Velotag', filterOf(entries))).toBe(false);
    expect(mayMatchTitle('Velotag', filterOf(entries, 'any'))).toBe(true);
  });
  it('übernimmt Filter aus Version 1.2', () => {
    expect(migrateFilter({ title: 'a', author: 'b', days: 45, value: 'IT' }, 'NewsKategorie')).toEqual([
      { type: 'title', text: 'a' }, { type: 'createdBy', person: 'text', text: 'b' }, { type: 'added', period: 'custom', days: 45 },
      { type: 'property', field: 'NewsKategorie', operator: 'eq', value: 'IT' }
    ]);
    expect(migrateFilter({ days: 0 })).toEqual([]);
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
    items[0].properties = { F: { type: 'Choice', values: ['IT'] } };
    expect(ids(filterSource(items, filterOf([{ type: 'property', field: 'F', operator: 'eq', value: 'it' }]), now, me))).toEqual([1, 3]);
    expect(ids(filterSource(items, filterOf([]), now, me))).toEqual([1, 2, 3, 4]);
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
    expect(buildNewsKql({ modifiedSince: now })).toBe(`${base} AND LastModifiedTime>=2026-12-21`);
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
