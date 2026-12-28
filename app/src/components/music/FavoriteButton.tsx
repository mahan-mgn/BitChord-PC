import { Heart } from 'lucide-react';
import { StarFilledIcon, StarIcon } from '@/components/icons/Transport';
import { useLikeStatus, useSetLiked, useSignedIn } from '@/data/music/queries';
import { soundCloudTrackIdOf } from '@/data/soundcloud/api';
import { useSetSoundCloudTrackLike, useSoundCloudLibraryState } from '@/data/soundcloud/queries';
import { useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { toast } from '@/state/toast';

interface FavoriteButtonProps {
  videoId: string | null;
  className?: string;
  size?: number;
}

function SoundCloudFavoriteButton({
  trackId,
  className,
  size = 18,
}: {
  trackId: string;
  className?: string;
  size?: number;
}) {
  const scSignedIn = useSoundCloudSignedIn();
  const libraryState = useSoundCloudLibraryState();
  const setLike = useSetSoundCloudTrackLike();
  if (!scSignedIn) return null;
  const liked = (libraryState.data?.likedTrackIds ?? []).includes(trackId);
  return (
    <button
      className={className}
      aria-label={liked ? 'Unlike on SoundCloud' : 'Like on SoundCloud'}
      aria-pressed={liked}
      disabled={libraryState.isPending}
      onClick={(event) => {
        event.stopPropagation();
        setLike.mutate(
          { trackId, liked: !liked },
          {
            onError: (err) => {
              const msg = err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud likes';
              toast(msg);
            },
          },
        );
      }}
    >
      <Heart size={Math.max(15, size - 2)} strokeWidth={2.1} className={liked ? 'fill-[#ff5500] text-[#ff5500]' : undefined} />
    </button>
  );
}

/**
 * Apple's Favorite star, backed by YouTube Music's like or SoundCloud's track like.
 */
export function FavoriteButton({ videoId, className, size = 18 }: FavoriteButtonProps) {
  const scTrackId = videoId ? soundCloudTrackIdOf(videoId) : null;
  const signedIn = useSignedIn();
  const status = useLikeStatus(scTrackId ? null : videoId);
  const setLiked = useSetLiked();

  if (scTrackId) {
    return <SoundCloudFavoriteButton trackId={scTrackId} className={className} size={size} />;
  }
  if (!signedIn || !videoId) return null;
  const liked = status.data === 'LIKE';
  return (
    <button
      className={className}
      aria-label={liked ? 'Unfavorite' : 'Favorite'}
      aria-pressed={liked}
      disabled={status.isPending}
      onClick={(event) => {
        event.stopPropagation();
        setLiked.mutate({ videoId, liked: !liked });
      }}
    >
      {liked ? <StarFilledIcon size={size} /> : <StarIcon size={size} />}
    </button>
  );
}
