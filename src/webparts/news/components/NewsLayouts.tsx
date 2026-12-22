import * as React from 'react';
import * as strings from 'NewsWebPartStrings';
import styles from './News.module.scss';
import { INewsItem, NewsLayout } from '../model/types';
import { INewsDisplayOptions, NewsCard } from './NewsCard';
import { Carousel, Filmstrip } from './Carousels';

export interface INewsLayoutProps {
  layout: NewsLayout;
  items: INewsItem[];
  options: INewsDisplayOptions;
  compact: boolean;
  compactInNarrow: boolean;
  autoplay: boolean;
  interval: number;
}

/** Fixe Anzahl pro Layout; bei den übrigen gilt der Regler im Eigenschaftenbereich. */
const FIXED_COUNT: Partial<Record<NewsLayout, number>> = { topStory: 4, sideBySide: 4, hubNews: 8 };
const MAX_TILES: number = 5;
const HUB_CARDS: number = 4;

export function getItemCount(layout: NewsLayout, configured: number): number {
  const count: number = FIXED_COUNT[layout] || Math.max(1, configured || 4);
  return layout === 'tiles' ? Math.min(MAX_TILES, count) : count;
}

export const NewsLayouts: React.FC<INewsLayoutProps> = props => {
  const { layout, items, options, compact, autoplay, interval } = props;
  const row = (item: INewsItem): JSX.Element =>
    <NewsCard key={item.key} item={item} options={options} className={styles.row} imageWidth={400} />;

  const render = (): JSX.Element => {
    switch (layout) {
      case 'topStory':
        return (
          <div className={items.length > 1 ? styles.topStory : ''}>
            <NewsCard item={items[0]} options={options} className={styles.stacked} imageWidth={1000} eager />
            {items.length > 1 && (
              <div className={styles.topStoryRest}>
                {items.slice(1).map(item => (
                  <NewsCard key={item.key} item={item} options={options} className={styles.row} imageWidth={400} hideDescription />
                ))}
              </div>
            )}
          </div>
        );
      case 'list':
        return (
          <div className={compact ? styles.compact : styles.list}>
            {items.map(item => compact
              ? <NewsCard key={item.key} item={item} options={options} className={styles.compactRow} imageWidth={100} hideImage hideDescription />
              : row(item))}
          </div>
        );
      case 'hubNews': {
        const headlines: INewsItem[] = items.slice(HUB_CARDS);
        return (
          <div className={headlines.length ? styles.hub : ''}>
            <div className={styles.hubCards}>
              {items.slice(0, HUB_CARDS).map(item => (
                <NewsCard key={item.key} item={item} options={options} className={styles.stacked} imageWidth={600} />
              ))}
            </div>
            {headlines.length > 0 && (
              <div className={styles.hubHeadlines} role="group" aria-label={strings.MoreNews}>
                {headlines.map(item => (
                  <NewsCard key={item.key} item={item} options={options} className={styles.compactRow} imageWidth={100} hideImage hideDescription />
                ))}
              </div>
            )}
          </div>
        );
      }
      case 'carousel':
        return <Carousel items={items} options={options} autoplay={autoplay} interval={interval} />;
      case 'filmstrip':
        return <Filmstrip items={items} options={options} autoplay={autoplay} interval={interval} />;
      case 'tiles':
        return (
          <div className={`${styles.tiles} ${styles[`tiles${items.length}` as 'tiles1']}`}>
            {items.map((item, i) => (
              <NewsCard key={item.key} item={item} options={options} className={styles.overlay} imageWidth={i ? 600 : 1000} hideDescription={i > 0} eager={!i} />
            ))}
          </div>
        );
      default:
        return <div className={styles.sideBySide}>{items.map(row)}</div>;
    }
  };

  return <div className={props.compactInNarrow ? styles.compactInNarrow : ''}>{render()}</div>;
};
