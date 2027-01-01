import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { Shelves, TrackShelf } from '@/components/music/ShelfView';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import { SoundCloudFollowingCards } from '@/components/music/SoundCloudFollowingCards';
import { FollowingGridSkeleton, StreamInlineAlert } from '@/components/music/soundCloudStreamShared';
import { EmptyState, LoadError, LoadMoreError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { useHome, useLibrary, useYouTubeReady } from '@/data/music/queries';
import type { Shelf, Track } from '@/data/music/types';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  filterVisibleSoundCloudTracks,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { findSoundCloudGenreSpec, SOUNDCLOUD_HOME_CHIPS } from '@/data/soundcloud/catalog';
import {
  useInfiniteSoundCloudCharts,
  useInfiniteSoundCloudStreamFeed,
  useSoundCloudCharts,
  useSoundCloudHistory,
  useSoundCloudLibraryState,
  useSoundCloudSearch,
  useSoundCloudSelections,
} from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { HomeSkeleton } from '@/skeletons/PageSkeletons';
import { ShelfSkeleton } from '@/skeletons/ShelfSkeleton';
import { useEffectiveCatalogSource } from '@/state/catalog';

const RECENT_TITLE = 'Recently Played';
const RECENT_LIMIT = 20;
const RECENT_SOURCE = { title: RECENT_TITLE, type: 'home' as const };

/**
 * The account's listening history, newest first, one row per song
 * (YtMusicRepository.recentlyPlayed): the first 20, signed in only. The same
 * query as Library's Recently Played, so either page warms the other.
 */
function useRecentlyPlayed(): Track[] {
  const history = useLibrary('recent');
  const first = history.data?.pages[0]?.data.tracks ?? [];
  const seen = new Set<string>();
  return first.filter((t) => !seen.has(t.videoId) && seen.add(t.videoId)).slice(0, RECENT_LIMIT);
}

function SoundCloudHomeFeed() {
  const extension = useExtension();
  const scAuth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawChip = searchParams.get('chip')?.trim() || 'all';
  const chip = SOUNDCLOUD_HOME_CHIPS.some((c) => c.id === rawChip) ? rawChip : 'all';
  const setChip = (next: string) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'all') params.delete('chip');
        else params.set('chip', next);
        if (next !== 'following') params.delete('filter');
        return params;
      },
      { replace: true },
    );
  };

  const history = useSoundCloudHistory(chip === 'all');
  const libraryState = useSoundCloudLibraryState();
  const stream = useInfiniteSoundCloudStreamFeed(35, chip === 'all' || chip === 'following');
  const topAll = useSoundCloudCharts('top', 'soundcloud:genres:all-music', 30, chip === 'all');
  const trendingAll = useInfiniteSoundCloudCharts(
    'trending',
    'soundcloud:genres:all-music',
    30,
    chip === 'all' || chip === 'trending',
  );
  const selections = useSoundCloudSelections(chip !== 'following');

  const isGenreChip = chip.startsWith('soundcloud:genres:');
  const genreSpec = isGenreChip ? findSoundCloudGenreSpec(chip) : null;
  const genreTop = useInfiniteSoundCloudCharts('top', chip, 30, isGenreChip);
  const genreTrending = useSoundCloudCharts('trending', chip, 24, isGenreChip);
  const genrePlaylists = useSoundCloudSearch(genreSpec?.searchTerm ?? '', 'playlists', 15);

  const electronicCharts = useSoundCloudCharts('top', 'soundcloud:genres:electronic', 24, chip === 'all' || chip === 'trending');
  const hiphopCharts = useSoundCloudCharts('top', 'soundcloud:genres:hiphoprap', 24, chip === 'all' || chip === 'trending');

  const myUserId = scAuth.state === 'ready' ? scAuth.auth.user?.id ?? null : null;
  const myUserName = scAuth.state === 'ready' ? scAuth.auth.user?.name ?? null : null;
  const followedUserIds =
    libraryState.data && !libraryState.data.followingTruncated ? libraryState.data.followingIds : null;
  const streamPages = stream.data?.pages;
  const { tracks: allStreamTracks, playlists: allStreamPlaylists, trackActivity } = useMemo(
    () =>
      scAuth.state === 'ready'
        ? collectSoundCloudStream(streamPages ?? [], hidePreviews, {
            currentUserId: myUserId,
            currentUserName: myUserName,
            followedUserIds,
          })
        : { tracks: [], playlists: [], trackActivity: {}, playlistActivity: {} },
    [scAuth.state, streamPages, hidePreviews, myUserId, myUserName, followedUserIds],
  );

  const seenTrendingTracks = new Set<string>();
  const allTrendingTracks = filterVisibleSoundCloudTracks(
    (trendingAll.data?.pages ?? [])
      .flatMap((p) => p.tracks)
      .filter((t) => !seenTrendingTracks.has(t.id) && seenTrendingTracks.add(t.id)),
    hidePreviews,
  );

  const seenGenreTopTracks = new Set<string>();
  const allGenreTopTracks = filterVisibleSoundCloudTracks(
    (genreTop.data?.pages ?? [])
      .flatMap((p) => p.tracks)
      .filter((t) => !seenGenreTopTracks.has(t.id) && seenGenreTopTracks.add(t.id)),
    hidePreviews,
  );

  if (extension.state === 'missing') {
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        <NeedsExtension what="SoundCloud" />
      </>
    );
  }

  const chipBar = (
    <div
      role="group"
      aria-label="Home feed filter"
      className="mx-(--body-gutter) mt-4 mb-2 flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {SOUNDCLOUD_HOME_CHIPS.map((c) => {
        const active = chip === c.id;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={active}
            onClick={() => setChip(c.id)}
            className={
              active
                ? 'shrink-0 rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill transition-opacity'
                : 'shrink-0 rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary transition-colors hover:bg-quaternary hover:text-primary'
            }
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );

  if (chip === 'following') {
    const sessionExpired = Boolean(
      (scAuth.state === 'ready' && scAuth.auth.problem && /session expired/i.test(scAuth.auth.problem)) ||
        (stream.error instanceof Error && /session expired/i.test(stream.error.message)),
    );
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        {chipBar}
        {scAuth.state === 'checking' ? (
          <FollowingGridSkeleton />
        ) : scAuth.state === 'unavailable' ? (
          <EmptyState title="Update the extension" detail="This version of the BitChord extension doesn’t include SoundCloud yet." />
        ) : !scSignedIn ? (
          <div className="mt-4">
            <SoundCloudAccountBanner />
          </div>
        ) : stream.isError && !stream.data ? (
          <>
            {sessionExpired && (
              <div className="mt-4">
                <SoundCloudAccountBanner />
              </div>
            )}
            <LoadError error={stream.error} onRetry={() => void stream.refetch()} />
          </>
        ) : !stream.data ? (
          <FollowingGridSkeleton />
        ) : (
          <SoundCloudFollowingCards stream={stream} />
        )}
      </>
    );
  }

  if (chip === 'trending') {
    const trendingTracks = allTrendingTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1));
    const elecTracks = filterVisibleSoundCloudTracks(electronicCharts.data?.tracks ?? [], hidePreviews).map((t, i) =>
      soundCloudTrackToTrack(t, i + 1),
    );
    const hiphopTracks = filterVisibleSoundCloudTracks(hiphopCharts.data?.tracks ?? [], hidePreviews).map((t, i) =>
      soundCloudTrackToTrack(t, i + 1),
    );
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        {chipBar}
        {trendingAll.isError && !trendingAll.data ? (
          <LoadError error={trendingAll.error} onRetry={() => void trendingAll.refetch()} />
        ) : !trendingAll.data ? (
          <ShelfSkeleton kind="tracks" />
        ) : (
          <>
            {trendingTracks.length > 0 && (
              <TrackShelf
                title="New & Hot · All Music"
                to="/soundcloud/genre/chart_trending_all"
                tracks={trendingTracks}
                source={{ title: 'New & Hot · All Music', type: 'home' }}
              />
            )}
            {elecTracks.length > 0 && (
              <TrackShelf
                title="Top Electronic"
                to="/soundcloud/genre/chart_top_electronic"
                tracks={elecTracks}
                source={{ title: 'Top Electronic', type: 'home' }}
              />
            )}
            {hiphopTracks.length > 0 && (
              <TrackShelf
                title="Top Hip-Hop & Rap"
                to="/soundcloud/genre/chart_top_hiphop"
                tracks={hiphopTracks}
                source={{ title: 'Top Hip-Hop & Rap', type: 'home' }}
              />
            )}
            <LoadMoreFooter
              hasNextPage={trendingAll.hasNextPage}
              isFetchingNextPage={trendingAll.isFetchingNextPage}
              isError={trendingAll.isFetchNextPageError}
              onLoadMore={() => void trendingAll.fetchNextPage()}
              autoLoad={false}
              label="Load more New & Hot"
            />
          </>
        )}
      </>
    );
  }

  if (isGenreChip && genreSpec) {
    const topTracks = allGenreTopTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1));
    const trendingTracks = filterVisibleSoundCloudTracks(genreTrending.data?.tracks ?? [], hidePreviews).map((t, i) =>
      soundCloudTrackToTrack(t, i + 1),
    );
    const plItems = (genrePlaylists.data?.playlists ?? []).map(soundCloudPlaylistToMusicItem);
    const loading = !genreTop.data && !genreTop.isError;
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        {chipBar}
        {genreTop.isError && !genreTop.data ? (
          <LoadError error={genreTop.error} onRetry={() => void genreTop.refetch()} />
        ) : loading ? (
          <ShelfSkeleton kind="tracks" />
        ) : (
          <>
            {topTracks.length > 0 && (
              <TrackShelf
                title={`Top ${genreSpec.title}`}
                to={`/soundcloud/genre/${encodeURIComponent(genreSpec.id)}`}
                tracks={topTracks}
                source={{ title: `Top ${genreSpec.title}`, type: 'home' }}
              />
            )}
            {trendingTracks.length > 0 && (
              <TrackShelf
                title={`New & Hot · ${genreSpec.title}`}
                tracks={trendingTracks}
                source={{ title: `New & Hot · ${genreSpec.title}`, type: 'home' }}
              />
            )}
            {plItems.length > 0 && (
              <Shelves
                shelves={[{ title: `${genreSpec.title} Playlists`, strapline: null, layout: 'square', items: plItems, seeAll: null }]}
              />
            )}
            <LoadMoreFooter
              hasNextPage={genreTop.hasNextPage}
              isFetchingNextPage={genreTop.isFetchingNextPage}
              isError={genreTop.isFetchNextPageError}
              onLoadMore={() => void genreTop.fetchNextPage()}
              autoLoad={false}
              label={`Load more ${genreSpec.title}`}
            />
          </>
        )}
      </>
    );
  }

  // Default 'all' view
  const loading = !topAll.data && !topAll.isError && !trendingAll.data && !trendingAll.isError;
  if (
    topAll.isError &&
    !topAll.data &&
    trendingAll.isError &&
    !trendingAll.data &&
    selections.isError &&
    !selections.data
  ) {
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        {chipBar}
        <LoadError
          error={topAll.error ?? trendingAll.error}
          onRetry={() => {
            void topAll.refetch();
            void trendingAll.refetch();
            void selections.refetch();
          }}
        />
      </>
    );
  }

  const recentTracks = (history.data ?? []).slice(0, 20).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  // Stream · Following mirrors Library Stream's Uploads tab in exact release-time order
  // with NO cross-shelf dedupe against Recently Played.
  const streamTracks = allStreamTracks
    .filter((t) => classifySoundCloudStreamItem(trackActivity[t.id], myUserName, myUserId) === 'upload')
    .map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const streamPlaylists = allStreamPlaylists.map(soundCloudPlaylistToMusicItem);
  const topTracks = filterVisibleSoundCloudTracks(topAll.data?.tracks ?? [], hidePreviews).map((t, i) =>
    soundCloudTrackToTrack(t, i + 1),
  );
  const trendingTracks = allTrendingTracks.slice(0, 30).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const elecTracks = filterVisibleSoundCloudTracks(electronicCharts.data?.tracks ?? [], hidePreviews).map((t, i) =>
    soundCloudTrackToTrack(t, i + 1),
  );
  const hiphopTracks = filterVisibleSoundCloudTracks(hiphopCharts.data?.tracks ?? [], hidePreviews).map((t, i) =>
    soundCloudTrackToTrack(t, i + 1),
  );

  const hasRecentTracks = scSignedIn && recentTracks.length > 0;
  const selectionShelves: Shelf[] = (selections.data ?? [])
    .filter((s) => s.playlists.length > 0)
    .map((s) => ({
      title:
        hasRecentTracks && s.title.trim().toLowerCase() === RECENT_TITLE.toLowerCase()
          ? 'Recently Played Playlists'
          : s.title,
      strapline: s.description,
      layout: 'square' as const,
      items: s.playlists.map(soundCloudPlaylistToMusicItem),
      seeAll: null,
    }));

  return (
    <>
      <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
      {chipBar}
      {loading ? (
        <div className="mt-4">
          <ShelfSkeleton kind="tracks" />
          <ShelfSkeleton kind="square" />
        </div>
      ) : (
        <>
          {scSignedIn && history.isError && !history.data && (
            <section className="mx-(--body-gutter) mt-6" aria-label={RECENT_TITLE}>
              <h2 className="mb-3 type-title-2-emphasized">{RECENT_TITLE}</h2>
              <StreamInlineAlert
                message={`Couldn’t load ${RECENT_TITLE}: ${history.error instanceof Error ? history.error.message : String(history.error)}`}
                onRetry={() => void history.refetch()}
                retrying={history.isFetching}
              />
            </section>
          )}
          {scSignedIn && recentTracks.length > 0 && (
            <TrackShelf
              title={RECENT_TITLE}
              to="/library/recent"
              tracks={recentTracks}
              source={{ title: RECENT_TITLE, type: 'home' }}
            />
          )}
          {scSignedIn && stream.isError && !stream.data && (
            <div className="mx-(--body-gutter) mt-6">
              <StreamInlineAlert
                message={`Couldn’t load Stream · Following: ${stream.error instanceof Error ? stream.error.message : String(stream.error)}`}
                onRetry={() => void stream.refetch()}
                retrying={stream.isFetching}
              />
            </div>
          )}
          {scSignedIn && (scAuth.state !== 'ready' || (!stream.data && !stream.isError)) && <ShelfSkeleton kind="square" />}
          {scSignedIn && scAuth.state === 'ready' && streamTracks.length > 0 && (
            <TrackShelf
              title="Stream · Following"
              to="/soundcloud/stream?filter=uploads"
              tracks={streamTracks}
              source={SOUNDCLOUD_STREAM_SOURCE}
              layout="square"
            />
          )}
          {scSignedIn && streamPlaylists.length > 0 && (
            <Shelves
              shelves={[{ title: 'From Your Stream', strapline: null, layout: 'square', items: streamPlaylists, seeAll: null }]}
            />
          )}
          {topTracks.length > 0 && (
            <TrackShelf
              title="Top Charts · All Music"
              to="/soundcloud/genre/chart_top_all"
              tracks={topTracks}
              source={{ title: 'Top Charts · All Music', type: 'home' }}
            />
          )}
          {trendingTracks.length > 0 && (
            <TrackShelf
              title="New & Hot"
              to="/soundcloud/genre/chart_trending_all"
              tracks={trendingTracks}
              source={{ title: 'New & Hot', type: 'home' }}
            />
          )}
          {selectionShelves.length > 0 && <Shelves shelves={selectionShelves} />}
          {elecTracks.length > 0 && (
            <TrackShelf
              title="Top Electronic"
              to="/soundcloud/genre/chart_top_electronic"
              tracks={elecTracks}
              source={{ title: 'Top Electronic', type: 'home' }}
            />
          )}
          {hiphopTracks.length > 0 && (
            <TrackShelf
              title="Top Hip-Hop & Rap"
              to="/soundcloud/genre/chart_top_hiphop"
              tracks={hiphopTracks}
              source={{ title: 'Top Hip-Hop & Rap', type: 'home' }}
            />
          )}
        </>
      )}
    </>
  );
}

