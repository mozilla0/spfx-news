export type NewsLayout = 'topStory' | 'list' | 'sideBySide' | 'hubNews' | 'carousel' | 'tiles' | 'filmstrip';

/** `hub`, `selectedHubs`, `organization`, `recommended` und `tenant` laufen über die Suche, die übrigen direkt über die Websites. */
export type NewsSource = 'thisSite' | 'selectedSites' | 'hub' | 'selectedHubs' | 'organization' | 'recommended' | 'tenant' | 'followed';

export interface INewsItem {
  /** Eindeutig über alle Websites: `<siteUrl>|<id>` */
  key: string;
  id: number;
  siteUrl: string;
  siteTitle: string;
  /** Beitrag stammt aus einer Website für Unternehmensnews */
  isOrgNews: boolean;
  title: string;
  description: string;
  imageUrl?: string;
  url: string;
  /** Adresse der Seite selbst, auch wenn `url` auf eine externe Quelle zeigt */
  pageUrl: string;
  isExternal: boolean;
  author: string;
  /** Name und E-Mail des Erstellers bzw. der Autorenzeile, für den Filter */
  authorSearch: string;
  /** Erstveröffentlichung durch SharePoint */
  firstPublished: Date;
  /** Sichtbar ab (einschliesslich); leer = sofort */
  from?: Date;
  /** Sichtbar bis (ausschliesslich); leer = unbegrenzt */
  until?: Date;
  /** Entra-Gruppen-IDs der Zielgruppen, klein geschrieben */
  audiences: string[];
  /** Werte der gewählten Filterspalte */
  filterValues: string[];
  categories: string[];
  /** Bis zu diesem Zeitpunkt (ausschliesslich) zuoberst und hervorgehoben */
  importantUntil?: Date;
  stats?: INewsStats;
  uniqueId: string;
  /** Nur bei Übersetzungsseiten mehrsprachiger Websites */
  translationLanguage?: string;
  translationSourceId?: string;
}

/** Nachgeladene Zahlen; fehlende Werte sind unbekannt */
export interface INewsStats {
  views?: number;
  likes?: number;
  comments?: number;
}

export interface INewsFilter {
  title?: string;
  author?: string;
  lastDays?: number;
  fieldValue?: string;
  /** Von Besuchenden gewählte Kategorie */
  category?: string;
  /** Suchwörter aus «Alle anzeigen», alle müssen vorkommen */
  search?: string;
}

/** Direkt gelesene Website mit eigenem Filter */
export interface ISourceSite {
  url: string;
  /** Spalte für `filter.fieldValue`; leer = Kategoriespalte */
  field?: string;
  filter: INewsFilter;
}

export interface INewsQuery {
  source: NewsSource;
  selectedSites: ISourceSite[];
  selectedHubIds: string[];
  excludedSites: string[];
  fromField?: string;
  untilField?: string;
  importantField?: string;
  filterField?: string;
  categoryField?: string;
  filter: INewsFilter;
  audienceTargeting: boolean;
  /** Angeheftete Beiträge: Index = Position, leer = automatisch */
  pins: string[];
}

export interface INewsResult {
  items: INewsItem[];
  scheduledCount: number;
  expiredCount: number;
  /** Zeitpunkt, an dem sich die Anzeige durch Von/Bis das nächste Mal ändert */
  nextChange?: Date;
  /** Websites, in denen die «Bis»-Spalte fehlt */
  sitesWithoutUntilField: string[];
  failedSites: string[];
  audienceLookupFailed: boolean;
  /** Empfehlungen ohne Kolleginnen und Kollegen, weil People.Read fehlt */
  peopleLookupFailed: boolean;
  /** Obergrenze an Websites bzw. Suchtreffern erreicht, ältere News können fehlen */
  truncated: boolean;
  hasMore: boolean;
  /** Kategorien für die Auswahl */
  categories: string[];
}

export interface IFieldOption {
  internalName: string;
  title: string;
  type: string;
}

export interface IHubOption {
  id: string;
  title: string;
}
