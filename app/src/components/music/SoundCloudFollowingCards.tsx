import type { SoundCloudPlaylist, SoundCloudStreamActivity, SoundCloudTrack } from '@bitchord/shared/bridge';
import { BadgeCheck, Disc3, Heart, Pause, RefreshCw, Repeat2, Shuffle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { detailButton } from '@/components/music/DetailHeader';
import { ExplicitBadge, PreviewBadge } from '@/components/music/ExplicitBadge';
import { formatDuration } from '@/components/music/links';
import { isQueueSourceCurrent, isTrackRowCurrent } from '@/components/music/nowPlayingMatch';
import { playList, shuffleList } from '@/components/music/play';
import {
  formatStreamAbsoluteDate,
  formatStreamAge,
  parseStreamFilter,
  ReposterAttribution,
  SafeSoundCloudImage,
  StreamFilterNav,
  StreamInlineAlert,
  streamPlaylistBadge,
  streamTrackBadge,
  type SoundCloudStreamFilter,
} from '@/components/music/soundCloudStreamShared';
import { EmptyState, LoadMoreFooter } from '@/components/music/States';
import { TrackMenu } from '@/components/music/TrackMenu';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  formatSoundCloudTrackCount,
  getSoundCloudReposterActors,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudTrackKey,
  soundCloudTrackToTrack,
  streamPlaylistActivityTimeMs,
  streamTrackActivityTimeMs,
} from '@/data/soundcloud/api';
import {
  useInfiniteSoundCloudStreamFeed,
  useSetSoundCloudTrackLike,
  useSetSoundCloudTrackRepost,
  useSoundCloudLibraryState,
} from '@/data/soundcloud/queries';
import { useSoundCloudAuth } from '@/extension/useSoundCloudAuth';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';

const MAX_SCAN_PAGES = 6;
const INITIAL_RENDER_CAP = 60;

function artistInitial(name: string): string {
  const ch = name.trim().charAt(0);
  return ch ? ch.toUpperCase() : '?';
}

