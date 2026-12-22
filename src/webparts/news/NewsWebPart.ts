import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DisplayMode, Version } from '@microsoft/sp-core-library';
import {
  type IPropertyPaneConfiguration, type IPropertyPaneDropdownOption, type IPropertyPaneField, type IPropertyPaneGroup,
  PropertyPaneButton, PropertyPaneButtonType, PropertyPaneCheckbox, PropertyPaneDropdown, PropertyPaneHorizontalRule, PropertyPaneLabel, PropertyPaneSlider, PropertyPaneTextField, PropertyPaneToggle
} from '@microsoft/sp-property-pane';
import { BaseClientSideWebPart } from '@microsoft/sp-webpart-base';
import { type IReadonlyTheme } from '@microsoft/sp-component-base';
import { SPPermission } from '@microsoft/sp-page-context';
import type { IPartialTheme } from '@fluentui/react';

import * as strings from 'NewsWebPartStrings';
import News, { type INewsProps } from './components/News';
import { getItemCount } from './components/NewsLayouts';
import { type FilterCombine, type FilterOperator, type FilterRule, type IFieldOption, type IHubOption, type INewsItem, type INewsQuery, type ISourceSite, type NewsLayout, type NewsSource } from './model/types';
import { parseSiteUrls, uniqueCategories } from './model/newsLogic';
import {
  DEFAULT_PERIOD, getOperators, type IFilterEntry, type ILegacyFilter, migrateFilter, needsValue, PERIODS, toFilter
} from './model/filters';
import { CATEGORY_COLOR_NAMES, getCategoryKey, getImportantColors, type ITagColors } from './model/colors';
import { NewsService } from './services/NewsService';

/** Eintrag unter «Ausgewählte Websites» */
export interface ISiteEntry {
  url?: string;
  filters?: IFilterEntry[];
  filterCombine?: FilterCombine;
}

export interface INewsWebPartProps {
  title: string;
  source: NewsSource;
  sites?: ISiteEntry[];
  /** Bis Version 1.0: URLs zeilenweise, wird beim Laden nach `sites` übernommen */
  selectedSites?: string;
  excludedSites?: string;
  /** Hub-ID → ausgewählt */
  selectedHubs?: Record<string, boolean>;
  layout: NewsLayout;
  itemCount: number;
  compact: boolean;
  compactInNarrow: boolean;
  autoplay: boolean;
  interval: number;
  showTitle: boolean;
  hideWhenEmpty: boolean;
  seeAllUrl?: string;
  showDescription: boolean;
  showAuthor: boolean;
  showDate: boolean;
  showSite: boolean;
  showViews?: boolean;
  showReactions?: boolean;
  /** Kategorieschlüssel → Farbname */
  categoryColors?: Record<string, string>;
  categoryField?: string;
  showCategory?: boolean;
  categoryPicker?: boolean;
  categoryList?: string;
  fromField: string;
  untilField: string;
  importantField?: string;
  filters?: IFilterEntry[];
  filterCombine?: FilterCombine;
  /** Bis Version 1.2: feste Filterfelder, werden beim Laden nach `filters` übernommen */
  filterTitle?: string;
  filterAuthor?: string;
  filterDays?: number;
  filterField?: string;
  filterValue?: string;
  audienceTargeting: boolean;
  /** `p1` … → Schlüssel des angehefteten Beitrags */
  pins?: Record<string, string>;
}

const NATIVE_FROM_FIELD: string = 'PublishStartDate';
const CATEGORY_TYPES: string[] = ['Text', 'Choice', 'MultiChoice', 'TaxonomyFieldType', 'TaxonomyFieldTypeMulti'];
const FILTERABLE_TYPES: string[] = [...CATEGORY_TYPES, 'Number', 'Boolean', 'DateTime'];
const SEARCH_SOURCES: NewsSource[] = ['hub', 'selectedHubs', 'organization', 'recommended', 'tenant'];

