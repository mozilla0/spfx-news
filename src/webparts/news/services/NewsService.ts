import { WebPartContext } from '@microsoft/sp-webpart-base';
import { MSGraphClientV3, SPHttpClient, SPHttpClientResponse } from '@microsoft/sp-http';
import { IFieldOption, IHubOption, INewsItem, INewsQuery, INewsResult, INewsStats, IPerson, IPropertyValue, ISourceSite, NewsSource } from '../model/types';
import {
  buildNewsKql, collapseTranslations, getDisplayDate, getGroupId, getNextChange, getPublicationState, matchesAudience,
  parseDate, sortNews, toExclusiveEnd, uniqueCategories
} from '../model/newsLogic';
import { filterSource, getFilterFields, getOldestAllowed, matchesFilter, mayMatchTitle } from '../model/filters';

export interface INewsService {
  load(query: INewsQuery, count: number): Promise<INewsResult>;
  createNewsPost(): Promise<string>;
  /** Aufrufe, Likes und Kommentare pro Beitrag (`key`) */
  loadStats(items: INewsItem[], options: { views: boolean; reactions: boolean }): Promise<Record<string, INewsStats>>;
}

interface ISite { url: string; title?: string; webId?: string; source?: ISourceSite; }
interface ISiteRef { SiteId: string; WebId: string; }
/** Im Versionsverlauf heissen die Angaben zu Personen `LookupValue` und `Email`. */
interface IUserValue { Title?: string; EMail?: string; Name?: string; LookupValue?: string; Email?: string; }
interface IField { InternalName: string; EntityPropertyName: string; Title: string; TypeAsString: string; SchemaXml: string; }
type Row = Record<string, unknown>;
interface IPage { value: Row[]; 'odata.nextLink'?: string; '@odata.nextLink'?: string; }
interface ISearchResult {
  PrimaryQueryResult?: { RelevantResults?: { TotalRows: number; Table: { Rows: { Cells: { Key: string; Value: string }[] }[] } } };
}
interface ISiteResult { items: INewsItem[]; untilFieldMissing: boolean; }
interface ICandidate { site: ISite; id: number; title: string; }

/** Gemeinsamer Zustand eines Ladevorgangs */
interface IRun {
  query: INewsQuery;
  count: number;
  now: Date;
  user: IPerson;
  isEligible: (item: INewsItem) => boolean;
  orgWebIds: Set<string>;
  items: INewsItem[];
  /** Auswahlwerte aus der Definition der Kategoriespalten */
  categoryChoices: string[];
  attemptedSites: Set<string>;
  failedSites: Set<string>;
  peopleLookupFailed: boolean;
  sitesWithoutUntilField: Set<string>;
  lastError?: unknown;
}

const AUDIENCE_FIELD: string = '_ModernAudienceTargetUserField';
const BYLINE_FIELD: string = '_AuthorByline';
const SOURCE_URL_FIELD: string = '_OriginalSourceUrl';
const IS_TRANSLATION_FIELD: string = '_SPIsTranslation';
const TRANSLATION_LANGUAGE_FIELD: string = '_SPTranslationLanguage';
const TRANSLATION_SOURCE_FIELD: string = '_SPTranslationSourceItemId';

const MAX_PAGES: number = 10;
const MAX_SITES: number = 100;
const MAX_CANDIDATES: number = 500;
const SEARCH_PAGE: number = 100;
const IDS_PER_REQUEST: number = 40;
const PARALLEL_REQUESTS: number = 6;
/** Wie im Original: die ersten 20 gefolgten Websites */
const MAX_FOLLOWED: number = 20;
const MAX_PEOPLE: number = 30;
const CACHE_MINUTES: number = 30;

const SEARCH_SOURCES: NewsSource[] = ['hub', 'selectedHubs', 'organization', 'recommended', 'tenant'];

export class NewsService implements INewsService {
  private _groupIds: Promise<Set<string>> | undefined;

  /** @param _useCache im Bearbeitungsmodus aus, damit neue Spalten sofort wirken */
  public constructor(private readonly _context: WebPartContext, private readonly _useCache: boolean) { }

