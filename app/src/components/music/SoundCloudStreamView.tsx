import type { SoundCloudStreamActivity } from '@bitchord/shared/bridge';
import { Pause, RefreshCw, Shuffle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { PlayIcon } from '@/components/icons/Transport';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { detailButton } from '@/components/music/DetailHeader';
import { SquareLockup } from '@/components/music/Lockups';
import { playList, shuffleList } from '@/components/music/play';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import {
  formatStreamAbsoluteDate,
  formatStreamAge,
  parseStreamFilter,
  ReposterAttribution,
  StreamFilterNav,
  StreamInlineAlert,
  streamTrackBadge,
  type SoundCloudStreamFilter,
} from '@/components/music/soundCloudStreamShared';
import { EmptyState, LoadError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  getSoundCloudReposterActors,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackIdOf,
  soundCloudTrackToTrack,
  streamTrackActivityTimeMs,
} from '@/data/soundcloud/api';
import { useInfiniteSoundCloudStreamFeed, useSoundCloudLibraryState } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';

const MAX_SCAN_PAGES = 6;

interface SoundCloudStreamViewProps {
  title: string;
  back?: boolean;
  fallback?: string;
}

/**
 * Shared SoundCloud Stream view used by both `/library/made-for-you` and
 * `/soundcloud/stream`. Shares disjoint filters, stable activity-time ordering,
 * ID-based linked reposters, sticky header/filter controls, and metadata parity
 * with Home's `Following` card view.
 */
export function SoundCloudStreamView({ title, back = false, fallback = '/soundcloud' }: SoundCloudStreamViewProps) {
  const extension = useExtension();
  const auth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const stream = useInfiniteSoundCloudStreamFeed(35, scSignedIn);
  const libraryState = useSoundCloudLibraryState();
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const activeSource = usePlayer((s) => (s.nowPlaying ? (s.queue[s.index]?.source ?? null) : null));
  const playerStatus = usePlayer((s) => s.status);
  const shuffleOn = usePlayer((s) => s.shuffle);
  const [searchParams, setSearchParams] = useSearchParams();
  const [scanProgress, setScanProgress] = useState<{ done: number; max: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const filter = parseStreamFilter(searchParams.get('filter'));
  const setFilter = (next: SoundCloudStreamFilter) => {
    setScanError(null);
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'all') params.delete('filter');
        else params.set('filter', next);
        return params;
      },
      { replace: true, state: { preserveScroll: true } },
    );
  };

  const myUserId = auth.state === 'ready' ? auth.auth.user?.id ?? null : null;
  const myUserName = auth.state === 'ready' ? auth.auth.user?.name ?? null : null;
  const sessionExpired = Boolean(
    (auth.state === 'ready' && auth.auth.problem && /session expired/i.test(auth.auth.problem)) ||
      (stream.error instanceof Error && /session expired/i.test(stream.error.message)),
  );
  const headerRight = <CatalogSwitcher className="sm:hidden" />;

  const { allTracks, allPlaylists, trackActivity, playlistActivity } = useMemo(() => {
    const collected = collectSoundCloudStream(stream.data?.pages ?? [], hidePreviews);
    return {
      allTracks: collected.tracks,
      allPlaylists: collected.playlists,
      trackActivity: collected.trackActivity,
      playlistActivity: collected.playlistActivity,
    };
  }, [stream.data, hidePreviews]);

  const rawTrackById = useMemo(() => new Map(allTracks.map((t) => [t.id, t])), [allTracks]);

  const classify = (act: SoundCloudStreamActivity | undefined) =>
    classifySoundCloudStreamItem(act, myUserName, myUserId);

  const counts = useMemo(() => {
    let uploads = 0;
    let reposts = 0;
    for (const t of allTracks) {
      const cat = classify(trackActivity[t.id]);
      if (cat === 'upload') uploads++;
      else if (cat === 'repost') reposts++;
    }
    for (const pl of allPlaylists) {
      const cat = classify(playlistActivity[pl.id]);
      if (cat === 'upload') uploads++;
      else if (cat === 'repost') reposts++;
    }
    return { all: allTracks.length + allPlaylists.length, uploads, reposts };
  }, [allTracks, allPlaylists, trackActivity, playlistActivity, myUserId, myUserName]);

  const tracks = useMemo(() => {
    const filtered =
      filter === 'all'
        ? allTracks
        : allTracks.filter((t) => classify(trackActivity[t.id]) === (filter === 'uploads' ? 'upload' : 'repost'));
    return filtered.map((t, i) => soundCloudTrackToTrack(t, i + 1));
  }, [allTracks, trackActivity, filter, myUserId, myUserName]);

  const grid = useMemo(() => {
    return allPlaylists
      .filter((pl) => {
        if (filter === 'all') return true;
        return classify(playlistActivity[pl.id]) === (filter === 'uploads' ? 'upload' : 'repost');
      })
      .map((pl) => {
        const base = soundCloudPlaylistToMusicItem(pl);
        const act = playlistActivity[pl.id];
        const actors = getSoundCloudReposterActors(act, myUserName, myUserId);
        if (actors.length > 0) {
          const prefix = act?.kind === 'upload' ? 'Also reposted' : 'Reposted';
          const names = actors.map((a) => a.name);
          const repLine =
            names.length === 1
              ? `${prefix} by ${names[0]}`
              : names.length === 2
                ? `${prefix} by ${names[0]} and ${names[1]}`
                : `${prefix} by ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
          return { ...base, subtitle: `${repLine} · ${base.subtitle}` };
        }
        return base;
      });
  }, [allPlaylists, playlistActivity, filter, myUserId, myUserName]);

  if (extension.state === 'missing') {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        <NeedsExtension what="SoundCloud" />
      </>
    );
  }
  if (auth.state === 'checking') {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        <PlainSkeleton />
      </>
    );
  }
  if (auth.state === 'unavailable') {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        <EmptyState title="Update the extension" detail="This version of the BitChord extension doesn’t include SoundCloud yet." />
      </>
    );
  }
  if (!scSignedIn) {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        <div className="mt-4">
          <SoundCloudAccountBanner showLikedLink={false} />
        </div>
      </>
    );
  }
  if (stream.isError && !stream.data) {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        {sessionExpired && (
          <div className="mt-4">
            <SoundCloudAccountBanner showLikedLink={false} />
          </div>
        )}
        <LoadError error={stream.error} onRetry={() => void stream.refetch()} />
      </>
    );
  }
  if (!stream.data) {
    return (
      <>
        <PageHeader title={title} back={back} fallback={fallback} right={headerRight} />
        <PlainSkeleton />
      </>
    );
  }

  const scanningMore = scanProgress !== null;
  const source = SOUNDCLOUD_STREAM_SOURCE;
  const context = { source };
  const isStreamActive =
    Boolean(nowPlaying) && activeSource?.type === source.type && activeSource?.id === source.id;
  const isStreamPlaying = isStreamActive && (playerStatus === 'playing' || playerStatus === 'buffering');

  const handleHeaderPlay = () => {
    if (!tracks.length) return;
    if (isStreamActive && playerStatus !== 'error') {
      usePlayer.getState().togglePlay();
    } else {
      playList(tracks, 0, context);
    }
  };

  const handleLoadMore = async () => {
    if (scanningMore || stream.isFetchingNextPage || !stream.hasNextPage) return;
    setScanError(null);
    if (filter === 'all') {
      const res = await stream.fetchNextPage();
      if (res.isFetchNextPageError && res.error) {
        setScanError(res.error instanceof Error ? res.error.message : String(res.error));
      }
      return;
    }

    const expectedCategory = filter === 'uploads' ? 'upload' : 'repost';
    const seenTrackIds = new Set(allTracks.map((t) => t.id));
    const seenPlaylistIds = new Set(allPlaylists.map((p) => p.id));
    let pagesScanned = 0;
    let canContinue: boolean = stream.hasNextPage;
    setScanProgress({ done: 0, max: MAX_SCAN_PAGES });
    try {
      while (pagesScanned < MAX_SCAN_PAGES && canContinue) {
        const res = await stream.fetchNextPage();
        pagesScanned++;
        setScanProgress({ done: pagesScanned, max: MAX_SCAN_PAGES });
        if (res.isFetchNextPageError || !res.data) {
          setScanError(res.error instanceof Error ? res.error.message : 'Couldn’t load more from Stream.');
          return;
        }
        const newestPage = res.data.pages[res.data.pages.length - 1];
        canContinue = Boolean(res.hasNextPage);
        if (newestPage) {
          let foundNew = false;
          for (const t of newestPage.tracks) {
            if (seenTrackIds.has(t.id)) continue;
            seenTrackIds.add(t.id);
            if (classifySoundCloudStreamItem(newestPage.trackActivity?.[t.id], myUserName, myUserId) === expectedCategory) {
              foundNew = true;
            }
          }
          for (const pl of newestPage.playlists) {
            if (seenPlaylistIds.has(pl.id)) continue;
            seenPlaylistIds.add(pl.id);
            if (classifySoundCloudStreamItem(newestPage.playlistActivity?.[pl.id], myUserName, myUserId) === expectedCategory) {
              foundNew = true;
            }
          }
          if (foundNew) return;
        }
      }
      if (!canContinue) {
        toast(`No more ${filter} found in your Stream.`);
      } else {
        toast(`No new ${filter} found in the next ${pagesScanned} pages. Click Load more to keep scanning.`);
      }
    } finally {
      setScanProgress(null);
    }
  };

  const rowNote = (track: { videoId: string }) => {
    const id = soundCloudTrackIdOf(track.videoId);
    const act = id ? trackActivity[id] : undefined;
    const raw = id ? rawTrackById.get(id) : undefined;
    const kind = act?.kind ?? 'upload';
    const activityMs = raw ? streamTrackActivityTimeMs(raw, act) : 0;
    const badge = streamTrackBadge(kind, activityMs);
    const age = formatStreamAge(activityMs);
    const absDate = formatStreamAbsoluteDate(activityMs);
    const actors = getSoundCloudReposterActors(act, myUserName, myUserId);

    return (
      <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5">
        <span
          className={`shrink-0 text-[10px] font-bold tracking-[0.04em] uppercase ${
            badge === 'REPOSTED' ? 'text-[#ff7833]' : badge === 'NEW TRACK' ? 'text-[#ff4a8a]' : 'text-tertiary'
          }`}
        >
          {badge}
        </span>
        {age && (
          <span title={absDate} className="shrink-0 text-[11px] text-tertiary tabular-nums">
            {age}
          </span>
        )}
        {actors.length > 0 && (
          <ReposterAttribution
            actors={actors}
            prefix={kind === 'upload' ? 'Also reposted' : 'Reposted'}
            className="text-[11px] text-[#ff7833]"
          />
        )}
      </span>
    );
  };

  const liveStatus = scanningMore
    ? `Scanning Stream page ${scanProgress.done} of ${scanProgress.max}…`
    : stream.isFetchingNextPage
      ? 'Loading more items from Stream…'
      : `Showing ${tracks.length} track${tracks.length === 1 ? '' : 's'} and ${grid.length} set${grid.length === 1 ? '' : 's'}.`;

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {liveStatus}
      </div>

      {/* Sticky header + filter bar keep Play/Shuffle/filters reachable while scrolling. */}
      <div className="sticky top-0 z-10 border-b border-divider/60 bg-page/90 pb-3 backdrop-blur-md">
        <PageHeader
          title={title}
          back={back}
          fallback={fallback}
          right={
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={detailButton.circle}
                aria-label="Refresh Stream"
                disabled={stream.isFetching}
                onClick={() => void stream.refetch()}
              >
                <RefreshCw size={15} className={stream.isFetching && !stream.isFetchingNextPage ? 'animate-spin' : undefined} />
              </button>
              <button
                type="button"
                className={`${detailButton.circle} disabled:opacity-40`}
                aria-label="Shuffle"
                aria-pressed={isStreamActive && shuffleOn}
                disabled={tracks.length === 0}
                onClick={() => shuffleList(tracks, context)}
              >
                <Shuffle size={17} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={`${detailButton.pill} disabled:opacity-40`}
                disabled={tracks.length === 0}
                aria-pressed={isStreamPlaying}
                onClick={handleHeaderPlay}
              >
                {isStreamPlaying ? <Pause size={16} fill="currentColor" /> : <PlayIcon size={17} />}
                <span>{isStreamPlaying ? 'Pause' : 'Play'}</span>
              </button>
              {headerRight}
            </div>
          }
        />
        {(counts.all > 0 || stream.hasNextPage) && (
          <div className="mx-(--body-gutter) mt-3">
            <StreamFilterNav
              filter={filter}
              counts={counts}
              hasNextPage={stream.hasNextPage}
              disabled={scanningMore}
              ariaLabel="Stream filter"
              onSelect={setFilter}
            />
          </div>
        )}
      </div>

      {sessionExpired && (
        <div className="mt-4">
          <SoundCloudAccountBanner showLikedLink={false} />
        </div>
      )}

      <div className="mx-(--body-gutter) mt-3">
        {stream.isError && stream.data && (
          <StreamInlineAlert
            message={`Couldn’t refresh Stream: ${stream.error instanceof Error ? stream.error.message : String(stream.error)}`}
            onRetry={() => void stream.refetch()}
            retrying={stream.isFetching}
          />
        )}
        {scanError && (
          <StreamInlineAlert
            message={`Couldn’t load more: ${scanError}`}
            onRetry={() => void handleLoadMore()}
            retrying={scanningMore || stream.isFetchingNextPage}
          />
        )}
        {libraryState.isError && (
          <StreamInlineAlert
            message="Couldn’t load your likes and reposts status — row actions may be out of sync."
            onRetry={() => void libraryState.refetch()}
            retrying={libraryState.isFetching}
          />
        )}
      </div>

      {!tracks.length && !grid.length && (
        <EmptyState
          title={
            counts.all === 0
              ? stream.hasNextPage
                ? 'No items on this page yet'
                : 'Your Stream is empty'
              : filter === 'uploads'
                ? 'No uploads in loaded items'
                : 'No reposts in loaded items'
          }
          detail={
            counts.all === 0
              ? stream.hasNextPage
                ? 'Load more to check earlier Stream activity.'
                : 'Follow SoundCloud artists to see their latest uploads and reposts here.'
              : 'Load more items or switch the filter to view other Stream activity.'
          }
        />
      )}
      {grid.length > 0 && (
        <section className="mt-5" aria-label="Playlists & Sets">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">Playlists &amp; Sets</h2>
          <ul className="mx-(--body-gutter) grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:gap-x-5 sm:gap-y-6 min-[1260px]:grid-cols-5 min-[1580px]:grid-cols-6">
            {grid.map((item) => (
              <li key={item.id} className="min-w-0">
                <SquareLockup item={item} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {tracks.length > 0 && (
        <section className={grid.length > 0 ? 'mt-8' : 'mt-3'} aria-label="Tracks">
          {grid.length > 0 && <h2 className="mx-(--body-gutter) mb-2 type-title-2-emphasized">Tracks</h2>}
          <TrackList
            tracks={tracks}
            variant="playlist"
            source={source}
            rowNote={rowNote}
            titleHref={(track) => {
              const id = soundCloudTrackIdOf(track.videoId);
              return id ? `/soundcloud/track/${encodeURIComponent(id)}` : null;
            }}
          />
        </section>
      )}
      {(counts.all > 0 || stream.hasNextPage) && (
        <LoadMoreFooter
          hasNextPage={stream.hasNextPage}
          isFetchingNextPage={stream.isFetchingNextPage || scanningMore}
          isError={stream.isFetchNextPageError}
          autoLoad={false}
          onLoadMore={() => void handleLoadMore()}
          label={
            scanningMore
              ? `Scanning ${scanProgress.done}/${scanProgress.max}…`
              : filter === 'all'
                ? 'Load more'
                : `Load more ${filter}`
          }
        />
      )}
      {!stream.hasNextPage && counts.all > 0 && (
        <p className="pt-4 pb-8 text-center type-caption-1 text-tertiary">You’re all caught up — end of Stream.</p>
      )}
    </>
  );
}
