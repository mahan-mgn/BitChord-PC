import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useParams } from 'react-router';
import { Check, ChevronRight, Loader2, Plus, Radio, Shuffle } from 'lucide-react';
import type { SoundCloudPlaylist, SoundCloudUser } from '@bitchord/shared/bridge';
import { useAddons } from '@/addons/store';
import { BackButton, overlayGlassButtonClass } from '@/components/BackButton';
import { PrefetchLink } from '@/components/PrefetchLink';
import { ShareIcon } from '@/components/icons/MenuIcons';
import { PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { DescriptionText } from '@/components/music/DescriptionText';
import { detailButton } from '@/components/music/DetailHeader';
import { CircleLockup, SquareLockup, TrackLockup } from '@/components/music/Lockups';
import { hrefFor } from '@/components/music/links';
import { playList, playTrack, shuffleList } from '@/components/music/play';
import {
  ShelfArrows,
  ShelfScroller,
  Shelves,
  trackItem,
  useShelfScroll,
} from '@/components/music/ShelfView';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { shelfHeader, shelfSection } from '@/components/shelf';
import type { MusicItem, Shelf, Track } from '@/data/music/types';
import {
  fetchSoundCloudFollowers,
  fetchSoundCloudPlaylist,
  fetchSoundCloudUserFollowings,
  filterVisibleSoundCloudTracks,
  pickSoundCloudLatestRelease,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
  soundCloudUserToMusicItem,
} from '@/data/soundcloud/api';
import {
  useSetSoundCloudFollow,
  useSetSoundCloudPlaylistLike,
  useSetSoundCloudTrackLike,
  useSoundCloudFollowers,
  useSoundCloudLibraryState,
  useSoundCloudRelatedArtists,
  useSoundCloudUser,
  useSoundCloudUserSummary,
  useSoundCloudUserFollowings,
} from '@/data/soundcloud/queries';
import { desktop } from '@/desktop';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth } from '@/extension/useSoundCloudAuth';
import { useArtworkColor } from '@/lib/artworkColor';
import { useArtistIconColor, usePageTint } from '@/lib/usePageTint';
import type { QueueSource } from '@/playback/queue/timeline';
import { ArtistSkeleton } from '@/skeletons/PageSkeletons';
import { usePlayer } from '@/state/player';
import { copyText, toast } from '@/state/toast';
import { seeAllGrid } from './pageStyles';

type ArtistTab =
  | 'all'
  | 'popular'
  | 'tracks'
  | 'albums'
  | 'playlists'
  | 'reposts'
  | 'likes'
  | 'followers'
  | 'following';

function SectionHeaderButton({
  title,
  count,
  onClick,
  className,
}: {
  title: string;
  count?: number;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <div className={className ?? shelfHeader}>
      <h2 className="type-title-2-emphasized">
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            className="group/title inline-flex items-center gap-0.5 text-left"
          >
            <span>{title}</span>
            {count !== undefined && (
              <span className="ms-1.5 type-callout text-secondary">{count}</span>
            )}
            <ChevronRight size={18} strokeWidth={2.6} className="text-secondary group-hover/title:text-primary" />
          </button>
        ) : (
          title
        )}
      </h2>
    </div>
  );
}