  public async load(query: INewsQuery, count: number): Promise<INewsResult> {
    let groupIds: Set<string> = new Set();
    let audienceLookupFailed: boolean = false;
    if (query.audienceTargeting) {
      try {
        groupIds = await this._getGroupIds();
      } catch (error) {
        // Bewusst streng: ohne Gruppen bleiben zielgruppengerichtete Beiträge ausgeblendet
        console.warn('[News] Gruppen konnten nicht gelesen werden', error);
        audienceLookupFailed = true;
      }
    }

    let orgSites: ISiteRef[] = [];
    try {
      orgSites = await this._getOrgNewsSites();
    } catch (error) {
      if (query.source === 'organization') {
        throw error;
      }
      console.warn('[News] Websites für Unternehmensnews nicht lesbar, Kennzeichnung entfällt', error);
    }

    const now: Date = new Date();
    const { email, loginName, displayName } = this._context.pageContext.user;
    const user: IPerson = { name: displayName || '', email: email || '', login: loginName || '' };
    const run: IRun = {
      user,
      query,
      // Ein Beitrag mehr als nötig, um «Mehr anzeigen» zu erkennen
      count: count + 1,
      now,
      isEligible: item => matchesFilter(item, query.filter, now, user) && (!query.audienceTargeting || matchesAudience(item, groupIds)),
      orgWebIds: new Set(orgSites.map(s => s.WebId.toLowerCase())),
      items: [],
      categoryChoices: [],
      attemptedSites: new Set(),
      failedSites: new Set(),
      peopleLookupFailed: false,
      sitesWithoutUntilField: new Set()
    };

    const bySearch: boolean = SEARCH_SOURCES.indexOf(query.source) !== -1;
    const truncated: boolean = bySearch
      ? await this._loadBySearch(run, orgSites)
      : await this._loadBySites(run);

    if (run.attemptedSites.size && run.failedSites.size === run.attemptedSites.size) {
      throw run.lastError;
    }

    const eligible: INewsItem[] = this._eligible(run);
    const inState = (state: string): INewsItem[] => eligible.filter(i => getPublicationState(i, now) === state);
    const sorted: INewsItem[] = sortNews(inState('visible'), query.pins, now);
    return {
      items: sorted.slice(0, count),
      hasMore: sorted.length > count,
      scheduledCount: inState('scheduled').length,
      expiredCount: inState('expired').length,
      nextChange: getNextChange(eligible, now),
      sitesWithoutUntilField: setToArray(run.sitesWithoutUntilField),
      failedSites: setToArray(run.failedSites),
      audienceLookupFailed,
      peopleLookupFailed: run.peopleLookupFailed,
      truncated,
      // Über die Suche ist nur ein Ausschnitt geladen, deshalb zusätzlich alle definierten Auswahlwerte anbieten
      categories: uniqueCategories([
        ...sorted.reduce<string[]>((all, i) => all.concat(i.categories), []),
        ...(bySearch ? run.categoryChoices : [])
      ])
    };
  }

