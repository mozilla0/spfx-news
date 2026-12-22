/// <reference lib="es2020.intl" />
import * as React from 'react';
import { Icon } from '@fluentui/react';
import { ImageHelper } from '@microsoft/sp-image-helper';
import * as strings from 'NewsWebPartStrings';
import styles from './News.module.scss';
import { INewsItem } from '../model/types';
import { getDisplayDate, isImportant } from '../model/newsLogic';
import { getCategoryColors, ITagColors } from '../model/colors';

export interface INewsDisplayOptions {
  locale: string;
  showDescription: boolean;
  showAuthor: boolean;
  showDate: boolean;
  showSite: boolean;
  showCategory: boolean;
  showViews: boolean;
  /** Likes und Kommentare */
  showReactions: boolean;
  /** Kategorieschlüssel → Farbname */
  categoryColors?: Record<string, string>;
  /** Dunkler Bereich oder dunkles Design */
  dark: boolean;
}

export function formatDate(date: Date, locale: string, now: Date = new Date()): string {
  const minutes: number = Math.round((now.getTime() - date.getTime()) / 60000);
  if (minutes >= 0 && minutes < 7 * 24 * 60) {
    const relative: Intl.RelativeTimeFormat = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (minutes < 60) {
      return relative.format(-minutes, 'minute');
    }
    if (minutes < 24 * 60) {
      return relative.format(-Math.round(minutes / 60), 'hour');
    }
    const midnight = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return relative.format(-Math.round((midnight(now) - midnight(date)) / 86400000), 'day');
  }
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

export const NewsImage: React.FC<{ item: INewsItem; width: number; eager?: boolean }> = ({ item, width, eager }) => {
  // 0 = optimierte Vorschau, 1 = Originalbild, 2 = Platzhalter
  const [stage, setStage] = React.useState(0);
  React.useEffect(() => setStage(0), [item.imageUrl]);

  if (!item.imageUrl || stage === 2) {
    return <div className={styles.placeholder} aria-hidden="true"><Icon iconName="News" /></div>;
  }
  const src: string = stage === 0 ? ImageHelper.convertToImageUrl({ sourceUrl: item.imageUrl, width }) : item.imageUrl;
  return (
    <img
      className={styles.image} src={src} alt="" loading={eager ? 'eager' : 'lazy'}
      onError={() => setStage(stage === 0 && src !== item.imageUrl ? 1 : 2)}
    />
  );
};

export const NewsMeta: React.FC<{ item: INewsItem; options: INewsDisplayOptions }> = ({ item, options }) => {
  const parts: string[] = [];
  if (options.showAuthor && item.author) {
    parts.push(item.author);
  }
  if (options.showDate) {
    parts.push(formatDate(getDisplayDate(item), options.locale));
  }
  const { views, likes, comments } = item.stats || {};
  const count = (value: number, singular: string, plural: string): string =>
    (value === 1 ? singular : plural).replace('{0}', value.toLocaleString(options.locale)).replace(' ', '\u00a0');
  if (options.showViews && views) {
    parts.push(count(views, strings.ViewSingular, strings.ViewPlural));
  }
  const reaction = (value: number | undefined, icon: string, singular: string, plural: string): JSX.Element | null =>
    options.showReactions && value ? (
      <span className={styles.reaction} title={count(value, singular, plural)}>
        <Icon iconName={icon} aria-hidden="true" />
        <span aria-hidden="true">{value.toLocaleString(options.locale)}</span>
        <span className={styles.srOnly}>{count(value, singular, plural)}</span>
      </span>
    ) : null;
  const likesElement: JSX.Element | null = reaction(likes, 'Like', strings.LikeSingular, strings.LikePlural);
  const commentsElement: JSX.Element | null = reaction(comments, 'Comment', strings.CommentSingular, strings.CommentPlural);
  return parts.length || likesElement || commentsElement
    ? <div className={styles.meta}>{parts.length > 0 && <span>{parts.join(' · ')}</span>}
      {(likesElement || commentsElement) && <span className={styles.reactions}>{likesElement}{commentsElement}</span>}
    </div>
    : null;
};

/** Herkunft und Kategorien: Unternehmensnews sind wie im Original farbig hinterlegt */
export const NewsOrigin: React.FC<{ item: INewsItem; options: INewsDisplayOptions }> = ({ item, options }) => {
  const categories: string[] = options.showCategory ? item.categories : [];
  const showSite: boolean = item.isOrgNews || options.showSite;
  const important: boolean = isImportant(item, new Date());
  return important || showSite || categories.length ? (
    <div className={styles.origin}>
      {important && <span className={styles.importantLabel}><Icon iconName="Megaphone" aria-hidden="true" /> {strings.Important}</span>}
      {showSite && (item.isOrgNews
        ? <span className={styles.orgLabel} title={strings.OrgNewsLabel}>{item.siteTitle}</span>
        : <span className={styles.site}>{item.siteTitle}</span>)}
      {categories.map(c => {
        const colors: ITagColors | undefined = getCategoryColors(options.categoryColors, c, options.dark);
        return <span key={c} className={styles.category} style={colors && { ...colors, borderColor: colors.background }}>{c}</span>;
      })}
    </div>
  ) : null;
};

export interface INewsCardProps {
  item: INewsItem;
  options: INewsDisplayOptions;
  className: string;
  imageWidth: number;
  hideDescription?: boolean;
  hideImage?: boolean;
  eager?: boolean;
  tabIndex?: number;
}

export const NewsCard: React.FC<INewsCardProps> = ({ item, options, className, imageWidth, hideDescription, hideImage, eager, tabIndex }) => (
  <a
    className={`${styles.card} ${className} ${isImportant(item, new Date()) ? styles.important : ''}`} href={item.url} tabIndex={tabIndex}
    {...(item.isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
  >
    {!hideImage && <div className={styles.media}><NewsImage item={item} width={imageWidth} eager={eager} /></div>}
    <div className={styles.body}>
      <NewsOrigin item={item} options={options} />
      <div className={styles.title}>
        {item.title}
        {item.isExternal && <Icon iconName="OpenInNewTab" className={styles.external} aria-label={strings.OpensInNewTab} />}
      </div>
      {options.showDescription && !hideDescription && item.description && <div className={styles.description}>{item.description}</div>}
      <NewsMeta item={item} options={options} />
    </div>
  </a>
);
