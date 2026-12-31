import { useVirtualizer } from '@tanstack/react-virtual';
import { Heart, Repeat2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PauseIcon, PlayIcon } from '@/components/icons/Transport';
import type { ArtistRef, Track } from '@/data/music/types';
import { isSoundCloudKey, soundCloudTrackIdOf } from '@/data/soundcloud/api';
import {
  useSetSoundCloudTrackLike,
  useSetSoundCloudTrackRepost,
  useSoundCloudLibraryState,
} from '@/data/soundcloud/queries';
import { useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';
import { Artwork } from './Artwork';
import { ExplicitBadge, PreviewBadge } from './ExplicitBadge';
import { albumHref, artistHref, formatDuration } from './links';
import { playList, playTrack, prepareTrack, type ListContext } from './play';
import { isSameQueueSource, isTrackRowCurrent } from './nowPlayingMatch';
import { PlayingIndicator } from './PlayingIndicator';
import { TrackMenu } from './TrackMenu';

type Variant = 'album' | 'playlist';

const ROW_HEIGHT: Record<Variant, number> = { album: 46, playlist: 54 };
/** Below this, plain rows: an album or a short playlist gains nothing from virtualizing. */
const VIRTUALIZE_FROM = 80;

interface TrackListProps {
  tracks: Track[];
  variant: Variant;
  /** Album artwork, for rows that have none of their own (album tracks). */
  fallbackArtwork?: string | null;
  /** The album's artists, credited when a track has none of its own. */
  fallbackArtists?: ArtistRef[];
  /** Called when the list nears its end, to load the next page of a long playlist. */
  onNearEnd?: () => void;
  /** Where the list comes from: playing a row queues the list from there. Without it, a row plays alone. */
  source?: ListContext['source'];
  /** Optional override when playing a filtered subset while queueing from the full list. */
  onPlayTrack?: (track: Track, index: number) => void;
  /** Optional subtle metadata line rendered under the track title (e.g. "Reposted by …" on Stream). */
  rowNote?: (track: Track) => ReactNode;
  /** Optional link target when clicking a track's title text (e.g. Behind this track on Stream). */
  titleHref?: (track: Track) => string | null;
}

/* Track lists (report §3 album rows, §14 playlist rows). */

const cell = 'flex h-full min-w-0 items-center';
// 396 / 274 / 274 / 141 at 1440px (report §14).
const playlistColumns = 'grid-cols-[minmax(0,36.5fr)_minmax(0,25.25fr)_minmax(0,25.25fr)_minmax(126px,13fr)]';
// When no track in the list has an album name (common on SoundCloud charts/related), reclaim the blank column.
const playlistColumnsNoAlbum = 'grid-cols-[minmax(0,52fr)_minmax(0,33fr)_minmax(126px,15fr)]';
// Artist and album: playlists only, and hidden below 960px (sidebar takes ~280px).
const secondary = `${cell} pe-2.5 max-[960px]:hidden`;
const tertiary = `${cell} pe-4 max-[960px]:hidden`;
// A row from another catalogue with no YouTube Music song (yet) is dimmed.
const dimmed = 'group-data-unavailable/row:opacity-45';
const link = 'text-inherit hover:underline group-data-current/row:text-primary';

/**
 * A hairline on top of every row, hidden on hover and around the playing row;
 * a fill on hover, a stronger one for the playing row.
 */
const row = [
  'group/row relative grid items-center bg-transparent [contain:layout_style] hover:bg-tracklist-hover data-unavailable:cursor-default',
  'data-current:bg-[color-mix(in_srgb,var(--systemPrimary)_12%,transparent)]',
  'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:border-t-[0.5px] before:border-t-divider',
  'hover:before:border-t-transparent data-current:before:border-t-transparent [&:hover+&]:before:border-t-transparent [&[data-current]+&]:before:border-t-transparent',
].join(' ');

const rowVariant: Record<Variant, string> = {
  album: 'h-[46px] grid-cols-[minmax(0,1fr)_auto] rounded-row [content-visibility:auto] [contain-intrinsic-size:auto_46px]',
  playlist: `h-[54px] ${playlistColumns} rounded-[12px] [content-visibility:auto] [contain-intrinsic-size:auto_54px] max-[960px]:grid-cols-[minmax(0,1fr)_auto]`,
};
const rowVariantVirtual: Record<Variant, string> = {
  album: 'h-[46px] grid-cols-[minmax(0,1fr)_auto] rounded-row',
  playlist: `h-[54px] ${playlistColumns} rounded-[12px] max-[960px]:grid-cols-[minmax(0,1fr)_auto]`,
};
const playlistRowNoAlbum = `h-[54px] ${playlistColumnsNoAlbum} rounded-[12px] [content-visibility:auto] [contain-intrinsic-size:auto_54px] max-[960px]:grid-cols-[minmax(0,1fr)_auto]`;
const playlistRowNoAlbumVirtual = `h-[54px] ${playlistColumnsNoAlbum} rounded-[12px] max-[960px]:grid-cols-[minmax(0,1fr)_auto]`;

function Artists({ artists }: { artists: ArtistRef[] }) {
  return (
    <>
      {artists.map((artist, i) => {
        const href = artistHref(artist.id);
        return (
          <span key={`${artist.name}-${i}`}>
            {i > 0 && ', '}
            {href ? (
              <PrefetchLink to={href} className={link}>
                {artist.name}
              </PrefetchLink>
            ) : (
              artist.name
            )}
          </span>
        );
      })}
    </>
  );
}

const time: Record<Variant, string> = {
  album: 'relative justify-end pe-3 type-body tabular-nums',
  playlist: 'relative justify-end pe-[18px] type-body tabular-nums',
};

interface RowProps {
  track: Track;
  variant: Variant;
  virtual?: boolean;
  showAlbum?: boolean;
  position: number;
  fallbackArtwork: string | null | undefined;
  fallbackArtists?: ArtistRef[];
  source?: ListContext['source'];
  onPlayRow: () => void;
  scSignedIn?: boolean;
  scLibraryKnown?: boolean;
  scLiked?: boolean;
  scReposted?: boolean;
  onToggleScLike?: (trackId: string, liked: boolean) => void;
  onToggleScRepost?: (trackId: string, reposted: boolean) => void;
  rowNote?: ReactNode;
  titleHref?: string | null;
}

function Row({
  track,
  variant,
  virtual = false,
  showAlbum = true,
  position,
  fallbackArtwork,
  fallbackArtists,
  source,
  onPlayRow,
  scSignedIn,
  scLibraryKnown = true,
  scLiked,
  scReposted,
  onToggleScLike,
  onToggleScRepost,
  rowNote,
  titleHref,
}: RowProps) {
  const sameSource = usePlayer((s) =>
    source ? isSameQueueSource(s.nowPlaying ? (s.queue[s.index]?.source ?? null) : null, source) : true,
  );
  const current = usePlayer((s) =>
    sameSource &&
    isTrackRowCurrent(s.nowPlaying, s.nowPlaying ? (s.queue[s.index]?.source ?? null) : null, track, {
      source,
      fallbackArtists,
    }),
  );
  const playing = usePlayer((s) => current && (s.status === 'playing' || s.status === 'buffering'));
  const errored = usePlayer((s) => current && s.status === 'error');
  const showIndicator = usePlayer((s) => current && s.status !== 'error');
  const togglePlay = usePlayer((s) => s.togglePlay);
  const unavailable = track.unavailable;
  // Only the playlist row draws the thumbnail; the album row's first cell is a number.
  const video = variant === 'playlist' && track.video === true;
  const scId = !unavailable && isSoundCloudKey(track.videoId) ? soundCloudTrackIdOf(track.videoId) : null;
  const onPlay = () => (unavailable ? undefined : current && !errored ? togglePlay() : onPlayRow());

  const variantClass =
    variant === 'playlist' && !showAlbum
      ? virtual
        ? playlistRowNoAlbumVirtual
        : playlistRowNoAlbum
      : virtual
        ? rowVariantVirtual[variant]
        : rowVariant[variant];

  return (
    <div
      role="row"
      className={`${row} ${variantClass}`}
      data-variant={variant}
      data-current={current || undefined}
      data-unavailable={unavailable}
      title={unavailable === 'matching' ? 'Looking for this on YouTube Music…' : unavailable === 'missing' ? 'Not found on YouTube Music' : undefined}
      onDoubleClick={onPlay}
    >
      <div role="cell" className={`${cell} gap-3${variant === 'playlist' ? ' pe-3' : ''}`}>
        <div className={`relative grid shrink-0 place-items-center ${video ? 'w-[71px]' : 'w-10'}${variant === 'playlist' ? ' ms-[7px]' : ''}`}>
          {variant === 'playlist' ? (
            <>
              <Artwork
                src={track.thumbnail ?? fallbackArtwork ?? null}
                displayWidth={video ? 71 : 40}
                aspect={video ? 16 / 9 : 1}
                radius="var(--radius-artwork-small)"
              />
              {showIndicator && (
                // Android's 3-bar now-playing badge centered over the artwork.
                <PlayingIndicator
                  playing={playing}
                  className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 group-hover/row:invisible"
                />
              )}
            </>
          ) : (
            <span className="type-body text-secondary group-hover/row:invisible">
              {showIndicator ? (
                <PlayingIndicator playing={playing} plate={false} className="text-primary group-hover/row:invisible" />
              ) : (
                (track.index ?? position)
              )}
            </span>
          )}
          <button
            className={`absolute inset-0 grid place-items-center rounded-artwork-sm opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 group-data-unavailable/row:hidden ${
              variant === 'playlist' ? 'bg-lockup-hover text-white' : 'text-primary'
            }`}
            aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`}
            onClick={onPlay}
            disabled={!!unavailable}
          >
            {playing ? <PauseIcon size={variant === 'playlist' ? 18 : 16} /> : <PlayIcon size={variant === 'playlist' ? 18 : 16} />}
          </button>
        </div>
        <div
          className={`flex min-w-0 flex-col ${dimmed} group-data-[unavailable=matching]/row:animate-matching motion-reduce:group-data-[unavailable=matching]/row:animate-none`}
        >
          <div className="flex min-w-0 items-center">
            {titleHref ? (
              <PrefetchLink
                to={titleHref}
                dir="auto"
                onClick={(e) => e.stopPropagation()}
                className="truncate type-body text-primary hover:underline"
              >
                {track.title}
              </PrefetchLink>
            ) : (
              <span dir="auto" className="truncate type-body text-primary">{track.title}</span>
            )}
            {track.explicit && <ExplicitBadge />}
            {track.preview && <PreviewBadge />}
          </div>
          {rowNote && <div className="truncate text-[11px] leading-tight text-tertiary">{rowNote}</div>}
          {variant === 'album' && track.artists.length > 0 && (
            <div className="truncate type-callout">
              <Artists artists={track.artists} />
            </div>
          )}
        </div>
      </div>
      {variant === 'playlist' && (
        <>
          <div role="cell" className={`${secondary} ${dimmed}`}>
            <span dir="auto" className="truncate type-body">
              <Artists artists={track.artists} />
            </span>
          </div>
          {showAlbum && (
            <div role="cell" className={`${tertiary} ${dimmed}`}>
              <span dir="auto" className="truncate type-body">
                {track.album &&
                  (albumHref(track.album.id) ? (
                    <PrefetchLink to={albumHref(track.album.id)!} className={link}>
                      {track.album.name}
                    </PrefetchLink>
                  ) : (
                    track.album.name
                  ))}
              </span>
            </div>
          )}
        </>
      )}
      <div role="cell" className={`${cell} ${time[variant]} ${dimmed} gap-1`}>
        {scSignedIn && scId && (
          <div
            className="flex shrink-0 items-center gap-0.5 me-1"
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={!scLibraryKnown}
              aria-label={scLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
              aria-pressed={scLiked}
              title={!scLibraryKnown ? 'Loading SoundCloud likes…' : scLiked ? 'Liked on SoundCloud' : 'Like on SoundCloud'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleScLike?.(scId, !scLiked);
              }}
              className={`grid size-7 shrink-0 place-items-center rounded-full transition-opacity hover:bg-quinary disabled:cursor-default disabled:opacity-35 ${
                scLiked
                  ? 'opacity-100 text-[#ff5500]'
                  : 'opacity-70 sm:opacity-0 text-secondary hover:text-primary sm:group-hover/row:opacity-100 sm:group-focus-within/row:opacity-100'
              }`}
            >
              <Heart size={13} strokeWidth={2.2} className={scLiked ? 'fill-current' : undefined} />
            </button>
            <button
              type="button"
              disabled={!scLibraryKnown}
              aria-label={scReposted ? `Unrepost ${track.title}` : `Repost ${track.title}`}
              aria-pressed={scReposted}
              title={!scLibraryKnown ? 'Loading SoundCloud reposts…' : scReposted ? 'Reposted on SoundCloud' : 'Repost on SoundCloud'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleScRepost?.(scId, !scReposted);
              }}
              className={`grid size-7 shrink-0 place-items-center rounded-full transition-opacity hover:bg-quinary disabled:cursor-default disabled:opacity-35 ${
                scReposted
                  ? 'opacity-100 text-[#ff5500]'
                  : 'opacity-70 sm:opacity-0 text-secondary hover:text-primary sm:group-hover/row:opacity-100 sm:group-focus-within/row:opacity-100'
              }`}
            >
              <Repeat2 size={14} strokeWidth={2.2} />
            </button>
          </div>
        )}
        {/* The ⋯ button (TrackMenu) takes the time's place on hover/focus while remaining tabbable. */}
        <span
          className={
            unavailable === 'missing'
              ? 'shrink-0 whitespace-nowrap'
              : `w-[46px] shrink-0 text-end tabular-nums ${unavailable ? '' : 'sm:group-focus-within/row:invisible sm:group-hover/row:invisible sm:group-has-[[data-open]]/row:invisible'}`
          }
        >
          {unavailable === 'missing' ? 'Not found' : formatDuration(track.durationSec)}
        </span>
        {!unavailable && (
          <TrackMenu
            track={prepareTrack(track, { fallbackArtwork, fallbackArtists, source })}
            source={source}
            className="absolute end-2.5 grid size-7 place-items-center rounded-full text-key opacity-75 transition-opacity hover:bg-quinary data-open:opacity-100 sm:opacity-0 sm:group-focus-within/row:opacity-100 sm:group-hover/row:opacity-100 sm:focus-visible:opacity-100"
          />
        )}
      </div>
    </div>
  );
}

function Header({ showAlbum }: { showAlbum: boolean }) {
  return (
    <div role="rowgroup" className="max-[960px]:hidden">
      <div
        role="row"
        className={`grid h-8 items-center ${showAlbum ? playlistColumns : playlistColumnsNoAlbum} type-callout-emphasized text-secondary`}
      >
        <div role="columnheader" className={`${cell} gap-3 ps-[7px] pe-3`}>Song</div>
        <div role="columnheader" className={secondary}>Artist</div>
        {showAlbum && <div role="columnheader" className={tertiary}>Album</div>}
        <div role="columnheader" className={`${cell} ${time.playlist}`}>Time</div>
      </div>
    </div>
  );
}

/**
 * Album and playlist track lists (report §3, §14): hairline-divided rows,
 * hover fill, the number (or artwork) turning into a play button. Long lists
 * are virtualized against the page's scroll container (prompt §3).
 */
export function TrackList({ tracks, variant, fallbackArtwork, fallbackArtists, onNearEnd, source, onPlayTrack, rowNote, titleHref }: TrackListProps) {
  const scSignedIn = useSoundCloudSignedIn();
  const scLibrary = useSoundCloudLibraryState();
  const scLibraryKnown = Boolean(scLibrary.data) && !scLibrary.isError;
  const setScLike = useSetSoundCloudTrackLike();
  const setScRepost = useSetSoundCloudTrackRepost();
  const scLikedSet = useMemo(() => new Set(scLibrary.data?.likedTrackIds ?? []), [scLibrary.data?.likedTrackIds]);
  const scRepostedSet = useMemo(() => new Set(scLibrary.data?.repostedTrackIds ?? []), [scLibrary.data?.repostedTrackIds]);
  const handleToggleScLike = (trackId: string, liked: boolean) => {
    if (!scLibraryKnown) return;
    setScLike.mutate(
      { trackId, liked },
      {
        onError: (err) => {
          const msg = err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud likes';
          toast(msg);
        },
      },
    );
  };
  const handleToggleScRepost = (trackId: string, reposted: boolean) => {
    if (!scLibraryKnown) return;
    setScRepost.mutate(
      { trackId, reposted },
      {
        onError: (err) => {
          const msg = err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud reposts';
          toast(msg);
        },
      },
    );
  };

  const playRow = (i: number) => {
    const track = tracks[i]!;
    if (onPlayTrack) return onPlayTrack(track, i);
    // Rows from another catalogue that found no YouTube Music song stay out of the queue.
    if (source) {
      const playable = tracks.filter((t) => !t.unavailable);
      return playList(playable, Math.max(0, playable.indexOf(track)), { source, fallbackArtwork, fallbackArtists });
    }
    playTrack(track.artists.length || !fallbackArtists ? track : { ...track, artists: fallbackArtists }, fallbackArtwork);
  };
  const container = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useEffect(() => setScrollElement(document.getElementById('scrollable-page')), []);
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => setScrollMargin(el.offsetTop);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [tracks.length]);

  const rowKeys = useMemo(() => {
    const seen = new Map<string, number>();
    return tracks.map((t) => {
      const count = seen.get(t.videoId) ?? 0;
      seen.set(t.videoId, count + 1);
      return count === 0 ? t.videoId : `${t.videoId}#${count}`;
    });
  }, [tracks]);

  const virtual = tracks.length >= VIRTUALIZE_FROM;

  const virtualizer = useVirtualizer({
    count: virtual ? tracks.length : 0,
    getScrollElement: () => scrollElement,
    estimateSize: () => ROW_HEIGHT[variant],
    getItemKey: (i) => rowKeys[i] ?? i,
    overscan: 10,
    scrollMargin,
  });

  const items = virtual ? virtualizer.getVirtualItems() : [];
  const last = items[items.length - 1];
  useEffect(() => {
    if (!onNearEnd) return;
    if (virtual ? last && last.index >= tracks.length - 20 : true) onNearEnd();
  }, [last?.index, tracks.length, virtual, onNearEnd]);

  const showAlbum = useMemo(() => {
    if (variant !== 'playlist' || tracks.length === 0) return false;
    const withAlbum = tracks.reduce((count, t) => count + (t.album?.name?.trim() ? 1 : 0), 0);
    if (withAlbum === 0) return false;
    const isSoundCloudList =
      Boolean(source?.id?.startsWith('sc:') || source?.id?.startsWith('soundcloud:')) ||
      tracks.every((t) => isSoundCloudKey(t.videoId));
    // SoundCloud feeds rarely carry real album titles (fabricated "- Single" values are stripped);
    // keep the column hidden unless a clear majority (>=50%) carry genuine album metadata.
    return isSoundCloudList ? withAlbum / tracks.length >= 0.5 : true;
  }, [tracks, variant, source?.id]);

  return (
    <div className="mx-(--body-gutter) type-callout text-secondary" data-variant={variant} role="table" aria-label="Songs">
      {variant === 'playlist' && <Header showAlbum={showAlbum} />}
      <div ref={container} role="rowgroup">
        {virtual ? (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {items.map((item) => {
              const t = tracks[item.index]!;
              const scId = isSoundCloudKey(t.videoId) ? soundCloudTrackIdOf(t.videoId) : null;
              return (
                <div
                  key={item.key}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translate3d(0, ${item.start - virtualizer.options.scrollMargin}px, 0)`,
                  }}
                >
                  <Row
                    track={t}
                    variant={variant}
                    virtual
                    showAlbum={showAlbum}
                    position={item.index + 1}
                    fallbackArtwork={fallbackArtwork}
                    fallbackArtists={fallbackArtists}
                    source={source}
                    onPlayRow={() => playRow(item.index)}
                    scSignedIn={scSignedIn}
                    scLibraryKnown={scLibraryKnown}
                    scLiked={scId ? scLikedSet.has(scId) : false}
                    scReposted={scId ? scRepostedSet.has(scId) : false}
                    onToggleScLike={handleToggleScLike}
                    onToggleScRepost={handleToggleScRepost}
                    rowNote={rowNote?.(t)}
                    titleHref={titleHref?.(t)}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          tracks.map((track, i) => {
            const scId = isSoundCloudKey(track.videoId) ? soundCloudTrackIdOf(track.videoId) : null;
            return (
              <Row
                key={rowKeys[i]!}
                track={track}
                variant={variant}
                showAlbum={showAlbum}
                position={i + 1}
                fallbackArtwork={fallbackArtwork}
                fallbackArtists={fallbackArtists}
                source={source}
                onPlayRow={() => playRow(i)}
                scSignedIn={scSignedIn}
                scLibraryKnown={scLibraryKnown}
                scLiked={scId ? scLikedSet.has(scId) : false}
                scReposted={scId ? scRepostedSet.has(scId) : false}
                onToggleScLike={handleToggleScLike}
                onToggleScRepost={handleToggleScRepost}
                rowNote={rowNote?.(track)}
                titleHref={titleHref?.(track)}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
