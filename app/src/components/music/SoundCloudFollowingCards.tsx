import type { SoundCloudPlaylist, SoundCloudStreamActivity, SoundCloudTrack } from '@bitchord/shared/bridge';
import { Disc3, Heart, Pause, RefreshCw, Repeat2, Shuffle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { detailButton } from '@/components/music/DetailHeader';
import { ExplicitBadge, PreviewBadge } from '@/components/music/ExplicitBadge';
import { formatDuration } from '@/components/music/links';
import { isQueueSourceCurrent, isSameQueueSource, isTrackRowCurrent } from '@/components/music/nowPlayingMatch';
import { playList, shuffleList } from '@/components/music/play';
import {
  formatStreamAge,
  formatStreamDateTooltip,
  formatStreamReleaseAgeDiff,
  parseStreamFilter,
  ReposterAttribution,
  SafeSoundCloudImage,
  scanLoadMoreStream,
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
  STREAM_NEW_WINDOW_MS,
  streamPlaylistActivityTimeMs,
  streamPlaylistReleaseTimeMs,
  streamTrackActivityTimeMs,
  streamTrackReleaseTimeMs,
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

/** SoundCloud-style scalloped blue verified badge. */
function SoundCloudVerifiedBadge({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      role="img"
      aria-label="Verified artist"
      className={`shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] ${className}`}
    >
      <path
        fill="#5393ff"
        d="M12 1.8c1.1 0 2.08.66 2.52 1.66a2.76 2.76 0 0 0 3.04 1.26 2.76 2.76 0 0 1 3.36 1.94 2.76 2.76 0 0 0 1.26 3.04 2.76 2.76 0 0 1 0 4.6 2.76 2.76 0 0 0-1.26 3.04 2.76 2.76 0 0 1-3.36 1.94 2.76 2.76 0 0 0-3.04 1.26 2.76 2.76 0 0 1-5.04 0 2.76 2.76 0 0 0-3.04-1.26 2.76 2.76 0 0 1-3.36-1.94 2.76 2.76 0 0 0-1.26-3.04 2.76 2.76 0 0 1 0-4.6 2.76 2.76 0 0 0 1.26-3.04 2.76 2.76 0 0 1 3.36-1.94 2.76 2.76 0 0 0 3.04-1.26A2.76 2.76 0 0 1 12 1.8Z"
      />
      <path
        d="M8.5 12.2l2.3 2.3 4.8-5"
        fill="none"
        stroke="#152238"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Multi-lobe conic gradients matching SoundCloud's signature alternating
 * orange ↔ magenta glowing border around "Latest from artists you follow" cards.
 */
const SC_NEW_FRAME_GRADIENT =
  'conic-gradient(from 0deg, #a81878 0deg, #cf217e 38deg, #ff4b08 68deg, #be1b82 115deg, #d82286 142deg, #a61775 180deg, #ff4c00 220deg, #d42958 250deg, #b91978 286deg, #ff5500 322deg, #a81878 360deg)';
const SC_REPOST_FRAME_GRADIENT =
  'conic-gradient(from 0deg, #d9480f 0deg, #ff8800 50deg, #ff4800 120deg, #ffa01a 190deg, #e04008 265deg, #ff7a00 320deg, #d9480f 360deg)';
const SC_UPLOAD_FRAME_GRADIENT =
  'conic-gradient(from 0deg, rgba(168,24,120,0.68) 0deg, rgba(207,33,126,0.68) 40deg, rgba(255,85,0,0.68) 72deg, rgba(190,27,130,0.68) 120deg, rgba(166,23,117,0.68) 180deg, rgba(255,76,0,0.68) 220deg, rgba(185,25,120,0.68) 288deg, rgba(255,85,0,0.68) 324deg, rgba(168,24,120,0.68) 360deg)';

function soundCloudCardFrame(badge: 'NEW TRACK' | 'UPLOAD' | 'REPOSTED'): {
  gradient: string;
  glowOpacity: string;
} {
  if (badge === 'NEW TRACK') {
    return { gradient: SC_NEW_FRAME_GRADIENT, glowOpacity: 'opacity-80 group-hover/card:opacity-100' };
  }
  if (badge === 'REPOSTED') {
    return { gradient: SC_REPOST_FRAME_GRADIENT, glowOpacity: 'opacity-70 group-hover/card:opacity-95' };
  }
  return { gradient: SC_UPLOAD_FRAME_GRADIENT, glowOpacity: 'opacity-45 group-hover/card:opacity-80' };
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
  preferRepostAge = false,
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
  preferRepostAge?: boolean;
  onPlay: () => void;
}) {
  const kind = activity?.kind ?? 'upload';
  const repostActors = getSoundCloudReposterActors(activity, myUserName, myUserId);
  const releaseMs = streamTrackReleaseTimeMs(track, activity);
  const activityMs = streamTrackActivityTimeMs(track, activity);
  const sortMs = kind === 'repost' ? activityMs : releaseMs;
  const badge = streamTrackBadge(kind, releaseMs);
  const age = formatStreamAge(preferRepostAge ? activityMs : sortMs);
  const releaseAgeDiff = kind === 'repost' ? formatStreamReleaseAgeDiff(releaseMs, activityMs) : null;
  const absDate = formatStreamDateTooltip(releaseMs, activityMs, kind);
  const durationLabel = formatDuration(track.durationSec);
  const artistHref = track.artistId ? `/soundcloud/artist/${encodeURIComponent(track.artistId)}` : null;
  const activeVisual = isPlaying || isBuffering;
  const menuTrack = useMemo(() => soundCloudTrackToTrack(track), [track]);
  const isExplicit = track.publisherMetadata?.explicit === true;

  const { gradient: frameGradient, glowOpacity } = soundCloudCardFrame(badge);

  const avatarFallback = (
    <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-white/20 text-[11px] font-bold text-white">
      {artistInitial(track.artist)}
    </span>
  );

  const artistInner = (
    <>
      <div className="relative size-[26px] shrink-0 overflow-hidden rounded-full bg-black/40">
        <SafeSoundCloudImage
          src={track.artistAvatarUrl}
          displayWidth={56}
          eager={eager}
          className="absolute inset-0 size-full object-cover"
          fallback={avatarFallback}
        />
      </div>
      <span
        dir="auto"
        title={track.artist}
        className="min-w-0 truncate text-[15px] leading-tight font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] group-hover/artist:underline"
      >
        {track.artist}
      </span>
      {track.artistVerified && <SoundCloudVerifiedBadge />}
    </>
  );

  return (
    <article className="group/card isolate relative rounded-[16px] p-[2px] transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      {/* Crisp multi-lobe conic border */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[16px]"
        style={{ background: frameGradient }}
      />
      {/* Color-matched ambient neon glow radiating softly behind the border */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-[1px] -z-1 rounded-[17px] blur-[8px] transition-opacity duration-200 ${glowOpacity}`}
        style={{ background: frameGradient }}
      />

      {/* Portrait 4:5 cover frame matching SoundCloud's "Latest from artists you follow" cards */}
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[14px] bg-[#161618] select-none">
        <SafeSoundCloudImage
          src={track.artworkUrl}
          displayWidth={420}
          eager={eager}
          className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
          fallback={
            <div className="absolute inset-0 grid place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
              <Disc3 size={40} strokeWidth={1.5} aria-hidden="true" />
            </div>
          }
        />

        {/* Light top/bottom scrims keep text crisp without muddying the cover artwork */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[28%] bg-gradient-to-b from-black/52 via-black/14 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[36%] bg-gradient-to-t from-black/72 via-black/22 to-transparent"
          aria-hidden="true"
        />
        {/* Gentle contrast wash only on hover/focus when extra track metadata appears */}
        <div
          className="pointer-events-none absolute inset-0 bg-black/0 transition-colors duration-200 group-hover/card:bg-black/28 group-focus-within/card:bg-black/28"
          aria-hidden="true"
        />

        {/* Artwork hit target & keyboard play/pause button (sibling of title/artist links) */}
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
            className={`absolute top-1/2 left-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/58 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-md transition-opacity duration-150 ${
              isCurrent
                ? 'opacity-100'
                : 'opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 group-focus-visible/play:opacity-100'
            }`}
            aria-hidden="true"
          >
            {isCurrent && activeVisual ? <Pause size={20} fill="currentColor" /> : <PlayIcon size={20} />}
          </span>
        </button>

        {/* Top-left plain uppercase SoundCloud label (no pill background) */}
        <div className="pointer-events-none absolute top-3.5 left-3.5 right-3.5 z-2 flex items-center justify-between gap-2 transition-[padding] duration-150 group-hover/card:pr-20 group-focus-within/card:pr-20 has-[~div_[data-open]]:pr-20">
          <span className="truncate text-[12px] leading-none font-bold tracking-[0.06em] text-white uppercase drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] sm:text-[13px]">
            {badge}
          </span>
        </div>

        {/* Quick actions overlaid at top-right only on hover/focus */}
        <div className="pointer-events-none absolute top-2.5 right-2.5 z-3 flex items-center gap-0.5 rounded-pill bg-black/68 p-0.5 backdrop-blur-md transition-opacity duration-150 opacity-0 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 has-[[data-open]]:pointer-events-auto has-[[data-open]]:opacity-100">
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

        {/* Bottom area: artist row anchored at exact bottom-left; extra metadata fades in above on hover */}
        <div className="pointer-events-none absolute inset-x-3.5 bottom-3.5 z-2 flex flex-col justify-end gap-1.5">
          <div className="flex flex-col gap-1 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100">
            <div className="flex items-center justify-between gap-2">
              <div className="pointer-events-none flex min-w-0 items-center group-hover/card:pointer-events-auto group-focus-within/card:pointer-events-auto">
                <PrefetchLink
                  to={`/soundcloud/track/${encodeURIComponent(track.id)}`}
                  dir="auto"
                  title={track.title}
                  onClick={(e) => e.stopPropagation()}
                  className="truncate text-[13px] leading-tight font-semibold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] hover:underline"
                >
                  {track.title}
                </PrefetchLink>
                {isExplicit && <ExplicitBadge size={11} />}
                {track.snipped && <PreviewBadge />}
              </div>
              {(age || durationLabel) && (
                <div className="flex shrink-0 items-center gap-1">
                  {age && (
                    <span
                      title={absDate}
                      className="rounded-pill bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white/85 tabular-nums backdrop-blur-sm"
                    >
                      {age}
                    </span>
                  )}
                  {durationLabel && (
                    <span className="rounded-pill bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white/90 tabular-nums backdrop-blur-sm">
                      {durationLabel}
                    </span>
                  )}
                </div>
              )}
            </div>

            {repostActors.length > 0 && (
              <div className="pointer-events-none flex items-center gap-1 group-hover/card:pointer-events-auto group-focus-within/card:pointer-events-auto">
                <ReposterAttribution
                  actors={repostActors}
                  prefix={kind === 'upload' ? 'Also reposted' : 'Reposted'}
                  className="min-w-0 text-[11px] font-medium text-[#ff9457] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                />
                {releaseAgeDiff && (
                  <span title={absDate} className="shrink-0 text-[10px] font-medium text-white/80 tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
                    · released {releaseAgeDiff}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="pointer-events-auto flex min-w-0 items-center gap-2">
            {artistHref ? (
              <PrefetchLink
                to={artistHref}
                onClick={(e) => e.stopPropagation()}
                className="group/artist flex min-w-0 items-center gap-2"
              >
                {artistInner}
              </PrefetchLink>
            ) : (
              <div className="flex min-w-0 items-center gap-2">{artistInner}</div>
            )}
          </div>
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
  preferRepostAge = false,
}: {
  playlist: SoundCloudPlaylist;
  activity: SoundCloudStreamActivity | undefined;
  myUserId: string | null;
  myUserName: string | null;
  isCurrent: boolean;
  eager: boolean;
  preferRepostAge?: boolean;
}) {
  const kind = activity?.kind ?? 'upload';
  const repostActors = getSoundCloudReposterActors(activity, myUserName, myUserId);
  const releaseMs = streamPlaylistReleaseTimeMs(playlist, activity);
  const activityMs = streamPlaylistActivityTimeMs(playlist, activity);
  const sortMs = kind === 'repost' ? activityMs : releaseMs;
  const badge = streamPlaylistBadge(playlist.isAlbum, kind, releaseMs);
  const age = formatStreamAge(preferRepostAge ? activityMs : sortMs);
  const releaseAgeDiff = kind === 'repost' ? formatStreamReleaseAgeDiff(releaseMs, activityMs) : null;
  const absDate = formatStreamDateTooltip(releaseMs, activityMs, kind);
  const countLabel = playlist.trackCount > 0 ? formatSoundCloudTrackCount(playlist.trackCount) : null;

  const isFreshUpload = releaseMs > 0 && Date.now() - releaseMs <= STREAM_NEW_WINDOW_MS;
  const frame = soundCloudCardFrame(kind === 'repost' ? 'REPOSTED' : isFreshUpload ? 'NEW TRACK' : 'UPLOAD');

  return (
    <article className="group/card isolate relative rounded-[16px] p-[2px] transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[16px]"
        style={{ background: frame.gradient }}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-[1px] -z-1 rounded-[17px] blur-[8px] transition-opacity duration-200 ${frame.glowOpacity}`}
        style={{ background: frame.gradient }}
      />
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[14px] bg-[#161618] select-none">
        <SafeSoundCloudImage
          src={playlist.artworkUrl}
          displayWidth={420}
          eager={eager}
          className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
          fallback={
            <div className="absolute inset-0 grid place-items-center bg-[linear-gradient(145deg,#2a1f24,#141417)] text-white/40">
              <Disc3 size={40} strokeWidth={1.5} aria-hidden="true" />
            </div>
          }
        />
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[28%] bg-gradient-to-b from-black/52 via-black/14 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[36%] bg-gradient-to-t from-black/72 via-black/22 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-black/0 transition-colors duration-200 group-hover/card:bg-black/24 group-focus-within/card:bg-black/24"
          aria-hidden="true"
        />
        <PrefetchLink
          to={`/soundcloud/playlist/${encodeURIComponent(playlist.id)}`}
          aria-label={`Open ${playlist.isAlbum ? 'album' : 'set'} ${playlist.title}${isCurrent ? ' (playing)' : ''}`}
          className="absolute inset-0 z-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        />
        <div className="pointer-events-none absolute inset-x-3.5 top-3.5 z-2 flex items-center justify-between gap-2">
          <span className="truncate text-[12px] leading-none font-bold tracking-[0.06em] text-white uppercase drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] sm:text-[13px]">
            {badge}
          </span>
          <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100">
            {age && (
              <span
                title={absDate}
                className="shrink-0 rounded-pill bg-black/52 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 tabular-nums backdrop-blur-sm"
              >
                {age}
              </span>
            )}
            {countLabel && (
              <span className="shrink-0 rounded-pill bg-black/52 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
                {countLabel}
              </span>
            )}
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-3.5 bottom-3.5 z-2 flex flex-col justify-end gap-1">
          {repostActors.length > 0 && (
            <div className="pointer-events-none flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100">
              <ReposterAttribution
                actors={repostActors}
                prefix={kind === 'upload' ? 'Also reposted' : 'Reposted'}
                className="min-w-0 text-[11px] font-medium text-[#ff9457] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
              />
              {releaseAgeDiff && (
                <span title={absDate} className="shrink-0 text-[10px] font-medium text-white/80 tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
                  · released {releaseAgeDiff}
                </span>
              )}
            </div>
          )}
          <p
            dir="auto"
            title={playlist.title}
            className="truncate text-[15px] leading-tight font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]"
          >
            {playlist.title}
          </p>
          {playlist.owner && (
            <p
              dir="auto"
              title={playlist.owner}
              className="truncate text-[12px] font-medium text-white/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              {playlist.owner}
            </p>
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
  const followedUserIds =
    libraryState.data && !libraryState.data.followingTruncated ? libraryState.data.followingIds : null;
  const likedSet = useMemo(() => new Set(libraryState.data?.likedTrackIds ?? []), [libraryState.data?.likedTrackIds]);
  const repostedSet = useMemo(() => new Set(libraryState.data?.repostedTrackIds ?? []), [libraryState.data?.repostedTrackIds]);

  const collected = useMemo(
    () =>
      collectSoundCloudStream(stream.data?.pages ?? [], hidePreviews, {
        currentUserId: myUserId,
        currentUserName: myUserName,
        followedUserIds,
      }),
    [stream.data, hidePreviews, myUserId, myUserName, followedUserIds],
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

  // One canonical Stream order across All / Uploads / Reposts mirroring Library Stream
  // (uploads by exact release time, reposts by exact repost time).
  const filteredTracks = useMemo(
    () =>
      filter === 'all'
        ? collected.tracks
        : collected.tracks.filter(
            (t) => classify(collected.trackActivity[t.id]) === (filter === 'uploads' ? 'upload' : 'repost'),
          ),
    [collected, filter, myUserId, myUserName],
  );

  const filteredPlaylists = useMemo(
    () =>
      filter === 'all'
        ? collected.playlists
        : collected.playlists.filter(
            (pl) => classify(collected.playlistActivity[pl.id]) === (filter === 'uploads' ? 'upload' : 'repost'),
          ),
    [collected, filter, myUserId, myUserName],
  );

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
    setScanProgress({ done: 0, max: MAX_SCAN_PAGES });
    try {
      const outcome = await scanLoadMoreStream({
        filter,
        hasNextPage: stream.hasNextPage,
        pages: stream.data?.pages ?? [],
        hidePreviews,
        myUserId,
        myUserName,
        followedUserIds,
        maxScanPages: MAX_SCAN_PAGES,
        fetchNextPage: () => stream.fetchNextPage(),
        onProgress: (done, max) => setScanProgress({ done, max }),
      });
      if (outcome.error) {
        setScanError(outcome.error);
        return;
      }
      if (!outcome.foundNew) {
        if (!outcome.hasNextPage) {
          toast(filter === 'all' ? 'You’re all caught up — end of Stream.' : `No more ${filter} found in your Stream.`);
        } else {
          toast(
            filter === 'all'
              ? `No new items found in the next ${outcome.pagesScanned} pages. Click Load more to keep scanning.`
              : `No new ${filter} found in the next ${outcome.pagesScanned} pages. Click Load more to keep scanning.`,
          );
        }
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
            className="inline-flex h-9 items-center rounded-pill bg-quaternary px-4 type-callout-emphasized text-primary transition-opacity hover:opacity-85"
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
          <ul className="grid grid-cols-2 gap-4 sm:gap-5 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5">
            {visibleTracks.map((track, idx) => {
              const mappedTrack = queueTracks[idx]!;
              const sameSource = isSameQueueSource(activeSource, SOUNDCLOUD_STREAM_SOURCE);
              const isCurrent =
                sameSource &&
                isTrackRowCurrent(nowPlaying, activeSource, mappedTrack, {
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
                    preferRepostAge={false}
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
          <ul className="grid grid-cols-2 gap-4 sm:gap-5 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5">
            {filteredPlaylists.map((pl, idx) => (
              <li key={pl.id} className="min-w-0">
                <PlaylistHeroCard
                  playlist={pl}
                  activity={collected.playlistActivity[pl.id]}
                  myUserId={myUserId}
                  myUserName={myUserName}
                  isCurrent={isQueueSourceCurrent(activeSource, 'playlist', `soundcloud:${pl.id}`)}
                  eager={filteredTracks.length === 0 && idx < 8}
                  preferRepostAge={false}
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
