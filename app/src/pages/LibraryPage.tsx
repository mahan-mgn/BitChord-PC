import { Plus, Shuffle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { config } from '@/config';
import { Dialog, DialogButton, dialogField } from '@/components/Dialog';
import { PageHeader } from '@/components/PageHeader';
import { PlayIcon } from '@/components/icons/Transport';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { detailButton } from '@/components/music/DetailHeader';
import { CircleLockup, SquareLockup, VideoLockup } from '@/components/music/Lockups';
import { playList, shuffleList } from '@/components/music/play';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import { SoundCloudStreamView } from '@/components/music/SoundCloudStreamView';
import { EmptyState, LoadError, LoadMoreError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { isLibrarySection, LIBRARY_SECTIONS, type LibrarySection } from '@/data/music/library';
import { useLibrary, useSignedIn, useYouTubeReady } from '@/data/music/queries';
import {
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
  soundCloudUserToMusicItem,
} from '@/data/soundcloud/api';
import { useSoundCloudLocalHistory } from '@/data/soundcloud/localHistory';
import { retryPendingSoundCloudPlays } from '@/playback/historyReporting';
import {
  useCreateSoundCloudPlaylist,
  useInfiniteSoundCloudLikedTracks,
  useInfiniteSoundCloudReposts,
  useInfiniteSoundCloudUserFollowings,
  useSoundCloudHistory,
  useSoundCloudPlaylists,
} from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { useYtAuth } from '@/extension/useYtAuth';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { useEffectiveCatalogSource } from '@/state/catalog';
import { toast } from '@/state/toast';
import { seeAllGrid, seeAllTracks } from './pageStyles';

const SC_SECTION_TITLES: Record<LibrarySection, string> = {
  recent: 'Recently Played',
  artists: 'Following',
  albums: 'Reposts',
  songs: 'Liked Tracks',
  'made-for-you': 'Stream',
  playlists: 'All Playlists',
};

function CreateSoundCloudPlaylistDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [sharing, setSharing] = useState<'public' | 'private'>('private');
  const create = useCreateSoundCloudPlaylist();
  const navigate = useNavigate();

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed || create.isPending) return;
    create.mutate(
      { title: trimmed, sharing },
      {
        onSuccess: (pl) => {
          toast(`Created “${pl.title}”`);
          onClose();
          navigate(`/soundcloud/playlist/${encodeURIComponent(pl.id)}`);
        },
        onError: (err) => {
          const msg = err instanceof Error && err.message.trim() ? err.message : 'Couldn’t create playlist';
          toast(msg);
        },
      },
    );
  };

  return (
    <Dialog
      title="New SoundCloud Playlist"
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <DialogButton onClick={onClose}>Cancel</DialogButton>
          <DialogButton
            tone="primary"
            type="submit"
            className="!bg-[#ff5500] hover:!bg-[#ff661a]"
            disabled={!title.trim() || create.isPending}
          >
            {create.isPending ? 'Creating…' : 'Create'}
          </DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {create.isPending && (
          <p className="type-caption-1 text-secondary" role="status">
            Creating playlist on SoundCloud — this can take a few seconds…
          </p>
        )}
        <input
          className={`${dialogField} focus-visible:ring-[#ff5500]/60`}
          type="text"
          placeholder="Playlist title"
          value={title}
          autoFocus
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={sharing === 'public'}
            onClick={() => setSharing('public')}
            className={
              sharing === 'public'
                ? 'rounded-pill bg-pill-bg px-3 py-1 type-callout-emphasized text-pill'
                : 'rounded-pill bg-quinary px-3 py-1 type-callout text-secondary'
            }
          >
            Public
          </button>
          <button
            type="button"
            aria-pressed={sharing === 'private'}
            onClick={() => setSharing('private')}
            className={
              sharing === 'private'
                ? 'rounded-pill bg-pill-bg px-3 py-1 type-callout-emphasized text-pill'
                : 'rounded-pill bg-quinary px-3 py-1 type-callout text-secondary'
            }
          >
            Private
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function SoundCloudLibraryPage({ section }: { section: LibrarySection }) {
  const extension = useExtension();
  const scAuth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const scUserId = scAuth.state === 'ready' ? scAuth.auth.user?.id ?? null : null;
  const [createOpen, setCreateOpen] = useState(false);

  const history = useSoundCloudHistory(scSignedIn && section === 'recent');
  const pendingHistoryCount = useSoundCloudLocalHistory((s) =>
    scUserId ? Object.keys(s.pendingByUser[scUserId] ?? {}).length : 0,
  );
  const [retryingHistory, setRetryingHistory] = useState(false);
  const following = useInfiniteSoundCloudUserFollowings(scUserId, 30, scSignedIn && section === 'artists');
  const reposts = useInfiniteSoundCloudReposts(35, scSignedIn && section === 'albums');
  const liked = useInfiniteSoundCloudLikedTracks(50, scSignedIn && section === 'songs');
  const playlists = useSoundCloudPlaylists(section === 'playlists');

  const title = SC_SECTION_TITLES[section];

  if (extension.state === 'missing') {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <NeedsExtension what="SoundCloud" />
      </>
    );
  }

  if (scAuth.state === 'checking') {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <PlainSkeleton />
      </>
    );
  }
  if (scAuth.state === 'unavailable') {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <EmptyState title="Update the extension" detail="This version of the BitChord extension doesn’t include SoundCloud yet." />
      </>
    );
  }
  if (!scSignedIn) {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <div className="mt-4">
          <SoundCloudAccountBanner showLikedLink={false} />
        </div>
      </>
    );
  }

  if (section === 'recent') {
    if (history.isError && !history.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <LoadError error={history.error} onRetry={() => void history.refetch()} />
        </>
      );
    }
    if (!history.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <PlainSkeleton />
        </>
      );
    }
    const tracks = history.data.map((t, i) => soundCloudTrackToTrack(t, i + 1));
    const source = { title, type: 'library' as const, id: 'sc:recent' };
    const context = { source };
    return (
      <>
        <PageHeader
          title={title}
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
              <CatalogSwitcher className="sm:hidden" />
            </div>
          }
        />
        {pendingHistoryCount > 0 && scUserId && (
          <div className="mx-(--body-gutter) mt-3 mb-2 flex items-center justify-between gap-3 rounded-[12px] border border-divider bg-quinary px-3.5 py-2 type-callout text-secondary" role="status">
            <span>
              {pendingHistoryCount} {pendingHistoryCount === 1 ? 'play' : 'plays'} didn’t sync to SoundCloud history.
            </span>
            <button
              type="button"
              disabled={retryingHistory}
              onClick={async () => {
                setRetryingHistory(true);
                try {
                  const res = await retryPendingSoundCloudPlays(scUserId);
                  if (res.failed === 0) toast(`Synced ${res.synced} ${res.synced === 1 ? 'play' : 'plays'}`);
                  else toast(`Synced ${res.synced}; ${res.failed} still pending`);
                } finally {
                  setRetryingHistory(false);
                }
              }}
              className="shrink-0 rounded-pill bg-quaternary px-3 py-1 type-caption-1 font-semibold text-primary hover:bg-tertiary/35 disabled:opacity-50"
            >
              {retryingHistory ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
        {tracks.length > 0 ? (
          <div className={seeAllTracks}>
            <TrackList tracks={tracks} variant="playlist" source={source} />
          </div>
        ) : (
          <EmptyState title="No listening history yet" detail="Tracks you play on SoundCloud appear here." />
        )}
      </>
    );
  }

  if (section === 'artists') {
    if (!scUserId) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <EmptyState title="Account unavailable" detail="Couldn’t determine your SoundCloud user ID. Refresh your account and try again." />
        </>
      );
    }
    if (following.isError && !following.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <LoadError error={following.error} onRetry={() => void following.refetch()} />
        </>
      );
    }
    if (!following.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <PlainSkeleton />
        </>
      );
    }
    const seenUsers = new Set<string>();
    const items = following.data.pages
      .flatMap((p) => p.users)
      .filter((u) => !seenUsers.has(u.id) && seenUsers.add(u.id))
      .map(soundCloudUserToMusicItem);
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        {items.length > 0 ? (
          <>
            <ul className={seeAllGrid}>
              {items.map((item, i) => (
                <li key={item.id}>
                  <CircleLockup item={item} eager={i < 15} />
                </li>
              ))}
            </ul>
            <LoadMoreFooter
              hasNextPage={following.hasNextPage}
              isFetchingNextPage={following.isFetchingNextPage}
              isError={following.isFetchNextPageError}
              onLoadMore={() => void following.fetchNextPage()}
            />
          </>
        ) : (
          <EmptyState title="Not following anyone yet" detail="Artists you follow on SoundCloud appear here." />
        )}
      </>
    );
  }

  if (section === 'albums') {
    if (reposts.isError && !reposts.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <LoadError error={reposts.error} onRetry={() => void reposts.refetch()} />
        </>
      );
    }
    if (!reposts.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <PlainSkeleton />
        </>
      );
    }
    const seenTracks = new Set<string>();
    const seenPlaylists = new Set<string>();
    const tracks = reposts.data.pages
      .flatMap((p) => p.tracks)
      .filter((t) => !seenTracks.has(t.id) && seenTracks.add(t.id))
      .map((t, i) => soundCloudTrackToTrack(t, i + 1));
    const grid = reposts.data.pages
      .flatMap((p) => p.playlists)
      .filter((pl) => !seenPlaylists.has(pl.id) && seenPlaylists.add(pl.id))
      .map(soundCloudPlaylistToMusicItem);
    const source = { title, type: 'library' as const, id: 'sc:reposts' };
    const context = { source };
    return (
      <>
        <PageHeader
          title={title}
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
              <CatalogSwitcher className="sm:hidden" />
            </div>
          }
        />
        {!tracks.length && !grid.length && (
          <EmptyState title="No reposts yet" detail="Tracks and playlists you repost on SoundCloud appear here." />
        )}
        {grid.length > 0 && (
          <section className="mt-6" aria-label="Playlists & Albums">
            <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">Playlists &amp; Albums</h2>
            <ul className={seeAllGrid}>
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
            <TrackList tracks={tracks} variant="playlist" source={source} />
          </section>
        )}
        {(grid.length > 0 || tracks.length > 0) && (
          <LoadMoreFooter
            hasNextPage={reposts.hasNextPage}
            isFetchingNextPage={reposts.isFetchingNextPage}
            isError={reposts.isFetchNextPageError}
            onLoadMore={() => void reposts.fetchNextPage()}
          />
        )}
      </>
    );
  }

  if (section === 'songs') {
    if (liked.isError && !liked.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <LoadError error={liked.error} onRetry={() => void liked.refetch()} />
        </>
      );
    }
    if (!liked.data) {
      return (
        <>
          <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
          <PlainSkeleton />
        </>
      );
    }
    const seenTracks = new Set<string>();
    const tracks = liked.data.pages
      .flatMap((p) => p.tracks ?? [])
      .filter((t) => !seenTracks.has(t.id) && seenTracks.add(t.id))
      .map((t, i) => soundCloudTrackToTrack(t, i + 1));
    const source = { title, type: 'playlist' as const, id: 'soundcloud:likes' };
    const context = { source };
    return (
      <>
        <PageHeader
          title={title}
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
              <CatalogSwitcher className="sm:hidden" />
            </div>
          }
        />
        {tracks.length > 0 ? (
          <div className={seeAllTracks}>
            <TrackList tracks={tracks} variant="playlist" source={source} />
            <LoadMoreFooter
              hasNextPage={liked.hasNextPage}
              isFetchingNextPage={liked.isFetchingNextPage}
              isError={liked.isFetchNextPageError}
              onLoadMore={() => void liked.fetchNextPage()}
            />
          </div>
        ) : (
          <EmptyState title="No liked tracks yet" detail="Tracks you like on SoundCloud appear here." />
        )}
      </>
    );
  }

  if (section === 'made-for-you') {
    return <SoundCloudStreamView title={title} />;
  }

  // 'playlists'
  if (playlists.isError && !playlists.data) {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <LoadError error={playlists.error} onRetry={() => void playlists.refetch()} />
      </>
    );
  }
  if (!playlists.data) {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <PlainSkeleton />
      </>
    );
  }
  const items = playlists.data.map(soundCloudPlaylistToMusicItem);
  return (
    <>
      <PageHeader
        title={title}
        right={
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-pill-bg px-3.5 type-callout-emphasized text-pill hover:opacity-90"
            >
              <Plus size={15} strokeWidth={2.3} />
              <span>New Playlist</span>
            </button>
            <CatalogSwitcher className="sm:hidden" />
          </div>
        }
      />
      {items.length > 0 ? (
        <ul className={seeAllGrid}>
          {items.map((item) => (
            <li key={item.id}>
              <SquareLockup item={item} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No playlists yet" detail="Create a SoundCloud playlist or like playlists to see them here." />
      )}
      {createOpen && <CreateSoundCloudPlaylistDialog onClose={() => setCreateOpen(false)} />}
    </>
  );
}

/** Asks for the next page when [target] scrolls into view. */
function useLoadMore(onVisible: (() => void) | null) {
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = target.current;
    if (!node || !onVisible) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && onVisible(), {
      rootMargin: '600px 0px',
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [onVisible]);
  return target;
}

function YouTubeLibraryPage({ section }: { section: LibrarySection }) {
  const { missing } = useYouTubeReady();
  const auth = useYtAuth();
  const signedIn = useSignedIn();
  const library = useLibrary(section);
  const loadMore = useLoadMore(
    library.hasNextPage && !library.isFetchingNextPage && !library.isFetchNextPageError
      ? () => void library.fetchNextPage()
      : null,
  );

  const title = LIBRARY_SECTIONS[section].title;
  if (missing) return <NeedsExtension what="your library" />;
  if (auth.state === 'ready' && !signedIn) {
    return (
      <>
        <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
        <EmptyState
          title="Sign in to see your library"
          detail={
            config.desktop
              ? 'Sign in to YouTube Music from the sidebar to see your library.'
              : 'BitChord uses the YouTube Music account this browser is signed in to. Sign in on music.youtube.com, then come back.'
          }
        />
      </>
    );
  }
  if (library.isError && !library.data) return <LoadError error={library.error} onRetry={() => void library.refetch()} />;
  if (!library.data) return <PlainSkeleton />;

  const grid = library.data.pages.flatMap((page) => page.data.grid);
  const tracks = library.data.pages.flatMap((page) => page.data.tracks);
  return (
    <>
      <PageHeader title={title} right={<CatalogSwitcher className="sm:hidden" />} />
      {!grid.length && !tracks.length && <EmptyState title="Nothing here yet" />}
      {grid.length > 0 && (
        <ul className={seeAllGrid} data-wide={grid.every((i) => i.wide) || undefined}>
          {grid.map((item, i) => (
            <li key={`${item.id}-${i}`}>
              {item.kind === 'artist' ? (
                <CircleLockup item={item} />
              ) : item.wide ? (
                <VideoLockup item={item} />
              ) : (
                <SquareLockup item={item} />
              )}
            </li>
          ))}
        </ul>
      )}
      {tracks.length > 0 && (
        <div className={seeAllTracks}>
          <TrackList
            tracks={tracks}
            variant="playlist"
            source={{ title, type: 'library', id: section }}
            onNearEnd={
              library.hasNextPage && !library.isFetchingNextPage && !library.isFetchNextPageError
                ? () => void library.fetchNextPage()
                : undefined
            }
          />
        </div>
      )}
      {grid.length > 0 && <div ref={loadMore} aria-hidden="true" />}
      {library.isFetchNextPageError && <LoadMoreError onRetry={() => void library.fetchNextPage()} />}
    </>
  );
}

/** A library section (prompt §5.3): Recently Played, Artists, Albums, Songs, Made for You, All Playlists. */
export default function LibraryPage() {
  const section = useParams().section ?? '';
  const catalog = useEffectiveCatalogSource();
  if (!isLibrarySection(section)) return <Navigate to="/home" replace />;
  return catalog === 'soundcloud' ? <SoundCloudLibraryPage section={section} /> : <YouTubeLibraryPage section={section} />;
}