export default class NewsWebPart extends BaseClientSideWebPart<INewsWebPartProps> {
  private _root: Root | undefined;
  private _service!: NewsService;
  private _theme: IReadonlyTheme | undefined;
  private _colors: Record<string, string | undefined> = {};
  private _fields: IFieldOption[] = [];
  /** Spalten der einzeln angegebenen Websites, nach URL */
  private readonly _siteFields: Map<string, IFieldOption[]> = new Map();
  private _hubs: IHubOption[] | undefined;
  private _knownCategories: string[] = [];
  /** Alle seit dem Öffnen gesehenen Beiträge, als Auswahl zum Anheften */
  private readonly _knownItems: Map<string, INewsItem> = new Map();

  public render(): void {
    const p: INewsWebPartProps = this.properties;
    const { pageContext } = this.context;
    const query: INewsQuery = this._getQuery();
    const element: React.ReactElement<INewsProps> = React.createElement(News, {
      service: this._service,
      query,
      setupMessage: this._getSetupMessage(query),
      title: p.title,
      onTitleChange: title => {
        this.properties.title = title;
        this.render();
      },
      layout: p.layout,
      itemCount: p.itemCount,
      compact: p.compact,
      compactInNarrow: p.compactInNarrow,
      autoplay: p.autoplay,
      interval: p.interval,
      options: {
        // Datumsformate nach Schweizer Konvention, sofern die Oberfläche deutsch ist
        locale: pageContext.cultureInfo.currentUICultureName.replace(/^de(-DE)?$/i, 'de-CH'),
        showDescription: p.showDescription,
        showAuthor: p.showAuthor,
        showDate: p.showDate,
        showSite: p.showSite && p.source !== 'thisSite',
        showCategory: p.showCategory !== false,
        showViews: !!p.showViews,
        showReactions: !!p.showReactions,
        categoryColors: p.categoryColors,
        dark: !!this._theme?.isInverted
      },
      categoryPicker: !!p.categoryPicker && !!p.categoryField,
      categoryList: this._getCategoryList(),
      showTitle: p.showTitle,
      hideWhenEmpty: p.hideWhenEmpty,
      seeAllUrl: /^(https:\/\/|\/)/i.test((p.seeAllUrl || '').trim()) ? (p.seeAllUrl || '').trim() : '',
      canCreate: pageContext.web.permissions.hasPermission(SPPermission.addListItems),
      isEditMode: this.displayMode === DisplayMode.Edit,
      theme: this._theme as IPartialTheme | undefined,
      colors: this._colors as React.CSSProperties,
      onLoaded: (items, categories) => this._remember(items, categories)
    });

    if (!this._root) {
      this._root = createRoot(this.domElement);
    }
    this._root.render(element);
  }

  protected async onInit(): Promise<void> {
    if (this.properties.selectedSites && !this.properties.sites) {
      this.properties.sites = parseSiteUrls(this.properties.selectedSites, this._origin).map(url => ({ url }));
      this.properties.selectedSites = undefined;
    }
    this._migrateFilters();
    this._service = new NewsService(this.context, this.displayMode !== DisplayMode.Edit);
  }

  private _migrateFilters(): void {
    const p: INewsWebPartProps = this.properties;
    if (!p.filters) {
      p.filters = migrateFilter({ title: p.filterTitle, author: p.filterAuthor, days: p.filterDays, field: p.filterField, value: p.filterValue });
      p.filterTitle = p.filterAuthor = p.filterDays = p.filterField = p.filterValue = undefined;
    }
    p.sites = p.sites?.map(site => site.filters
      ? site
      : { url: site.url, filters: migrateFilter(site as ILegacyFilter, p.categoryField) });
  }

  protected onDisplayModeChanged(): void {
    this._service = new NewsService(this.context, this.displayMode !== DisplayMode.Edit);
  }

