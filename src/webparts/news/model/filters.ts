import { FilterCombine, FilterOperator, FilterRule, INewsFilter, INewsItem, IPerson, IPropertyValue } from './types';
import { getDisplayDate, getSearchWords, isImportant } from './newsLogic';

/** Eintrag im Eigenschaftenbereich, wie er in den Webpart-Eigenschaften gespeichert ist */
export interface IFilterEntry {
  type?: FilterRule['type'];
  text?: string;
  /** Anzahl Tage als Text, `0` = heute, `custom` = Wert aus `days` */
  period?: string;
  days?: number;
  person?: 'me' | 'text';
  field?: string;
  operator?: FilterOperator;
  value?: string;
}

/** Feste Filterfelder bis Version 1.2 */
export interface ILegacyFilter {
  title?: string;
  author?: string;
  days?: number;
  field?: string;
  value?: string;
}

export const PERIODS: number[] = [0, 7, 30, 90, 365];
export const DEFAULT_PERIOD: string = '30';

const DAY: number = 86400000;

export function getOperators(fieldType: string | undefined): FilterOperator[] {
  switch (fieldType) {
    case 'Boolean':
      return ['yes', 'no'];
    case 'Number':
      return ['eq', 'ne', 'ge', 'le', 'empty', 'notEmpty'];
    case 'DateTime':
      return ['eq', 'ge', 'le', 'empty', 'notEmpty'];
    default:
      return ['eq', 'ne', 'contains', 'empty', 'notEmpty'];
  }
}

export function needsValue(operator: FilterOperator): boolean {
  return ['yes', 'no', 'empty', 'notEmpty'].indexOf(operator) === -1;
}

/** Wandelt Einträge in Regeln um. Unvollständige Einträge zählen nicht, sonst wäre beim Erfassen alles leer. */
export function toFilter(entries: IFilterEntry[] | undefined, combine: FilterCombine | undefined): INewsFilter {
  const rules: FilterRule[] = [];
  (entries || []).forEach(entry => {
    const text: string = (entry.text || '').trim();
    switch (entry.type) {
      case 'title':
        if (text) {
          rules.push({ type: 'title', text });
        }
        break;
      case 'added':
      case 'changed': {
        const period: string = entry.period || DEFAULT_PERIOD;
        rules.push({ type: entry.type, days: period === 'custom' ? entry.days || 1 : Number(period) });
        break;
      }
      case 'createdBy':
      case 'modifiedBy':
        if (entry.person === 'me') {
          rules.push({ type: entry.type, me: true });
        } else if (text) {
          rules.push({ type: entry.type, me: false, text });
        }
        break;
      case 'property': {
        const operator: FilterOperator = entry.operator || 'eq';
        const value: string = (entry.value || '').trim();
        if (entry.field && (value || !needsValue(operator))) {
          rules.push({ type: 'property', field: entry.field, operator, value });
        }
        break;
      }
      default:
    }
  });
  return { rules, combine: combine || 'auto' };
}

export function migrateFilter(old: ILegacyFilter, defaultField?: string): IFilterEntry[] {
  const entries: IFilterEntry[] = [];
  const field: string | undefined = old.field || defaultField;
  if (old.title) {
    entries.push({ type: 'title', text: old.title });
  }
  if (old.author) {
    entries.push({ type: 'createdBy', person: 'text', text: old.author });
  }
  if (old.days) {
    entries.push(PERIODS.indexOf(old.days) !== -1 ? { type: 'added', period: `${old.days}` } : { type: 'added', period: 'custom', days: old.days });
  }
  if (old.value && field) {
    entries.push({ type: 'property', field, operator: 'eq', value: old.value });
  }
  return entries;
}

export function getFilterFields(filter: INewsFilter | undefined): string[] {
  const fields: string[] = [];
  (filter?.rules || []).forEach(rule => {
    if (rule.type === 'property' && fields.indexOf(rule.field) === -1) {
      fields.push(rule.field);
    }
  });
  return fields;
}