  /** Alle Hubs, die der aktuelle Benutzer sieht */
  public async getHubOptions(): Promise<IHubOption[]> {
    const { value } = await this._get<{ value: { ID: string; Title: string }[] }>(`${this._webUrl}/_api/HubSites?$select=ID,Title`);
    return value.map(h => ({ id: h.ID, title: h.Title })).sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Spalten der Seitenbibliothek für die Auswahl im Eigenschaftenbereich */
  public async getFieldOptions(siteUrl: string = this._webUrl): Promise<IFieldOption[]> {
    const url: string = `${this._listUrl(siteUrl)}/fields?$select=InternalName,Title,TypeAsString&$filter=Hidden eq false`;
    const { value } = await this._get<{ value: IField[] }>(url);
    return value
      .map(f => ({ internalName: f.InternalName, title: f.Title, type: f.TypeAsString }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Legt einen Newsbeitrag als Entwurf an und gibt die Adresse im Bearbeitungsmodus zurück. */
  public async createNewsPost(): Promise<string> {
    const response: SPHttpClientResponse = await this._context.spHttpClient.post(
      `${this._webUrl}/_api/sitepages/pages`,
      SPHttpClient.configurations.v1,
      { body: JSON.stringify({ PageLayoutType: 'Article', PromotedState: 1 }) }
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const page: { AbsoluteUrl: string } = await response.json();
    return `${page.AbsoluteUrl}?Mode=Edit`;
  }

  private get _webUrl(): string {
    return this._context.pageContext.web.absoluteUrl.replace(/\/$/, '');
  }

  private _listUrl(siteUrl: string): string {
    const path: string = decodeURIComponent(new URL(siteUrl).pathname).replace(/\/$/, '');
    return `${siteUrl}/_api/web/GetList('${encodeURIComponent(`${path}/SitePages`.replace(/'/g, "''"))}')`;
  }

  private async _get<T>(url: string): Promise<T> {
    const response: SPHttpClientResponse = await this._context.spHttpClient.get(url, SPHttpClient.configurations.v1);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${(await response.text()).substring(0, 300)}`);
    }
    return response.json();
  }

  private _eligible(run: IRun): INewsItem[] {
    const language: string = this._context.pageContext.cultureInfo.currentUICultureName;
    return collapseTranslations(run.items, language).filter(run.isEligible);
  }

  private _hasEnough(run: IRun): boolean {
    return this._eligible(run).filter(i => getPublicationState(i, run.now) === 'visible').length >= run.count;
  }

  /**
   * Hub- und tenantweit: Die Suche liefert nur die Kandidaten (neueste zuerst, nach Berechtigung gefiltert).
   * Von/Bis, Zielgruppen und Inhalte kommen live aus der jeweiligen Website.
   * Damit braucht es keine verwalteten Eigenschaften, und eine Änderung am Bis wirkt sofort.
   */
  private async _loadBySearch(run: IRun, orgSites: ISiteRef[]): Promise<boolean> {
    const { query } = run;
    const hubIds: string[] = [];
    if (query.source === 'hub') {
      const hubId: string = String(this._context.pageContext.legacyPageContext?.hubSiteId || '').replace(/[{}]/g, '');
      if (!hubId || /^0{8}-/.test(hubId)) {
        return this._loadBySites(run); // Website gehört zu keinem Hub
      }
      hubIds.push(hubId);
    } else if (query.source === 'selectedHubs') {
      hubIds.push(...query.selectedHubIds);
    }
    // Ohne Auswahl nichts anzeigen statt versehentlich den ganzen Tenant
    if ((query.source === 'selectedHubs' && !hubIds.length) || (query.source === 'organization' && !orgSites.length)) {
      return false;
    }
    let siteUrls: string[] = [];
    let authorEmails: string[] = [];
    if (query.source === 'recommended') {
      [siteUrls, authorEmails] = await Promise.all([
        this._getFollowedSites().catch(error => {
          console.warn('[News] Gefolgte Websites nicht lesbar', error);
          return [];
        }),
        this._getColleagues().catch(error => {
          console.warn('[News] Personen nicht lesbar', error);
          run.peopleLookupFailed = true;
          return [];
        })
      ]);
      // Path ist ein Präfix: die Stammwebsite würde den ganzen Tenant einschliessen
      siteUrls = siteUrls.filter(u => new URL(u).pathname.length > 1).slice(0, MAX_FOLLOWED);
    }
    // Ohne persönliche Merkmale und ohne Unternehmensnews zeigt «Empfohlen» die neuesten News des Tenants
    const kql: string = buildNewsKql({
      hubIds,
      siteUrls,
      authorEmails,
      siteIds: query.source === 'organization' || query.source === 'recommended' ? orgSites.map(s => s.SiteId) : [],
      excludedSites: query.excludedSites,
      search: query.filter.search,
      modifiedSince: getOldestAllowed(query.filter, 'changed', run.now)
    });

    // Angeheftete Beiträge gezielt laden, sie können beliebig alt sein
    const pinned: ICandidate[] = query.pins.filter(p => p).map(p => {
      const split: number = p.lastIndexOf('|');
      return { site: { url: p.substring(0, split) }, id: Number(p.substring(split + 1)), title: '' };
    });
    const seen: Set<string> = new Set(pinned.map(candidateKey));
    let pending: ICandidate[] = pinned;
    const batchSize: number = Math.max(8, Math.ceil(run.count * 1.5));

    for (let start: number = 0; start < MAX_CANDIDATES; start += SEARCH_PAGE) {
      const { rows, total } = await this._search(kql, start);
      for (const row of rows) {
        const candidate: ICandidate = {
          site: { url: (row.SPWebUrl || '').replace(/\/$/, ''), title: row.SiteTitle, webId: row.WebId },
          id: Number(row.ListItemID),
          title: row.Title || ''
        };
        const key: string = candidateKey(candidate);
        if (candidate.site.url && candidate.id && !seen.has(key)
          && mayMatchTitle(candidate.title, query.filter)) {
          seen.add(key);
          pending.push(candidate);
        }
      }
      while (pending.length) {
        await this._loadCandidates(run, pending.slice(0, batchSize));
        pending = pending.slice(batchSize);
        if (this._hasEnough(run)) {
          return false;
        }
      }
      if (!rows.length || start + rows.length >= total) {
        return false;
      }
    }
    return true;
  }

  private async _loadCandidates(run: IRun, candidates: ICandidate[]): Promise<void> {
    const groups: Map<string, { site: ISite; ids: number[] }> = new Map();
    for (const { site, id } of candidates) {
      const key: string = site.url.toLowerCase();
      const group = groups.get(key) || { site, ids: [] };
      group.site = site.title ? site : group.site;
      group.ids.push(id);
      groups.set(key, group);
    }
    const tasks: { site: ISite; ids: number[] }[] = [];
    groups.forEach(({ site, ids }) => {
      for (let i: number = 0; i < ids.length; i += IDS_PER_REQUEST) {
        tasks.push({ site, ids: ids.slice(i, i + IDS_PER_REQUEST) });
      }
    });
    await this._runParallel(run, tasks);
  }

  private async _loadBySites(run: IRun): Promise<boolean> {
    const { sites, truncated } = await this._getSites(run.query);
    await this._runParallel(run, sites.map(site => ({ site, pageSize: sites.length > 1 ? 50 : 200 })));
    return truncated;
  }

  private async _runParallel(run: IRun, tasks: { site: ISite; ids?: number[]; pageSize?: number }[]): Promise<void> {
    const queue = tasks.slice();
    const worker = async (): Promise<void> => {
      for (let task = queue.shift(); task; task = queue.shift()) {
        const { site, ids, pageSize } = task;
        run.attemptedSites.add(site.url);
        try {
          const result: ISiteResult = await this._loadSite(run, site, ids, pageSize || 50);
          // Dieselbe Website darf mehrfach mit verschiedenen Filtern vorkommen
          const known: Set<string> = new Set(run.items.map(i => i.key));
          run.items.push(...result.items.filter(i => !known.has(i.key)));
          if (result.untilFieldMissing) {
            run.sitesWithoutUntilField.add(site.url);
          }
        } catch (error) {
          console.warn(`[News] ${site.url} konnte nicht gelesen werden`, error);
          run.failedSites.add(site.url);
          run.lastError = error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, tasks.length) }, worker));
  }

  /** E-Mail-Adressen der Personen, mit denen der Benutzer zusammenarbeitet, inklusive Vorgesetzte */
  private _getColleagues(): Promise<string[]> {
    return this._cached('people', async () => {
      const client: MSGraphClientV3 = await this._context.msGraphClientFactory.getClient('3');
      const data: { value: { scoredEmailAddresses?: { address: string }[]; personType?: { class?: string } }[] } = await client
        .api(`/me/people?$select=scoredEmailAddresses,personType&$top=${MAX_PEOPLE}`).get();
      return data.value
        .filter(p => p.personType?.class === 'Person')
        .map(p => p.scoredEmailAddresses?.[0]?.address || '')
        .filter(a => a);
    });
  }

  private _getFollowedSites(): Promise<string[]> {
    return this._cached('followed', async () => {
      const data: { value: { Uri: string }[] } = await this._get(`${this._webUrl}/_api/social.following/my/followed(types=4)`);
      const origin: string = new URL(this._webUrl).origin.toLowerCase();
      return data.value.filter(s => s.Uri && s.Uri.toLowerCase().indexOf(origin) === 0).map(s => s.Uri.replace(/\/$/, ''));
    });
  }

  public async loadStats(items: INewsItem[], options: { views: boolean; reactions: boolean }): Promise<Record<string, INewsStats>> {
    const stats: Record<string, INewsStats> = {};
    const add = (key: string | undefined, values: INewsStats): void => {
      if (key) {
        stats[key] = { ...stats[key], ...values };
      }
    };
    const pageKey = (siteUrl: string, id: string | number): string => `${siteUrl.replace(/\/$/, '').toLowerCase()}|${id}`;
    const byPage: Map<string, string> = new Map(items.map(i => [pageKey(i.siteUrl, i.id), i.key] as [string, string]));

    // Jede Abfrage für sich: fällt eine aus, bleiben die übrigen Zahlen sichtbar
    const tasks: (() => Promise<void>)[] = [];
    if (options.views) {
      for (const chunk of chunks(items, 20)) {
        tasks.push(async () => {
          const { rows } = await this._search(chunk.map(i => `Path:"${i.pageUrl.replace(/"/g, '')}"`).join(' OR '), 0);
          rows.filter(r => Number(r.ViewsLifeTime) > 0)
            .forEach(r => add(byPage.get(pageKey(r.SPWebUrl || '', r.ListItemID)), { views: Number(r.ViewsLifeTime) }));
        });
      }
    }
    if (options.reactions) {
      const bySite: Map<string, INewsItem[]> = new Map();
      items.forEach(i => bySite.set(i.siteUrl, [...(bySite.get(i.siteUrl) || []), i]));
      bySite.forEach((siteItems, siteUrl) => chunks(siteItems, IDS_PER_REQUEST).forEach(chunk => tasks.push(async () => {
        const { value } = await this._get<{ value: Row[] }>(
          `${this._listUrl(siteUrl)}/items?$select=Id,OData__LikeCount,OData__CommentCount&$filter=${chunk.map(i => `Id eq ${i.id}`).join(' or ')}&$top=${IDS_PER_REQUEST}`
        );
        value.forEach(r => add(byPage.get(pageKey(siteUrl, r.Id as number)), {
          likes: Number(r.OData__LikeCount) || 0,
          comments: Number(r.OData__CommentCount) || 0
        }));
      })));
    }
    const worker = async (): Promise<void> => {
      for (let task = tasks.shift(); task; task = tasks.shift()) {
        try {
          await task();
        } catch (error) {
          console.warn('[News] Aufrufe oder Reaktionen nicht lesbar', error);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
    return stats;
  }

  private async _search(kql: string, start: number): Promise<{ rows: Record<string, string>[]; total: number }> {
    // POST, weil die Abfrage mit vielen Hubs oder Websites für eine URL zu lang wird
    const response: SPHttpClientResponse = await this._context.spHttpClient.post(
      `${this._webUrl}/_api/search/postquery`,
      SPHttpClient.configurations.v1,
      {
        body: JSON.stringify({
          request: {
            Querytext: kql,
            StartRow: start,
            RowLimit: SEARCH_PAGE,
            TrimDuplicates: false,
            ClientType: 'ContentSearchRegular',
            SelectProperties: ['Title', 'SPWebUrl', 'SiteTitle', 'WebId', 'ListItemID', 'FirstPublishedDate', 'ViewsLifeTime'],
            SortList: [{ Property: 'FirstPublishedDate', Direction: 1 }]
          }
        })
      }
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${(await response.text()).substring(0, 300)}`);
    }
    const data: ISearchResult = await response.json();
    const results = data.PrimaryQueryResult?.RelevantResults;
    return {
      total: results?.TotalRows || 0,
      rows: (results?.Table.Rows || []).map(row => {
        const values: Record<string, string> = {};
        row.Cells.forEach(c => { values[c.Key] = c.Value; });
        return values;
      })
    };
  }

  private _getOrgNewsSites(): Promise<ISiteRef[]> {
    return this._cached('orgnews', async () => {
      const data: { value?: ISiteRef[] } = await this._get(`${this._webUrl}/_api/OrgNews/SitesReference`);
      return (data.value || []).map(s => ({ SiteId: s.SiteId, WebId: s.WebId }));
    });
  }

  private async _cached<T>(name: string, load: () => Promise<T>): Promise<T> {
    // Pro Benutzer getrennt, weil je nach Berechtigung andere Antworten kommen
    const key: string = `spfx-news|${this._context.pageContext.user.loginName}|${name}`;
    if (this._useCache) {
      try {
        const entry: { expires: number; data: T } | undefined = JSON.parse(sessionStorage.getItem(key) || 'null') || undefined;
        if (entry && entry.expires > Date.now()) {
          return entry.data;
        }
      } catch {
        // Cache ist optional
      }
    }
    const data: T = await load();
    try {
      sessionStorage.setItem(key, JSON.stringify({ expires: Date.now() + CACHE_MINUTES * 60000, data }));
    } catch {
      // Speicher voll oder gesperrt
    }
    return data;
  }

  private async _getSites(query: INewsQuery): Promise<{ sites: ISite[]; truncated: boolean }> {
    const { web } = this._context.pageContext;
    switch (query.source) {
      case 'selectedSites':
        return { sites: query.selectedSites.slice(0, MAX_SITES).map(source => ({ url: source.url, source })), truncated: query.selectedSites.length > MAX_SITES };
      case 'followed': {
        const found: ISite[] = (await this._getFollowedSites()).map(url => ({ url }));
        return { sites: found.slice(0, MAX_SITES), truncated: found.length > MAX_SITES };
      }
      default:
        return { sites: [{ url: this._webUrl, title: web.title, webId: web.id.toString() }], truncated: false };
    }
  }

  /** Lädt entweder bestimmte Seiten (`ids`) oder die neuesten, bis genügend sichtbare zusammen sind. */
  private async _loadSite(run: IRun, site: ISite, ids: number[] | undefined, pageSize: number): Promise<ISiteResult> {
    const { query, count, isEligible, now, user } = run;
    const { source } = site;
    const filterNames: string[] = [...getFilterFields(query.filter), ...getFilterFields(source?.filter)];
    const list: string = this._listUrl(site.url);
    const names: string[] = [
      AUDIENCE_FIELD, BYLINE_FIELD, SOURCE_URL_FIELD, IS_TRANSLATION_FIELD, TRANSLATION_LANGUAGE_FIELD, TRANSLATION_SOURCE_FIELD,
      query.fromField, query.untilField, query.importantField, query.categoryField, ...filterNames
    ].filter((n, i, all): n is string => !!n && all.indexOf(n) === i);
    const [fields, web] = await Promise.all([
      this._cached(`fields|${site.url.toLowerCase()}|${names.join(',')}`, async () => {
        const filter: string = names.map(n => `InternalName eq '${n.replace(/'/g, "''")}'`).join(' or ');
        const data: { value: IField[] } = await this._get(
          `${list}/fields?$select=InternalName,EntityPropertyName,Title,TypeAsString,SchemaXml&$filter=${encodeURIComponent(filter)}`
        );
        return data.value;
      }),
      site.title && site.webId
        ? { Title: site.title, Id: site.webId }
        : this._cached(`web|${site.url.toLowerCase()}`, () => this._get<{ Title: string; Id: string }>(`${site.url}/_api/web?$select=Title,Id`))
    ]);
    const isOrgNews: boolean = run.orgWebIds.has(web.Id.replace(/[{}]/g, '').toLowerCase());
    // Nur vorhandene Spalten abfragen: eine unbekannte Spalte in $select ergibt sonst HTTP 400
    const field = (name: string | undefined): IField | undefined => fields.filter(f => f.InternalName === name)[0];
    const from: IField | undefined = field(query.fromField);
    const until: IField | undefined = field(query.untilField);
    const importantField: IField | undefined = field(query.importantField);
    const filterFields: IField[] = fields.filter(f => filterNames.indexOf(f.InternalName) !== -1);
    const categoryField: IField | undefined = field(query.categoryField);
    if (categoryField) {
      run.categoryChoices.push(...readChoices(categoryField.SchemaXml));
    }
    const byline: IField | undefined = field(BYLINE_FIELD);
    const audience: IField | undefined = query.audienceTargeting ? field(AUDIENCE_FIELD) : undefined;
    const sourceUrl: IField | undefined = field(SOURCE_URL_FIELD);

    const isTranslation: IField | undefined = field(IS_TRANSLATION_FIELD);
    const translationLanguage: IField | undefined = field(TRANSLATION_LANGUAGE_FIELD);
    const translationSource: IField | undefined = field(TRANSLATION_SOURCE_FIELD);

    const select: string[] = [
      'Id', 'Title', 'Description', 'BannerImageUrl', 'FileRef', 'FirstPublishedDate', 'Created', 'OData__UIVersionString', 'Author/Title', 'Author/EMail', 'Author/Name',
      'Editor/Title', 'Editor/EMail', 'Editor/Name', 'Modified', 'File/UniqueId'
    ];
    const expand: string[] = ['Author', 'Editor', 'File'];
    for (const scalar of [from, until, importantField, sourceUrl, categoryField, isTranslation, translationLanguage, translationSource, ...filterFields]) {
      if (scalar && select.indexOf(scalar.EntityPropertyName) === -1) {
        select.push(scalar.EntityPropertyName);
      }
    }
    if (byline) {
      select.push(`${byline.EntityPropertyName}/Title`, `${byline.EntityPropertyName}/EMail`, `${byline.EntityPropertyName}/Name`);
      expand.push(byline.EntityPropertyName);
    }
    if (audience) {
      select.push(`${audience.EntityPropertyName}/Name`);
      expand.push(audience.EntityPropertyName);
    }
    if ([categoryField, ...filterFields].some(f => f?.TypeAsString === 'TaxonomyFieldType')) {
      select.push('TaxCatchAll/ID', 'TaxCatchAll/Term');
      expand.push('TaxCatchAll');
    }

    const toItem = async (row: Row): Promise<INewsItem | undefined> => {
      const [major, minor] = String(row.OData__UIVersionString || '').split('.').map(Number);
      if (!major) {
        return undefined; // noch nie veröffentlicht, nur für Bearbeitende sichtbar
      }
      // Bearbeitende erhalten den neusten Entwurf. Massgebend ist die veröffentlichte Version.
      const published: Row = minor ? await this._getPublishedVersion(list, row, major) : row;
      const read = (f: IField | undefined): unknown => f && readValue(published, f.InternalName, f.EntityPropertyName);
      // SharePoint lässt das Erstveröffentlichungsdatum vereinzelt leer, z. B. nach geplanter Veröffentlichung
      const firstPublished: Date | undefined = parseDate(row.FirstPublishedDate) || parseDate(row.Created);
      if (!firstPublished) {
        return undefined;
      }
      const author: IUserValue = (row.Author as IUserValue) || {};
      const bylineUsers: IUserValue[] = byline ? toArray<IUserValue>(row[byline.EntityPropertyName]) : [];
      const people: IUserValue[] = bylineUsers.length ? bylineUsers : [author];
      const external: string = readUrl(read(sourceUrl));
      const translated: boolean = !!isTranslation && row[isTranslation.EntityPropertyName] === true;
      const properties: Record<string, IPropertyValue> = {};
      filterFields.forEach(f => {
        properties[f.InternalName] = { type: f.TypeAsString, values: readFilterValues(row, published, f) };
      });
      return {
        key: `${site.url.toLowerCase()}|${row.Id}`,
        id: row.Id as number,
        siteUrl: site.url,
        siteTitle: web.Title,
        isOrgNews,
        title: String(published.Title || row.Title || ''),
        description: String(published.Description || ''),
        imageUrl: readUrl(published.BannerImageUrl) || undefined,
        url: external || encodeURI(String(row.FileRef)),
        pageUrl: new URL(site.url).origin + String(row.FileRef),
        isExternal: !!external,
        author: people.map(p => p.Title).filter(t => t).join(', '),
        authorSearch: [...people, author].map(p => `${p.Title || ''} ${p.EMail || ''}`).join(' '),
        creators: [...people, author].map(toPerson),
        editors: [toPerson((minor && (published.Editor as IUserValue)) || (row.Editor as IUserValue) || {})],
        modified: parseDate(published.Modified) || parseDate(row.Modified) || firstPublished,
        firstPublished,
        from: parseDate(read(from)),
        until: toExclusiveEnd(parseDate(read(until)), isDateOnly(until)),
        importantUntil: toExclusiveEnd(parseDate(read(importantField)), isDateOnly(importantField)),
        audiences: audience
          ? toArray<IUserValue>(row[audience.EntityPropertyName]).map(u => getGroupId(u.Name) || 'unbekannt')
          : [],
        properties,
        categories: categoryField ? readFilterValues(row, published, categoryField) : [],
        uniqueId: String((row.File as { UniqueId?: string } | undefined)?.UniqueId || row.Id),
        translationLanguage: translated && translationLanguage ? String(row[translationLanguage.EntityPropertyName] || '') : undefined,
        translationSourceId: translated && translationSource ? String(row[translationSource.EntityPropertyName] || '') || undefined : undefined
      };
    };

    const bySource = (items: INewsItem[]): INewsItem[] => source ? filterSource(items, source.filter, now, user) : items;
    const oldestAllowed: number = Math.max(
      ...[query.filter, source?.filter].map(f => getOldestAllowed(f, 'added', now)?.getTime() || 0)
    );
    const siteKey: string = `${site.url.toLowerCase()}|`;
    const openPins: Set<string> = new Set(query.pins.filter(p => p && p.indexOf(siteKey) === 0));
    const items: INewsItem[] = [];
    const base: string = `${list}/items?$select=${select.join(',')}&$expand=${expand.join(',')}&$filter=PromotedState eq 2`;
    // Wichtige Meldungen immer mitladen, sie können älter sein als die neuesten News.
    // Einen Tag Reserve für Spalten ohne Uhrzeit, genau geprüft wird danach.
    const importantFilter: string = importantField
      ? `${importantField.EntityPropertyName} ge datetime'${new Date(now.getTime() - 86400000).toISOString()}'`
      : '';
    if (ids) {
      const byId: string[] = ids.map(i => `Id eq ${i}`);
      const data: IPage = await this._get<IPage>(`${base} and (${[...byId, ...(importantFilter ? [importantFilter] : [])].join(' or ')})&$top=100`);
      const found: (INewsItem | undefined)[] = await Promise.all(data.value.map(toItem));
      return { items: found.filter((i): i is INewsItem => !!i), untilFieldMissing: !!query.untilField && !until };
    }

    const important: (INewsItem | undefined)[] = importantFilter
      ? await Promise.all((await this._get<IPage>(`${base} and ${importantFilter}&$top=100`)).value.map(toItem))
      : [];
    let url: string | undefined = `${base}&$orderby=FirstPublishedDate desc&$top=${pageSize}`;
    for (let page: number = 0; url && page < MAX_PAGES; page++) {
      const data: IPage = await this._get<IPage>(url);
      for (const item of await Promise.all(data.value.map(toItem))) {
        if (item) {
          items.push(item);
          openPins.delete(item.key);
        }
      }
      const visibleCount: number = bySource(items).filter(i => isEligible(i) && getPublicationState(i, now) === 'visible').length;
      // Bei «kürzlich hinzugefügt» sind ältere Seiten nicht mehr relevant
      const oldest: INewsItem | undefined = items[items.length - 1];
      const tooOld: boolean = !!oldest && getDisplayDate(oldest).getTime() < oldestAllowed;
      url = (visibleCount >= count || tooOld) && !openPins.size ? undefined : data['@odata.nextLink'] || data['odata.nextLink'];
    }
    const known: Set<string> = new Set(items.map(i => i.key));
    items.push(...important.filter((i): i is INewsItem => !!i && !known.has(i.key)));
    return { items: bySource(items), untilFieldMissing: !!query.untilField && !until };
  }

  private async _getPublishedVersion(list: string, row: Row, major: number): Promise<Row> {
    try {
      return await this._get<Row>(`${list}/items(${row.Id})/versions(${major * 512})`);
    } catch (error) {
      console.warn(`[News] Veröffentlichte Version ${major}.0 von ${row.FileRef} nicht lesbar, Entwurf wird verwendet`, error);
      return row;
    }
  }

  private _getGroupIds(): Promise<Set<string>> {
    if (!this._groupIds) {
      this._groupIds = this._fetchGroupIds().catch(error => {
        this._groupIds = undefined;
        throw error;
      });
    }
    return this._groupIds;
  }

  private async _fetchGroupIds(): Promise<Set<string>> {
    const client: MSGraphClientV3 = await this._context.msGraphClientFactory.getClient('3');
    const ids: Set<string> = new Set();
    let url: string | undefined = '/me/transitiveMemberOf?$select=id&$top=999';
    while (url) {
      const page: { value: { id: string }[]; '@odata.nextLink'?: string } = await client.api(url).get();
      page.value.forEach(g => ids.add(g.id.toLowerCase()));
      url = page['@odata.nextLink'];
    }
    return ids;
  }
}

