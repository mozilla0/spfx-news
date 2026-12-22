import { INewsFilter, INewsItem } from './types';

export type PublicationState = 'scheduled' | 'visible' | 'expired';

export function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value) {
    return undefined;
  }
  const date: Date = new Date(value);
  return isNaN(date.getTime()) ? undefined : date;
}

/** Eine Spalte ohne Uhrzeit gilt bis und mit diesem Tag, also bis Mitternacht des Folgetags. */
export function toExclusiveEnd(date: Date | undefined, dateOnly: boolean): Date | undefined {
  if (!date || !dateOnly) {
    return date;
  }
  const end: Date = new Date(date.getTime());
  end.setDate(end.getDate() + 1);
  return end;
}

export function getPublicationState(item: Pick<INewsItem, 'from' | 'until'>, now: Date): PublicationState {
  // «Abgelaufen» geht vor, falls jemand Bis vor Von gesetzt hat
  if (item.until && item.until.getTime() <= now.getTime()) {
    return 'expired';
  }
  if (item.from && item.from.getTime() > now.getTime()) {
    return 'scheduled';
  }
  return 'visible';
}

/** Ein nachträglich gesetztes «Von» bestimmt Sortierung und Anzeige, sonst die Erstveröffentlichung. */
export function getDisplayDate(item: Pick<INewsItem, 'from' | 'firstPublished'>): Date {
  return item.from && item.from.getTime() > item.firstPublished.getTime() ? item.from : item.firstPublished;
}

export function isImportant(item: Pick<INewsItem, 'importantUntil'>, now: Date): boolean {
  return !!item.importantUntil && item.importantUntil.getTime() > now.getTime();
}

