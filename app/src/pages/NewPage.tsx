import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { CatalogSwitcher } from '@/components/music/CatalogSwitcher';
import { CategoryTiles } from '@/components/music/CategoryTiles';
import { Shelves, TrackShelf } from '@/components/music/ShelfView';
import { LoadError, NeedsExtension } from '@/components/music/States';
import { useExplore, useYouTubeReady } from '@/data/music/queries';
import type { Shelf } from '@/data/music/types';
import {
  filterVisibleSoundCloudTracks,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { soundCloudCategoryGroups } from '@/data/soundcloud/catalog';
import { useSoundCloudCharts, useSoundCloudSelections } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { NewSkeleton } from '@/skeletons/PageSkeletons';
import { useEffectiveCatalogSource } from '@/state/catalog';

function SoundCloudExploreFeed() {
  const extension = useExtension();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const topAll = useSoundCloudCharts('top', 'soundcloud:genres:all-music', 32);
  const trendingAll = useSoundCloudCharts('trending', 'soundcloud:genres:all-music', 32);
  const electronic = useSoundCloudCharts('top', 'soundcloud:genres:electronic', 24);
  const hiphop = useSoundCloudCharts('top', 'soundcloud:genres:hiphoprap', 24);
  const selections = useSoundCloudSelections();

  if (extension.state === 'missing') {
    return (
      <>
        <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
        <NeedsExtension what="SoundCloud" />
      </>
    );
  }
  if (
    topAll.isError &&
    !topAll.data &&
    trendingAll.isError &&
    !trendingAll.data &&
    selections.isError &&
    !selections.data
  ) {
    return (
      <>
        <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
        <LoadError
          error={topAll.error ?? trendingAll.error}
          onRetry={() => {
            void topAll.refetch();
            void trendingAll.refetch();
            void selections.refetch();
          }}
        />
      </>
    );
  }
  if (!topAll.data && !topAll.isError && !trendingAll.data && !trendingAll.isError) return <NewSkeleton />;

  const topTracks = filterVisibleSoundCloudTracks(topAll.data?.tracks ?? [], hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const trendingTracks = filterVisibleSoundCloudTracks(trendingAll.data?.tracks ?? [], hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const electronicTracks = filterVisibleSoundCloudTracks(electronic.data?.tracks ?? [], hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  const hiphopTracks = filterVisibleSoundCloudTracks(hiphop.data?.tracks ?? [], hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1));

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
      <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
      {topTracks.length > 0 && (
        <TrackShelf
          title="Top Charts · All Music"
          to="/soundcloud/genre/chart_top_all"
          tracks={topTracks}
          source={{ title: 'Top Charts · All Music', type: 'playlist', id: 'sc:genre:chart_top_all' }}
        />
      )}
      {trendingTracks.length > 0 && (
        <TrackShelf
          title="New & Hot · All Music"
          to="/soundcloud/genre/chart_trending_all"
          tracks={trendingTracks}
          source={{ title: 'New & Hot · All Music', type: 'playlist', id: 'sc:genre:chart_trending_all' }}
        />
      )}
      {electronicTracks.length > 0 && (
        <TrackShelf
          title="Top Charts · Electronic"
          to="/soundcloud/genre/chart_top_electronic"
          tracks={electronicTracks}
          source={{ title: 'Top Charts · Electronic', type: 'playlist', id: 'sc:genre:chart_top_electronic' }}
        />
      )}
      {hiphopTracks.length > 0 && (
        <TrackShelf
          title="Top Charts · Hip-Hop & Rap"
          to="/soundcloud/genre/chart_top_hiphop"
          tracks={hiphopTracks}
          source={{ title: 'Top Charts · Hip-Hop & Rap', type: 'playlist', id: 'sc:genre:chart_top_hiphop' }}
        />
      )}
      {selectionShelves.length > 0 && <Shelves shelves={selectionShelves} />}
      <CategoryTiles groups={soundCloudCategoryGroups()} />
    </>
  );
}

function YouTubeExploreFeed() {
  const { missing } = useYouTubeReady();
  const explore = useExplore();

  if (missing) {
    return (
      <>
        <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
        <NeedsExtension />
      </>
    );
  }
  if (explore.isError) {
    return (
      <>
        <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
        <LoadError error={explore.error} onRetry={() => void explore.refetch()} />
      </>
    );
  }
  if (!explore.data) return <NewSkeleton />;
  return (
    <>
      <PageHeader title="New" right={<CatalogSwitcher className="sm:hidden" />} />
      <Shelves shelves={explore.data} />
    </>
  );
}

/** New / Explore: charts, selections, and genres for whichever catalog is active. */
export default function NewPage() {
  const catalog = useEffectiveCatalogSource();
  return catalog === 'soundcloud' ? <SoundCloudExploreFeed /> : <YouTubeExploreFeed />;
}