function candidateKey(candidate: ICandidate): string {
  return `${candidate.site.url.toLowerCase()}|${candidate.id}`;
}

function setToArray(set: Set<string>): string[] {
  const values: string[] = [];
  set.forEach(v => values.push(v));
  return values;
}

function toPerson(user: IUserValue): IPerson {
  return { name: user.Title || user.LookupValue || '', email: user.EMail || user.Email || '', login: user.Name || '' };
}

function toArray<T>(value: unknown): T[] {
  if (!value) {
    return [];
  }
  const inner: unknown = (value as { results?: T[] }).results || value;
  return Array.isArray(inner) ? inner as T[] : [inner as T];
}

/** Im Versionsverlauf sind Unterstriche in Spaltennamen als `_x005f_` codiert. */
function readValue(row: Row, internalName: string, entityName: string): unknown {
  const encoded: string = internalName.replace(/_/g, '_x005f_');
  for (const name of [entityName, internalName, encoded, `OData_${encoded}`]) {
    if (row[name] !== undefined) {
      return row[name];
    }
  }
  return undefined;
}

function readUrl(value: unknown): string {
  const url: string = typeof value === 'string' ? value.split(', ')[0] : (value as { Url?: string } | undefined)?.Url || '';
  return /^(https?:\/\/|\/)/i.test(url) ? url : '';
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i: number = 0; i < values.length; i += size) {
    result.push(values.slice(i, i + size));
  }
  return result;
}

