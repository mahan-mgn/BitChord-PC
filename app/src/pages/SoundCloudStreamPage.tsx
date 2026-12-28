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
          <TrackList tracks={tracks} variant="playlist" source={{ title: 'SoundCloud Stream', type: 'library', id: 'sc:stream' }} />
        </section>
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
