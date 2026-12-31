import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { SoundCloudPlaylist, SoundCloudSearchKind, SoundCloudTrack, SoundCloudUser } from '@bitchord/shared/bridge';
import { searchAddons } from '@/addons/resolve';
import { addonName, ensureAddonsLoaded, useAddons } from '@/addons/store';
import { PrefetchLink } from '@/components/PrefetchLink';
import { Artwork } from '@/components/music/Artwork';
import { CategoryTiles } from '@/components/music/CategoryTiles';
import { CircleLockup, SquareLockup } from '@/components/music/Lockups';
import { PlayingIndicator } from '@/components/music/PlayingIndicator';
import { SearchField } from '@/components/music/SearchField';
import { Shelves } from '@/components/music/ShelfView';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { StreamInlineAlert } from '@/components/music/soundCloudStreamShared';
import { TrackList } from '@/components/music/TrackList';
import { TrackMenu } from '@/components/music/TrackMenu';
import { hrefFor } from '@/components/music/links';
import { isMusicItemCurrent, isTrackRowCurrent } from '@/components/music/nowPlayingMatch';
import { playTrack, toTrack } from '@/components/music/play';
import { SkeletonBlock, SkeletonLine } from '@/components/Skeleton';
import { config } from '@/config';
import { useCategories, useSearch, useYouTubeReady } from '@/data/music/queries';
import type { MusicItem, SearchResults, Shelf, Track } from '@/data/music/types';
import {
  filterVisibleSoundCloudTracks,
  isSoundCloudUrl,
  parseSoundCloudTimestampSec,
  searchSoundCloud,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToMusicItem,
  soundCloudTrackToTrack,
  soundCloudUserToMusicItem,
} from '@/data/soundcloud/api';
import { soundCloudCategoryGroups } from '@/data/soundcloud/catalog';
import { useSoundCloudSearch, useSoundCloudSelections } from '@/data/soundcloud/queries';
import { useSoundCloudAvailable } from '@/extension/useSoundCloudAuth';
import { ShelfSkeleton } from '@/skeletons/ShelfSkeleton';
import { useEffectiveCatalogSource } from '@/state/catalog';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';
import { seeAllGrid, seeAllTracks } from './pageStyles';

const KIND_LABEL: Record<MusicItem['kind'], string> = {
  song: 'Song',
  video: 'Video',
  album: 'Album',
  playlist: 'Playlist',
  'spotify-playlist': 'Spotify Playlist',
  'soundcloud-playlist': 'SoundCloud Playlist',
  'soundcloud-artist': 'SoundCloud Artist',
  artist: 'Artist',
  episode: 'Episode',
  podcast: 'Podcast',
  unknown: '',
};

/** Apple's result shelves, in its order, from results grouped by kind. */
function shelvesFor(results: SearchResults): Shelf[] {
  const shelf = (title: string, items: MusicItem[], layout: Shelf['layout']): Shelf | null =>
    items.length ? { title, strapline: null, layout, items, seeAll: null } : null;
  return [
    shelf('Artists', results.artists, 'circle'),
    shelf('Albums', results.albums, 'square'),
    shelf('Songs', results.songs, 'tracks'),
    shelf('Playlists', results.playlists, 'square'),
    shelf('Videos', results.videos, 'video'),
  ].filter((s): s is Shelf => !!s);
}

const sectionTitle = 'mx-(--body-gutter) mt-3 type-title-2-emphasized';
const topGrid =
  'mx-(--body-gutter) mt-3 mb-8 grid grid-cols-3 gap-5 max-lg:grid-cols-2 max-[607px]:grid-cols-[minmax(0,1fr)] max-[607px]:gap-1';
const topCard = 'group/top relative rounded-[8px] bg-quinary hover:bg-quaternary';
const top =
  'grid min-h-[118px] w-full grid-cols-[90px_minmax(0,1fr)] items-center gap-x-3.5 px-3 py-3.5 text-left';
const topMenu =
  'absolute right-2 bottom-2 z-3 grid size-7 place-items-center rounded-full text-key opacity-0 transition-opacity duration-100 ease-in group-hover/top:opacity-100 focus-visible:opacity-100 hover:bg-quinary data-open:opacity-100';
const topText = 'flex min-w-0 flex-col gap-0.5';

