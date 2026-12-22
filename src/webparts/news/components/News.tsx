import * as React from 'react';
import {
  ActionButton, DefaultButton, IPartialTheme, Link, MessageBar, MessageBarType, Panel, PanelType, SearchBox, Shimmer, ShimmerElementType, ThemeProvider
} from '@fluentui/react';
import * as strings from 'NewsWebPartStrings';
import styles from './News.module.scss';
import { INewsItem, INewsQuery, INewsResult, INewsStats, NewsLayout } from '../model/types';
import { getCategoryColors, ITagColors } from '../model/colors';
import { INewsService } from '../services/NewsService';
import { INewsDisplayOptions, NewsCard } from './NewsCard';
import { getItemCount, NewsLayouts } from './NewsLayouts';

export interface INewsProps {
  service: INewsService;
  query: INewsQuery;
  /** Offene Konfiguration, z. B. keine Website angegeben */
  setupMessage?: string;
  title: string;
  onTitleChange: (title: string) => void;
  layout: NewsLayout;
  itemCount: number;
  compact: boolean;
  compactInNarrow: boolean;
  autoplay: boolean;
  interval: number;
  options: INewsDisplayOptions;
  /** Kategorieauswahl für Besuchende */
  categoryPicker: boolean;
  /** Feste Kategorien in dieser Reihenfolge; leer = automatisch */
  categoryList: string[];
  showTitle: boolean;
  hideWhenEmpty: boolean;
  seeAllUrl: string;
  canCreate: boolean;
  isEditMode: boolean;
  theme?: IPartialTheme;
  /** Designfarben als CSS-Variablen, auch für das Panel ausserhalb des Webparts */
  colors: React.CSSProperties;
  onLoaded: (items: INewsItem[], categories: string[]) => void;
}

interface INewsData {
  result?: INewsResult;
  error?: string;
  loading: boolean;
}

const SEE_ALL_STEP: number = 30;
const MAX_TIMEOUT: number = 6 * 60 * 60 * 1000;

function useNews(service: INewsService, query: INewsQuery | undefined, count: number, options: INewsDisplayOptions): INewsData {
  const { showViews, showReactions } = options;
  const [data, setData] = React.useState<INewsData>({ loading: true });
  const [stats, setStats] = React.useState<Record<string, INewsStats>>({});
  const [refresh, setRefresh] = React.useState(0);
  // Inhaltlich vergleichen: das Webpart erstellt die Abfrage bei jedem Rendern neu
  const queryKey: string = query ? JSON.stringify(query) : '';

  React.useEffect(() => {
    if (!queryKey) {
      return undefined;
    }
    let cancelled: boolean = false;
    setData(previous => ({ ...previous, loading: true }));
    service.load(JSON.parse(queryKey), count).then(
      result => !cancelled && setData({ result, loading: false }),
      error => !cancelled && setData({ error: error instanceof Error ? error.message : String(error), loading: false })
    ).catch(console.error);
    return () => { cancelled = true; };
  }, [service, queryKey, count, refresh]);

  // Aufrufe und Reaktionen nachladen, damit die News nicht darauf warten müssen
  const loaded: INewsItem[] | undefined = data.result?.items;
  React.useEffect(() => {
    if (!(showViews || showReactions) || !loaded?.length) {
      return undefined;
    }
    let cancelled: boolean = false;
    service.loadStats(loaded, { views: showViews, reactions: showReactions })
      .then(found => !cancelled && setStats(found))
      .catch(error => console.warn('[News] Aufrufe oder Reaktionen nicht lesbar', error));
    return () => { cancelled = true; };
  }, [service, loaded, showViews, showReactions]);

  // Offene Seiten zum nächsten Von/Bis-Zeitpunkt aktualisieren
  const nextChange: number | undefined = data.result?.nextChange?.getTime();
  React.useEffect(() => {
    if (nextChange === undefined) {
      return undefined;
    }
    const delay: number = Math.min(Math.max(nextChange - Date.now(), 0) + 1000, MAX_TIMEOUT);
    const timer: number = window.setTimeout(() => setRefresh(r => r + 1), delay);
    return () => window.clearTimeout(timer);
  }, [nextChange, refresh]);

  return React.useMemo(() => data.result
    ? { ...data, result: { ...data.result, items: data.result.items.map(i => ({ ...i, stats: stats[i.key] })) } }
    : data, [data, stats]);
}