function YouTubeHomeFeed() {
  const { missing } = useYouTubeReady();
  const home = useHome();
  const recent = useRecentlyPlayed();
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !home.hasNextPage || home.isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !home.isFetchingNextPage) void home.fetchNextPage();
      },
      { root: document.getElementById('scrollable-page'), rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [home.hasNextPage, home.isFetchingNextPage, home.isFetchNextPageError, home.fetchNextPage]);

  if (missing) {
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        <NeedsExtension />
      </>
    );
  }
  if (home.isError && !home.data) {
    return (
      <>
        <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
        <LoadError error={home.error} onRetry={() => void home.refetch()} />
      </>
    );
  }
  if (!home.data) return <HomeSkeleton />;

  const shelves = home.data.pages
    .flatMap((page) => page.data)
    .filter((shelf) => !(recent.length > 0 && shelf.title.trim().toLowerCase() === RECENT_TITLE.toLowerCase()));
  return (
    <>
      <PageHeader title="Home" right={<CatalogSwitcher className="sm:hidden" />} />
      {recent.length > 0 && <TrackShelf title={RECENT_TITLE} to="/library/recent" tracks={recent} source={RECENT_SOURCE} />}
      <Shelves shelves={shelves} />
      <div ref={sentinel} />
      {home.isFetchingNextPage && <ShelfSkeleton kind="square" />}
      {home.isFetchNextPageError && <LoadMoreError onRetry={() => void home.fetchNextPage()} />}
    </>
  );
}

/** Home feed: YouTube Music or SoundCloud based on the active catalog switcher. */
export default function HomePage() {
  const catalog = useEffectiveCatalogSource();
  return catalog === 'soundcloud' ? <SoundCloudHomeFeed /> : <YouTubeHomeFeed />;
}
