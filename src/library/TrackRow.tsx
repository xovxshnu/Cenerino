import type { PointerEvent } from 'react';
import { clipTags, formatDuration, tileBars, trackDate } from './clips.ts';
import type { Clip } from './types.ts';
import { PlayPauseIcon, StarIcon } from './Icon.tsx';

interface Props {
  clip: Clip;
  playing: boolean;
  selected: boolean;
  onPlay(): void;
  onOpen(): void;
  onFavorite(): void;
  onSelect(): void;
  onPointerDown(event: PointerEvent<HTMLElement>): void;
}

export function TrackRow({ clip, playing, selected, onPlay, onOpen, onFavorite, onSelect, onPointerDown }: Props) {
  return (
    <article className={`track${selected ? ' selected' : ''}`} onPointerDown={onPointerDown} onContextMenu={event => event.preventDefault()}>
      <button className={`track-play${playing ? ' is-playing' : ''}`} type="button" aria-label={`${playing ? 'Pause' : 'Play'} ${clip.name}`} onClick={onPlay}>
        <svg className="track-art" viewBox="0 0 60 40" aria-hidden="true">
          {tileBars(clip.id).map((h, i) => <rect key={i} x={4 + i * 6} y={20 - h / 2} width="3" height={h} rx="1.5" />)}
        </svg>
        <span className="track-play-icon"><PlayPauseIcon playing={playing} /></span>
      </button>
      <button className="track-main" type="button" onClick={onOpen}>
        <span className="track-meta">{trackDate(clip.createdAt)} <b>|</b> {formatDuration(clip.duration)}</span>
        <span className="track-name">{clip.name}</span>
        <span className="track-tags">{clipTags(clip).join(' · ')}</span>
      </button>
      <div className="track-end">
        <button className={`track-fav${clip.favorite ? ' on' : ''}`} data-fav type="button" aria-pressed={Boolean(clip.favorite)}
          aria-label={clip.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={onFavorite}>
          <StarIcon />
        </button>
        <label className="track-check" aria-label={`Select ${clip.name}`}>
          <input type="checkbox" checked={selected} onChange={onSelect} />
          <i aria-hidden="true" />
        </label>
      </div>
    </article>
  );
}