const Loading: React.FC = () => (
  <div aria-busy="true" aria-label={strings.Loading}>
    {[0, 1, 2].map(i => (
      <Shimmer key={i} className={styles.shimmer} shimmerElements={[
        { type: ShimmerElementType.line, width: 140, height: 80 },
        { type: ShimmerElementType.gap, width: 16, height: 80 },
        { type: ShimmerElementType.line, height: 80 }
      ]} />
    ))}
  </div>
);

const CategoryPicker: React.FC<{
  categories: string[]; colors?: Record<string, string>; dark: boolean; selected?: string; onSelect: (category?: string) => void;
}> = ({ categories, colors, dark, selected, onSelect }) => (
  <div className={styles.picker} role="group" aria-label={strings.CategoriesLabel}>
    {[undefined, ...categories].map(c => {
      const tag: ITagColors | undefined = c ? getCategoryColors(colors, c, dark) : undefined;
      return <button
        key={c || ''} type="button" aria-pressed={c === selected}
        className={`${styles.pick} ${c === selected ? styles.pickActive : ''}`} onClick={() => onSelect(c)}
        style={tag && c === selected ? { ...tag, borderColor: tag.background } : undefined}
      >
        {tag && c !== selected && <span className={styles.pickDot} style={{ background: tag.background }} />}
        {c || strings.AllCategories}
      </button>;
    })}
  </div>
);

