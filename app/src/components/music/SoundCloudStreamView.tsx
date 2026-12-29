import type { SoundCloudStreamActivity } from '@bitchord/shared/bridge';
import { Repeat2, Shuffle } from 'lucide-react';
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
import { EmptyState, LoadError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import {
  filterVisibleSoundCloudTracks,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackIdOf,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { useInfiniteSoundCloudStreamFeed, useSoundCloudLibraryState } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { toast } from '@/state/toast';

type StreamFilter = 'all' | 'uploads' | 'reposts';

function parseStreamFilter(value: string | null): StreamFilter {
  if (value === 'uploads' || value === 'reposts') return value;
  return 'all';
}

function parseTimeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Resolve a track's publish timestamp for Stream ordering.
 * Prefer `displayDate` over `releaseDate` because SoundCloud stores date-only
 * `release_date` values at midnight UTC (`T00:00:00Z`), which can sort older
 * than a track published later that same day or the day before.
 */
function trackReleaseTimeMs(
  track: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return (
    parseTimeMs(track.displayDate) ??
    parseTimeMs(track.releaseDate) ??
    parseTimeMs(track.createdAt) ??
    parseTimeMs(activity?.at) ??
    0
  );
}

function playlistReleaseTimeMs(
  playlist: { releaseDate?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return parseTimeMs(playlist.releaseDate) ?? parseTimeMs(activity?.at) ?? 0;
}

function getReposters(
  act: SoundCloudStreamActivity | undefined,
  excludeName: string | null | undefined,
): string[] {
  const raw = act?.byList?.filter(Boolean) ?? (act?.kind === 'repost' && act.by ? [act.by] : []);
  const excluded = excludeName?.trim().toLowerCase() || '';
  if (!excluded) return raw;
  return raw.filter((name) => name.trim().toLowerCase() !== excluded);
}

function formatReposters(names: string[]): string {
  if (names.length === 0) return 'Reposted';
  if (names.length === 1) return `Reposted by ${names[0]}`;
  if (names.length === 2) return `Reposted by ${names[0]} and ${names[1]}`;
  return `Reposted by ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function mergePageActivity(
  prev: SoundCloudStreamActivity | undefined,
  next: SoundCloudStreamActivity,
): SoundCloudStreamActivity {
  const nextNames = next.byList?.filter(Boolean) ?? (next.kind === 'repost' && next.by ? [next.by] : []);
  if (!prev) {
    return nextNames.length > 0 ? { ...next, byList: [...nextNames] } : next;
  }
  const merged = [...(prev.byList?.filter(Boolean) ?? (prev.kind === 'repost' && prev.by ? [prev.by] : []))];
  for (const name of nextNames) {
    if (!merged.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      merged.push(name);
    }
  }
  if (next.kind === 'upload' && prev.kind === 'repost') {
    return merged.length > 0 ? { ...next, byList: merged } : next;
  }
  return merged.length > 0 ? { ...prev, byList: merged } : prev;
}

interface SoundCloudStreamViewProps {
  title: string;
  back?: boolean;
  fallback?: string;
}

/**
 * Shared SoundCloud Stream view used by both `/library/made-for-you` and
 * `/soundcloud/stream`. Separates direct uploads from reposts made by followed
 * artists, displays "Reposted by …" attribution (excluding the signed-in user),
 * and scans ahead when loading more on a filtered tab.
 */
export function SoundCloudStreamView({ title, back = false, fallback = '/soundcloud' }: SoundCloudStreamViewProps) {
  const extension = useExtension();
  const auth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const stream = useInfiniteSoundCloudStreamFeed(35, scSignedIn);
  const libraryState = useSoundCloudLibraryState();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = parseStreamFilter(searchParams.get('filter'));
  const setFilter = (next: StreamFilter) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'all') params.delete('filter');
        else params.set('filter', next);
        return params;
      },
      { replace: true },
    );
  };
  const [scanningMore, setScanningMore] = useState(false);
  const myUserName = auth.state === 'ready' ? auth.auth.user?.name ?? null : null;

  const followingSet = useMemo(
    () => new Set(libraryState.data?.followingIds ?? []),
    [libraryState.data?.followingIds],
  );

  const headerRight = <CatalogSwitcher className="sm:hidden" />;

  const { allTracks, allPlaylists, trackActivity, playlistActivity } = useMemo(() => {
    const pages = stream.data?.pages ?? [];
    const seenTracks = new Set<string>();
    const seenPlaylists = new Set<string>();
    const tAct: Record<string, SoundCloudStreamActivity> = {};
    const pAct: Record<string, SoundCloudStreamActivity> = {};
    const rawTracks = [];
    const rawPlaylists = [];

    for (const page of pages) {
      if (page.trackActivity) {
        for (const [id, meta] of Object.entries(page.trackActivity)) {
          tAct[id] = mergePageActivity(tAct[id], meta);
        }
      }
      if (page.playlistActivity) {
        for (const [id, meta] of Object.entries(page.playlistActivity)) {
          pAct[id] = mergePageActivity(pAct[id], meta);
        }
      }
      for (const t of page.tracks) {
        if (seenTracks.has(t.id)) continue;
        seenTracks.add(t.id);
        rawTracks.push(t);
      }
      for (const pl of page.playlists) {
        if (seenPlaylists.has(pl.id)) continue;
        seenPlaylists.add(pl.id);
        rawPlaylists.push(pl);
      }
    }

    const visibleTracks = filterVisibleSoundCloudTracks(rawTracks, hidePreviews);
    visibleTracks.sort((a, b) => trackReleaseTimeMs(b, tAct[b.id]) - trackReleaseTimeMs(a, tAct[a.id]));
    rawPlaylists.sort((a, b) => playlistReleaseTimeMs(b, pAct[b.id]) - playlistReleaseTimeMs(a, pAct[a.id]));

    return {
      allTracks: visibleTracks,
      allPlaylists: rawPlaylists,
      trackActivity: tAct,
      playlistActivity: pAct,
    };
  }, [stream.data, hidePreviews]);

  const isFromFollowedArtist = (creatorId: string | null | undefined) =>
    Boolean(creatorId && followingSet.has(creatorId));
  const isOtherRepost = (act: SoundCloudStreamActivity | undefined) => {
    if (!act) return false;
    const others = getReposters(act, myUserName);
    if (others.length > 0) return true;
    const rawCount = act.byList?.length ?? (act.by ? 1 : 0);
    return act.kind === 'repost' && rawCount === 0;
  };

  const counts = useMemo(() => {
    let uploads = 0;
    let reposts = 0;
    for (const t of allTracks) {
      const act = trackActivity[t.id];
      const kind = act?.kind ?? 'upload';
      if (isOtherRepost(act)) reposts++;
      if (kind === 'upload' || isFromFollowedArtist(t.artistId)) uploads++;
    }
    for (const pl of allPlaylists) {
      const act = playlistActivity[pl.id];
      const kind = act?.kind ?? 'upload';
      if (isOtherRepost(act)) reposts++;
      if (kind === 'upload' || isFromFollowedArtist(pl.ownerId)) uploads++;
    }
    return { all: allTracks.length + allPlaylists.length, uploads, reposts };
  }, [allTracks, allPlaylists, trackActivity, playlistActivity, followingSet, myUserName]);

  const tracks = useMemo(() => {
    const filtered = allTracks.filter((t) => {
      const act = trackActivity[t.id];
      const kind = act?.kind ?? 'upload';
      if (filter === 'uploads') return kind === 'upload' || isFromFollowedArtist(t.artistId);
      if (filter === 'reposts') return isOtherRepost(act);
      return true;
    });
    return filtered.map((t, i) => soundCloudTrackToTrack(t, i + 1));
  }, [allTracks, trackActivity, filter, followingSet, myUserName]);

  const grid = useMemo(() => {
    return allPlaylists
      .filter((pl) => {
        const act = playlistActivity[pl.id];
        const kind = act?.kind ?? 'upload';
        if (filter === 'uploads') return kind === 'upload' || isFromFollowedArtist(pl.ownerId);
        if (filter === 'reposts') return isOtherRepost(act);
        return true;
      })
      .map((pl) => {
        const base = soundCloudPlaylistToMusicItem(pl);
        const act = playlistActivity[pl.id];
        const others = getReposters(act, myUserName);
        if (filter !== 'uploads' && others.length > 0) {
          return { ...base, subtitle: `${formatReposters(others)} · ${base.subtitle}` };
        }
        return base;
      });
  }, [allPlaylists, playlistActivity, filter, followingSet, myUserName]);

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

  const countMatchingFilter = (
    pages: NonNullable<typeof stream.data>['pages'],
    activeFilter: StreamFilter,
  ): number => {
    const tSeen = new Set<string>();
    const pSeen = new Set<string>();
    const tAct: Record<string, SoundCloudStreamActivity> = {};
    const pAct: Record<string, SoundCloudStreamActivity> = {};
    const rawT = [];
    const rawP = [];
    for (const page of pages) {
      if (page.trackActivity) {
        for (const [id, meta] of Object.entries(page.trackActivity)) tAct[id] = mergePageActivity(tAct[id], meta);
      }
      if (page.playlistActivity) {
        for (const [id, meta] of Object.entries(page.playlistActivity)) pAct[id] = mergePageActivity(pAct[id], meta);
      }
      for (const t of page.tracks) {
        if (!tSeen.has(t.id)) {
          tSeen.add(t.id);
          rawT.push(t);
        }
      }
      for (const pl of page.playlists) {
        if (!pSeen.has(pl.id)) {
          pSeen.add(pl.id);
          rawP.push(pl);
        }
      }
    }
    const visT = filterVisibleSoundCloudTracks(rawT, hidePreviews);
    if (activeFilter === 'all') return visT.length + rawP.length;
    if (activeFilter === 'uploads') {
      return (
        visT.filter((t) => (tAct[t.id]?.kind ?? 'upload') === 'upload' || isFromFollowedArtist(t.artistId)).length +
        rawP.filter((pl) => (pAct[pl.id]?.kind ?? 'upload') === 'upload' || isFromFollowedArtist(pl.ownerId)).length
      );
    }
    return visT.filter((t) => isOtherRepost(tAct[t.id])).length + rawP.filter((pl) => isOtherRepost(pAct[pl.id])).length;
  };

  const handleLoadMore = async () => {
    if (scanningMore || stream.isFetchingNextPage || !stream.hasNextPage) return;
    if (filter === 'all') {
      await stream.fetchNextPage();
      return;
    }
    const maxPages = 6;
    const beforeCount = counts[filter];
    setScanningMore(true);
    try {
      let pagesScanned = 0;
      let canContinue: boolean = stream.hasNextPage;
      while (pagesScanned < maxPages && canContinue) {
        const res = await stream.fetchNextPage();
        pagesScanned++;
        if (res.isFetchNextPageError || !res.data) break;
        const nextCount = countMatchingFilter(res.data.pages, filter);
        canContinue = Boolean(res.hasNextPage);
        if (nextCount > beforeCount) return;
      }
      if (!canContinue) {
        toast(`No more ${filter} found in your Stream.`);
      } else {
        toast(`No new ${filter} found in the next ${pagesScanned} pages. Click Load more to keep scanning.`);
      }
    } finally {
      setScanningMore(false);
    }
  };

  const source = { title, type: 'library' as const, id: 'sc:stream' };
  const context = { source };
  const filters: { id: StreamFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'uploads', label: 'Uploads', count: counts.uploads },
    { id: 'reposts', label: 'Reposts', count: counts.reposts },
  ];

  const rowNote = (track: { videoId: string }) => {
    if (filter === 'uploads') return null;
    const id = soundCloudTrackIdOf(track.videoId);
    const act = id ? trackActivity[id] : undefined;
    const others = getReposters(act, myUserName);
    if (others.length === 0) return null;
    return (
      <span className="inline-flex items-center gap-1 text-[#ff5500]/90">
        <Repeat2 size={11} strokeWidth={2.2} className="shrink-0" />
        <span className="truncate">{formatReposters(others)}</span>
      </span>
    );
  };

  return (
    <>
      <PageHeader
        title={title}
        back={back}
        fallback={fallback}
        right={
          <div className="flex items-center gap-2">
            {tracks.length > 0 && (
              <>
                <button className={detailButton.circle} aria-label="Shuffle" onClick={() => shuffleList(tracks, context)}>
                  <Shuffle size={17} strokeWidth={2} />
                </button>
                <button className={detailButton.pill} onClick={() => playList(tracks, 0, context)}>
                  <PlayIcon size={17} />
                  <span>Play</span>
                </button>
              </>
            )}
            {headerRight}
          </div>
        }
      />
      {counts.all > 0 && (
        <nav className="mx-(--body-gutter) mt-3 flex flex-wrap items-center gap-2" aria-label="Stream filter">
          {filters.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.id)}
                className={
                  active
                    ? 'inline-flex items-center gap-1.5 rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill transition-opacity'
                    : 'inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary hover:bg-quaternary hover:text-primary transition-colors'
                }
              >
                <span>{item.label}</span>
                <span className={active ? 'opacity-80' : 'text-tertiary'}>{item.count}</span>
              </button>
            );
          })}
        </nav>
      )}
      {!tracks.length && !grid.length && (
        <EmptyState
          title={
            counts.all === 0
              ? 'Your Stream is empty'
              : filter === 'uploads'
                ? 'No uploads in loaded items'
                : 'No reposts in loaded items'
          }
          detail={
            counts.all === 0
              ? 'Follow SoundCloud artists to see their latest uploads and reposts here.'
              : 'Load more items or switch the filter to view other Stream activity.'
          }
        />
      )}
      {grid.length > 0 && (
        <section className="mt-6" aria-label="Playlists & Sets">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">Playlists &amp; Sets</h2>
          <ul className="mx-(--body-gutter) grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-5 gap-y-6 min-[1260px]:grid-cols-5 min-[1580px]:grid-cols-6">
            {grid.map((item) => (
              <li key={item.id}>
                <SquareLockup item={item} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {tracks.length > 0 && (
        <section className={grid.length > 0 ? 'mt-8' : 'mt-5'} aria-label="Tracks">
          {grid.length > 0 && <h2 className="mx-(--body-gutter) mb-2 type-title-2-emphasized">Tracks</h2>}
          <TrackList tracks={tracks} variant="playlist" source={source} rowNote={rowNote} />
        </section>
      )}
      {counts.all > 0 && (
        <LoadMoreFooter
          hasNextPage={stream.hasNextPage}
          isFetchingNextPage={stream.isFetchingNextPage || scanningMore}
          isError={stream.isFetchNextPageError}
          autoLoad={false}
          onLoadMore={() => void handleLoadMore()}
          label={filter === 'all' ? 'Load more' : `Load more ${filter}`}
        />
      )}
    </>
  );
}