/** Zerlegt eine Sucheingabe in Wörter ohne Sonderzeichen, damit keine KQL-Syntax durchrutscht. */
export function getSearchWords(text: string | undefined): string[] {
  // Kleinschreibung entschärft zugleich die Operatoren AND, OR, NOT und NEAR
  return (text || '').toLocaleLowerCase().split(/[\s!-/:-@[-`{-~«»„“”…–—]+/).filter(w => w);
}

/** Nächster Zeitpunkt, an dem ein Beitrag erscheint, verschwindet oder nicht mehr wichtig ist. */
export function getNextChange(items: Pick<INewsItem, 'from' | 'until' | 'importantUntil'>[], now: Date): Date | undefined {
  let next: number | undefined;
  for (const item of items) {
    if (getPublicationState(item, now) === 'expired') {
      continue;
    }
    for (const date of [item.from, item.until, item.importantUntil]) {
      const time: number | undefined = date?.getTime();
      if (time !== undefined && time > now.getTime() && (next === undefined || time < next)) {
        next = time;
      }
    }
  }
  return next === undefined ? undefined : new Date(next);
}

export function matchesFilter(item: INewsItem, filter: INewsFilter, now: Date): boolean {
  const contains = (text: string, part: string): boolean =>
    text.toLocaleLowerCase().indexOf(part.trim().toLocaleLowerCase()) !== -1;

  if (filter.title && !contains(item.title, filter.title)) {
    return false;
  }
  if (filter.author && !contains(item.authorSearch, filter.author)) {
    return false;
  }
  // Wichtige Meldungen bleiben unabhängig vom Alter bis zu ihrem Datum stehen
  if (filter.lastDays && !isImportant(item, now)) {
    const oldest: number = now.getTime() - filter.lastDays * 24 * 60 * 60 * 1000;
    if (getDisplayDate(item).getTime() < oldest) {
      return false;
    }
  }
  if (filter.search) {
    const text: string = [item.title, item.description, item.authorSearch, item.siteTitle, ...item.categories].join(' ').toLocaleLowerCase();
    if (!getSearchWords(filter.search).every(w => text.indexOf(w) !== -1)) {
      return false;
    }
  }
  if (filter.category) {
    const category: string = filter.category.toLocaleLowerCase();
    if (!item.categories.some(c => c.toLocaleLowerCase() === category)) {
      return false;
    }
  }
  if (filter.fieldValue) {
    const wanted: string[] = filter.fieldValue
      .split(';')
      .map(v => v.trim().toLocaleLowerCase())
      .filter(v => v);
    if (wanted.length && !item.filterValues.some(v => wanted.indexOf(v.trim().toLocaleLowerCase()) !== -1)) {
      return false;
    }
  }
  return true;
}

/** Beiträge ohne Zielgruppe sehen alle, die übrigen nur Mitglieder mindestens einer Gruppe. */
export function matchesAudience(item: Pick<INewsItem, 'audiences'>, groupIds: Set<string>): boolean {
  return item.audiences.length === 0 || item.audiences.some(id => groupIds.has(id));
}

/** Wichtige Meldungen zuerst (neueste oben), danach die übrigen mit ihren angehefteten Positionen. */
export function sortNews(items: INewsItem[], pins: string[], now: Date): INewsItem[] {
  return [
    ...sortAndPin(items.filter(i => isImportant(i, now)), []),
    ...sortAndPin(items.filter(i => !isImportant(i, now)), pins)
  ];
}

/** Neueste zuerst; angeheftete Beiträge kommen an ihre Position, der Rest füllt automatisch auf. */
export function sortAndPin(items: INewsItem[], pins: string[]): INewsItem[] {
  const byKey: Map<string, INewsItem> = new Map(items.map(i => [i.key, i] as [string, INewsItem]));
  const pinned: (INewsItem | undefined)[] = [];
  const used: Set<string> = new Set();
  pins.forEach((key, index) => {
    const item: INewsItem | undefined = key ? byKey.get(key) : undefined;
    if (item && !used.has(key)) {
      pinned[index] = item;
      used.add(key);
    }
  });

  const automatic: INewsItem[] = items
    .filter(i => !used.has(i.key))
    .sort((a, b) => getDisplayDate(b).getTime() - getDisplayDate(a).getTime());

  const result: INewsItem[] = [];
  for (let position: number = 0; position < pinned.length || automatic.length; position++) {
    const next: INewsItem | undefined = pinned[position] || automatic.shift();
    if (next) {
      result.push(next);
    }
  }
  return result;
}

/** Gruppen-ID aus einem Claim wie `c:0o.c|federateddirectoryclaimprovider|<guid>` */
export function getGroupId(claim: string | undefined): string | undefined {
  const match: RegExpExecArray | null = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(claim || '');
  return match ? match[0].toLowerCase() : undefined;
}

/** Zeilenweise oder mit Strichpunkt getrennte URLs, ohne Schrägstrich am Schluss und ohne Duplikate */
export function parseSiteUrls(text: string | undefined, origin: string): string[] {
  const urls: string[] = [];
  for (const line of (text || '').split(/[\r\n;]+/)) {
    const value: string = line.trim();
    if (!value) {
      continue;
    }
    try {
      const url: URL = new URL(value, origin);
      const site: RegExpExecArray | null = /^\/(?:sites|teams)\/[^/]+(?:\/(?!SitePages|_layouts|Lists|Shared)[^/.]+)*/i.exec(url.pathname);
      const clean: string = url.origin + (site ? site[0] : '');
      if (url.origin.toLowerCase() === origin.toLowerCase() && !urls.some(u => u.toLowerCase() === clean.toLowerCase())) {
        urls.push(clean);
      }
    } catch {
      // ungültige Zeile während der Eingabe
    }
  }
  return urls;
}

function earliest(a: Date | undefined, b: Date | undefined): Date | undefined {
  return a && b ? (a.getTime() < b.getTime() ? a : b) : a || b;
}

/**
 * Mehrsprachige Websites: zeigt pro Beitrag die Fassung in der Sprache des Benutzers, sonst das Original.
 * Eine Übersetzung ohne eigenes Von übernimmt jenes des Originals; beim Bis gilt das frühere der beiden.
 */
export function collapseTranslations(items: INewsItem[], userLanguage: string): INewsItem[] {
  const full: string = userLanguage.toLowerCase();
  const id = (siteUrl: string, uniqueId: string): string => `${siteUrl.toLowerCase()}|${uniqueId.toLowerCase()}`;
  const originals: Map<string, INewsItem> = new Map(
    items.filter(i => !i.translationSourceId).map(i => [id(i.siteUrl, i.uniqueId), i] as [string, INewsItem])
  );
  const chosen: Map<string, INewsItem> = new Map();
  for (const item of items) {
    const language: string = (item.translationLanguage || '').toLowerCase();
    if (!item.translationSourceId || language.split('-')[0] !== full.split('-')[0]) {
      continue;
    }
    const sourceId: string = id(item.siteUrl, item.translationSourceId);
    if (!chosen.has(sourceId) || language === full) {
      chosen.set(sourceId, item);
    }
  }

  const result: INewsItem[] = items.filter(i => !i.translationSourceId && !chosen.has(id(i.siteUrl, i.uniqueId)));
  chosen.forEach((translation, sourceId) => {
    const original: INewsItem | undefined = originals.get(sourceId);
    result.push(original ? {
      ...translation,
      key: original.key, // damit angeheftete Originale auch übersetzt an ihrer Position bleiben
      from: translation.from || original.from,
      until: earliest(translation.until, original.until),
      importantUntil: translation.importantUntil || original.importantUntil,
      audiences: translation.audiences.length ? translation.audiences : original.audiences,
      categories: translation.categories.length ? translation.categories : original.categories,
      filterValues: translation.filterValues.length ? translation.filterValues : original.filterValues
    } : translation);
  });
  return result;
}

/**
 * Filter einer einzelnen Quelle. `values` sind die Werte ihrer Filterspalte pro Beitrag.
 * Eine Übersetzung bleibt auch erhalten, wenn nur ihr Original passt: Titel und Kategorien weichen je Sprache ab.
 */
export function filterSource(items: INewsItem[], values: Map<string, string[]>, filter: INewsFilter, now: Date): INewsItem[] {
  const matches = (item: INewsItem): boolean => matchesFilter({ ...item, filterValues: values.get(item.key) || [] }, filter, now);
  const matched: Set<string> = new Set(items.filter(i => !i.translationSourceId && matches(i)).map(i => i.uniqueId.toLowerCase()));
  return items.filter(i => i.translationSourceId
    ? matched.has(i.translationSourceId.toLowerCase()) || matches(i)
    : matched.has(i.uniqueId.toLowerCase()));
}

/** Eindeutige Kategorien ohne Unterschied zwischen Gross- und Kleinschreibung, alphabetisch */
export function uniqueCategories(values: string[]): string[] {
  const byKey: Map<string, string> = new Map();
  values.forEach(v => {
    const name: string = v.trim();
    if (name && !byKey.has(name.toLocaleLowerCase())) {
      byKey.set(name.toLocaleLowerCase(), name);
    }
  });
  const result: string[] = [];
  byKey.forEach(v => result.push(v));
  return result.sort((a, b) => a.localeCompare(b));
}

const GUID: RegExp = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Suchabfrage nach denselben Merkmalen wie das Original-Webpart, eingeschränkt auf Hubs oder Websites */
export function buildNewsKql(scope: {
  hubIds?: string[];
  siteIds?: string[];
  excludedSites?: string[];
  /** Zusätzlich zu `siteIds`, mit ODER verknüpft */
  siteUrls?: string[];
  authorEmails?: string[];
  search?: string;
}): string {
  const parts: string[] = ['PromotedState:2', 'ContentTypeId:0x0101009D1CB255DA76424F860D91F20E6C4118*'];
  const anyOf = (terms: string[]): void => {
    if (terms.length) {
      parts.push(`(${terms.join(' OR ')})`);
    }
  };
  const hubTerms: string[] = [];
  (scope.hubIds || []).filter(i => GUID.test(i)).forEach(i => hubTerms.push(`DepartmentId:${i}`, `DepartmentId:{${i}}`));
  anyOf(hubTerms);
  const clean = (text: string): string => text.replace(/"/g, '');
  anyOf([
    ...(scope.siteIds || []).filter(i => GUID.test(i)).map(i => `SiteId:${i}`),
    ...(scope.siteUrls || []).map(u => `Path:"${clean(u)}/"`),
    ...(scope.authorEmails || []).map(e => `AuthorOWSUSER:"${clean(e)}"`)
  ]);
  parts.push(...getSearchWords(scope.search).map(w => `"${w}*"`));
  const query: string = parts.join(' AND ');
  const excluded: string = (scope.excludedSites || []).map(u => {
    const url: string = u.replace(/"/g, '');
    // Die Stammwebsite ist Präfix aller anderen, dort nur deren eigene Seitenbibliothek ausschliessen
    return ` NOT Path:"${url}${/^https?:\/\/[^/]+$/i.test(url) ? '/SitePages' : ''}/"`;
  }).join('');
  return query + excluded;
}
