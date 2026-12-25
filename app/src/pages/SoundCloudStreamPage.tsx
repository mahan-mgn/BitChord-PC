import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { SquareLockup } from '@/components/music/Lockups';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import { EmptyState, LoadError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import {
  filterVisibleSoundCloudTracks,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { useInfiniteSoundCloudStreamFeed } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { seeAllGrid, seeAllTracks } from './pageStyles';

export default function SoundCloudStreamPage() {
  const extension = useExtension();
  const auth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const stream = useInfiniteSoundCloudStreamFeed(35, scSignedIn);

  if (extension.state === 'missing') {
    return (
      <>
        <PageHeader title="SoundCloud Stream" back fallback="/soundcloud" />
        <NeedsExtension what="SoundCloud" />
      </>
    );
  }
  if (auth.state === 'checking') return <PlainSkeleton />;
  if (auth.state === 'unavailable') {
    return (
      <>
        <PageHeader title="SoundCloud Stream" back fallback="/soundcloud" />
        <EmptyState title="Update the extension" detail="This version of the BitChord extension doesn’t include SoundCloud yet." />
      </>
    );
  }
  if (!scSignedIn) {
    return (
      <>
        <PageHeader title="SoundCloud Stream" back fallback="/soundcloud" right={<CatalogSwitcher className="sm:hidden" />} />
        <div className="mt-4">
          <SoundCloudAccountBanner showLikedLink={false} />
        </div>
      </>
    );
  }
  if (stream.isError && !stream.data) {
    return (
      <>
        <PageHeader title="SoundCloud Stream" back fallback="/soundcloud" />
        <LoadError error={stream.error} onRetry={() => void stream.refetch()} />
      </>
    );
  }
  if (!stream.data) return <PlainSkeleton />;

  const seenTracks = new Set<string>();
  const seenPlaylists = new Set<string>();
  const tracks = filterVisibleSoundCloudTracks(
    stream.data.pages
      .flatMap((p) => p.tracks)
      .filter((t) => !seenTracks.has(t.id) && seenTracks.add(t.id)),
    hidePreviews,
  ).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const grid = stream.data.pages
    .flatMap((p) => p.playlists)
    .filter((pl) => !seenPlaylists.has(pl.id) && seenPlaylists.add(pl.id))
    .map(soundCloudPlaylistToMusicItem);

  return (
    <>
      <PageHeader title="SoundCloud Stream" back fallback="/soundcloud" right={<CatalogSwitcher className="sm:hidden" />} />
      {!tracks.length && !grid.length && (
        <EmptyState
          title="Your Stream is empty"
          detail="Follow SoundCloud artists to see their latest uploads and reposts here."
        />
      )}
      {grid.length > 0 && (
        <ul className={seeAllGrid}>
          {grid.map((item) => (
            <li key={item.id}>
              <SquareLockup item={item} />
            </li>
          ))}
        </ul>
      )}
      {tracks.length > 0 && (
        <div className={seeAllTracks}>
          <TrackList tracks={tracks} variant="playlist" source={{ title: 'SoundCloud Stream', type: 'library', id: 'sc:stream' }} />
        </div>
      )}
      {(grid.length > 0 || tracks.length > 0) && (
        <LoadMoreFooter
          hasNextPage={stream.hasNextPage}
          isFetchingNextPage={stream.isFetchingNextPage}
          isError={stream.isFetchNextPageError}
          onLoadMore={() => void stream.fetchNextPage()}
        />
      )}
    </>
  );
}