  protected onThemeChanged(currentTheme: IReadonlyTheme | undefined): void {
    if (!currentTheme) {
      return;
    }
    this._theme = currentTheme;
    const { semanticColors, palette } = currentTheme;
    const important: ITagColors = getImportantColors(!!currentTheme.isInverted);
    this._colors = {
      '--newsText': semanticColors?.bodyText,
      '--newsSubtext': semanticColors?.bodySubtext,
      '--newsAccent': semanticColors?.primaryButtonBackground || palette?.themePrimary,
      '--newsOnAccent': semanticColors?.primaryButtonText,
      '--newsDivider': semanticColors?.bodyDivider,
      '--newsNeutral': palette?.neutralLighter,
      '--newsImportant': important.background,
      '--newsOnImportant': important.color
    };
  }

  protected onDispose(): void {
    this._root?.unmount();
    this._root = undefined;
  }

  protected get dataVersion(): Version {
    return Version.parse('1.0');
  }

  private _getCategoryList(): string[] {
    return (this.properties.categoryList || '').split(';').map(c => c.trim()).filter((c, i, all) => c && all.indexOf(c) === i);
  }

  private get _origin(): string {
    return new URL(this.context.pageContext.web.absoluteUrl).origin;
  }

  private _getSites(): ISourceSite[] {
    const sites: ISourceSite[] = [];
    (this.properties.sites || []).forEach(entry => {
      const url: string | undefined = parseSiteUrls(entry.url, this._origin)[0];
      if (url) {
        sites.push({
          url,
          filter: toFilter(entry.filters, entry.filterCombine)
        });
      }
    });
    return sites;
  }

  private _getQuery(): INewsQuery {
    const p: INewsWebPartProps = this.properties;
    const origin: string = this._origin;
    const hubs: Record<string, boolean> = p.selectedHubs || {};
    const pins: string[] = [];
    for (let position: number = 1; position <= getItemCount(p.layout, p.itemCount); position++) {
      pins.push(p.pins?.[`p${position}`] || '');
    }
    return {
      source: p.source,
      selectedSites: p.source === 'selectedSites' ? this._getSites() : [],
      selectedHubIds: p.source === 'selectedHubs' ? Object.keys(hubs).filter(id => hubs[id]) : [],
      excludedSites: SEARCH_SOURCES.indexOf(p.source) !== -1 ? parseSiteUrls(p.excludedSites, origin) : [],
      fromField: p.fromField || undefined,
      untilField: p.untilField || undefined,
      importantField: p.importantField || undefined,
      categoryField: p.categoryField || undefined,
      filter: toFilter(p.filters, p.filterCombine),
      audienceTargeting: p.audienceTargeting,
      pins
    };
  }

  private _getSetupMessage(query: INewsQuery): string | undefined {
    if (query.source === 'selectedSites' && !query.selectedSites.length) {
      return strings.SetupSites;
    }
    return query.source === 'selectedHubs' && !query.selectedHubIds.length ? strings.SetupHubs : undefined;
  }

  private _remember(items: INewsItem[], categories: string[]): void {
    const before: number = this._knownItems.size + this._knownCategories.length;
    this._knownCategories = uniqueCategories([...this._knownCategories, ...categories]);
    items.forEach(i => this._knownItems.set(i.key, i));
    if (this._knownItems.size + this._knownCategories.length !== before && this.context.propertyPane.isPropertyPaneOpen()) {
      this.context.propertyPane.refresh();
    }
  }

  // ---------- Eigenschaftenbereich ----------

  private _loadSiteFields(): void {
    if (this.properties.source !== 'selectedSites') {
      return;
    }
    this._getSites().filter(s => !this._siteFields.has(s.url)).forEach(({ url }) => {
      this._siteFields.set(url, []);
      this._service.getFieldOptions(url).then(fields => {
        this._siteFields.set(url, fields);
        this.context.propertyPane.refresh();
      }).catch(error => console.warn(`[News] Spalten von ${url} nicht lesbar`, error));
    });
  }