function TrackHeroCard({
  track,
  activity,
  myUserId,
  myUserName,
  isCurrent,
  isPlaying,
  isBuffering,
  isErrored,
  scLiked,
  scReposted,
  onToggleLike,
  onToggleRepost,
  eager,
  onPlay,
}: {
  track: SoundCloudTrack;
  activity: SoundCloudStreamActivity | undefined;
  myUserId: string | null;
  myUserName: string | null;
  isCurrent: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  isErrored: boolean;
  scLiked: boolean;
  scReposted: boolean;
  onToggleLike: () => void;
  onToggleRepost: () => void;
  eager: boolean;
  onPlay: () => void;
}) {
  const kind = activity?.kind ?? 'upload';
  const repostActors = getSoundCloudReposterActors(activity, myUserName, myUserId);
  const activityMs = streamTrackActivityTimeMs(track, activity);
  const badge = streamTrackBadge(kind, activityMs);
  const age = formatStreamAge(activityMs);
  const absDate = formatStreamAbsoluteDate(activityMs);
  const durationLabel = formatDuration(track.durationSec);
  const artistHref = track.artistId ? `/soundcloud/artist/${encodeURIComponent(track.artistId)}` : null;
  const activeVisual = isPlaying || isBuffering;
  const menuTrack = useMemo(() => soundCloudTrackToTrack(track), [track]);
  const isExplicit = track.publisherMetadata?.explicit === true;

  // Consistent color semantics: NEW TRACK = pink→magenta, UPLOAD = subtle slate/orange, REPOSTED = warm amber.
  const frameClass =
    badge === 'NEW TRACK'
      ? 'bg-[linear-gradient(155deg,#ff5a1f_0%,#ff2f6e_52%,#c428a8_100%)] shadow-[0_6px_18px_-6px_rgba(255,70,40,0.42),0_4px_16px_-6px_rgba(220,40,130,0.32)] hover:shadow-[0_10px_24px_-6px_rgba(255,70,40,0.58)]'
      : badge === 'REPOSTED'
        ? 'bg-[linear-gradient(155deg,#ff9a00_0%,#ff5500_62%,#b83c14_100%)] shadow-[0_6px_16px_-7px_rgba(255,95,20,0.38)] hover:shadow-[0_10px_22px_-6px_rgba(255,95,20,0.52)]'
        : 'bg-[linear-gradient(155deg,rgba(255,255,255,0.22)_0%,rgba(255,255,255,0.08)_100%)] shadow-[0_4px_14px_-6px_rgba(0,0,0,0.45)] hover:shadow-[0_8px_20px_-6px_rgba(0,0,0,0.6)]';

  const avatarFallback = (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/20 text-[11px] font-bold text-white ring-1 ring-white/25">
      {artistInitial(track.artist)}
    </span>
  );

  const artistInner = (
    <>
      <div className="relative size-6 shrink-0 overflow-hidden rounded-full ring-1 ring-white/30">
        <SafeSoundCloudImage
          src={track.artistAvatarUrl}
          displayWidth={48}
          eager={eager}
          className="absolute inset-0 size-full object-cover"
          fallback={avatarFallback}
        />
      </div>
      <span
        dir="auto"
        title={track.artist}
        className="min-w-0 truncate text-[12px] font-semibold text-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] group-hover/artist:underline"
      >
        {track.artist}
      </span>
      {track.artistVerified && (
        <BadgeCheck
          size={14}
          role="img"
          aria-label="Verified artist"
          className="shrink-0 fill-[#4a9eff] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]"
        />
      )}
    </>
  );

  return (
    <article
      className={`group/card relative rounded-[16px] p-[2px] transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${frameClass}`}
    >
      {/* Square cover frame with sibling interactive elements (no nested role="button" around links). */}
      <div className="relative aspect-square w-full overflow-hidden rounded-[14px] bg-[#161618] select-none">
        <SafeSoundCloudImage
          src={track.artworkUrl}
          displayWidth={360}
          eager={eager}
          className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
          fallback={
            <div className="absolute inset-0 grid place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
              <Disc3 size={40} strokeWidth={1.5} aria-hidden="true" />
            </div>
          }
        />

        {/* Balanced top/bottom scrims keep text legible without darkening the center artwork. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-black/72 via-black/26 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[52%] bg-gradient-to-t from-black/92 via-black/52 to-transparent"
          aria-hidden="true"
        />

        {/* Artwork hit target & keyboard play/pause button (sibling of title/artist links). */}
        <button
          type="button"
          aria-pressed={isCurrent && activeVisual}
          aria-label={
            isCurrent && activeVisual
              ? `Pause ${track.title} by ${track.artist}`
              : isCurrent && isErrored
                ? `Retry playing ${track.title} by ${track.artist}`
                : `Play ${track.title} by ${track.artist}`
          }
          onClick={onPlay}
          className="group/play absolute inset-0 z-1 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        >
          <span
            className={`absolute top-1/2 left-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/58 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-md transition-opacity duration-150 ${
              isCurrent
                ? 'opacity-100'
                : 'opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100 group-focus-visible/play:opacity-100'
            }`}
            aria-hidden="true"
          >
            {isCurrent && activeVisual ? <Pause size={18} fill="currentColor" /> : <PlayIcon size={18} />}
          </span>
        </button>

        {/* Top row: single-line badge + age pill (full width at rest, never crushed by inactive actions) */}
        <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-2 flex items-center justify-between gap-1.5">
          <span className="truncate rounded-pill bg-black/52 px-2 py-0.5 text-[10px] font-bold tracking-[0.06em] text-white uppercase backdrop-blur-sm">
            {badge}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {scLiked && (
              <span
                className="grid size-5 place-items-center rounded-full bg-black/52 text-[#ff6b2b] backdrop-blur-sm group-hover/card:hidden group-focus-within/card:hidden"
                aria-hidden="true"
              >
                <Heart size={11} strokeWidth={2.3} className="fill-current" />
              </span>
            )}
            {age && (
              <span
                title={absDate}
                className="shrink-0 rounded-pill bg-black/52 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm tabular-nums group-hover/card:opacity-0 group-focus-within/card:opacity-0 transition-opacity"
              >
                {age}
              </span>
            )}
          </div>
        </div>

        {/* Action pill overlaid at top-right on hover/focus (always clickable for keyboard users) */}
        <div className="pointer-events-auto absolute top-2 right-2 z-3 flex items-center gap-0.5 rounded-pill bg-black/68 p-0.5 backdrop-blur-md transition-opacity duration-150 opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 has-[[data-open]]:opacity-100">
          <button
            type="button"
            aria-label={scLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
            aria-pressed={scLiked}
            title={scLiked ? 'Liked on SoundCloud' : 'Like on SoundCloud'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleLike();
            }}
            className={`grid size-6 place-items-center rounded-full transition-colors hover:bg-white/15 ${
              scLiked ? 'text-[#ff6b2b]' : 'text-white/90 hover:text-white'
            }`}
          >
            <Heart size={12} strokeWidth={2.2} className={scLiked ? 'fill-current' : undefined} />
          </button>
          <button
            type="button"
            aria-label={scReposted ? `Unrepost ${track.title}` : `Repost ${track.title}`}
            aria-pressed={scReposted}
            title={scReposted ? 'Reposted on SoundCloud' : 'Repost on SoundCloud'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleRepost();
            }}
            className={`grid size-6 place-items-center rounded-full transition-colors hover:bg-white/15 ${
              scReposted ? 'text-[#ff6b2b]' : 'text-white/90 hover:text-white'
            }`}
          >
            <Repeat2 size={13} strokeWidth={2.2} />
          </button>
          <TrackMenu
            track={menuTrack}
            source={SOUNDCLOUD_STREAM_SOURCE}
            className="grid size-6 place-items-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white"
          />
        </div>

        {/* Bottom metadata: title (+ badges + duration), artist avatar + name, repost attribution */}
        <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-2 flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="pointer-events-auto flex min-w-0 items-center">
              <PrefetchLink
                to={`/soundcloud/track/${encodeURIComponent(track.id)}`}
                dir="auto"
                title={track.title}
                onClick={(e) => e.stopPropagation()}
                className="truncate text-[13.5px] leading-tight font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] hover:underline"
              >
                {track.title}
              </PrefetchLink>
              {isExplicit && <ExplicitBadge size={11} />}
              {track.snipped && <PreviewBadge />}
            </div>
            {durationLabel && (
              <span className="shrink-0 rounded-pill bg-black/48 px-1.5 py-0.5 text-[10px] font-medium text-white/90 tabular-nums backdrop-blur-sm">
                {durationLabel}
              </span>
            )}
          </div>

          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            {artistHref ? (
              <PrefetchLink
                to={artistHref}
                onClick={(e) => e.stopPropagation()}
                className="group/artist flex min-w-0 items-center gap-1.5"
              >
                {artistInner}
              </PrefetchLink>
            ) : (
              <div className="flex min-w-0 items-center gap-1.5">{artistInner}</div>
            )}
          </div>

          {repostActors.length > 0 && (
            <div className="pointer-events-auto">
              <ReposterAttribution
                actors={repostActors}
                prefix={kind === 'upload' ? 'Also reposted' : 'Reposted'}
                className="text-[11px] font-medium text-[#ff9457] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
              />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function PlaylistHeroCard({
  playlist,
  activity,
  myUserId,
  myUserName,
  isCurrent,
  eager,
}: {
  playlist: SoundCloudPlaylist;
  activity: SoundCloudStreamActivity | undefined;
  myUserId: string | null;
  myUserName: string | null;
  isCurrent: boolean;
  eager: boolean;
}) {
  const kind = activity?.kind ?? 'upload';
  const repostActors = getSoundCloudReposterActors(activity, myUserName, myUserId);
  const activityMs = streamPlaylistActivityTimeMs(playlist, activity);
  const badge = streamPlaylistBadge(playlist.isAlbum, kind, activityMs);
  const age = formatStreamAge(activityMs);
  const absDate = formatStreamAbsoluteDate(activityMs);
  const countLabel = playlist.trackCount > 0 ? formatSoundCloudTrackCount(playlist.trackCount) : null;

  const frameClass =
    kind === 'repost'
      ? 'bg-[linear-gradient(155deg,#ff9a00_0%,#ff5500_62%,#b83c14_100%)] shadow-[0_6px_16px_-7px_rgba(255,95,20,0.38)] hover:shadow-[0_10px_22px_-6px_rgba(255,95,20,0.52)]'
      : 'bg-[linear-gradient(155deg,#ff7a18_0%,#d63384_55%,#6f42c1_100%)] shadow-[0_6px_18px_-6px_rgba(255,90,40,0.38)] hover:shadow-[0_10px_24px_-6px_rgba(255,90,40,0.52)]';

  return (
    <article
      className={`group/card relative rounded-[16px] p-[2px] transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${frameClass}`}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[14px] bg-[#161618]">
        <SafeSoundCloudImage
          src={playlist.artworkUrl}
          displayWidth={360}
          eager={eager}
          className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
          fallback={
            <div className="absolute inset-0 grid place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
              <Disc3 size={40} strokeWidth={1.5} aria-hidden="true" />
            </div>
          }
        />
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-black/72 via-black/26 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/92 via-black/50 to-transparent"
          aria-hidden="true"
        />
        <PrefetchLink
          to={`/soundcloud/playlist/${encodeURIComponent(playlist.id)}`}
          aria-label={`Open ${playlist.isAlbum ? 'album' : 'set'} ${playlist.title}${isCurrent ? ' (playing)' : ''}`}
          className="absolute inset-0 z-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        />
        <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-2 flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate rounded-pill bg-black/48 px-2 py-0.5 text-[10px] font-bold tracking-[0.06em] text-white uppercase backdrop-blur-sm">
              {badge}
            </span>
            {age && (
              <span
                title={absDate}
                className="shrink-0 rounded-pill bg-black/48 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 tabular-nums backdrop-blur-sm"
              >
                {age}
              </span>
            )}
          </div>
          {countLabel && (
            <span className="shrink-0 rounded-pill bg-black/48 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
              {countLabel}
            </span>
          )}
        </div>
        <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-2 flex flex-col gap-1">
          <p
            dir="auto"
            title={playlist.title}
            className="truncate text-[13.5px] leading-tight font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]"
          >
            {playlist.title}
          </p>
          {playlist.owner && (
            <p
              dir="auto"
              title={playlist.owner}
              className="truncate text-[12px] font-semibold text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              {playlist.owner}
            </p>
          )}
          {repostActors.length > 0 && (
            <div className="pointer-events-auto">
              <ReposterAttribution
                actors={repostActors}
                prefix={kind === 'upload' ? 'Also reposted' : 'Reposted'}
                className="text-[11px] font-medium text-[#ff9457]"
              />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

interface SoundCloudFollowingCardsProps {
  stream: ReturnType<typeof useInfiniteSoundCloudStreamFeed>;
}

/**
 * Card-grid feed for Home's `Following` chip: stable activity-time order,
 * disjoint `All / Uploads / Reposts` filters matching Library Stream, resilient
 * artwork/avatar loading, activity-aware badges, linked reposters, and quick actions.
 */
export function SoundCloudFollowingCards({ stream }: SoundCloudFollowingCardsProps) {
  const auth = useSoundCloudAuth();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const libraryState = useSoundCloudLibraryState();
  const setLike = useSetSoundCloudTrackLike();
  const setRepost = useSetSoundCloudTrackRepost();
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const activeSource = usePlayer((s) => (s.nowPlaying ? (s.queue[s.index]?.source ?? null) : null));
  const playerStatus = usePlayer((s) => s.status);
  const shuffleOn = usePlayer((s) => s.shuffle);
  const [searchParams, setSearchParams] = useSearchParams();
  const [scanProgress, setScanProgress] = useState<{ done: number; max: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [renderLimit, setRenderLimit] = useState(INITIAL_RENDER_CAP);

  const filter = parseStreamFilter(searchParams.get('filter'));
  const setFilter = (next: SoundCloudStreamFilter) => {
    setScanError(null);
    setRenderLimit(INITIAL_RENDER_CAP);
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
  const likedSet = useMemo(() => new Set(libraryState.data?.likedTrackIds ?? []), [libraryState.data?.likedTrackIds]);
  const repostedSet = useMemo(() => new Set(libraryState.data?.repostedTrackIds ?? []), [libraryState.data?.repostedTrackIds]);

  const collected = useMemo(
    () => collectSoundCloudStream(stream.data?.pages ?? [], hidePreviews),
    [stream.data, hidePreviews],
  );

  const classify = (act: SoundCloudStreamActivity | undefined) =>
    classifySoundCloudStreamItem(act, myUserName, myUserId);

  const counts = useMemo(() => {
    let uploads = 0;
    let reposts = 0;
    for (const t of collected.tracks) {
      const cat = classify(collected.trackActivity[t.id]);
      if (cat === 'upload') uploads++;
      else if (cat === 'repost') reposts++;
    }
    for (const pl of collected.playlists) {
      const cat = classify(collected.playlistActivity[pl.id]);
      if (cat === 'upload') uploads++;
      else if (cat === 'repost') reposts++;
    }
    return { all: collected.tracks.length + collected.playlists.length, uploads, reposts };
  }, [collected, myUserId, myUserName]);

  const filteredTracks = useMemo(() => {
    if (filter === 'all') return collected.tracks;
    return collected.tracks.filter((t) => classify(collected.trackActivity[t.id]) === (filter === 'uploads' ? 'upload' : 'repost'));
  }, [collected, filter, myUserId, myUserName]);

  const filteredPlaylists = useMemo(() => {
    if (filter === 'all') return collected.playlists;
    return collected.playlists.filter((pl) => classify(collected.playlistActivity[pl.id]) === (filter === 'uploads' ? 'upload' : 'repost'));
  }, [collected, filter, myUserId, myUserName]);

  const queueTracks = useMemo(
    () => filteredTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1)),
    [filteredTracks],
  );

  const context = { source: SOUNDCLOUD_STREAM_SOURCE };
  const isStreamActive =
    Boolean(nowPlaying) &&
    activeSource?.type === SOUNDCLOUD_STREAM_SOURCE.type &&
    activeSource?.id === SOUNDCLOUD_STREAM_SOURCE.id;
  const isStreamPlaying = isStreamActive && (playerStatus === 'playing' || playerStatus === 'buffering');
  const scanningMore = scanProgress !== null;

  const visibleTracks = filteredTracks.slice(0, renderLimit);
  const remainingTrackCount = Math.max(0, filteredTracks.length - visibleTracks.length);

  const seeAllHref = filter === 'all' ? '/soundcloud/stream' : `/soundcloud/stream?filter=${filter}`;

  const handleHeaderPlay = () => {
    if (!queueTracks.length) return;
    if (isStreamActive && playerStatus !== 'error') {
      usePlayer.getState().togglePlay();
    } else {
      playList(queueTracks, 0, context);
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
    const seenTrackIds = new Set(collected.tracks.map((t) => t.id));
    const seenPlaylistIds = new Set(collected.playlists.map((p) => p.id));
    let pagesScanned = 0;
    let canContinue: boolean = stream.hasNextPage;
    setScanProgress({ done: 0, max: MAX_SCAN_PAGES });
    try {
      while (pagesScanned < MAX_SCAN_PAGES && canContinue) {
        const res = await stream.fetchNextPage();
        pagesScanned++;
        setScanProgress({ done: pagesScanned, max: MAX_SCAN_PAGES });
        if (res.isFetchNextPageError || !res.data) {
          const msg = res.error instanceof Error ? res.error.message : 'Couldn’t load more from Stream.';
          setScanError(msg);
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

  const handleToggleLike = (trackId: string, liked: boolean) => {
    setLike.mutate(
      { trackId, liked },
      {
        onError: (err) => toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud likes'),
      },
    );
  };
  const handleToggleRepost = (trackId: string, reposted: boolean) => {
    setRepost.mutate(
      { trackId, reposted },
      {
        onError: (err) => toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud reposts'),
      },
    );
  };

  const liveStatus = scanningMore
    ? `Scanning Stream page ${scanProgress.done} of ${scanProgress.max}…`
    : stream.isFetchingNextPage
      ? 'Loading more items from Stream…'
      : `Showing ${filteredTracks.length} track${filteredTracks.length === 1 ? '' : 's'} and ${filteredPlaylists.length} set${filteredPlaylists.length === 1 ? '' : 's'}.`;

  return (
    <div className="mx-(--body-gutter) mt-4">
      <div className="sr-only" role="status" aria-live="polite">
        {liveStatus}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-title-1-emphasized tracking-[-0.02em]">Latest from artists you follow</h2>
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
            disabled={queueTracks.length === 0}
            onClick={() => shuffleList(queueTracks, context)}
          >
            <Shuffle size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            className={`${detailButton.pill} disabled:opacity-40`}
            disabled={queueTracks.length === 0}
            aria-pressed={isStreamPlaying}
            onClick={handleHeaderPlay}
          >
            {isStreamPlaying ? <Pause size={15} fill="currentColor" /> : <PlayIcon size={16} />}
            <span>{isStreamPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <PrefetchLink
            to={seeAllHref}
            className="inline-flex h-9 items-center rounded-pill bg-quinary px-4 type-callout-emphasized text-primary transition-colors hover:bg-quaternary"
          >
            See All
          </PrefetchLink>
        </div>
      </div>

      {(counts.all > 0 || stream.hasNextPage) && (
        <div className="mt-3.5 mb-5">
          <StreamFilterNav
            filter={filter}
            counts={counts}
            hasNextPage={stream.hasNextPage}
            disabled={scanningMore}
            ariaLabel="Following filter"
            onSelect={setFilter}
          />
        </div>
      )}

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
          message="Couldn’t load your likes and reposts status — card actions may be out of sync."
          onRetry={() => void libraryState.refetch()}
          retrying={libraryState.isFetching}
        />
      )}

      {!filteredTracks.length && !filteredPlaylists.length && (
        <EmptyState
          title={
            counts.all === 0
              ? stream.hasNextPage
                ? 'No items on this page yet'
                : 'Your Stream is quiet'
              : filter === 'uploads'
                ? 'No uploads in loaded items'
                : 'No reposts in loaded items'
          }
          detail={
            counts.all === 0
              ? stream.hasNextPage
                ? 'Load more to check earlier Stream activity.'
                : 'Follow artists on SoundCloud to see their new tracks and playlists here.'
              : 'Load more items or switch the filter to view other Stream activity.'
          }
        />
      )}

      {visibleTracks.length > 0 && (
        <section aria-label="Latest from artists you follow">
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5">
            {visibleTracks.map((track, idx) => {
              const mappedTrack = queueTracks[idx]!;
              const isCurrent = isTrackRowCurrent(nowPlaying, activeSource, mappedTrack, {
                source: SOUNDCLOUD_STREAM_SOURCE,
              });
              const isPlaying = isCurrent && playerStatus === 'playing';
              const isBuffering = isCurrent && playerStatus === 'buffering';
              const isErrored = isCurrent && playerStatus === 'error';
              return (
                <li key={track.id} className="min-w-0">
                  <TrackHeroCard
                    track={track}
                    activity={collected.trackActivity[track.id]}
                    myUserId={myUserId}
                    myUserName={myUserName}
                    isCurrent={isCurrent}
                    isPlaying={isPlaying}
                    isBuffering={isBuffering}
                    isErrored={isErrored}
                    scLiked={likedSet.has(track.id)}
                    scReposted={repostedSet.has(track.id)}
                    onToggleLike={() => handleToggleLike(track.id, !likedSet.has(track.id))}
                    onToggleRepost={() => handleToggleRepost(track.id, !repostedSet.has(track.id))}
                    eager={idx < 8}
                    onPlay={() => {
                      if (isCurrent && !isErrored) {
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
          {remainingTrackCount > 0 && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => setRenderLimit((n) => n + INITIAL_RENDER_CAP)}
                className="inline-flex h-8 items-center rounded-pill bg-quinary px-4 type-callout-emphasized text-primary hover:bg-quaternary"
              >
                Show {Math.min(INITIAL_RENDER_CAP, remainingTrackCount)} more loaded tracks ({remainingTrackCount} hidden)
              </button>
            </div>
          )}
        </section>
      )}

      {filteredPlaylists.length > 0 && (
        <section className={filteredTracks.length > 0 ? 'mt-8' : 'mt-2'} aria-label="Playlists & Sets">
          <h3 className="mb-3.5 type-title-2-emphasized">Playlists &amp; Sets</h3>
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5">
            {filteredPlaylists.map((pl, idx) => (
              <li key={pl.id} className="min-w-0">
                <PlaylistHeroCard
                  playlist={pl}
                  activity={collected.playlistActivity[pl.id]}
                  myUserId={myUserId}
                  myUserName={myUserName}
                  isCurrent={isQueueSourceCurrent(activeSource, 'playlist', `soundcloud:${pl.id}`)}
                  eager={filteredTracks.length === 0 && idx < 8}
                />
              </li>
            ))}
          </ul>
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
                ? 'Load more from Stream'
                : `Load more ${filter}`
          }
        />
      )}
      {!stream.hasNextPage && counts.all > 0 && (
        <p className="pt-4 pb-8 text-center type-caption-1 text-tertiary">You’re all caught up — end of Stream.</p>
      )}
    </div>
  );
}