function TopResult({ item, startSec }: { item: MusicItem; startSec?: number | null }) {
  const href = hrefFor(item);
  const playable = item.kind === 'song' || item.kind === 'video';
  const current = usePlayer((s) => {
    const activeSource = s.nowPlaying ? (s.queue[s.index]?.source ?? null) : null;
    if (isMusicItemCurrent(s.nowPlaying?.videoId, activeSource, item, s.nowPlaying?.aliasVideoIds)) return true;
    return playable
      ? isTrackRowCurrent(s.nowPlaying, activeSource, {
          videoId: item.id,
          title: item.title,
          artists: item.artists,
          durationSec: item.durationSec,
        })
      : false;
  });
  const playing = usePlayer((s) => current && (s.status === 'playing' || s.status === 'buffering'));
  const body = (
    <>
      <div className="relative w-[90px]">
        <Artwork
          src={item.thumbnail}
          displayWidth={90}
          aspect={item.wide ? 16 / 9 : 1}
          radius={item.kind === 'artist' || item.kind === 'soundcloud-artist' ? '50%' : 'var(--radius-artwork-small)'}
        />
        {current && (
          <PlayingIndicator
            playing={playing}
            className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
          />
        )}
      </div>
      <div className={playable ? `${topText} pr-9` : topText}>
        <span dir="auto" className="line-clamp-2 type-title-3 [unicode-bidi:isolate]">{item.title}</span>
        <span dir="auto" className="truncate type-callout text-secondary [unicode-bidi:isolate]">
          {[
            item.kind === 'soundcloud-playlist' && (item.subtitle === 'Album' || item.subtitle?.startsWith('Album ·'))
              ? 'SoundCloud Album'
              : KIND_LABEL[item.kind],
            item.kind === 'artist' || item.kind === 'soundcloud-artist'
              ? null
              : item.artists.map((a) => a.name).join(', '),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
    </>
  );
  return (
    <div className={topCard}>
      {href ? (
        <PrefetchLink to={href} className={top}>
          {body}
        </PrefetchLink>
      ) : (
        <button
          className={top}
          onClick={() =>
            playTrack(item, null, undefined, startSec != null ? { startSec } : undefined)
          }
        >
          {body}
        </button>
      )}
      {playable && <TrackMenu track={toTrack(item)} className={topMenu} />}
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div aria-busy="true">
      <div className={sectionTitle}>
        <SkeletonLine lineHeight={22} fontSize={17} width={130} />
      </div>
      <div className={topGrid} aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`${topCard} ${top}`}>
            <SkeletonBlock width={90} height={90} radius="var(--radius-artwork-small)" />
            <div className={topText}>
              <SkeletonLine lineHeight={20} fontSize={15} width="70%" />
              <SkeletonLine lineHeight={15} fontSize={12} width="40%" />
            </div>
          </div>
        ))}
      </div>
      <ShelfSkeleton kind="circle" />
      <ShelfSkeleton kind="square" />
    </div>
  );
}

function Results({ query }: { query: string }) {
  const search = useSearch(query);
  if (search.isError) return <LoadError error={search.error} onRetry={() => void search.refetch()} />;
  if (!search.data) return <ResultsSkeleton />;
  const results = search.data;
  const shelves = shelvesFor(results);
  if (!results.top.length && !shelves.length) {
    return <EmptyState title="No Results" detail={`Try a new search for something other than “${query}”.`} />;
  }
  return (
    <>
      {results.top.length > 0 && (
        <section aria-label="Top Results">
          <h2 className={sectionTitle}>Top Results</h2>
          <div className={topGrid}>
            {results.top.map((item) => (
              <TopResult key={item.id} item={item} />
            ))}
          </div>
        </section>
      )}
      <Shelves shelves={shelves} />
    </>
  );
}

function Landing() {
  const categories = useCategories();
  if (categories.isError) return <LoadError error={categories.error} onRetry={() => void categories.refetch()} />;
  if (!categories.data) {
    return (
      <div className="mx-(--body-gutter) mt-[46px] mb-8 grid grid-cols-4 gap-5" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => (
          <SkeletonBlock key={i} aspectRatio="16 / 9" radius="var(--radius-artwork-large)" />
        ))}
      </div>
    );
  }
  return <CategoryTiles groups={categories.data.map((g) => ({ ...g, title: g.title || 'Browse Categories' }))} />;
}

/**
 * The enabled addons' rows for [query], played as they are (the phone's Addons
 * search). Each addon's rows in its own order, addons in theirs.
 */
