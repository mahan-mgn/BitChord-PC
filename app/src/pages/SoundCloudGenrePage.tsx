import { Shuffle } from 'lucide-react';
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { PlayIcon } from '@/components/icons/Transport';
import { detailButton } from '@/components/music/DetailHeader';
import { Shelves } from '@/components/music/ShelfView';
import { EmptyState, LoadError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { playList, shuffleList } from '@/components/music/play';
import type { Shelf } from '@/data/music/types';
import {
  filterVisibleSoundCloudTracks,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { findSoundCloudGenreSpec } from '@/data/soundcloud/catalog';
import { useInfiniteSoundCloudCharts, useSoundCloudSearch } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';

export default function SoundCloudGenrePage() {
  const id = decodeURIComponent(useParams().id ?? 'all-music');
  const extension = useExtension();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const spec = findSoundCloudGenreSpec(id);
  const topChart = useInfiniteSoundCloudCharts(spec.kind, spec.genreUrn, 50);
  const playlists = useSoundCloudSearch(spec.searchTerm, 'playlists', 15);

  const tracks = useMemo(() => {
    const pages = topChart.data?.pages ?? [];
    const seen = new Set<string>();
    const raw = [];
    for (const page of pages) {
      for (const t of page.tracks) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        raw.push(t);
      }
    }
    return filterVisibleSoundCloudTracks(raw, hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1));
  }, [topChart.data, hidePreviews]);

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  if (topChart.isError && !topChart.data) {
    return (
      <>
        <PageHeader title={spec.title} back fallback="/new" />
        <LoadError error={topChart.error} onRetry={() => void topChart.refetch()} />
      </>
    );
  }
  if (!topChart.data) return <PlainSkeleton />;

  const source = { title: spec.title, type: 'playlist' as const, id: `sc:genre:${spec.id}` };
  const context = { source };

  const playlistItems = (playlists.data?.playlists ?? []).map(soundCloudPlaylistToMusicItem);
  const shelves: Shelf[] = playlistItems.length
    ? [{ title: `${spec.title} Playlists`, strapline: null, layout: 'square', items: playlistItems, seeAll: null }]
    : [];

  return (
    <>
      <PageHeader
        title={spec.title}
        back
        fallback="/new"
        right={
          tracks.length > 0 ? (
            <div className="flex items-center gap-2">
              <button className={detailButton.circle} aria-label="Shuffle" onClick={() => shuffleList(tracks, context)}>
                <Shuffle size={17} strokeWidth={2} />
              </button>
              <button className={detailButton.pill} onClick={() => playList(tracks, 0, context)}>
                <PlayIcon size={17} />
                <span>Play</span>
              </button>
            </div>
          ) : undefined
        }
      />
      {tracks.length > 0 ? (
        <section className="mt-4 mb-8" aria-label={spec.title}>
          <TrackList tracks={tracks} variant="playlist" source={source} />
          <LoadMoreFooter
            hasNextPage={topChart.hasNextPage}
            isFetchingNextPage={topChart.isFetchingNextPage}
            isError={topChart.isFetchNextPageError}
            onLoadMore={() => void topChart.fetchNextPage()}
          />
        </section>
      ) : (
        <EmptyState title="No tracks found" detail={`Nothing available in ${spec.title} right now.`} />
      )}
      {shelves.length > 0 && <Shelves shelves={shelves} />}
    </>
  );
}