  protected onPropertyPaneFieldChanged(propertyPath: string): void {
    const filter: RegExpExecArray | null = /^(?:sites\[(\d+)\]\.)?filters\[(\d+)\]\.(type|field|period|operator|person)$/.exec(propertyPath);
    if (filter) {
      const entries: IFilterEntry[] = (filter[1] ? this.properties.sites?.[Number(filter[1])].filters : this.properties.filters) || [];
      const index: number = Number(filter[2]);
      const { type, field } = entries[index];
      // Eingaben der vorherigen Auswahl nicht stehen lassen
      if (filter[3] === 'type') {
        entries[index] = { type };
      } else if (filter[3] === 'field') {
        entries[index] = { type, field, operator: getOperators(this._getFieldType(field, filter[1]))[0] };
      }
      this.context.propertyPane.refresh();
    }
    if (propertyPath === 'source') {
      if (this.properties.source === 'selectedSites' && !this.properties.sites?.length) {
        this.properties.sites = [{}];
      }
      this.context.propertyPane.refresh();
    }
    this._loadSiteFields();
  }

  protected onPropertyPaneConfigurationStart(): void {
    this._loadSiteFields();
    const refresh = (): void => this.context.propertyPane.refresh();
    if (!this._fields.length) {
      this._service.getFieldOptions().then(fields => {
        this._fields = fields;
        refresh();
      }).catch(error => console.warn('[News] Spalten nicht lesbar', error));
    }
    if (!this._hubs) {
      this._service.getHubOptions().then(hubs => {
        this._hubs = hubs;
        refresh();
      }).catch(error => {
        console.warn('[News] Hubs nicht lesbar', error);
        this._hubs = [];
        refresh();
      });
    }
    // Mehr Auswahl zum Anheften als nur die gerade angezeigten Beiträge
    const query: INewsQuery = this._getQuery();
    if (!this._getSetupMessage(query)) {
      this._service.load(query, 30).then(result => this._remember(result.items, result.categories))
        .catch(error => console.warn('[News] Auswahl zum Anheften nicht lesbar', error));
    }
  }

  protected getPropertyPaneConfiguration(): IPropertyPaneConfiguration {
    return {
      pages: [
        { header: { description: strings.PageSource }, groups: [this._getSourceGroup(), ...this._getSiteGroups(), this._getLayoutGroup(), this._getDisplayGroup()] },
        { header: { description: strings.PagePublishing }, groups: [this._getPublishingGroup(), this._getCategoryGroup()] },
        { header: { description: strings.PageFilter }, groups: this._getFilterGroups() },
        { header: { description: strings.PageOrganize }, groups: [this._getPinsGroup()] }
      ]
    };
  }

  private _toggle(property: keyof INewsWebPartProps, label: string): IPropertyPaneField<unknown> {
    return PropertyPaneToggle(property, { label, onText: strings.On, offText: strings.Off });
  }

  private _getSourceGroup(): IPropertyPaneGroup {
    const { source } = this.properties;
    const fields: IPropertyPaneField<unknown>[] = [
      PropertyPaneDropdown('source', {
        label: strings.SourceLabel,
        options: [
          { key: 'tenant', text: strings.SourceTenant },
          { key: 'recommended', text: strings.SourceRecommended },
          { key: 'organization', text: strings.SourceOrganization },
          { key: 'hub', text: strings.SourceHub },
          { key: 'selectedHubs', text: strings.SourceSelectedHubs },
          { key: 'thisSite', text: strings.SourceThisSite },
          { key: 'selectedSites', text: strings.SourceSelectedSites },
          { key: 'followed', text: strings.SourceFollowed }
        ]
      })
    ];
    if (source === 'selectedHubs') {
      if (this._hubs?.length) {
        this._hubs.forEach(hub => fields.push(PropertyPaneCheckbox(`selectedHubs.${hub.id}`, { text: hub.title })));
      } else {
        fields.push(PropertyPaneLabel('', { text: this._hubs ? strings.HubsEmpty : strings.HubsLoading }));
      }
    }
    if (SEARCH_SOURCES.indexOf(source) !== -1) {
      fields.push(PropertyPaneTextField('excludedSites', { label: strings.ExcludedSitesLabel, multiline: true, rows: 3, deferredValidationTime: 800 }));
    }
    return { groupName: strings.GroupSource, groupFields: fields };
  }