function AddonResults({ query }: { query: string }) {
  const results = useQuery({
    queryKey: ['addons', 'search', query],
    queryFn: () => searchAddons(query),
    staleTime: 5 * 60_000,
  });
  if (results.isError) return <LoadError error={results.error} onRetry={() => void results.refetch()} />;
  if (!results.data) return <ResultsSkeleton />;
  if (!results.data.length) {
    return <EmptyState title="No Results" detail={`None of your addons has anything for “${query}”.`} />;
  }
  const tracks: Track[] = results.data.map(({ key, row, source }) => ({
    videoId: key,
    title: row.title,
    artists: row.artist ? [{ name: row.artist, id: null }] : [{ name: addonName(source), id: null }],
    album: row.album ? { name: row.album, id: null } : null,
    durationSec: row.durationSec,
    explicit: false,
    thumbnail: row.artwork,
    index: null,
    plays: [addonName(source), row.isHiRes ? 'Hi-Res' : row.audioQuality].filter(Boolean).join(' · ') || null,
  }));
  return (
    <section aria-label="Addon results" className="mt-3">
      <TrackList tracks={tracks} variant="playlist" source={{ title: `Addons: ${query}`, type: 'search' }} />
    </section>
  );
}

type SearchScope = 'music' | 'soundcloud' | 'addons';

const SC_FILTERS: { id: SoundCloudSearchKind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tracks', label: 'Tracks' },
  { id: 'albums', label: 'Albums' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'users', label: 'Artists' },
];

