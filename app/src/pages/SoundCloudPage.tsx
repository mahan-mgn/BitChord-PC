import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { CategoryTiles } from '@/components/music/CategoryTiles';
import { SquareLockup } from '@/components/music/Lockups';
import { Shelves, TrackShelf } from '@/components/music/ShelfView';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import { StreamInlineAlert } from '@/components/music/soundCloudStreamShared';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import type { MusicItem, Shelf } from '@/data/music/types';
import {
  collectSoundCloudStream,
  filterVisibleSoundCloudTracks,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { soundCloudCategoryGroups } from '@/data/soundcloud/catalog';
import {
  useInfiniteSoundCloudStreamFeed,
  useSoundCloudCharts,
  useSoundCloudLibraryState,
  useSoundCloudPlaylists,
  useSoundCloudSelections,
} from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth } from '@/extension/useSoundCloudAuth';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { ShelfSkeleton } from '@/skeletons/ShelfSkeleton';
import { seeAllGrid } from './pageStyles';

export default function SoundCloudPage() {
  const extension = useExtension();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const auth = useSoundCloudAuth();
  const playlists = useSoundCloudPlaylists();
  const libraryState = useSoundCloudLibraryState();
  const stream = useInfiniteSoundCloudStreamFeed(35);
  const topCharts = useSoundCloudCharts('top', 'soundcloud:genres:all-music', 24);
  const selections = useSoundCloudSelections();

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  if (auth.state === 'checking') return <PlainSkeleton />;
  if (auth.state === 'unavailable') {
    return (
      <>
        <PageHeader title="SoundCloud" />
        <EmptyState title="Update the extension" detail="This version of the BitChord extension doesn’t include SoundCloud yet." />
      </>
    );
  }

  const myUserId = auth.auth.user?.id ?? null;
  const myUserName = auth.auth.user?.name ?? null;
  const followedUserIds =
    libraryState.data && !libraryState.data.followingTruncated ? libraryState.data.followingIds : null;
  const playlistItems: MusicItem[] = (playlists.data ?? []).map(soundCloudPlaylistToMusicItem);
  const streamTracks = collectSoundCloudStream(stream.data?.pages ?? [], hidePreviews, {
    currentUserId: myUserId,
    currentUserName: myUserName,
    followedUserIds,
  }).tracks
    .slice(0, 20)
    .map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const chartTracks = filterVisibleSoundCloudTracks(topCharts.data?.tracks ?? [], hidePreviews)
    .map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const selectionShelves: Shelf[] = (selections.data ?? [])
    .filter((s) => s.playlists.length > 0)
    .map((s) => ({
      title: s.title,
      strapline: s.description,
      layout: 'square' as const,
      items: s.playlists.map(soundCloudPlaylistToMusicItem),
      seeAll: null,
    }));

  return (
    <>
      <PageHeader title="SoundCloud" right={<CatalogSwitcher className="sm:hidden" />} />
      <div className="mt-4">
        <SoundCloudAccountBanner />
      </div>
      {auth.auth.signedIn && stream.isError && !stream.data && (
        <section className="mx-(--body-gutter) mt-6" aria-label="Stream · Following">
          <h2 className="mb-3 type-title-2-emphasized">Stream · Following</h2>
          <StreamInlineAlert
            message={`Couldn’t load Stream · Following: ${stream.error instanceof Error ? stream.error.message : String(stream.error)}`}
            onRetry={() => void stream.refetch()}
            retrying={stream.isFetching}
          />
        </section>
      )}
      {auth.auth.signedIn && streamTracks.length > 0 && (
        <TrackShelf
          title="Stream · Following"
          to="/soundcloud/stream"
          tracks={streamTracks}
          source={SOUNDCLOUD_STREAM_SOURCE}
          flow="row"
        />
      )}
      {auth.auth.signedIn && playlists.isError && !playlists.data && (
        <section className="mx-(--body-gutter) mb-8" aria-label="Your Playlists">
          <h2 className="mb-3 type-title-2-emphasized">Your Playlists</h2>
          <StreamInlineAlert
            message={`Couldn’t load your playlists: ${playlists.error instanceof Error ? playlists.error.message : String(playlists.error)}`}
            onRetry={() => void playlists.refetch()}
            retrying={playlists.isFetching}
          />
        </section>
      )}
      {auth.auth.signedIn && playlistItems.length > 0 && (
        <section className="mb-8" aria-label="Your Playlists">
          <h2 className="mx-(--body-gutter) mb-3 type-title-2-emphasized">Your Playlists</h2>
          <ul className={seeAllGrid}>
            {playlistItems.map((item) => (
              <li key={item.id}>
                <SquareLockup item={item} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {topCharts.isError && !topCharts.data ? (
        <LoadError error={topCharts.error} onRetry={() => void topCharts.refetch()} />
      ) : chartTracks.length > 0 && (
        <TrackShelf
          title="Top Charts · All Music"
          to="/soundcloud/genre/chart_top_all"
          tracks={chartTracks}
          source={{ title: 'Top Charts · All Music', type: 'playlist', id: 'sc:genre:chart_top_all' }}
        />
      )}
      {selections.isError && !selections.data ? (
        <LoadError error={selections.error} onRetry={() => void selections.refetch()} />
      ) : !selections.data ? (
        <ShelfSkeleton kind="square" />
      ) : (
        <Shelves shelves={selectionShelves} />
      )}
      <CategoryTiles groups={soundCloudCategoryGroups()} />
    </>
  );
}