const SeeAllPanel: React.FC<{ props: INewsProps; picker: React.ReactNode; onDismiss: () => void }> = ({ props, picker, onDismiss }) => {
  const [count, setCount] = React.useState(SEE_ALL_STEP);
  const [input, setInput] = React.useState('');
  const [search, setSearch] = React.useState('');
  // Erst suchen, wenn die Eingabe kurz ruht
  React.useEffect(() => {
    const text: string = input.trim();
    const timer: number = window.setTimeout(() => {
      setSearch(text.length > 1 ? text : '');
      setCount(SEE_ALL_STEP);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [input]);
  const query: INewsQuery = { ...props.query, filter: { ...props.query.filter, search: search || undefined } };
  const { result, error, loading } = useNews(props.service, query, count, props.options);
  return (
    <Panel isOpen isLightDismiss type={PanelType.medium} headerText={props.title || strings.DefaultTitle} closeButtonAriaLabel={strings.Close} onDismiss={onDismiss}>
      <SearchBox className={styles.search} placeholder={strings.SearchPlaceholder} ariaLabel={strings.SearchPlaceholder} value={input} onChange={(_, value) => setInput(value || '')} />
      <div style={props.colors}>{picker}</div>
      <div className={styles.panelList} style={props.colors} aria-live="polite">
        {!loading && !error && !result?.items.length && <div className={styles.empty}>{search ? strings.EmptySearch.replace('{0}', search) : strings.Empty}</div>}
        {result?.items.map(item => <NewsCard key={item.key} item={item} options={props.options} className={styles.row} imageWidth={400} />)}
        {loading && <Loading />}
        {error && <MessageBar messageBarType={MessageBarType.error}>{strings.LoadError}</MessageBar>}
        {!loading && result?.hasMore && <DefaultButton text={strings.ShowMore} onClick={() => setCount(count + SEE_ALL_STEP)} />}
      </div>
    </Panel>
  );
};

/** Hinweise nur für Bearbeitende */
const EditorHints: React.FC<{ result: INewsResult; query: INewsQuery }> = ({ result, query }) => {
  const hints: string[] = [];
  const list = (urls: string[]): string => {
    const names: string[] = urls.slice(0, 5).map(u => u.replace(/^https?:\/\/[^/]+/, '') || '/');
    return names.join(', ') + (urls.length > 5 ? ` (+${urls.length - 5})` : '');
  };
  if (result.scheduledCount || result.expiredCount) {
    hints.push(strings.HiddenHint.replace('{0}', `${result.scheduledCount}`).replace('{1}', `${result.expiredCount}`));
  }
  if (result.sitesWithoutUntilField.length) {
    hints.push(strings.MissingFieldHint.replace('{0}', query.untilField || '').replace('{1}', list(result.sitesWithoutUntilField)));
  }
  if (result.failedSites.length) {
    hints.push(strings.FailedSitesHint.replace('{0}', list(result.failedSites)));
  }
  if (result.audienceLookupFailed) {
    hints.push(strings.AudienceHint);
  }
  if (result.peopleLookupFailed) {
    hints.push(strings.PeopleHint);
  }
  if (result.truncated) {
    hints.push(strings.TruncatedHint);
  }
  return hints.length ? (
    <MessageBar messageBarType={result.failedSites.length || result.audienceLookupFailed ? MessageBarType.warning : MessageBarType.info} isMultiline className={styles.hints}>
      {hints.map(h => <div key={h}>{h}</div>)}
    </MessageBar>
  ) : null;
};

const News: React.FC<INewsProps> = ({ query: baseQuery, ...rest }) => {
  const [category, setCategory] = React.useState<string | undefined>(undefined);
  const [foundCategories, setFoundCategories] = React.useState<string[]>([]);
  const query: INewsQuery = { ...baseQuery, filter: { ...baseQuery.filter, category } };
  const props: INewsProps = { ...rest, query };
  const { service, layout, isEditMode, onLoaded } = props;
  const count: number = getItemCount(layout, props.itemCount);
  const { result, error, loading } = useNews(service, props.setupMessage ? undefined : query, count, props.options);
  const [seeAll, setSeeAll] = React.useState(false);
  const [createState, setCreateState] = React.useState<'idle' | 'busy' | 'failed'>('idle');
  const items: INewsItem[] = result?.items || [];

  React.useEffect(() => {
    if (result) {
      onLoaded(result.items, result.categories);
      if (!category) {
        // Nur die ungefilterte Abfrage kennt alle Kategorien
        setFoundCategories(result.categories);
      }
    }
  }, [result]);

  const baseKey: string = JSON.stringify(baseQuery);
  React.useEffect(() => setCategory(undefined), [baseKey, props.categoryPicker]);

  const categories: string[] = props.categoryList.length ? props.categoryList : foundCategories;

  const picker: JSX.Element | null = props.categoryPicker && categories.length > 0
    ? <CategoryPicker categories={categories} colors={props.options.categoryColors} dark={props.options.dark} selected={category} onSelect={setCategory} />
    : null;

  const isEmpty: boolean = !loading && !error && !items.length;
  if (isEmpty && props.hideWhenEmpty && !category && !isEditMode) {
    return null;
  }

  const create = async (): Promise<void> => {
    setCreateState('busy');
    try {
      window.location.assign(await service.createNewsPost());
    } catch (e) {
      console.error('[News] Beitrag konnte nicht angelegt werden', e);
      setCreateState('failed');
    }
  };

  return (
    <ThemeProvider theme={props.theme} className={styles.news} style={props.colors}>
      {(props.showTitle || isEditMode) && (
        <div className={styles.header}>
          {isEditMode
            ? <input className={styles.headingInput} value={props.title} placeholder={strings.DefaultTitle} aria-label={strings.TitleLabel} onChange={e => props.onTitleChange(e.target.value)} />
            : <h2 className={styles.heading}>{props.title}</h2>}
          {props.showTitle && (props.seeAllUrl
            ? <Link href={props.seeAllUrl}>{strings.SeeAll}</Link>
            : <Link onClick={() => setSeeAll(true)}>{strings.SeeAll}</Link>)}
        </div>
      )}
      {props.showTitle && props.canCreate && !isEditMode && (
        <ActionButton className={styles.add} iconProps={{ iconName: 'Add' }} text={strings.AddNews} disabled={createState === 'busy'} onClick={create} />
      )}
      {createState === 'failed' && <MessageBar messageBarType={MessageBarType.error}>{strings.CreateError}</MessageBar>}
      {isEditMode && result && <EditorHints result={result} query={query} />}
      {props.setupMessage
        ? isEditMode && <MessageBar>{props.setupMessage}</MessageBar>
        : <>
          {picker}
          {loading && !result && <Loading />}
          {error && (
            <MessageBar messageBarType={MessageBarType.error} isMultiline>
              {strings.LoadError}{isEditMode && <div>{error}</div>}
            </MessageBar>
          )}
          {isEmpty && <div className={styles.empty}>{category ? strings.EmptyCategory : strings.Empty}</div>}
          {items.length > 0 && (
            <NewsLayouts
              key={category || ''}
              layout={layout} items={items} options={props.options} compact={props.compact} compactInNarrow={props.compactInNarrow}
              autoplay={props.autoplay && !isEditMode} interval={props.interval}
            />
          )}
        </>}
      {seeAll && <SeeAllPanel props={props} picker={picker} onDismiss={() => setSeeAll(false)} />}
    </ThemeProvider>
  );
};

export default News;