const SC_SEARCH_PAGE_SIZE = 25;

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function SoundCloudResults({ query }: { query: string }) {
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const requestGenRef = useRef(0);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawKind = searchParams.get('kind');
  const filter: SoundCloudSearchKind =
    rawKind === 'tracks' || rawKind === 'albums' || rawKind === 'playlists' || rawKind === 'users'
      ? rawKind
      : 'all';
  const setFilter = (next: SoundCloudSearchKind) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'all') params.delete('kind');
    else params.set('kind', next);
    setSearchParams(params, { replace: true });
  };
  const [extraTracks, setExtraTracks] = useState<SoundCloudTrack[]>([]);
  const [extraAlbums, setExtraAlbums] = useState<SoundCloudPlaylist[]>([]);
  const [extraPlaylists, setExtraPlaylists] = useState<SoundCloudPlaylist[]>([]);
  const [extraUsers, setExtraUsers] = useState<SoundCloudUser[]>([]);
  const [rawOffset, setRawOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exhausted, setExhausted] = useState(false);

  useEffect(() => {
    requestGenRef.current += 1;
    setExtraTracks([]);
    setExtraAlbums([]);
    setExtraPlaylists([]);
    setExtraUsers([]);
    setRawOffset(0);
    setLoadingMore(false);
    setExhausted(false);
  }, [query, filter]);

  const search = useSoundCloudSearch(query, filter, SC_SEARCH_PAGE_SIZE, 0);
  const isUrl = isSoundCloudUrl(query);
  const urlStartSec = isUrl ? parseSoundCloudTimestampSec(query) : null;

  const filterBar = !isUrl && (
    <div className="mx-(--body-gutter) mt-3 mb-2 flex flex-wrap items-center gap-2">
      {SC_FILTERS.map((f) => {
        const active = filter === f.id;
        return (
          <button
            key={f.id}
            type="button"
            aria-pressed={active}
            onClick={() => setFilter(f.id)}
            className={
              active
                ? 'rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill transition-opacity'
                : 'rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary transition-colors hover:bg-quaternary hover:text-primary'
            }
          >
            {f.label}
          </button>
        );
      })}
    </div>
  );

  if (search.isError) {
    return (
      <>
        {filterBar}
        <LoadError error={search.error} onRetry={() => void search.refetch()} />
      </>
    );
  }
  if (!search.data) {
    return (
      <>
        {filterBar}
        {filter === 'all' ? (
          <ResultsSkeleton />
        ) : filter === 'tracks' ? (
          <div className="mx-(--body-gutter) mt-5 flex flex-col gap-3" aria-busy="true">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="grid grid-cols-[44px_minmax(0,1fr)_52px] items-center gap-3 py-1">
                <SkeletonBlock width={44} height={44} radius={6} />
                <div className="flex flex-col gap-1">
                  <SkeletonLine lineHeight={16} fontSize={13} width="40%" />
                  <SkeletonLine lineHeight={15} fontSize={12} width="26%" />
                </div>
                <SkeletonLine lineHeight={15} fontSize={12} width={36} style={{ justifyContent: 'flex-end' }} />
              </div>
            ))}
          </div>
        ) : (
          <div className={seeAllGrid} aria-busy="true">
            {Array.from({ length: 10 }, (_, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <SkeletonBlock
                  aspectRatio="1"
                  radius={filter === 'users' ? '50%' : 'var(--radius-artwork-lg)'}
                  className="w-full"
                />
                <SkeletonLine lineHeight={16} fontSize={13} width="70%" />
                <SkeletonLine lineHeight={15} fontSize={12} width="45%" />
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  const tracks = dedupeById([...search.data.tracks, ...extraTracks]);
  const visibleTracks = isUrl ? tracks : filterVisibleSoundCloudTracks(tracks, hidePreviews);
  const albums = dedupeById([...(search.data.albums ?? []), ...extraAlbums]);
  const playlists = dedupeById([...search.data.playlists, ...extraPlaylists]);
  const users = dedupeById([...search.data.users, ...extraUsers]);

  const pageSize = filter === 'tracks' ? SC_SEARCH_PAGE_SIZE : Math.min(SC_SEARCH_PAGE_SIZE, 15);
  const initialCount =
    filter === 'tracks'
      ? search.data.tracks.length
      : filter === 'albums'
        ? (search.data.albums ?? []).length
        : filter === 'playlists'
          ? search.data.playlists.length
          : filter === 'users'
            ? search.data.users.length
            : 0;
  const currentOffset = rawOffset > 0 ? rawOffset : initialCount;
  const hasMore = filter !== 'all' && !isUrl && !exhausted && initialCount >= pageSize;

  const loadMore = async () => {
    if (loadingMore || !hasMore || isUrl) return;
    const gen = requestGenRef.current;
    const reqQuery = query;
    const reqFilter = filter;
    setLoadingMore(true);
    try {
      const next = await searchSoundCloud(reqQuery, reqFilter, SC_SEARCH_PAGE_SIZE, currentOffset);
      if (requestGenRef.current !== gen) return;
      if (reqFilter === 'tracks') {
        const received = next.tracks;
        const merged = dedupeById([...tracks, ...received]);
        setExtraTracks((prev) => dedupeById([...prev, ...received]));
        setRawOffset(currentOffset + received.length);
        if (received.length < pageSize || merged.length === tracks.length) setExhausted(true);
      } else if (reqFilter === 'albums') {
        const received = next.albums ?? [];
        const merged = dedupeById([...albums, ...received]);
        setExtraAlbums((prev) => dedupeById([...prev, ...received]));
        setRawOffset(currentOffset + received.length);
        if (received.length < pageSize || merged.length === albums.length) setExhausted(true);
      } else if (reqFilter === 'playlists') {
        const received = next.playlists;
        const merged = dedupeById([...playlists, ...received]);
        setExtraPlaylists((prev) => dedupeById([...prev, ...received]));
        setRawOffset(currentOffset + received.length);
        if (received.length < pageSize || merged.length === playlists.length) setExhausted(true);
      } else if (reqFilter === 'users') {
        const received = next.users;
        const merged = dedupeById([...users, ...received]);
        setExtraUsers((prev) => dedupeById([...prev, ...received]));
        setRawOffset(currentOffset + received.length);
        if (received.length < pageSize || merged.length === users.length) setExhausted(true);
      }
    } catch (err) {
      if (requestGenRef.current !== gen) return;
      toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t load more results');
    } finally {
      if (requestGenRef.current === gen) setLoadingMore(false);
    }
  };

  if (filter !== 'all' && !isUrl) {
    const empty =
      (filter === 'tracks' && !visibleTracks.length) ||
      (filter === 'albums' && !albums.length) ||
      (filter === 'playlists' && !playlists.length) ||
      (filter === 'users' && !users.length);
    return (
      <>
        {filterBar}
        {empty ? (
          <EmptyState title="No Results" detail={`Nothing on SoundCloud for “${query}”.`} />
        ) : (
          <>
            {filter === 'tracks' && (
              <div className={seeAllTracks}>
                <TrackList
                  tracks={visibleTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1))}
                  variant="playlist"
                  source={{ title: `SoundCloud: ${query}`, type: 'search' }}
                />
              </div>
            )}
            {(filter === 'albums' || filter === 'playlists') && (
              <ul className={seeAllGrid}>
                {(filter === 'albums' ? albums : playlists).map((pl) => (
                  <li key={pl.id}>
                    <SquareLockup item={soundCloudPlaylistToMusicItem(pl)} />
                  </li>
                ))}
              </ul>
            )}
            {filter === 'users' && (
              <ul className={seeAllGrid}>
                {users.map((u) => (
                  <li key={u.id}>
                    <CircleLockup item={soundCloudUserToMusicItem(u)} />
                  </li>
                ))}
              </ul>
            )}
            {hasMore && (
              <div className="mx-(--body-gutter) my-6 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                  className="rounded-pill bg-quinary px-5 py-2 type-callout-emphasized text-primary hover:bg-quaternary disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </>
    );
  }

  const trackItems = visibleTracks.map(soundCloudTrackToMusicItem);
  const albumItems = albums.map(soundCloudPlaylistToMusicItem);
  const playlistItems = playlists.map(soundCloudPlaylistToMusicItem);
  const userItems = users.map(soundCloudUserToMusicItem);
  const top: MusicItem[] = [
    ...trackItems.slice(0, 3),
    ...userItems.slice(0, 1),
    ...albumItems.slice(0, 1),
    ...playlistItems.slice(0, 1),
  ].slice(0, 6);
  const shelf = (title: string, items: MusicItem[], layout: Shelf['layout']): Shelf | null =>
    items.length ? { title, strapline: null, layout, items, seeAll: null } : null;
  const shelves: Shelf[] = [
    shelf('Tracks', trackItems, 'tracks'),
    shelf('Artists', userItems, 'circle'),
    shelf('Albums', albumItems, 'square'),
    shelf('Playlists', playlistItems, 'square'),
  ].filter((s): s is Shelf => !!s);

  if (!top.length && !shelves.length) {
    return (
      <>
        {filterBar}
        <EmptyState
          title="No Results"
          detail={
            isUrl ? 'Could not resolve that SoundCloud link.' : `Nothing on SoundCloud for “${query}”.`
          }
        />
      </>
    );
  }
  return (
    <>
      {filterBar}
      {top.length > 0 && (
        <section aria-label="Top Results">
          <h2 className={sectionTitle}>Top Results</h2>
          <div className={topGrid}>
            {top.map((item) => (
              <TopResult
                key={`${item.kind}:${item.id}`}
                item={item}
                startSec={isUrl && item.kind === 'song' ? urlStartSec : null}
              />
            ))}
          </div>
        </section>
      )}
      {isUrl && visibleTracks.length > 0 && (
        <div className={seeAllTracks}>
          <TrackList
            tracks={visibleTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1))}
            variant="playlist"
            source={{ title: `SoundCloud: ${query}`, type: 'search' }}
            onPlayTrack={(track) =>
              playTrack(track, null, { title: `SoundCloud: ${query}`, type: 'search' }, urlStartSec != null ? { startSec: urlStartSec } : undefined)
            }
          />
        </div>
      )}
      <Shelves shelves={isUrl ? shelves.filter((s) => s.title !== 'Tracks') : shelves} />
    </>
  );
}

function SoundCloudLanding() {
  const selections = useSoundCloudSelections();
  const selectionShelves: Shelf[] = (selections.data ?? [])
    .filter((s) => s.playlists.length > 0)
    .map((s) => ({
      title: s.title,
      strapline: s.description,
      layout: 'square' as const,
      items: s.playlists.map(soundCloudPlaylistToMusicItem),
      seeAll: null,
    }));

  return (
    <>
      <CategoryTiles groups={soundCloudCategoryGroups()} />
      {selections.isError && !selections.data && (
        <div className="mx-(--body-gutter) mt-6">
          <StreamInlineAlert
            message={`Couldn’t load SoundCloud selections: ${selections.error instanceof Error ? selections.error.message : String(selections.error)}`}
            onRetry={() => void selections.refetch()}
            retrying={selections.isFetching}
          />
        </div>
      )}
      {selections.data && selectionShelves.length > 0 && <Shelves shelves={selectionShelves} />}
    </>
  );
}

const scopeButton =
  'rounded-[7px] px-3 py-[3px] type-callout-emphasized text-secondary aria-pressed:bg-segmented-selected aria-pressed:text-primary aria-pressed:shadow-[0_1px_3px_rgb(0_0_0/0.12)]';

/** YouTube Music, SoundCloud, or your addons, under the field (the phone's search source chips). */
function ScopePicker({
  scope,
  showSoundCloud,
  showAddons,
  onChange,
}: {
  scope: SearchScope;
  showSoundCloud: boolean;
  showAddons: boolean;
  onChange: (scope: SearchScope) => void;
}) {
  if (!showSoundCloud && !showAddons) return null;
  // On desktop without Addons, the sidebar switcher already toggles YouTube vs SoundCloud.
  return (
    <div className={`mx-(--body-gutter) mt-1 flex${!showAddons ? ' sm:hidden' : ''}`}>
      <div className="inline-flex gap-0.5 rounded-[9px] bg-segmented p-0.5" role="group" aria-label="Search in">
        <button className={scopeButton} aria-pressed={scope === 'music'} onClick={() => onChange('music')}>
          YouTube Music
        </button>
        {showSoundCloud && (
          <button className={scopeButton} aria-pressed={scope === 'soundcloud'} onClick={() => onChange('soundcloud')}>
            SoundCloud
          </button>
        )}
        {showAddons && (
          <button className={scopeButton} aria-pressed={scope === 'addons'} onClick={() => onChange('addons')}>
            Addons
          </button>
        )}
      </div>
    </div>
  );
}

/** Search (report §6): a sticky bar with the field, then categories or grouped results. */
export default function SearchPage() {
  const { missing } = useYouTubeReady();
  const [params, setParams] = useSearchParams();
  const catalog = useEffectiveCatalogSource();
  const anyAddon = useAddons((s) => s.sources.some((x) => x.enabled));
  const soundCloudEnabled = useAddons((s) => s.soundCloudEnabled);
  const soundCloudAvailable = useSoundCloudAvailable();
  useEffect(() => void ensureAddonsLoaded(), []);
  const showAddons = config.desktop && anyAddon;
  const showSoundCloud = soundCloudAvailable && soundCloudEnabled;
  const query = params.get('q') ?? '';
  const requestedScope = params.get('in');
  const defaultScope: SearchScope = showSoundCloud && catalog === 'soundcloud' ? 'soundcloud' : 'music';
  const scope: SearchScope =
    requestedScope === 'addons' && showAddons
      ? 'addons'
      : requestedScope === 'soundcloud' && showSoundCloud
        ? 'soundcloud'
        : requestedScope === 'music'
          ? 'music'
          : showSoundCloud && isSoundCloudUrl(query)
            ? 'soundcloud'
            : defaultScope;
  const setSearch = (q: string, nextScope = scope) =>
    setParams({
      ...(q ? { q } : {}),
      ...(nextScope !== defaultScope || requestedScope ? { in: nextScope } : {}),
    });

  return (
    <>
      <div
        className={`sticky top-0 z-[calc(var(--z-default)+5)] flex justify-center px-(--body-gutter) ${
          config.desktop ? 'pt-8 pb-3' : 'py-3'
        } before:absolute before:inset-0 before:-z-1 before:bg-header-material before:[backdrop-filter:saturate(180%)_blur(20px)]`}
      >
        <div className="flex w-full justify-center" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <SearchField
            initial={query}
            scope={scope}
            onSearch={(q) => setSearch(q, showSoundCloud && isSoundCloudUrl(q) ? 'soundcloud' : scope)}
          />
        </div>
      </div>
      <ScopePicker scope={scope} showSoundCloud={showSoundCloud} showAddons={showAddons} onChange={(next) => setSearch(query, next)} />
      {scope === 'addons' ? (
        query ? (
          <AddonResults query={query} />
        ) : (
          <EmptyState title="Search Your Addons" detail="Songs straight from your addons, in the quality they offer." />
        )
      ) : scope === 'soundcloud' ? (
        !soundCloudAvailable ? (
          <NeedsExtension what="and search SoundCloud" />
        ) : query ? (
          <SoundCloudResults query={query} />
        ) : (
          <SoundCloudLanding />
        )
      ) : missing ? (
        <NeedsExtension what="and search YouTube Music" />
      ) : query ? (
        <Results query={query} />
      ) : (
        <Landing />
      )}
    </>
  );
}
