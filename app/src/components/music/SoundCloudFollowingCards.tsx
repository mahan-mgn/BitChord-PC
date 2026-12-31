import type { SoundCloudPlaylist, SoundCloudStreamActivity, SoundCloudTrack } from '@bitchord/shared/bridge';
import { BadgeCheck, Disc3, Pause, Repeat2, Shuffle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { detailButton } from '@/components/music/DetailHeader';
import { playList, shuffleList } from '@/components/music/play';
import { EmptyState, LoadMoreFooter } from '@/components/music/States';
import {
  collectSoundCloudStream,
  formatSoundCloudReposters,
  getSoundCloudReposters,
  isOtherSoundCloudRepost,
  soundCloudTrackKey,
  soundCloudTrackToTrack,
  streamTrackReleaseTimeMs,
} from '@/data/soundcloud/api';
import { useInfiniteSoundCloudStreamFeed, useSoundCloudLibraryState } from '@/data/soundcloud/queries';
import { useSoundCloudAuth } from '@/extension/useSoundCloudAuth';
import { sizedArtwork } from '@/lib/artwork';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';

type FollowingFilter = 'all' | 'uploads' | 'reposts';

function parseFollowingFilter(value: string | null): FollowingFilter {
  if (value === 'uploads' || value === 'reposts') return value;
  return 'all';
}

function formatAge(ms: number): string | null {
  if (!ms) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(months / 12)}y`;
}

function artistInitial(name: string): string {
  const ch = name.trim().charAt(0);
  return ch ? ch.toUpperCase() : '?';
}

function TrackHeroCard({
  track,
  activity,
  myUserName,
  isCurrent,
  isPlaying,
  eager,
  onPlay,
}: {
  track: SoundCloudTrack;
  activity: SoundCloudStreamActivity | undefined;
  myUserName: string | null;
  isCurrent: boolean;
  isPlaying: boolean;
  eager: boolean;
  onPlay: () => void;
}) {
  const kind = activity?.kind ?? 'upload';
  const reposters = getSoundCloudReposters(activity, myUserName);
  const badge = kind === 'upload' ? 'NEW TRACK' : 'REPOSTED';
  const age = formatAge(streamTrackReleaseTimeMs(track, activity));
  const artistHref = track.artistId ? `/soundcloud/artist/${encodeURIComponent(track.artistId)}` : null;

  // Upload cards use the signature orange→magenta glow border; pure reposts use a warm amber border.
  const frameClass =
    kind === 'upload'
      ? 'bg-[linear-gradient(155deg,#ff5a1f_0%,#ff2f6e_52%,#c428a8_100%)] shadow-[0_6px_18px_-6px_rgba(255,70,40,0.45),0_4px_16px_-6px_rgba(220,40,130,0.35)] hover:shadow-[0_10px_26px_-6px_rgba(255,70,40,0.6),0_6px_22px_-6px_rgba(220,40,130,0.48)]'
      : 'bg-[linear-gradient(155deg,#ff7b00_0%,#ff4d00_60%,#b83c14_100%)] shadow-[0_6px_16px_-7px_rgba(255,95,20,0.38)] hover:shadow-[0_10px_22px_-6px_rgba(255,95,20,0.52)]';

  return (
    <article
      className={`group/card relative rounded-[16px] p-[2px] transition-[transform,box-shadow] duration-250 ease-out hover:-translate-y-0.5 ${frameClass}`}
    >
      <div
        role="button"
        tabIndex={0}
        aria-pressed={isCurrent && isPlaying}
        aria-label={`${isCurrent && isPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
        onClick={onPlay}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlay();
          }
        }}
        className="relative aspect-[4/4.3] w-full cursor-pointer overflow-hidden rounded-[14px] bg-[#161618] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        {track.artworkUrl ? (
          <img
            src={sizedArtwork(track.artworkUrl, 360)}
            alt=""
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            className="size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.04]"
          />
        ) : (
          <div className="grid size-full place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
            <Disc3 size={44} strokeWidth={1.5} />
          </div>
        )}

        {/* Top & bottom scrims keep white typography readable on bright artwork in both themes. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-2/5 bg-gradient-to-b from-black/72 via-black/28 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/90 via-black/48 to-transparent"
          aria-hidden="true"
        />

        {/* Top row: badge + relative release age */}
        <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.07em] text-white uppercase drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)]">
            {badge}
          </span>
          {age && (
            <span className="rounded-pill bg-black/45 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm tabular-nums">
              {age}
            </span>
          )}
        </div>

        {/* Center play/pause indicator on hover (or always visible while this track is active) */}
        <div
          className={`pointer-events-none absolute inset-0 grid place-items-center transition-opacity duration-200 ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100'
          }`}
          aria-hidden="true"
        >
          <span className="grid size-12 place-items-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-md">
            {isCurrent && isPlaying ? <Pause size={20} fill="currentColor" /> : <PlayIcon size={20} />}
          </span>
        </div>

        {/* Bottom metadata: title, artist avatar + name + verified badge, optional repost attribution */}
        <div className="absolute inset-x-3 bottom-3 flex flex-col gap-1.5">
          <PrefetchLink
            to={`/soundcloud/track/${encodeURIComponent(track.id)}`}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full self-start truncate text-[14px] leading-tight font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] hover:underline"
          >
            {track.title}
          </PrefetchLink>

          <div className="flex min-w-0 items-center gap-2">
            {artistHref ? (
              <PrefetchLink
                to={artistHref}
                onClick={(e) => e.stopPropagation()}
                className="group/artist flex min-w-0 items-center gap-2"
              >
                {track.artistAvatarUrl ? (
                  <img
                    src={sizedArtwork(track.artistAvatarUrl, 48)}
                    alt=""
                    loading={eager ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="size-6 shrink-0 rounded-full object-cover ring-1 ring-white/30"
                  />
                ) : (
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/20 text-[11px] font-bold text-white ring-1 ring-white/25">
                    {artistInitial(track.artist)}
                  </span>
                )}
                <span className="truncate text-[13px] font-semibold text-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] group-hover/artist:underline">
                  {track.artist}
                </span>
                {track.artistVerified && (
                  <BadgeCheck
                    size={15}
                    className="shrink-0 fill-[#4a9eff] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]"
                    aria-label="Verified"
                  />
                )}
              </PrefetchLink>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                {track.artistAvatarUrl ? (
                  <img
                    src={sizedArtwork(track.artistAvatarUrl, 48)}
                    alt=""
                    loading={eager ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="size-6 shrink-0 rounded-full object-cover ring-1 ring-white/30"
                  />
                ) : (
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/20 text-[11px] font-bold text-white ring-1 ring-white/25">
                    {artistInitial(track.artist)}
                  </span>
                )}
                <span className="truncate text-[13px] font-semibold text-white/95">{track.artist}</span>
                {track.artistVerified && (
                  <BadgeCheck size={15} className="shrink-0 fill-[#4a9eff] text-white" aria-label="Verified" />
                )}
              </div>
            )}
          </div>

          {reposters.length > 0 && (
            <p
              title={formatSoundCloudReposters(reposters)}
              className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-[#ff8a4d] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              <Repeat2 size={11} strokeWidth={2.3} className="shrink-0" />
              <span className="truncate">{formatSoundCloudReposters(reposters)}</span>
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

function PlaylistHeroCard({
  playlist,
  activity,
  myUserName,
}: {
  playlist: SoundCloudPlaylist;
  activity: SoundCloudStreamActivity | undefined;
  myUserName: string | null;
}) {
  const reposters = getSoundCloudReposters(activity, myUserName);
  const badge = playlist.isAlbum ? 'NEW ALBUM' : 'NEW SET';
  const countLabel = playlist.trackCount > 0 ? `${playlist.trackCount} tracks` : null;

  return (
    <PrefetchLink
      to={`/soundcloud/playlist/${encodeURIComponent(playlist.id)}`}
      className="group/card relative block rounded-[16px] p-[2px] bg-[linear-gradient(155deg,#ff7a18_0%,#d63384_55%,#6f42c1_100%)] shadow-[0_6px_18px_-6px_rgba(255,90,40,0.38)] transition-[transform,box-shadow] duration-250 ease-out hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-6px_rgba(255,90,40,0.52)]"
    >
      <div className="relative aspect-[4/4.3] w-full overflow-hidden rounded-[14px] bg-[#161618]">
        {playlist.artworkUrl ? (
          <img
            src={sizedArtwork(playlist.artworkUrl, 360)}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.04]"
          />
        ) : (
          <div className="grid size-full place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
            <Disc3 size={44} strokeWidth={1.5} />
          </div>
        )}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-2/5 bg-gradient-to-b from-black/72 via-black/28 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/90 via-black/48 to-transparent"
          aria-hidden="true"
        />
        <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.07em] text-white uppercase drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)]">
            {badge}
          </span>
          {countLabel && (
            <span className="rounded-pill bg-black/45 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
              {countLabel}
            </span>
          )}
        </div>
        <div className="absolute inset-x-3 bottom-3 flex flex-col gap-1">
          <p className="truncate text-[14px] leading-tight font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
            {playlist.title}
          </p>
          {playlist.owner && (
            <p className="truncate text-[13px] font-semibold text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
              {playlist.owner}
            </p>
          )}
          {reposters.length > 0 && (
            <p className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-[#ff8a4d]">
              <Repeat2 size={11} strokeWidth={2.3} className="shrink-0" />
              <span className="truncate">{formatSoundCloudReposters(reposters)}</span>
            </p>
          )}
        </div>
      </div>
    </PrefetchLink>
  );
}

interface SoundCloudFollowingCardsProps {
  stream: ReturnType<typeof useInfiniteSoundCloudStreamFeed>;
}

/**
 * Distinct card-grid feed for Home's `Following` chip, styled with glowing
 * gradient frames, `NEW TRACK` / `REPOSTED` badges, artist avatars, verified
 * checkmarks, and repost attribution while staying strictly sorted by release
 * time and synced with the Stream page.
 */
export function SoundCloudFollowingCards({ stream }: SoundCloudFollowingCardsProps) {
  const auth = useSoundCloudAuth();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const libraryState = useSoundCloudLibraryState();
  const nowPlayingId = usePlayer((s) => s.nowPlaying?.videoId ?? null);
  const playing = usePlayer((s) => s.status === 'playing');
  const [searchParams, setSearchParams] = useSearchParams();
  const [scanningMore, setScanningMore] = useState(false);

  const filter = parseFollowingFilter(searchParams.get('filter'));
  const setFilter = (next: FollowingFilter) => {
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

  const myUserName = auth.state === 'ready' ? auth.auth.user?.name ?? null : null;
  const followingSet = useMemo(
    () => new Set(libraryState.data?.followingIds ?? []),
    [libraryState.data?.followingIds],
  );

  const collected = useMemo(
    () => collectSoundCloudStream(stream.data?.pages ?? [], hidePreviews),
    [stream.data, hidePreviews],
  );

  const isFromFollowedArtist = (creatorId: string | null | undefined) =>
    Boolean(creatorId && followingSet.has(creatorId));

  const matchesFilter = (kind: 'upload' | 'repost', act: SoundCloudStreamActivity | undefined, creatorId: string | null | undefined) => {
    if (filter === 'uploads') return kind === 'upload' || isFromFollowedArtist(creatorId);
    if (filter === 'reposts') return isOtherSoundCloudRepost(act, myUserName);
    return true;
  };

  const counts = useMemo(() => {
    let uploads = 0;
    let reposts = 0;
    for (const t of collected.tracks) {
      const act = collected.trackActivity[t.id];
      const kind = act?.kind ?? 'upload';
      if (kind === 'upload' || isFromFollowedArtist(t.artistId)) uploads++;
      if (isOtherSoundCloudRepost(act, myUserName)) reposts++;
    }
    for (const pl of collected.playlists) {
      const act = collected.playlistActivity[pl.id];
      const kind = act?.kind ?? 'upload';
      if (kind === 'upload' || isFromFollowedArtist(pl.ownerId)) uploads++;
      if (isOtherSoundCloudRepost(act, myUserName)) reposts++;
    }
    return { all: collected.tracks.length + collected.playlists.length, uploads, reposts };
  }, [collected, followingSet, myUserName]);

  const filteredTracks = useMemo(
    () =>
      collected.tracks.filter((t) => {
        const act = collected.trackActivity[t.id];
        return matchesFilter(act?.kind ?? 'upload', act, t.artistId);
      }),
    [collected, filter, followingSet, myUserName],
  );

  const filteredPlaylists = useMemo(
    () =>
      collected.playlists.filter((pl) => {
        const act = collected.playlistActivity[pl.id];
        return matchesFilter(act?.kind ?? 'upload', act, pl.ownerId);
      }),
    [collected, filter, followingSet, myUserName],
  );

  const queueTracks = useMemo(
    () => filteredTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1)),
    [filteredTracks],
  );

  const context = { source: { title: 'Latest from artists you follow', type: 'home' as const, id: 'sc:stream' } };

  const countMatchingPages = (pages: NonNullable<typeof stream.data>['pages'], active: FollowingFilter): number => {
    const c = collectSoundCloudStream(pages, hidePreviews);
    if (active === 'all') return c.tracks.length + c.playlists.length;
    if (active === 'uploads') {
      return (
        c.tracks.filter((t) => (c.trackActivity[t.id]?.kind ?? 'upload') === 'upload' || isFromFollowedArtist(t.artistId)).length +
        c.playlists.filter((pl) => (c.playlistActivity[pl.id]?.kind ?? 'upload') === 'upload' || isFromFollowedArtist(pl.ownerId)).length
      );
    }
    return (
      c.tracks.filter((t) => isOtherSoundCloudRepost(c.trackActivity[t.id], myUserName)).length +
      c.playlists.filter((pl) => isOtherSoundCloudRepost(c.playlistActivity[pl.id], myUserName)).length
    );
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
        const nextCount = countMatchingPages(res.data.pages, filter);
        canContinue = Boolean(res.hasNextPage);
        if (nextCount > beforeCount) return;
      }
      if (!canContinue) {
        toast(`No more ${filter === 'uploads' ? 'new tracks' : 'reposts'} found in your Stream.`);
      } else {
        toast(`No new ${filter === 'uploads' ? 'tracks' : 'reposts'} found in the next ${pagesScanned} pages. Click Load more to keep scanning.`);
      }
    } finally {
      setScanningMore(false);
    }
  };

  const filters: { id: FollowingFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'uploads', label: 'New Tracks', count: counts.uploads },
    { id: 'reposts', label: 'Reposts', count: counts.reposts },
  ];

  return (
    <div className="mx-(--body-gutter) mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-title-1-emphasized tracking-[-0.02em]">Latest from artists you follow</h2>
        <div className="flex items-center gap-2">
          {queueTracks.length > 0 && (
            <>
              <button
                type="button"
                className={detailButton.circle}
                aria-label="Shuffle"
                onClick={() => shuffleList(queueTracks, context)}
              >
                <Shuffle size={16} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={detailButton.pill}
                onClick={() => playList(queueTracks, 0, context)}
              >
                <PlayIcon size={16} />
                <span>Play</span>
              </button>
            </>
          )}
          <PrefetchLink
            to="/library/made-for-you"
            className="inline-flex h-9 items-center rounded-pill bg-quinary px-4 type-callout-emphasized text-primary transition-colors hover:bg-quaternary"
          >
            See All
          </PrefetchLink>
        </div>
      </div>

      {counts.all > 0 && (
        <nav className="mt-3.5 mb-5 flex flex-wrap items-center gap-2" aria-label="Following filter">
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
                    : 'inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary transition-colors hover:bg-quaternary hover:text-primary'
                }
              >
                <span>{item.label}</span>
                <span className={active ? 'opacity-80' : 'text-tertiary'}>{item.count}</span>
              </button>
            );
          })}
        </nav>
      )}

      {!filteredTracks.length && !filteredPlaylists.length && (
        <EmptyState
          title={
            counts.all === 0
              ? 'Your Stream is quiet'
              : filter === 'uploads'
                ? 'No new tracks in loaded items'
                : 'No reposts in loaded items'
          }
          detail={
            counts.all === 0
              ? 'Follow artists on SoundCloud to see their new tracks and playlists here.'
              : 'Load more items or switch the filter to view other Stream activity.'
          }
        />
      )}

      {filteredTracks.length > 0 && (
        <section aria-label="Latest from artists you follow">
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-3 min-[1180px]:grid-cols-4 min-[1520px]:grid-cols-5">
            {filteredTracks.map((track, idx) => {
              const key = soundCloudTrackKey(track.id);
              const isCurrent = nowPlayingId === key;
              return (
                <li key={track.id}>
                  <TrackHeroCard
                    track={track}
                    activity={collected.trackActivity[track.id]}
                    myUserName={myUserName}
                    isCurrent={isCurrent}
                    isPlaying={playing}
                    eager={idx < 8}
                    onPlay={() => {
                      if (isCurrent) {
                        usePlayer.getState().togglePlay();
                      } else {
                        playList(queueTracks, idx, context);
                      }
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {filteredPlaylists.length > 0 && (
        <section className={filteredTracks.length > 0 ? 'mt-8' : 'mt-2'} aria-label="Playlists & Sets">
          <h3 className="mb-3.5 type-title-2-emphasized">Playlists &amp; Sets</h3>
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-3 min-[1180px]:grid-cols-4 min-[1520px]:grid-cols-5">
            {filteredPlaylists.map((pl) => (
              <li key={pl.id}>
                <PlaylistHeroCard
                  playlist={pl}
                  activity={collected.playlistActivity[pl.id]}
                  myUserName={myUserName}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {counts.all > 0 && (
        <LoadMoreFooter
          hasNextPage={stream.hasNextPage}
          isFetchingNextPage={stream.isFetchingNextPage || scanningMore}
          isError={stream.isFetchNextPageError}
          autoLoad={false}
          onLoadMore={() => void handleLoadMore()}
          label={filter === 'all' ? 'Load more from Stream' : filter === 'uploads' ? 'Load more new tracks' : 'Load more reposts'}
        />
      )}
    </div>
  );
}
