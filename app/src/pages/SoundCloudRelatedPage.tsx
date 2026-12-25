import { Radio, Shuffle } from 'lucide-react';
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { detailButton } from '@/components/music/DetailHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { playList, shuffleList } from '@/components/music/play';
import { filterVisibleSoundCloudTracks, soundCloudTrackToTrack } from '@/data/soundcloud/api';
import { useSoundCloudRelated, useSoundCloudTrackDetails } from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { usePlayer } from '@/state/player';
import { toast } from '@/state/toast';

export default function SoundCloudRelatedPage() {
  const trackId = decodeURIComponent(useParams().id ?? '');
  const extension = useExtension();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const seedQuery = useSoundCloudTrackDetails(trackId || null);
  const relatedQuery = useSoundCloudRelated(trackId || null);

  const seedTrack = useMemo(
    () => (seedQuery.data ? soundCloudTrackToTrack(seedQuery.data) : null),
    [seedQuery.data],
  );
  const relatedTracks = useMemo(
    () => filterVisibleSoundCloudTracks(relatedQuery.data ?? [], hidePreviews).map((t, i) => soundCloudTrackToTrack(t, i + 1)),
    [relatedQuery.data, hidePreviews],
  );

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  if (relatedQuery.isError && !relatedQuery.data) {
    return (
      <>
        <PageHeader title="Related Tracks" back fallback="/home" />
        <LoadError error={relatedQuery.error} onRetry={() => void relatedQuery.refetch()} />
      </>
    );
  }
  if (!relatedQuery.data) return <PlainSkeleton />;

  const pageTitle = seedTrack ? `Related to ${seedTrack.title}` : 'Related Tracks';
  const source = { title: pageTitle, type: 'playlist' as const, id: `sc:related:${trackId}` };
  const context = { source, fallbackArtwork: seedTrack?.thumbnail ?? null };

  return (
    <>
      <PageHeader
        title="Related Tracks"
        back
        fallback="/home"
        right={
          relatedTracks.length > 0 ? (
            <div className="flex items-center gap-2">
              {seedTrack && (
                <button
                  type="button"
                  className={detailButton.circle}
                  aria-label="Start radio"
                  title="Start radio"
                  onClick={() =>
                    void usePlayer
                      .getState()
                      .startRadio(seedTrack)
                      .catch(() => toast('Couldn’t start a radio for this song'))
                  }
                >
                  <Radio size={17} strokeWidth={2} />
                </button>
              )}
              <button
                type="button"
                className={detailButton.circle}
                aria-label="Shuffle"
                onClick={() => shuffleList(relatedTracks, context)}
              >
                <Shuffle size={17} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={detailButton.pill}
                onClick={() => playList(relatedTracks, 0, context)}
              >
                <PlayIcon size={17} />
                <span>Play</span>
              </button>
            </div>
          ) : undefined
        }
      />

      {seedTrack && (
        <div className="mx-(--body-gutter) mt-3 mb-5 flex items-center gap-3.5 rounded-[14px] border border-divider bg-quinary/45 p-3">
          <div className="size-14 shrink-0 overflow-hidden rounded-[10px]">
            <Artwork src={seedTrack.thumbnail} displayWidth={128} aspect={1} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="type-caption-1 text-secondary">Because you picked</div>
            <div className="truncate type-body-emphasized text-primary">{seedTrack.title}</div>
            <div className="truncate type-callout text-secondary">
              {seedTrack.artists[0]?.id ? (
                <PrefetchLink
                  to={`/soundcloud/artist/${encodeURIComponent(seedTrack.artists[0].id.replace(/^sc:/, ''))}`}
                  className="hover:underline"
                >
                  {seedTrack.artists.map((a) => a.name).join(', ')}
                </PrefetchLink>
              ) : (
                seedTrack.artists.map((a) => a.name).join(', ')
              )}
            </div>
          </div>
        </div>
      )}

      {relatedTracks.length > 0 ? (
        <section className="mb-10" aria-label="Related tracks">
          <TrackList tracks={relatedTracks} variant="playlist" source={source} />
        </section>
      ) : (
        <EmptyState title="No related tracks" detail="SoundCloud didn’t return similar tracks for this song." />
      )}
    </>
  );
}