function SoundCloudLatestRelease({
  item,
  playlist,
  recentLabel,
  saved,
  onToggleSaved,
  savePending,
}: {
  item: MusicItem;
  playlist: SoundCloudPlaylist | null;
  recentLabel: 'Recent Single' | 'Recent EP' | 'Recent Album';
  saved?: boolean;
  onToggleSaved?: () => void;
  savePending?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const href = hrefFor(item);

  const onPlay = async () => {
    if (playing) return;
    if (!playlist) {
      playTrack(item);
      return;
    }
    setPlaying(true);
    try {
      const full = playlist.tracks?.length ? playlist : await fetchSoundCloudPlaylist(playlist.id);
      const tracks = (full.tracks ?? []).map((t, i) => soundCloudTrackToTrack(t, i + 1));
      if (tracks.length) {
        playList(tracks, 0, {
          source: { title: full.title, type: 'playlist', id: `soundcloud:${full.id}` },
          fallbackArtwork: full.artworkUrl,
        });
      }
    } catch (err) {
      toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t load release tracks');
    } finally {
      setPlaying(false);
    }
  };

  const meta = (
    <>
      {item.subtitle && <span className="truncate type-callout text-secondary">{item.subtitle}</span>}
      <span className="flex min-w-0 items-baseline type-body-emphasized text-primary group-hover/title:underline">
        <span className="min-w-0 line-clamp-2 break-words">{item.title}</span>
      </span>
      <span className="truncate type-callout text-secondary">{recentLabel}</span>
    </>
  );

  return (
    <section className="min-w-0 w-fit max-w-full" aria-label="Latest Release">
      <div className="mb-3.5 flex min-h-[22px] items-center">
        <h2 className="type-title-2-emphasized">Latest Release</h2>
      </div>
      <div className="inline-flex max-w-full items-center gap-4">
        <div className="group/art relative aspect-square size-[180px] sm:size-[196px] shrink-0 overflow-hidden rounded-artwork-lg shadow-[0_8px_24px_-6px_#00000066]">
          <Artwork src={item.thumbnail} displayWidth={400} aspect={1} radius="var(--radius-artwork-large)" />
          {href ? (
            <PrefetchLink to={href} className="absolute inset-0 z-1 rounded-[inherit]" aria-label={item.title} />
          ) : (
            <button
              type="button"
              className="absolute inset-0 z-1 rounded-[inherit]"
              aria-label={`Play ${item.title}`}
              onClick={() => void onPlay()}
            />
          )}
          <div className="pointer-events-none absolute inset-0 z-2 rounded-[inherit] bg-lockup-hover opacity-0 transition-opacity duration-100 ease-in group-hover/art:opacity-100" />
          <button
            type="button"
            className="pointer-events-auto absolute bottom-2.5 left-2.5 z-3 grid size-8 place-items-center rounded-full bg-[#00000066] text-white opacity-0 shadow-[0_2px_8px_#0000004d] ring-1 ring-white/15 [backdrop-filter:saturate(180%)_blur(16px)] transition-[opacity,transform,background-color] duration-150 group-hover/art:opacity-100 focus-visible:opacity-100 hover:scale-105 hover:bg-[#ff5500] active:scale-95 disabled:opacity-45"
            aria-label={`Play ${item.title}`}
            disabled={playing}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void onPlay();
            }}
          >
            <PlayIcon size={15} />
          </button>
        </div>
        <div className="flex min-w-0 max-w-[168px] flex-col gap-2">
          {href ? (
            <PrefetchLink to={href} className="group/title flex min-w-0 flex-col gap-0.5">
              {meta}
            </PrefetchLink>
          ) : (
            <button
              type="button"
              className="group/title flex min-w-0 flex-col gap-0.5 text-left"
              onClick={() => void onPlay()}
            >
              {meta}
            </button>
          )}
          {onToggleSaved && saved !== undefined && (
            <button
              type="button"
              aria-pressed={saved}
              disabled={savePending}
              aria-label={saved ? 'Remove from library' : 'Add to library'}
              onClick={onToggleSaved}
              className="grid size-8 place-items-center rounded-full border border-white/15 bg-quinary text-primary transition-colors hover:bg-quaternary disabled:opacity-50"
            >
              {saved ? <Check size={16} strokeWidth={2.3} /> : <Plus size={16} strokeWidth={2.3} />}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function LatestAndTopSongs({
  latestItem,
  latestPlaylist,
  latestRecentLabel,
  latestSaved,
  onToggleLatestSaved,
  latestSavePending,
  tracks,
  source,
  onSeeAll,
}: {
  latestItem: MusicItem;
  latestPlaylist: SoundCloudPlaylist | null;
  latestRecentLabel: 'Recent Single' | 'Recent EP' | 'Recent Album';
  latestSaved?: boolean;
  onToggleLatestSaved?: () => void;
  latestSavePending?: boolean;
  tracks: Track[];
  source: QueueSource;
  onSeeAll: () => void;
}) {
  const { ref, edges, onScroll, page } = useShelfScroll<HTMLDivElement>();
  return (
    <div className="group/shelf relative pt-9">
      <div
        ref={ref}
        onScroll={onScroll}
        className="flex flex-col gap-y-8 md:flex-row md:items-start md:gap-x-7 md:-my-[15px] md:px-(--body-gutter) md:py-[15px] md:scroll-px-(--body-gutter) md:overflow-x-auto md:overflow-y-hidden md:overscroll-x-none md:snap-x md:snap-mandatory md:scroll-smooth md:motion-reduce:scroll-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="shrink-0 max-md:px-(--body-gutter) md:snap-start">
          <SoundCloudLatestRelease
            item={latestItem}
            playlist={latestPlaylist}
            recentLabel={latestRecentLabel}
            saved={latestSaved}
            onToggleSaved={onToggleLatestSaved}
            savePending={latestSavePending}
          />
        </div>
        <section className="min-w-0 md:flex-none" aria-label="Popular tracks">
          <SectionHeaderButton
            title="Popular tracks"
            count={tracks.length}
            onClick={onSeeAll}
            className="mb-3.5 flex min-h-[22px] items-center type-title-2-emphasized max-md:mx-(--body-gutter)"
          />
          <ul className="grid grid-flow-col grid-rows-[repeat(4,max-content)] auto-cols-[270px] gap-x-2.5 gap-y-0 *:min-w-0 *:snap-start max-md:-my-[15px] max-md:px-(--body-gutter) max-md:py-[15px] max-md:scroll-px-(--body-gutter) max-md:overflow-x-auto max-md:overflow-y-hidden max-md:overscroll-x-none max-md:snap-x max-md:snap-mandatory max-md:scroll-smooth max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden md:auto-cols-[295px] lg:auto-cols-[310px] lg:gap-x-5 xl:auto-cols-[330px]">
            {tracks.map((track, i) => (
              <li key={track.videoId}>
                <TrackLockup item={trackItem(track)} onPlay={() => playList(tracks, i, { source })} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <ShelfArrows edges={edges} page={page} />
    </div>
  );
}

function SoundCloudTrackShelf({
  title,
  tracks,
  playlists = [],
  source,
  onSeeAll,
}: {
  title: string;
  tracks: Track[];
  playlists?: MusicItem[];
  source: QueueSource;
  onSeeAll: () => void;
}) {
  const total = tracks.length + playlists.length;
  return (
    <section className={shelfSection} aria-label={title}>
      <SectionHeaderButton title={title} count={total} onClick={onSeeAll} />
      <div className="flex flex-col gap-6">
        {tracks.length > 0 && (
          <ShelfScroller key={`${title}-tracks-${tracks.length}`} kind="tracks">
            {tracks.map((track, i) => (
              <li key={track.videoId}>
                <TrackLockup item={trackItem(track)} onPlay={() => playList(tracks, i, { source })} />
              </li>
            ))}
          </ShelfScroller>
        )}
        {playlists.length > 0 && (
          <ShelfScroller key={`${title}-playlists-${playlists.length}`} kind="square">
            {playlists.map((item, i) => (
              <li key={`${item.id}-${i}`}>
                <SquareLockup item={item} />
              </li>
            ))}
          </ShelfScroller>
        )}
      </div>
    </section>
  );
}

export default function SoundCloudArtistPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const entityGenRef = useRef(0);
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const [tab, setTab] = useState<ArtistTab>('all');
  const [extraFollowers, setExtraFollowers] = useState<SoundCloudUser[]>([]);
  const [followersCursor, setFollowersCursor] = useState<string | null>(null);
  const [loadingMoreFollowers, setLoadingMoreFollowers] = useState(false);
  const [extraFollowings, setExtraFollowings] = useState<SoundCloudUser[]>([]);
  const [followingsCursor, setFollowingsCursor] = useState<string | null>(null);
  const [loadingMoreFollowings, setLoadingMoreFollowings] = useState(false);
  const extension = useExtension();
  const scAuth = useSoundCloudAuth();
  const scSignedIn = scAuth.state === 'ready' && scAuth.auth.signedIn;
  const scMeId = scAuth.state === 'ready' ? scAuth.auth.user?.id ?? null : null;
  const isOwnProfile = Boolean(scMeId && scMeId === id);
  const summary = useSoundCloudUserSummary(id);
  const profile = useSoundCloudUser(id);
  const followersQuery = useSoundCloudFollowers(id, tab === 'followers');
  const followingsQuery = useSoundCloudUserFollowings(id, tab === 'following');
  const relatedArtistsQuery = useSoundCloudRelatedArtists(id, 16);
  const libraryState = useSoundCloudLibraryState();
  const setFollow = useSetSoundCloudFollow();
  const setTrackLike = useSetSoundCloudTrackLike();
  const setPlaylistLike = useSetSoundCloudPlaylistLike();
  const heroColor = useArtworkColor(profile.data?.user.avatarUrl);
  usePageTint(heroColor);
  useArtistIconColor(heroColor?.accent ?? null);

  useEffect(() => {
    entityGenRef.current += 1;
    setTab('all');
    setExtraFollowers([]);
    setFollowersCursor(null);
    setLoadingMoreFollowers(false);
    setExtraFollowings([]);
    setFollowingsCursor(null);
    setLoadingMoreFollowings(false);
  }, [id]);

  useEffect(() => {
    setFollowersCursor(followersQuery.data?.nextHref ?? null);
  }, [followersQuery.data?.nextHref]);

  useEffect(() => {
    setFollowingsCursor(followingsQuery.data?.nextHref ?? null);
  }, [followingsQuery.data?.nextHref]);

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  const hasAnyProfile = Boolean(profile.data || summary.data);
  if (!hasAnyProfile && profile.isError) return <LoadError error={profile.error} onRetry={() => { void summary.refetch(); void profile.refetch(); }} />;
  if (!hasAnyProfile) return <ArtistSkeleton />;

  const isLoadingFullProfile = !profile.data;
  const user = profile.data?.user ?? summary.data!.user;
  const tracks = profile.data?.tracks ?? [];
  const topTracks = profile.data?.topTracks ?? summary.data?.topTracks ?? [];
  const playlists = profile.data?.playlists ?? [];
  const likes = profile.data?.likes ?? [];
  const likedPlaylists = profile.data?.likedPlaylists ?? [];
  const reposts = profile.data?.reposts ?? [];
  const repostedPlaylists = profile.data?.repostedPlaylists ?? [];

  const visibleTracks = filterVisibleSoundCloudTracks(tracks, hidePreviews);
  const visibleTopTracks = filterVisibleSoundCloudTracks(topTracks, hidePreviews);
  // Use SoundCloud's own /users/:id/toptracks order for Popular tracks;
  // only fall back to sorting uploads by play count if toptracks returned empty.
  const popularTracks =
    visibleTopTracks.length > 0
      ? visibleTopTracks
      : [...visibleTracks].sort((a, b) => (b.playbackCount ?? 0) - (a.playbackCount ?? 0)).slice(0, 25);
  const visibleReposts = filterVisibleSoundCloudTracks(reposts, hidePreviews);
  const visibleLikes = filterVisibleSoundCloudTracks(likes, hidePreviews);
  const trackRows = visibleTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const popularTrackRows = popularTracks.map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const likeTrackRows = visibleLikes.map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const repostTrackRows = visibleReposts.map((t, i) => soundCloudTrackToTrack(t, i + 1));

  const albums = playlists.filter((p) => p.isAlbum);
  const otherPlaylists = playlists.filter((p) => !p.isAlbum);
  const albumItems = albums.map(soundCloudPlaylistToMusicItem);
  const playlistItems = otherPlaylists.map(soundCloudPlaylistToMusicItem);
  const allPlaylistItems = playlists.map(soundCloudPlaylistToMusicItem);
  const likedPlaylistItems = likedPlaylists.map(soundCloudPlaylistToMusicItem);
  const repostedPlaylistItems = repostedPlaylists.map(soundCloudPlaylistToMusicItem);

  const likesTotal = likeTrackRows.length + likedPlaylistItems.length;
  const repostsTotal = repostTrackRows.length + repostedPlaylistItems.length;

  const latestRelease = pickSoundCloudLatestRelease(visibleTracks, playlists);
  const latestPlaylist = latestRelease?.playlist ?? null;
  const latestItem = latestRelease?.item ?? null;
  const latestRecentLabel = latestRelease?.recentLabel ?? 'Recent Album';
  const latestSaved = scSignedIn
    ? latestRelease?.playlist
      ? (libraryState.data?.likedPlaylistIds ?? []).includes(latestRelease.playlist.id)
      : latestRelease?.track
        ? (libraryState.data?.likedTrackIds ?? []).includes(latestRelease.track.id)
        : undefined
    : undefined;
  const onToggleLatestSaved =
    scSignedIn && latestRelease
      ? () => {
          if (latestRelease.playlist) {
            setPlaylistLike.mutate(
              { playlistId: latestRelease.playlist.id, liked: !latestSaved },
              {
                onError: (err) =>
                  toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update like state'),
              },
            );
          } else if (latestRelease.track) {
            setTrackLike.mutate(
              { trackId: latestRelease.track.id, liked: !latestSaved },
              {
                onError: (err) =>
                  toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update like state'),
              },
            );
          }
        }
      : undefined;
  const latestSavePending = latestRelease?.playlist ? setPlaylistLike.isPending : setTrackLike.isPending;

  const activeTracks =
    tab === 'likes'
      ? likeTrackRows
      : tab === 'reposts'
        ? repostTrackRows
        : tab === 'tracks'
          ? trackRows
          : tab === 'popular'
            ? popularTrackRows
            : popularTrackRows.length
              ? popularTrackRows
              : trackRows.length
                ? trackRows
                : repostTrackRows.length
                  ? repostTrackRows
                  : likeTrackRows;

  const source: QueueSource = { title: user.name, type: 'artist', id: `soundcloud:${user.id}` };
  const context = { source };

  const plural = (n: number, singular: string, pluralForm = `${singular}s`) =>
    `${n.toLocaleString()} ${n === 1 ? singular : pluralForm}`;
  const headerLikes = user.likesCount != null ? Math.max(user.likesCount, likesTotal) : likesTotal || null;
  const stats = [
    user.followersCount != null ? plural(user.followersCount, 'follower') : null,
    user.followingsCount != null ? `${user.followingsCount.toLocaleString()} following` : null,
    user.trackCount != null ? plural(user.trackCount, 'track') : null,
    headerLikes != null ? plural(headerLikes, 'like') : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const tracksTabCount = trackRows.length;
  const tracksTabLabel =
    !isLoadingFullProfile && user.trackCount != null && tracksTabCount < user.trackCount
      ? `${tracksTabCount.toLocaleString()} of ${user.trackCount.toLocaleString()}`
      : isLoadingFullProfile
        ? user.trackCount?.toLocaleString() ?? null
        : tracksTabCount.toLocaleString();

  const tabs: { id: ArtistTab; label: string; count?: number | string | null }[] = [
    { id: 'all', label: 'All' },
    { id: 'popular', label: 'Popular tracks', count: popularTrackRows.length },
    { id: 'tracks', label: 'Tracks', count: tracksTabLabel },
    { id: 'albums', label: 'Albums', count: isLoadingFullProfile ? null : albumItems.length },
    { id: 'playlists', label: 'Playlists', count: isLoadingFullProfile ? null : playlistItems.length },
    { id: 'reposts', label: 'Reposts', count: isLoadingFullProfile ? null : repostsTotal },
    { id: 'likes', label: 'Likes', count: isLoadingFullProfile ? user.likesCount : (headerLikes ?? likesTotal) },
    { id: 'followers', label: 'Followers', count: user.followersCount },
    { id: 'following', label: 'Following', count: user.followingsCount },
  ];

  const mergeUsers = (base: SoundCloudUser[], extra: SoundCloudUser[]) => {
    if (extra.length === 0) return base;
    const seen = new Set(base.map((u) => u.id));
    return [...base, ...extra.filter((u) => !seen.has(u.id))];
  };
  const followerUsers = mergeUsers(followersQuery.data?.users ?? [], extraFollowers);
  const followingUsers = mergeUsers(followingsQuery.data?.users ?? [], extraFollowings);

  const loadMoreFollowers = async () => {
    if (!followersCursor || loadingMoreFollowers) return;
    const gen = entityGenRef.current;
    const targetId = id;
    setLoadingMoreFollowers(true);
    try {
      const next = await fetchSoundCloudFollowers(targetId, 30, followersCursor);
      if (entityGenRef.current !== gen) return;
      setExtraFollowers((prev) => [...prev, ...next.users]);
      setFollowersCursor(next.nextHref);
    } catch (err) {
      if (entityGenRef.current !== gen) return;
      toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t load more followers');
    } finally {
      if (entityGenRef.current === gen) setLoadingMoreFollowers(false);
    }
  };

  const loadMoreFollowings = async () => {
    if (!followingsCursor || loadingMoreFollowings) return;
    const gen = entityGenRef.current;
    const targetId = id;
    setLoadingMoreFollowings(true);
    try {
      const next = await fetchSoundCloudUserFollowings(targetId, 30, followingsCursor);
      if (entityGenRef.current !== gen) return;
      setExtraFollowings((prev) => [...prev, ...next.users]);
      setFollowingsCursor(next.nextHref);
    } catch (err) {
      if (entityGenRef.current !== gen) return;
      toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t load more following');
    } finally {
      if (entityGenRef.current === gen) setLoadingMoreFollowings(false);
    }
  };

  const relatedArtistItems = (relatedArtistsQuery.data ?? []).map(soundCloudUserToMusicItem);
  const shelfList: Shelf[] = [
    ...(albumItems.length ? [{ title: 'Albums', strapline: null, layout: 'square' as const, items: albumItems, seeAll: null }] : []),
    ...(playlistItems.length ? [{ title: 'Playlists', strapline: null, layout: 'square' as const, items: playlistItems, seeAll: null }] : []),
  ];

  const hasWindowControls = Boolean(desktop?.windowControls && desktop.platform !== 'darwin');
  const shareUrl = user.permalinkUrl || `https://soundcloud.com/${user.handle}`;
  const libraryKnown = Boolean(libraryState.data) && !libraryState.isError;
  const isFollowing = (libraryState.data?.followingIds ?? []).includes(user.id);
  const hasAnyContent =
    trackRows.length > 0 ||
    allPlaylistItems.length > 0 ||
    likesTotal > 0 ||
    repostsTotal > 0 ||
    relatedArtistItems.length > 0;

  return (
    <>
      <header
        className="relative w-full min-h-[340px] max-h-[min(704px,82vh)] overflow-hidden"
        style={{ aspectRatio: String(1165 / 604) }}
      >
        <BackButton variant="overlay" className="absolute top-4 left-(--body-gutter) z-2" />
        <button
          type="button"
          className={`${overlayGlassButtonClass} absolute ${hasWindowControls ? 'top-[52px]' : 'top-4'} right-(--body-gutter) z-2`}
          style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
          aria-label="Share artist"
          title="Share"
          onClick={() => void copyText(shareUrl, 'Link copied')}
        >
          <ShareIcon size={17} />
        </button>

        <div className="relative size-full bg-[radial-gradient(ellipse_at_50%_30%,color-mix(in_srgb,#ff5500_18%,var(--joe)),var(--joe)_68%)]">
          {user.avatarUrl && !/sndcdn\.com\/images\/default_avatar/i.test(user.avatarUrl) && (
            <img
              key={user.avatarUrl}
              ref={(img) => {
                if (img && img.complete && img.naturalWidth > 0) img.setAttribute('data-loaded', '');
              }}
              src={user.avatarUrl}
              alt=""
              referrerPolicy="no-referrer"
              loading="eager"
              decoding="async"
              draggable={false}
              className="absolute inset-0 size-full object-cover object-[50%_22%] opacity-0 transition-opacity duration-300 ease-in data-loaded:opacity-100"
              onLoad={(e) => e.currentTarget.setAttribute('data-loaded', '')}
            />
          )}
        </div>

        {/* Left-edge blur & fade into sidebar, plus bottom melt into page tint (matching ArtistPage). */}
        <div
          className="pointer-events-none absolute inset-0 z-1 [backdrop-filter:blur(24px)] [mask-image:linear-gradient(90deg,#000_0%,#000_4%,transparent_16%)] max-sm:hidden"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 z-1 bg-[linear-gradient(90deg,var(--page-tint,var(--pageBG))_0%,color-mix(in_srgb,var(--page-tint,var(--pageBG))_86%,transparent)_3%,color-mix(in_srgb,var(--page-tint,var(--pageBG))_48%,transparent)_8%,color-mix(in_srgb,var(--page-tint,var(--pageBG))_14%,transparent)_13%,transparent_18%)] max-sm:hidden"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 z-1 bg-[linear-gradient(180deg,transparent_25%,rgba(0,0,0,0.28)_52%,rgba(0,0,0,0.52)_76%,rgba(0,0,0,0.25)_100%)] [[data-tint=light]_&]:hidden"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 z-1 bg-[linear-gradient(180deg,transparent_45%,color-mix(in_srgb,var(--page-tint,var(--pageBG))_70%,transparent)_80%,var(--page-tint,var(--pageBG))_100%)]"
          aria-hidden="true"
        />

        <div className="absolute inset-x-0 bottom-6 z-2 flex flex-col items-center gap-1.5 px-(--body-gutter) text-center">
          {isOwnProfile && (
            <span className="rounded-pill bg-[#ff5500] px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white uppercase shadow-[0_2px_10px_#00000055]">
              My Profile
            </span>
          )}
          <h1 className="type-header-emphasized text-[clamp(34px,5vw,64px)] leading-[1.05] text-primary [[data-tint=dark]_&]:[text-shadow:0_2px_24px_#000000b3] [[data-theme=dark]_&]:[text-shadow:0_2px_24px_#000000b3] [[data-tint=light]_&]:[text-shadow:none]">
            {user.name}
          </h1>
          {stats && (
            <p className="type-callout-emphasized text-secondary [[data-tint=dark]_&]:text-white/90 [[data-tint=dark]_&]:[text-shadow:0_1px_12px_#000000cc] [[data-theme=dark]_&]:[text-shadow:0_1px_12px_#000000cc] [[data-tint=light]_&]:[text-shadow:none]">
              {stats}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              className="grid size-14 place-items-center rounded-full bg-[#ff5500] text-white shadow-[0_2px_6px_-4px_#0006,inset_0_0_2px_#ffffff1a] disabled:opacity-40 enabled:hover:scale-[1.04]"
              aria-label={`Play ${user.name}`}
              disabled={!activeTracks.length}
              onClick={() => playList(activeTracks, 0, context)}
            >
              <PlayIcon size={26} />
            </button>
            {trackRows[0] && (
              <button
                type="button"
                className="inline-flex h-10 items-center gap-1.5 rounded-pill border border-white/20 bg-black/35 px-4 type-callout-emphasized text-white [backdrop-filter:blur(16px)] hover:bg-black/50"
                onClick={() =>
                  void usePlayer
                    .getState()
                    .startRadio(trackRows[0]!)
                    .catch(() => toast('Couldn’t start artist radio'))
                }
              >
                <Radio size={15} />
                <span>Radio</span>
              </button>
            )}
            {scSignedIn && !isOwnProfile && (
              <button
                type="button"
                aria-pressed={isFollowing}
                disabled={!libraryKnown || setFollow.isPending}
                className={
                  isFollowing
                    ? 'inline-flex h-10 items-center gap-1.5 rounded-pill bg-white px-4 type-callout-emphasized text-black hover:opacity-90 disabled:opacity-50'
                    : 'inline-flex h-10 items-center gap-1.5 rounded-pill border border-white/25 bg-black/35 px-4 type-callout-emphasized text-white [backdrop-filter:blur(16px)] hover:bg-black/50 disabled:opacity-50'
                }
                onClick={() =>
                  setFollow.mutate(
                    { userId: user.id, following: !isFollowing },
                    {
                      onError: (err) =>
                        toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update follow state'),
                    },
                  )
                }
              >
                {isFollowing ? <Check size={15} strokeWidth={2.4} /> : <Plus size={15} strokeWidth={2.4} />}
                <span>{libraryKnown ? (isFollowing ? 'Following' : 'Follow') : 'Follow…'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <nav className="mx-(--body-gutter) mt-4 flex flex-wrap items-center gap-2" aria-label="Artist sections">
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setTab(item.id)}
              className={
                active
                  ? 'inline-flex items-center gap-1.5 rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill transition-opacity'
                  : 'inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary hover:bg-quaternary hover:text-primary transition-colors'
              }
            >
              <span>{item.label}</span>
              {item.count != null && (
                <span className={active ? 'opacity-80' : 'text-tertiary'}>{item.count.toLocaleString()}</span>
              )}
            </button>
          );
        })}
      </nav>

      {isLoadingFullProfile && (
        profile.isError ? (
          <div className="mx-(--body-gutter) mt-3 inline-flex items-center gap-3 type-callout text-secondary" role="alert">
            <span>Couldn’t load full discography.</span>
            <button
              type="button"
              onClick={() => void profile.refetch()}
              className="rounded-pill bg-quinary px-3 py-1 type-caption-1 font-semibold text-primary hover:bg-quaternary"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="mx-(--body-gutter) mt-3 inline-flex items-center gap-2 type-callout text-secondary" role="status">
            <Loader2 size={14} className="animate-spin" />
            <span>Loading full discography…</span>
          </div>
        )
      )}

      {tab === 'all' && (
        <>
          {latestItem && popularTrackRows.length > 0 ? (
            <LatestAndTopSongs
              key={`${user.id}:${latestItem.id}:${popularTrackRows.length}`}
              latestItem={latestItem}
              latestPlaylist={latestPlaylist}
              latestRecentLabel={latestRecentLabel}
              latestSaved={latestSaved}
              onToggleLatestSaved={onToggleLatestSaved}
              latestSavePending={latestSavePending}
              tracks={popularTrackRows}
              source={source}
              onSeeAll={() => setTab('popular')}
            />
          ) : (
            <>
              {latestItem && (
                <div className="mx-(--body-gutter) pt-9">
                  <SoundCloudLatestRelease
                    item={latestItem}
                    playlist={latestPlaylist}
                    recentLabel={latestRecentLabel}
                    saved={latestSaved}
                    onToggleSaved={onToggleLatestSaved}
                    savePending={latestSavePending}
                  />
                </div>
              )}
              {popularTrackRows.length > 0 && (
                <SoundCloudTrackShelf
                  title="Popular tracks"
                  tracks={popularTrackRows}
                  source={source}
                  onSeeAll={() => setTab('popular')}
                />
              )}
            </>
          )}

          {trackRows.length > 0 && (
            <SoundCloudTrackShelf
              title="Tracks"
              tracks={trackRows}
              source={source}
              onSeeAll={() => setTab('tracks')}
            />
          )}

          {shelfList.length > 0 && <Shelves shelves={shelfList} />}

          {repostsTotal > 0 && (
            <SoundCloudTrackShelf
              title="Reposts"
              tracks={repostTrackRows}
              playlists={repostedPlaylistItems}
              source={source}
              onSeeAll={() => setTab('reposts')}
            />
          )}

          {likesTotal > 0 && (
            <SoundCloudTrackShelf
              title="Likes"
              tracks={likeTrackRows}
              playlists={likedPlaylistItems}
              source={source}
              onSeeAll={() => setTab('likes')}
            />
          )}

          {relatedArtistItems.length > 0 && (
            <Shelves
              shelves={[
                {
                  title: 'Fans Also Like',
                  strapline: null,
                  layout: 'circle',
                  items: relatedArtistItems,
                  seeAll: null,
                },
              ]}
            />
          )}

          {!hasAnyContent && (
            <EmptyState
              title="No public activity"
              detail="This SoundCloud user hasn’t shared public tracks, likes, reposts or playlists."
            />
          )}
        </>
      )}

      {tab === 'popular' && (
        <section className="mt-6 mb-10" aria-label="Popular tracks">
          <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-title-2-emphasized">Popular tracks ({popularTrackRows.length})</h2>
            {popularTrackRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  className={detailButton.circle}
                  aria-label="Shuffle"
                  onClick={() => shuffleList(popularTrackRows, context)}
                >
                  <Shuffle size={17} strokeWidth={2} />
                </button>
                <button className={detailButton.pill} onClick={() => playList(popularTrackRows, 0, context)}>
                  <PlayIcon size={16} />
                  <span>Play</span>
                </button>
              </div>
            )}
          </div>
          {popularTrackRows.length > 0 ? (
            <TrackList tracks={popularTrackRows} variant="playlist" source={source} />
          ) : (
            <EmptyState title="No popular tracks" detail="This SoundCloud user hasn’t uploaded any public tracks." />
          )}
        </section>
      )}

      {tab === 'tracks' && (
        <section className="mt-6 mb-10" aria-label="Tracks">
          <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-title-2-emphasized">Tracks ({trackRows.length})</h2>
            {trackRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  className={detailButton.circle}
                  aria-label="Shuffle"
                  onClick={() => shuffleList(trackRows, context)}
                >
                  <Shuffle size={17} strokeWidth={2} />
                </button>
                <button className={detailButton.pill} onClick={() => playList(trackRows, 0, context)}>
                  <PlayIcon size={16} />
                  <span>Play</span>
                </button>
              </div>
            )}
          </div>
          {trackRows.length > 0 ? (
            <TrackList tracks={trackRows} variant="playlist" source={source} />
          ) : (
            <EmptyState title="No public tracks" detail="This SoundCloud user hasn’t uploaded any public tracks." />
          )}
        </section>
      )}

      {tab === 'reposts' && (
        <section className="mt-6 mb-10" aria-label="Reposts">
          <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-title-2-emphasized">Reposts ({repostsTotal})</h2>
            {repostTrackRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  className={detailButton.circle}
                  aria-label="Shuffle"
                  onClick={() => shuffleList(repostTrackRows, context)}
                >
                  <Shuffle size={17} strokeWidth={2} />
                </button>
                <button className={detailButton.pill} onClick={() => playList(repostTrackRows, 0, context)}>
                  <PlayIcon size={16} />
                  <span>Play</span>
                </button>
              </div>
            )}
          </div>
          {repostTrackRows.length > 0 && (
            <TrackList tracks={repostTrackRows} variant="playlist" source={source} />
          )}
          {repostedPlaylistItems.length > 0 && (
            <ul className={`${seeAllGrid} mt-6`}>
              {repostedPlaylistItems.map((item) => (
                <li key={item.id}>
                  <SquareLockup item={item} />
                </li>
              ))}
            </ul>
          )}
          {repostsTotal === 0 && (
            <EmptyState title="No reposts" detail="This SoundCloud user hasn’t reposted any public tracks or playlists." />
          )}
        </section>
      )}

      {tab === 'likes' && (
        <section className="mt-6 mb-10" aria-label="Likes">
          <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-title-2-emphasized">Likes ({likesTotal})</h2>
            {likeTrackRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  className={detailButton.circle}
                  aria-label="Shuffle"
                  onClick={() => shuffleList(likeTrackRows, context)}
                >
                  <Shuffle size={17} strokeWidth={2} />
                </button>
                <button className={detailButton.pill} onClick={() => playList(likeTrackRows, 0, context)}>
                  <PlayIcon size={16} />
                  <span>Play</span>
                </button>
              </div>
            )}
          </div>
          {likeTrackRows.length > 0 && (
            <TrackList tracks={likeTrackRows} variant="playlist" source={source} />
          )}
          {likedPlaylistItems.length > 0 && (
            <ul className={`${seeAllGrid} mt-6`}>
              {likedPlaylistItems.map((item) => (
                <li key={item.id}>
                  <SquareLockup item={item} />
                </li>
              ))}
            </ul>
          )}
          {likesTotal === 0 && (
            <EmptyState title="No public likes" detail="This SoundCloud user doesn’t have any public liked tracks." />
          )}
        </section>
      )}

      {tab === 'albums' && (
        <section className="mt-6 mb-10" aria-label="Albums">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">
            Albums ({albumItems.length})
          </h2>
          {albumItems.length > 0 ? (
            <ul className={seeAllGrid}>
              {albumItems.map((item) => (
                <li key={item.id}>
                  <SquareLockup item={item} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No albums" detail="This SoundCloud user hasn’t released any public albums or EPs." />
          )}
        </section>
      )}

      {tab === 'playlists' && (
        <section className="mt-6 mb-10" aria-label="Playlists">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">
            Playlists ({playlistItems.length})
          </h2>
          {playlistItems.length > 0 ? (
            <ul className={seeAllGrid}>
              {playlistItems.map((item) => (
                <li key={item.id}>
                  <SquareLockup item={item} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No playlists" detail="This SoundCloud user hasn’t created any public playlists." />
          )}
        </section>
      )}

      {tab === 'followers' && (
        <section className="mt-6 mb-10" aria-label="Followers">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">
            Followers ({(user.followersCount ?? followerUsers.length).toLocaleString()})
          </h2>
          {followersQuery.isError && !followersQuery.data ? (
            <LoadError error={followersQuery.error} onRetry={() => void followersQuery.refetch()} />
          ) : followersQuery.isPending ? (
            <div className="mx-(--body-gutter) py-8 text-secondary">
              <Loader2 size={20} className="animate-spin" />
            </div>
          ) : followerUsers.length > 0 ? (
            <>
              <ul className={seeAllGrid}>
                {followerUsers.map((u) => (
                  <li key={u.id}>
                    <CircleLockup item={soundCloudUserToMusicItem(u)} />
                  </li>
                ))}
              </ul>
              {followersCursor && (
                <div className="mx-(--body-gutter) mt-6">
                  <button
                    type="button"
                    disabled={loadingMoreFollowers}
                    onClick={() => void loadMoreFollowers()}
                    className="inline-flex items-center gap-2 rounded-pill bg-quinary px-5 py-2 type-callout-emphasized text-primary hover:bg-quaternary disabled:opacity-50"
                  >
                    {loadingMoreFollowers && <Loader2 size={14} className="animate-spin" />}
                    <span>{loadingMoreFollowers ? 'Loading…' : 'Load more'}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <EmptyState title="No followers yet" detail="No public followers found for this SoundCloud user." />
          )}
        </section>
      )}

      {tab === 'following' && (
        <section className="mt-6 mb-10" aria-label="Following">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">
            Following ({(user.followingsCount ?? followingUsers.length).toLocaleString()})
          </h2>
          {followingsQuery.isError && !followingsQuery.data ? (
            <LoadError error={followingsQuery.error} onRetry={() => void followingsQuery.refetch()} />
          ) : followingsQuery.isPending ? (
            <div className="mx-(--body-gutter) py-8 text-secondary">
              <Loader2 size={20} className="animate-spin" />
            </div>
          ) : followingUsers.length > 0 ? (
            <>
              <ul className={seeAllGrid}>
                {followingUsers.map((u) => (
                  <li key={u.id}>
                    <CircleLockup item={soundCloudUserToMusicItem(u)} />
                  </li>
                ))}
              </ul>
              {followingsCursor && (
                <div className="mx-(--body-gutter) mt-6">
                  <button
                    type="button"
                    disabled={loadingMoreFollowings}
                    onClick={() => void loadMoreFollowings()}
                    className="inline-flex items-center gap-2 rounded-pill bg-quinary px-5 py-2 type-callout-emphasized text-primary hover:bg-quaternary disabled:opacity-50"
                  >
                    {loadingMoreFollowings && <Loader2 size={14} className="animate-spin" />}
                    <span>{loadingMoreFollowings ? 'Loading…' : 'Load more'}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <EmptyState title="Not following anyone" detail="This SoundCloud user isn’t following anyone publicly." />
          )}
        </section>
      )}

      {user.description && (
        <section className="mx-(--body-gutter) mt-3 mb-10" aria-label={`About ${user.name}`}>
          <div className="min-w-0 max-w-[720px]">
            <h2 className="type-title-2-emphasized">About {user.name}</h2>
            <p className="mt-2 max-w-[720px] type-body-tall whitespace-pre-line text-secondary">
              <DescriptionText text={user.description} />
            </p>
          </div>
        </section>
      )}
    </>
  );
}
