import * as React from 'react';
import { IconButton } from '@fluentui/react';
import * as strings from 'NewsWebPartStrings';
import styles from './News.module.scss';
import { INewsItem } from '../model/types';
import { INewsDisplayOptions, NewsCard } from './NewsCard';

export interface ICarouselProps {
  items: INewsItem[];
  options: INewsDisplayOptions;
  autoplay: boolean;
  /** Sekunden pro Beitrag */
  interval: number;
}

interface IRotation {
  index: number;
  go: (index: number) => void;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  running: boolean;
  handlers: React.HTMLAttributes<HTMLElement>;
}

function useRotation(count: number, autoplay: boolean, interval: number): IRotation {
  const [index, setIndex] = React.useState(0);
  const [hovered, setHovered] = React.useState(false);
  // Wer im Betriebssystem reduzierte Bewegung wünscht, startet pausiert
  const [paused, setPaused] = React.useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const running: boolean = autoplay && count > 1;
  const current: number = count ? Math.min(index, count - 1) : 0;
  const go = (next: number): void => setIndex((next + count) % count);

  React.useEffect(() => {
    if (!running || paused || hovered) {
      return undefined;
    }
    const timer: number = window.setTimeout(() => setIndex((current + 1) % count), Math.max(2, interval) * 1000);
    return () => window.clearTimeout(timer);
  }, [running, paused, hovered, current, count, interval]);

  return {
    index: current, go, paused, setPaused, running,
    handlers: {
      onMouseEnter: () => setHovered(true),
      onMouseLeave: () => setHovered(false),
      onFocus: () => setHovered(true),
      onBlur: () => setHovered(false),
      onKeyDown: event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          go(current + (event.key === 'ArrowRight' ? 1 : -1));
        }
      }
    }
  };
}

const Controls: React.FC<{ rotation: IRotation; items: INewsItem[] }> = ({ rotation, items }) => (
  items.length < 2 ? null : (
    <div className={styles.controls}>
      <IconButton iconProps={{ iconName: 'ChevronLeft' }} ariaLabel={strings.Previous} title={strings.Previous} onClick={() => rotation.go(rotation.index - 1)} />
      <div className={styles.dots}>
        {items.map((item, i) => (
          <button
            key={item.key} type="button" className={`${styles.dot} ${i === rotation.index ? styles.dotActive : ''}`}
            aria-label={`${i + 1}: ${item.title}`} aria-current={i === rotation.index} onClick={() => rotation.go(i)}
          />
        ))}
      </div>
      <IconButton iconProps={{ iconName: 'ChevronRight' }} ariaLabel={strings.Next} title={strings.Next} onClick={() => rotation.go(rotation.index + 1)} />
      {rotation.running && (
        <IconButton
          iconProps={{ iconName: rotation.paused ? 'Play' : 'Pause' }}
          ariaLabel={rotation.paused ? strings.Play : strings.Pause} title={rotation.paused ? strings.Play : strings.Pause}
          onClick={() => rotation.setPaused(!rotation.paused)}
        />
      )}
    </div>
  )
);

export const Carousel: React.FC<ICarouselProps> = ({ items, options, autoplay, interval }) => {
  const rotation: IRotation = useRotation(items.length, autoplay, interval);
  return (
    <div role="region" aria-roledescription="carousel" aria-label={strings.CarouselLabel} {...rotation.handlers}>
      <div aria-live={rotation.running && !rotation.paused ? 'off' : 'polite'}>
        <NewsCard key={items[rotation.index].key} item={items[rotation.index]} options={options} className={styles.slide} imageWidth={1200} eager />
      </div>
      <Controls rotation={rotation} items={items} />
    </div>
  );
};

export const Filmstrip: React.FC<ICarouselProps> = ({ items, options, autoplay, interval }) => {
  const rotation: IRotation = useRotation(items.length, autoplay, interval);
  const track = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const element: HTMLDivElement | null = track.current;
    if (!element) {
      return undefined;
    }
    const align = (): void => {
      const card: HTMLElement | undefined = element.children[rotation.index] as HTMLElement | undefined;
      if (card) {
        element.scrollLeft = card.offsetLeft - (element.children[0] as HTMLElement).offsetLeft;
      }
    };
    align();
    // Die Kartenbreite ist animiert, deshalb am Ende nochmals ausrichten
    element.addEventListener('transitionend', align);
    return () => element.removeEventListener('transitionend', align);
  }, [rotation.index]);

  return (
    <div role="region" aria-roledescription="carousel" aria-label={strings.CarouselLabel} {...rotation.handlers}>
      <div className={styles.filmstrip} ref={track}>
        {items.map((item, i) => (
          <NewsCard
            key={item.key} item={item} options={options} imageWidth={800} hideDescription={i !== rotation.index}
            className={`${styles.overlay} ${styles.frame} ${i === rotation.index ? styles.frameActive : ''}`}
          />
        ))}
      </div>
      <Controls rotation={rotation} items={items} />
    </div>
  );
};