  private _changeSites(sites: ISiteEntry[]): void {
    this.properties.sites = sites;
    this.context.propertyPane.refresh();
    this.render();
  }

  /** Pro Website eine Gruppe mit URL und eigenem Filter */
  private _getSiteGroups(): IPropertyPaneGroup[] {
    if (this.properties.source !== 'selectedSites') {
      return [];
    }
    const sites: ISiteEntry[] = this.properties.sites || [];
    const groups: IPropertyPaneGroup[] = sites.map((entry, i) => {
      const path = (name: keyof ISiteEntry): string => `sites[${i}].${name}`;
      const url: string | undefined = parseSiteUrls(entry.url, this._origin)[0];
      const fields: IFieldOption[] = (url && this._siteFields.get(url)) || [];
      return {
        groupName: strings.SiteGroup.replace('{0}', `${i + 1}`),
        groupFields: [
          PropertyPaneTextField(path('url'), { label: strings.SiteUrlLabel, placeholder: '/sites/news', deferredValidationTime: 800 }),
          ...this._getFilterFields(`sites[${i}].`, entry, fields, filters => this._changeSites(
            sites.map((site, index) => index === i ? { ...site, filters } : site)
          )),
          PropertyPaneHorizontalRule(),
          PropertyPaneButton('', {
            text: strings.RemoveSite, icon: 'Delete', buttonType: PropertyPaneButtonType.Command,
            onClick: () => this._changeSites(sites.filter((_, index) => index !== i))
          })
        ]
      };
    });
    groups.push({
      groupFields: [PropertyPaneButton('', {
        text: strings.AddSite, icon: 'Add', buttonType: PropertyPaneButtonType.Command, onClick: () => this._changeSites([...sites, {}])
      })]
    });
    return groups;
  }

  private _getCategoryGroup(): IPropertyPaneGroup {
    const { categoryField, categoryPicker } = this.properties;
    const colorNames: Record<string, string> = {
      blue: strings.ColorBlue, teal: strings.ColorTeal, green: strings.ColorGreen, orange: strings.ColorOrange,
      purple: strings.ColorPurple, pink: strings.ColorPink, brown: strings.ColorBrown, gray: strings.ColorGray
    };
    // Auch Spalten anbieten, die nur in den angegebenen Websites existieren
    const fields: IFieldOption[] = this._fields.slice();
    this._siteFields.forEach(siteFields => siteFields.forEach(f => {
      if (!fields.some(x => x.internalName === f.internalName)) {
        fields.push(f);
      }
    }));
    return {
      groupName: strings.GroupCategories,
      groupFields: [
        PropertyPaneDropdown('categoryField', {
          label: strings.CategoryFieldLabel, options: this._fieldOptions(CATEGORY_TYPES, categoryField, [{ key: '', text: strings.FieldNone }], fields)
        }),
        ...(categoryField ? [
          this._toggle('showCategory', strings.ShowCategoryLabel),
          this._toggle('categoryPicker', strings.CategoryPickerLabel),
          ...(categoryPicker ? [PropertyPaneTextField('categoryList', { label: strings.CategoryListLabel, deferredValidationTime: 500 })] : []),
          ...uniqueCategories([...this._getCategoryList(), ...this._knownCategories]).map(category =>
            PropertyPaneDropdown(`categoryColors.${getCategoryKey(category)}`, {
              label: strings.CategoryColorLabel.replace('{0}', category),
              options: [
                { key: '', text: strings.ColorNone },
                ...CATEGORY_COLOR_NAMES.map(name => ({ key: name, text: colorNames[name] }))
              ]
            }))
        ] : [])
      ]
    };
  }