function isDateOnly(field: IField | undefined): boolean {
  return !!field && /\sFormat="DateOnly"/i.test(field.SchemaXml);
}

/** Auswahlwerte aus dem Schema einer Auswahlspalte */
function readChoices(schemaXml: string): string[] {
  const nodes = new DOMParser().parseFromString(schemaXml, 'text/xml').getElementsByTagName('CHOICE');
  return Array.from(nodes).map(n => n.textContent || '');
}

function readFilterValues(row: Row, published: Row, field: IField): string[] {
  // Verwaltete Metadaten sind im Versionsverlauf anders aufgebaut, dort gilt der aktuelle Stand
  const isTaxonomy: boolean = field.TypeAsString.indexOf('TaxonomyFieldType') === 0;
  const value: unknown = isTaxonomy ? row[field.EntityPropertyName] : readValue(published, field.InternalName, field.EntityPropertyName);
  if (value === undefined || value === null) {
    return [];
  }
  if (field.TypeAsString === 'TaxonomyFieldType') {
    const id: number = (value as { WssId: number }).WssId;
    return toArray<{ ID: number; Term: string }>(row.TaxCatchAll).filter(t => t.ID === id).map(t => t.Term);
  }
  return toArray<unknown>(value).map(v => typeof v === 'object' && v ? (v as { Label?: string }).Label || '' : String(v));
}