/** Heute zählt ab Mitternacht, sonst gleitend ab jetzt. */
function getCutoff(days: number, now: Date): number {
  return days ? now.getTime() - days * DAY : new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/**
 * Ältestes Datum, das der Filter überhaupt noch zulässt. So lassen sich ältere Beiträge gar nicht erst laden.
 * Leer, wenn auch ältere Beiträge passen könnten.
 */
export function getOldestAllowed(filter: INewsFilter | undefined, type: 'added' | 'changed', now: Date): Date | undefined {
  const rules: FilterRule[] = filter?.rules || [];
  const cutoffs: number[] = [];
  rules.forEach(rule => {
    if (rule.type === type) {
      cutoffs.push(getCutoff((rule as { days: number }).days, now));
    }
  });
  if (!cutoffs.length || (filter?.combine === 'any' && cutoffs.length < rules.length)) {
    return undefined;
  }
  return new Date(filter?.combine === 'all' ? Math.max(...cutoffs) : Math.min(...cutoffs));
}

const contains = (text: string, part: string): boolean => text.toLocaleLowerCase().indexOf(part.toLocaleLowerCase()) !== -1;

/** Schnelle Vorprüfung mit dem Titel aus der Suche, bevor ein Beitrag geladen wird */
export function mayMatchTitle(title: string, filter: INewsFilter): boolean {
  const results: boolean[] = [];
  filter.rules.forEach(rule => {
    if (rule.type === 'title') {
      results.push(contains(title, rule.text));
    }
  });
  if (!results.length || (filter.combine === 'any' && results.length < filter.rules.length)) {
    return true;
  }
  return filter.combine === 'all' ? results.every(r => r) : results.some(r => r);
}

function matchesPerson(people: IPerson[], rule: { me: boolean; text?: string }, user: IPerson): boolean {
  if (!rule.me) {
    return people.some(p => contains(`${p.name} ${p.email}`, rule.text || ''));
  }
  const email: string = user.email.toLowerCase();
  const login: string = user.login.toLowerCase();
  return people.some(p => (!!email && p.email.toLowerCase() === email)
    // SharePoint liefert Claims wie i:0#.f|membership|name@firma.ch
    || (!!login && p.login.toLowerCase().split('|').pop() === login.split('|').pop()));
}

/** Datum als TT.MM.JJJJ, JJJJ-MM-TT oder «heute», jeweils Mitternacht Ortszeit */
export function parseDay(text: string, now: Date): Date | undefined {
  const value: string = text.trim().toLocaleLowerCase();
  if (value === 'heute' || value === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const swiss: RegExpExecArray | null = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  const iso: RegExpExecArray | null = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const [year, month, day]: number[] = (swiss ? [swiss[3], swiss[2], swiss[1]] : iso ? iso.slice(1, 4) : []).map(Number);
  const date: Date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}

function matchesProperty(property: IPropertyValue | undefined, operator: FilterOperator, value: string, now: Date): boolean | undefined {
  const values: string[] = (property?.values || []).map(v => v.trim()).filter(v => v);
  switch (operator) {
    case 'empty':
      return !values.length;
    case 'notEmpty':
      return values.length > 0;
    case 'yes':
    case 'no':
      // Ohne Wert gilt Nein, wie in der SharePoint-Ansicht
      return (/^(true|1)$/i.test(values[0] || '')) === (operator === 'yes');
    case 'contains':
      return values.some(v => contains(v, value));
    default:
  }

  const wanted: string[] = value.split(';').map(v => v.trim()).filter(v => v);
  if (property?.type === 'DateTime') {
    const days: Date[] = wanted.map(v => parseDay(v, now)).filter((d): d is Date => !!d);
    if (!days.length) {
      return undefined; // ungültige Eingabe
    }
    const nextDay = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    return values.map(v => new Date(v).getTime()).some(time => operator === 'ge' ? time >= days[0].getTime()
      : operator === 'le' ? time < nextDay(days[0])
        : days.some(d => time >= d.getTime() && time < nextDay(d)));
  }
  if (operator === 'ge' || operator === 'le' || property?.type === 'Number') {
    const numbers: number[] = wanted.map(v => Number(v.replace(',', '.'))).filter(n => !isNaN(n));
    if (!numbers.length) {
      return undefined;
    }
    const found: number[] = values.map(Number);
    return operator === 'ge' ? found.some(n => n >= numbers[0])
      : operator === 'le' ? found.some(n => n <= numbers[0])
        : found.some(n => numbers.indexOf(n) !== -1) === (operator === 'eq');
  }
  const lower: string[] = wanted.map(v => v.toLocaleLowerCase());
  return values.some(v => lower.indexOf(v.toLocaleLowerCase()) !== -1) === (operator === 'eq');
}

/** `undefined` = Regel gilt für diesen Beitrag nicht */
function evaluate(rule: FilterRule, item: INewsItem, now: Date, user: IPerson): boolean | undefined {
  switch (rule.type) {
    case 'title':
      return contains(item.title, rule.text);
    case 'added':
    case 'changed':
      // Wichtige Meldungen bleiben unabhängig vom Alter bis zu ihrem Datum stehen
      return isImportant(item, now)
        ? undefined
        : (rule.type === 'added' ? getDisplayDate(item) : item.modified).getTime() >= getCutoff(rule.days, now);
    case 'createdBy':
      return matchesPerson(item.creators, rule, user);
    case 'modifiedBy':
      return matchesPerson(item.editors, rule, user);
    default:
      return matchesProperty(item.properties[rule.field], rule.operator, rule.value, now);
  }
}

/**
 * `auto` verhält sich wie das Original: gleiche Art mit ODER, verschiedene mit UND. Bei Eigenschaften zählt jede Spalte als eigene Art.
 * Ausschlüsse und Bereiche («ist nicht», «ab», «bis») gelten immer mit UND, mit ODER wären sie wirkungslos.
 */
export function matchesRules(item: INewsItem, filter: INewsFilter, now: Date, user: IPerson): boolean {
  const groups: Map<string, boolean[]> = new Map();
  filter.rules.forEach((rule, index) => {
    const result: boolean | undefined = evaluate(rule, item, now, user);
    if (result === undefined) {
      return;
    }
    let key: string = rule.type;
    if (rule.type === 'property') {
      key = ['eq', 'contains', 'empty'].indexOf(rule.operator) !== -1 ? `property|${rule.field}` : `single|${index}`;
    }
    key = filter.combine === 'any' ? 'any' : filter.combine === 'all' ? `${index}` : key;
    groups.set(key, [...(groups.get(key) || []), result]);
  });
  let matches: boolean = true;
  groups.forEach(results => { matches = matches && results.some(r => r); });
  return matches;
}

export function matchesFilter(item: INewsItem, filter: INewsFilter, now: Date, user: IPerson): boolean {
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
  return matchesRules(item, filter, now, user);
}

/**
 * Filter einer einzelnen Quelle.
 * Eine Übersetzung bleibt auch erhalten, wenn nur ihr Original passt: Titel und Kategorien weichen je Sprache ab.
 */
export function filterSource(items: INewsItem[], filter: INewsFilter, now: Date, user: IPerson): INewsItem[] {
  const matches = (item: INewsItem): boolean => matchesFilter(item, filter, now, user);
  const matched: Set<string> = new Set(items.filter(i => !i.translationSourceId && matches(i)).map(i => i.uniqueId.toLowerCase()));
  return items.filter(i => i.translationSourceId
    ? matched.has(i.translationSourceId.toLowerCase()) || matches(i)
    : matched.has(i.uniqueId.toLowerCase()));
}