  private _getLayoutGroup(): IPropertyPaneGroup {
    const { layout, autoplay } = this.properties;
    const fields: IPropertyPaneField<unknown>[] = [
      PropertyPaneDropdown('layout', {
        label: strings.GroupLayout,
        options: [
          { key: 'topStory', text: strings.LayoutTopStory },
          { key: 'list', text: strings.LayoutList },
          { key: 'sideBySide', text: strings.LayoutSideBySide },
          { key: 'hubNews', text: strings.LayoutHubNews },
          { key: 'carousel', text: strings.LayoutCarousel },
          { key: 'tiles', text: strings.LayoutTiles },
          { key: 'filmstrip', text: strings.LayoutFilmstrip }
        ]
      })
    ];
    const rotates: boolean = layout === 'carousel' || layout === 'filmstrip';
    if (rotates || layout === 'list' || layout === 'tiles') {
      fields.push(PropertyPaneSlider('itemCount', { label: strings.ItemCountLabel, min: 1, max: layout === 'tiles' ? 5 : 20 }));
    }
    if (layout === 'list') {
      fields.push(this._toggle('compact', strings.CompactLabel));
    }
    if (rotates) {
      fields.push(this._toggle('autoplay', strings.AutoplayLabel));
      if (autoplay) {
        fields.push(PropertyPaneSlider('interval', { label: strings.IntervalLabel, min: 2, max: 30 }));
      }
    } else if (layout !== 'tiles') {
      fields.push(this._toggle('compactInNarrow', strings.CompactInNarrowLabel));
    }
    return { groupName: strings.GroupLayout, groupFields: fields };
  }

  private _getDisplayGroup(): IPropertyPaneGroup {
    const { showTitle, source } = this.properties;
    return {
      groupName: strings.GroupDisplay,
      groupFields: [
        this._toggle('showTitle', strings.ShowTitleLabel),
        ...(showTitle ? [PropertyPaneTextField('seeAllUrl', { label: strings.SeeAllUrlLabel })] : []),
        this._toggle('hideWhenEmpty', strings.HideWhenEmptyLabel),
        this._toggle('showDescription', strings.ShowDescriptionLabel),
        this._toggle('showAuthor', strings.ShowAuthorLabel),
        this._toggle('showDate', strings.ShowDateLabel),
        this._toggle('showViews', strings.ShowViewsLabel),
        this._toggle('showReactions', strings.ShowReactionsLabel),
        ...(source !== 'thisSite' ? [this._toggle('showSite', strings.ShowSiteLabel)] : [])
      ]
    };
  }

  /** Behält einen gewählten Wert in der Liste, auch wenn die Spalte nur in anderen Websites existiert. */
  private _fieldOptions(
    types: string[], current: string | undefined, extra: IPropertyPaneDropdownOption[], fields: IFieldOption[] = this._fields
  ): IPropertyPaneDropdownOption[] {
    const options: IPropertyPaneDropdownOption[] = [
      ...extra,
      ...fields
        .filter(f => types.indexOf(f.type) !== -1 && !extra.some(e => e.key === f.internalName))
        .map(f => ({ key: f.internalName, text: `${f.title} (${f.internalName})` }))
    ];
    if (current && !options.some(o => o.key === current)) {
      options.push({ key: current, text: fields.length ? strings.FieldNotOnSite.replace('{0}', current) : current });
    }
    return options;
  }

  private _getPublishingGroup(): IPropertyPaneGroup {
    const { fromField, untilField, importantField } = this.properties;
    const none: IPropertyPaneDropdownOption = { key: '', text: strings.FieldNone };
    return {
      groupName: strings.GroupPublishing,
      groupFields: [
        PropertyPaneDropdown('fromField', {
          label: strings.FromFieldLabel,
          options: this._fieldOptions(['DateTime'], fromField, [none, { key: NATIVE_FROM_FIELD, text: strings.FieldNative }])
        }),
        PropertyPaneDropdown('untilField', { label: strings.UntilFieldLabel, options: this._fieldOptions(['DateTime'], untilField, [none]) }),
        PropertyPaneDropdown('importantField', { label: strings.ImportantFieldLabel, options: this._fieldOptions(['DateTime'], importantField, [none]) })
      ]
    };
  }

  private _getFieldType(name: string | undefined, siteIndex?: string): string | undefined {
    const url: string | undefined = siteIndex && parseSiteUrls(this.properties.sites?.[Number(siteIndex)].url, this._origin)[0];
    const fields: IFieldOption[] = (url && this._siteFields.get(url)) || this._fields;
    return fields.filter(f => f.internalName === name)[0]?.type;
  }

  private _getFilterGroups(): IPropertyPaneGroup[] {
    return [
      {
        groupName: strings.GroupFilter,
        groupFields: this._getFilterFields('', this.properties, this._fields, filters => {
          this.properties.filters = filters;
          this.context.propertyPane.refresh();
          this.render();
        })
      },
      { groupName: strings.GroupAudience, groupFields: [this._toggle('audienceTargeting', strings.AudienceLabel)] }
    ];
  }

  /** Filterliste mit «Filter hinzufügen», gemeinsam für das ganze Webpart und für einzelne Websites */
  private _getFilterFields(
    prefix: string, owner: { filters?: IFilterEntry[] }, columns: IFieldOption[], change: (filters: IFilterEntry[]) => void
  ): IPropertyPaneField<unknown>[] {
    const entries: IFilterEntry[] = owner.filters || [];
    const fields: IPropertyPaneField<unknown>[] = [];
    if (entries.length > 1) {
      const combine: { key: FilterCombine; text: string }[] = [
        { key: 'auto', text: strings.CombineAuto }, { key: 'all', text: strings.CombineAll }, { key: 'any', text: strings.CombineAny }
      ];
      fields.push(PropertyPaneDropdown(`${prefix}filterCombine`, { label: strings.CombineLabel, selectedKey: 'auto', options: combine }));
    }
    entries.forEach((entry, i) => {
      if (i || entries.length > 1) {
        fields.push(PropertyPaneHorizontalRule());
      }
      fields.push(...this._getFilterEntry(`${prefix}filters[${i}].`, entry, i, columns));
      fields.push(PropertyPaneButton('', {
        text: strings.RemoveFilter, icon: 'Delete', buttonType: PropertyPaneButtonType.Command,
        onClick: () => change(entries.filter((_, index) => index !== i))
      }));
    });
    fields.push(PropertyPaneButton('', {
      text: strings.AddFilter, icon: 'Filter', buttonType: PropertyPaneButtonType.Command, onClick: () => change([...entries, { type: 'title' }])
    }));
    return fields;
  }

  private _getFilterEntry(path: string, entry: IFilterEntry, index: number, columns: IFieldOption[]): IPropertyPaneField<unknown>[] {
    const types: { key: FilterRule['type']; text: string }[] = [
      { key: 'title', text: strings.FilterTitle },
      { key: 'added', text: strings.FilterAdded },
      { key: 'changed', text: strings.FilterChanged },
      { key: 'createdBy', text: strings.FilterCreatedBy },
      { key: 'modifiedBy', text: strings.FilterModifiedBy },
      { key: 'property', text: strings.FilterFieldLabel }
    ];
    const fields: IPropertyPaneField<unknown>[] = [
      PropertyPaneDropdown(`${path}type`, { label: strings.FilterLabel.replace('{0}', `${index + 1}`), options: types })
    ];
    const text = (label: string): IPropertyPaneField<unknown> => PropertyPaneTextField(`${path}text`, { label, deferredValidationTime: 500 });
    switch (entry.type) {
      case 'added':
      case 'changed':
        fields.push(PropertyPaneDropdown(`${path}period`, {
          label: strings.PeriodLabel,
          selectedKey: entry.period || DEFAULT_PERIOD,
          options: [
            ...PERIODS.map(days => ({ key: `${days}`, text: days ? strings.PeriodDays.replace('{0}', `${days}`) : strings.PeriodToday })),
            { key: 'custom', text: strings.PeriodCustom }
          ]
        }));
        if (entry.period === 'custom') {
          fields.push(PropertyPaneSlider(`${path}days`, { label: strings.DaysLabel, min: 1, max: 365, step: 1 }));
        }
        break;
      case 'createdBy':
      case 'modifiedBy':
        fields.push(PropertyPaneDropdown(`${path}person`, {
          label: strings.PersonLabel,
          selectedKey: entry.person || 'text',
          options: [{ key: 'text', text: strings.PersonText }, { key: 'me', text: strings.PersonMe }]
        }));
        if (entry.person !== 'me') {
          fields.push(text(strings.PersonTextLabel));
        }
        break;
      case 'property': {
        const type: string | undefined = columns.filter(c => c.internalName === entry.field)[0]?.type;
        const operators: FilterOperator[] = getOperators(type);
        const operator: FilterOperator = entry.operator || operators[0];
        const names: Record<FilterOperator, string> = {
          eq: strings.OperatorEq, ne: strings.OperatorNe, contains: strings.OperatorContains, yes: strings.OperatorYes, no: strings.OperatorNo,
          ge: type === 'DateTime' ? strings.OperatorFrom : strings.OperatorGe,
          le: type === 'DateTime' ? strings.OperatorUntil : strings.OperatorLe,
          empty: strings.OperatorEmpty, notEmpty: strings.OperatorNotEmpty
        };
        fields.push(PropertyPaneDropdown(`${path}field`, {
          label: strings.ColumnLabel, options: this._fieldOptions(FILTERABLE_TYPES, entry.field, [], columns)
        }));
        if (entry.field) {
          fields.push(PropertyPaneDropdown(`${path}operator`, {
            label: strings.OperatorLabel,
            selectedKey: operator,
            options: [...operators, ...(operators.indexOf(operator) === -1 ? [operator] : [])].map(o => ({ key: o, text: names[o] }))
          }));
          if (needsValue(operator)) {
            const single: boolean = operator === 'contains' || operator === 'ge' || operator === 'le';
            fields.push(PropertyPaneTextField(`${path}value`, {
              label: type === 'DateTime' ? strings.DateValueLabel : single ? strings.SingleValueLabel : strings.FilterValueLabel,
              deferredValidationTime: 500
            }));
          }
        }
        break;
      }
      default:
        fields.push(text(strings.FilterTitleText));
    }
    return fields;
  }

  private _getPinsGroup(): IPropertyPaneGroup {
    const items: IPropertyPaneDropdownOption[] = [];
    this._knownItems.forEach(i => items.push({ key: i.key, text: i.siteTitle ? `${i.title} – ${i.siteTitle}` : i.title }));
    const fields: IPropertyPaneField<unknown>[] = [];
    for (let position: number = 1; position <= getItemCount(this.properties.layout, this.properties.itemCount); position++) {
      const current: string | undefined = this.properties.pins?.[`p${position}`];
      fields.push(PropertyPaneDropdown(`pins.p${position}`, {
        label: strings.PositionLabel.replace('{0}', `${position}`),
        options: [
          { key: '', text: strings.Automatic },
          ...(current && !this._knownItems.has(current) ? [{ key: current, text: strings.PinnedUnavailable }] : []),
          ...items
        ]
      }));
    }
    return { groupName: strings.GroupPins, groupFields: fields };
  }
}
