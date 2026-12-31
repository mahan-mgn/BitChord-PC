import type { SoundCloudTrack } from '@bitchord/shared/bridge';
import {
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Heart,
  Link2,
  Plus,
  Radio,
  Repeat2,
  ShoppingBag,
} from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useAddons } from '@/addons/store';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { DescriptionText } from '@/components/music/DescriptionText';
import { detailButton } from '@/components/music/DetailHeader';
import { EmptyState, LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { formatDuration } from '@/components/music/links';
import { playList } from '@/components/music/play';
import { formatTimestampTag, soundCloudTimestampUrl } from '@/components/music/TrackMenu';
import { compactCount } from '@/data/music/songInfo';
import {
  filterVisibleSoundCloudTracks,
  formatSoundCloudLicense,
  parseSoundCloudTags,
  soundCloudTrackKey,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import {
  useSetSoundCloudFollow,
  useSetSoundCloudTrackLike,
  useSetSoundCloudTrackRepost,
  useSoundCloudLibraryState,
  useSoundCloudRelated,
  useSoundCloudTrackDetails,
} from '@/data/soundcloud/queries';
import { desktop } from '@/desktop';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { SoundCloudCommentsPanel } from '@/shell/SoundCloudCommentsPanel';
import { PlainSkeleton } from '@/skeletons/PageSkeletons';
import { setCatalogSource } from '@/state/catalog';
import { getAudio, getPlayhead, usePlayer } from '@/state/player';
import { copyText, toast } from '@/state/toast';

function isoDateLabel(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const match = /^\d{4}-\d{2}-\d{2}/.exec(trimmed);
  return match ? match[0] : trimmed;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

interface SpecRow {
  label: string;
  value: string;
  copyable?: boolean;
}

function SpecList({ rows }: { rows: SpecRow[] }) {
  return (
    <dl className="divide-y divide-divider">
      {rows.map((row) => (
        <div key={row.label} className="flex items-start justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
          <dt className="w-[116px] shrink-0 type-callout text-secondary sm:w-[126px]">{row.label}</dt>
          <dd className="min-w-0 flex-1 text-right type-callout text-primary break-words select-text">
            {row.copyable ? (
              <span className="inline-flex max-w-full items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyText(row.value, `${row.label} copied`)}
                  aria-label={`Copy ${row.label}`}
                  className="shrink-0 rounded-full p-1 text-secondary transition-colors hover:bg-quaternary hover:text-primary"
                >
                  <Copy size={13} />
                </button>
                <span className="min-w-0 truncate" title={row.value}>{row.value}</span>
              </span>
            ) : (
              row.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function openExternalUrl(url: string): void {
  if (desktop?.openExternal) {
    desktop.openExternal(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function BehindTrackContent({ scTrack, trackId }: { scTrack: SoundCloudTrack; trackId: string }) {
  const navigate = useNavigate();
  const hidePreviews = useAddons((s) => s.hideSoundCloudPreviews);
  const scAuth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const scMeId = scAuth.state === 'ready' ? scAuth.auth.user?.id ?? null : null;
  const isOwnArtist = Boolean(scMeId && scTrack.artistId && scMeId === scTrack.artistId);
  const libraryState = useSoundCloudLibraryState();
  const setLike = useSetSoundCloudTrackLike();
  const setRepost = useSetSoundCloudTrackRepost();
  const setFollow = useSetSoundCloudFollow();
  const relatedQuery = useSoundCloudRelated(trackId);
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const seek = usePlayer((s) => s.seek);
  const [descExpanded, setDescExpanded] = useState(false);

  const tint = useArtworkColor(scTrack.artworkUrl);
  usePageTint(tint);

  const track = useMemo(() => soundCloudTrackToTrack(scTrack), [scTrack]);
  const key = soundCloudTrackKey(scTrack.id);
  const isPlayingCurrent = nowPlaying?.videoId === key;
  const libraryKnown = Boolean(libraryState.data) && !libraryState.isError;
  const liked = (libraryState.data?.likedTrackIds ?? []).includes(scTrack.id);
  const reposted = (libraryState.data?.repostedTrackIds ?? []).includes(scTrack.id);
  const following = Boolean(scTrack.artistId && (libraryState.data?.followingIds ?? []).includes(scTrack.artistId));

  const tags = useMemo(() => parseSoundCloudTags(scTrack.tagList), [scTrack.tagList]);
  const relatedTracks = useMemo(
    () =>
      filterVisibleSoundCloudTracks(relatedQuery.data ?? [], hidePreviews).map((t, i) =>
        soundCloudTrackToTrack(t, i + 1),
      ),
    [relatedQuery.data, hidePreviews],
  );

  const pm = scTrack.publisherMetadata;
  const releaseDate = isoDateLabel(scTrack.releaseDate);
  const createdAt = isoDateLabel(scTrack.createdAt);
  const lastModified = isoDateLabel(scTrack.lastModified);
  const releaseYear = releaseDate?.slice(0, 4) ?? createdAt?.slice(0, 4) ?? null;

  const creditRows = useMemo<SpecRow[]>(() => {
    const rows: SpecRow[] = [];
    if (scTrack.artist) rows.push({ label: 'Artist', value: scTrack.artist });
    if (scTrack.uploaderName && scTrack.uploaderName.toLowerCase() !== scTrack.artist.toLowerCase()) {
      rows.push({ label: 'Uploaded by', value: scTrack.uploaderName });
    }
    if (pm?.writerComposer) rows.push({ label: 'Writer / Composer', value: pm.writerComposer });
    if (scTrack.labelName) rows.push({ label: 'Label', value: scTrack.labelName });
    if (pm?.publisher) rows.push({ label: 'Publisher', value: pm.publisher });
    return rows;
  }, [scTrack, pm]);

  const specRows = useMemo<SpecRow[]>(() => {
    const rows: SpecRow[] = [];
    const releaseTitle = pm?.albumTitle || pm?.releaseTitle;
    if (releaseTitle) rows.push({ label: 'Release / Album', value: releaseTitle });
    const displayGenre =
      scTrack.genre && !/^all music genres?$/i.test(scTrack.genre.trim()) ? scTrack.genre.trim() : null;
    if (displayGenre) rows.push({ label: 'Genre', value: displayGenre });
    if (releaseDate) rows.push({ label: 'Release date', value: releaseDate });
    if (createdAt && createdAt !== releaseDate) rows.push({ label: 'Uploaded', value: createdAt });
    if (lastModified && lastModified !== createdAt && lastModified !== releaseDate) {
      rows.push({ label: 'Last updated', value: lastModified });
    }
    if (scTrack.durationSec && scTrack.durationSec > 0) {
      rows.push({ label: 'Duration', value: formatDuration(scTrack.durationSec) });
    }
    if (scTrack.bpm != null && scTrack.bpm > 0) {
      rows.push({ label: 'BPM', value: String(Math.round(scTrack.bpm)) });
    }
    if (scTrack.keySignature) rows.push({ label: 'Key', value: scTrack.keySignature });
    const license = formatSoundCloudLicense(scTrack.license);
    if (license) rows.push({ label: 'License', value: license });
    if (pm?.pLine) rows.push({ label: '℗ Line', value: pm.pLine });
    if (pm?.cLine) rows.push({ label: '© Line', value: pm.cLine });
    if (pm?.isrc) rows.push({ label: 'ISRC', value: pm.isrc, copyable: true });
    if (pm?.upcOrEan) rows.push({ label: 'UPC / EAN', value: pm.upcOrEan, copyable: true });
    if (scTrack.sharing) {
      rows.push({ label: 'Visibility', value: scTrack.sharing === 'private' ? 'Private' : 'Public' });
    }
    if (scTrack.downloadable) rows.push({ label: 'Downloads', value: 'Enabled on SoundCloud' });
    if (pm?.explicit) rows.push({ label: 'Content rating', value: 'Explicit' });
    rows.push({ label: 'Track ID', value: scTrack.id, copyable: true });
    if (scTrack.permalinkUrl) rows.push({ label: 'SoundCloud URL', value: scTrack.permalinkUrl, copyable: true });
    return rows;
  }, [scTrack, pm, releaseDate, createdAt, lastModified]);

  const description = scTrack.description?.trim() ?? '';
  const canExpandDesc = description.length > 320 || description.split(/\r?\n/).length > 6;
  const displayedDescription =
    canExpandDesc && !descExpanded ? `${description.slice(0, 320).trimEnd()}…` : description;

  const stats: [string, string][] = [
    ['Plays', scTrack.playbackCount != null ? compactCount(String(scTrack.playbackCount)) : '—'],
    ['Likes', scTrack.likesCount != null ? compactCount(String(scTrack.likesCount)) : '—'],
    ['Reposts', scTrack.repostsCount != null ? compactCount(String(scTrack.repostsCount)) : '—'],
    ['Comments', scTrack.commentCount != null ? compactCount(String(scTrack.commentCount)) : '—'],
  ];

  const artistLocation = [scTrack.artistCity, scTrack.artistCountryCode].filter(Boolean).join(', ');
  const artistMeta = [
    scTrack.artistFollowersCount != null
      ? `${compactCount(String(scTrack.artistFollowersCount))} ${scTrack.artistFollowersCount === 1 ? 'follower' : 'followers'}`
      : null,
    artistLocation || null,
    scTrack.artistHandle ? `@${scTrack.artistHandle}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const source = { title: scTrack.title, type: 'playlist' as const, id: `sc:track:${scTrack.id}` };
  const relatedSource = {
    title: `Related to ${scTrack.title}`,
    type: 'playlist' as const,
    id: `sc:related:${scTrack.id}`,
  };

  return (
    <div
      className="pb-12"
      style={{ '--sc-accent': '#ff5500' } as CSSProperties}
    >
      <PageHeader
        title="Behind this track"
        back
        fallback="/home"
        right={
          scTrack.permalinkUrl ? (
            <button
              type="button"
              onClick={() => openExternalUrl(scTrack.permalinkUrl!)}
              className="inline-flex items-center gap-1.5 rounded-pill border border-divider bg-quinary px-3.5 py-1.5 type-callout font-medium text-primary transition-colors hover:bg-quaternary"
            >
              <ExternalLink size={15} />
              <span>SoundCloud</span>
            </button>
          ) : undefined
        }
      />

      <div className="mx-(--body-gutter) mt-3 flex flex-col gap-5">
        {/* Hero */}
        <section className="flex flex-col gap-5 rounded-[22px] border border-divider bg-quinary/40 p-5 sm:flex-row sm:items-center">
          <div className="size-[176px] shrink-0 overflow-hidden rounded-[16px] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.55)] max-sm:mx-auto">
            <Artwork src={scTrack.artworkUrl} displayWidth={400} aspect={1} radius="16px" />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2.5 max-sm:items-center max-sm:text-center">
            <div className="flex flex-wrap items-center gap-1.5 max-sm:justify-center">
              {scTrack.genre && !/^all music genres?$/i.test(scTrack.genre.trim()) && (
                <span className="rounded-pill bg-[#ff5500]/18 px-2.5 py-0.5 type-caption-1 font-semibold text-[#ff7733]">
                  {scTrack.genre}
                </span>
              )}
              {releaseYear && (
                <span className="rounded-pill bg-quaternary px-2.5 py-0.5 type-caption-1 font-medium text-secondary">
                  {releaseYear}
                </span>
              )}
              {scTrack.durationSec && scTrack.durationSec > 0 && (
                <span className="rounded-pill bg-quaternary px-2.5 py-0.5 type-caption-1 font-medium text-secondary tabular-nums">
                  {formatDuration(scTrack.durationSec)}
                </span>
              )}
              {scTrack.snipped && (
                <span className="rounded-pill bg-amber-500/20 px-2.5 py-0.5 type-caption-1 font-semibold text-amber-400">
                  30s Preview
                </span>
              )}
              {pm?.explicit && (
                <span className="rounded-pill bg-quaternary px-2 py-0.5 type-caption-1 font-semibold text-secondary">
                  E · Explicit
                </span>
              )}
            </div>

            <h1 className="type-title-1 text-primary break-words">{scTrack.title}</h1>

            <div className="flex flex-wrap items-center gap-1.5 text-secondary max-sm:justify-center">
              {scTrack.artistId ? (
                <PrefetchLink
                  to={`/soundcloud/artist/${encodeURIComponent(scTrack.artistId)}`}
                  className="inline-flex items-center gap-1 type-title-3 font-medium text-primary/90 hover:underline"
                >
                  <span>{scTrack.artist}</span>
                  {scTrack.artistVerified && <BadgeCheck size={16} className="text-[#ff5500]" />}
                </PrefetchLink>
              ) : (
                <span className="type-title-3 font-medium text-primary/90">{scTrack.artist}</span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2 max-sm:justify-center">
              <button
                type="button"
                className="inline-flex h-10 items-center gap-1.5 rounded-pill bg-[#ff5500] px-5 type-callout font-semibold text-white transition-transform hover:brightness-110 active:scale-[0.98]"
                onClick={() => playList([track], 0, { source, fallbackArtwork: scTrack.artworkUrl })}
              >
                <PlayIcon size={17} />
                <span>Play</span>
              </button>

                {scSignedIn && (
                <button
                  type="button"
                  disabled={!libraryKnown}
                  aria-pressed={liked}
                  aria-label={libraryKnown ? (liked ? 'Unlike track' : 'Like track') : 'Like track (loading)'}
                  onClick={() =>
                    setLike.mutate(
                      { trackId: scTrack.id, liked: !liked },
                      {
                        onError: (err) =>
                          toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud likes'),
                      },
                    )
                  }
                  className={
                    liked
                      ? 'grid size-9 place-items-center rounded-full border-[0.75px] border-[#ff5500]/50 bg-[#ff5500]/22 text-[#ff6d26] transition-colors enabled:hover:bg-[#ff5500]/30 disabled:opacity-50'
                      : `${detailButton.circle} disabled:opacity-50`
                  }
                >
                  <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
                </button>
              )}

                {scSignedIn && (
                <button
                  type="button"
                  disabled={!libraryKnown}
                  aria-pressed={reposted}
                  aria-label={libraryKnown ? (reposted ? 'Remove repost' : 'Repost track') : 'Repost track (loading)'}
                  onClick={() =>
                    setRepost.mutate(
                      { trackId: scTrack.id, reposted: !reposted },
                      {
                        onError: (err) =>
                          toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud reposts'),
                      },
                    )
                  }
                  className={
                    reposted
                      ? 'grid size-9 place-items-center rounded-full border-[0.75px] border-[#ff5500]/50 bg-[#ff5500]/22 text-[#ff6d26] transition-colors enabled:hover:bg-[#ff5500]/30 disabled:opacity-50'
                      : `${detailButton.circle} disabled:opacity-50`
                  }
                >
                  <Repeat2 size={18} />
                </button>
              )}

              <button
                type="button"
                className={detailButton.circle}
                aria-label="Start radio"
                title="Start radio"
                onClick={() =>
                  void usePlayer
                    .getState()
                    .startRadio(track)
                    .catch(() => toast('Couldn’t start a radio for this song'))
                }
              >
                <Radio size={17} />
              </button>

              <button
                type="button"
                className={detailButton.circle}
                aria-label="Copy link"
                title={isPlayingCurrent ? 'Copy link at current time' : 'Copy SoundCloud link'}
                onClick={() => {
                  const pos = isPlayingCurrent ? (getPlayhead()?.sec ?? getAudio()?.currentTime ?? 0) : 0;
                  const url =
                    pos >= 1
                      ? soundCloudTimestampUrl(key, pos)
                      : (scTrack.permalinkUrl ?? `https://soundcloud.com/tracks/${scTrack.id}`);
                  void copyText(url, pos >= 1 ? `Link at ${formatTimestampTag(pos)} copied` : 'Link copied');
                }}
              >
                <Link2 size={17} />
              </button>
            </div>
          </div>
        </section>

        {/* Stats row */}
        <section className="grid grid-cols-2 gap-3 rounded-[18px] border border-divider bg-quinary/40 p-4 sm:grid-cols-4">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col items-center gap-0.5 text-center">
              <span className="type-title-2-emphasized tabular-nums text-primary">{value}</span>
              <span className="type-caption-1 text-secondary">{label}</span>
            </div>
          ))}
        </section>

        {/* Creator Card */}
        {scTrack.artistId && (
          <section className="flex items-center gap-3.5 rounded-[18px] border border-divider bg-quinary/40 p-4">
            <PrefetchLink
              to={`/soundcloud/artist/${encodeURIComponent(scTrack.artistId)}`}
              className="size-12 shrink-0 overflow-hidden rounded-full bg-quaternary"
            >
              {scTrack.artistAvatarUrl && (
                <img
                  src={scTrack.artistAvatarUrl}
                  alt={scTrack.artist}
                  referrerPolicy="no-referrer"
                  className="size-full object-cover"
                />
              )}
            </PrefetchLink>
            <div className="min-w-0 flex-1">
              <PrefetchLink
                to={`/soundcloud/artist/${encodeURIComponent(scTrack.artistId)}`}
                className="inline-flex max-w-full items-center gap-1 type-body-emphasized text-primary hover:underline"
              >
                <span className="truncate">{scTrack.uploaderName || scTrack.artist}</span>
                {scTrack.artistVerified && <BadgeCheck size={15} className="shrink-0 text-[#ff5500]" />}
              </PrefetchLink>
              {artistMeta && <p className="truncate type-caption-1 text-secondary">{artistMeta}</p>}
            </div>
            {scSignedIn && !isOwnArtist && (
              <button
                type="button"
                disabled={!libraryKnown}
                aria-pressed={following}
                onClick={() =>
                  setFollow.mutate(
                    { userId: scTrack.artistId!, following: !following },
                    {
                      onError: (err) =>
                        toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update follow state'),
                    },
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-pill px-4 py-1.5 type-callout font-semibold transition-colors disabled:opacity-50 ${
                  following
                    ? 'border border-divider bg-quaternary text-primary enabled:hover:bg-tertiary/30'
                    : 'bg-[#ff5500] text-white enabled:hover:brightness-110'
                }`}
              >
                {following ? <Check size={14} strokeWidth={2.4} /> : <Plus size={14} strokeWidth={2.4} />}
                <span>{libraryKnown ? (following ? 'Following' : 'Follow') : 'Follow…'}</span>
              </button>
            )}
          </section>
        )}

        {/* Description & Purchase Link */}
        {description && (
          <section className="rounded-[18px] border border-divider bg-quinary/40 p-5">
            <h2 className="mb-2.5 type-title-3 font-semibold text-primary">Description</h2>
            <p className="whitespace-pre-line break-words type-body leading-[22px] text-primary/88">
              <DescriptionText text={displayedDescription} />
            </p>
            {canExpandDesc && (
              <button
                type="button"
                onClick={() => setDescExpanded((v) => !v)}
                className="mt-2 type-callout font-semibold text-[#ff7733] hover:underline"
              >
                {descExpanded ? 'Show less' : 'Read more'}
              </button>
            )}
          </section>
        )}

        {scTrack.purchaseUrl && (
          <button
            type="button"
            onClick={() => openExternalUrl(scTrack.purchaseUrl!)}
            className="flex w-full items-center gap-3.5 rounded-[18px] border border-[#ff5500]/30 bg-[#ff5500]/12 p-4 text-left transition-colors hover:bg-[#ff5500]/18"
          >
            <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#ff5500]/22 text-[#ff7733]">
              <ShoppingBag size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate type-body-emphasized text-primary">
                {scTrack.purchaseTitle || 'Buy / External Link'}
              </div>
              <div className="truncate type-caption-1 text-[#ff7733]">{hostOf(scTrack.purchaseUrl)}</div>
            </div>
            <ExternalLink size={16} className="shrink-0 text-[#ff7733]" />
          </button>
        )}

        {/* Tags */}
        {tags.length > 0 && (
          <section className="rounded-[18px] border border-divider bg-quinary/40 p-5">
            <h2 className="mb-3 type-title-3 font-semibold text-primary">Tags</h2>
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    setCatalogSource('soundcloud');
                    navigate(`/search?q=${encodeURIComponent(tag)}`);
                  }}
                  className="rounded-pill bg-quaternary px-3 py-1 type-caption-1 font-medium text-primary/90 transition-colors hover:bg-[#ff5500]/22 hover:text-[#ff884d]"
                >
                  #{tag}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Credits & Specifications */}
        <div className={`grid items-start gap-4 ${creditRows.length > 0 ? 'lg:grid-cols-2' : ''}`}>
          {creditRows.length > 0 && (
            <section className="rounded-[18px] border border-divider bg-quinary/40 p-5">
              <h2 className="mb-3 type-title-3 font-semibold text-primary">Credits</h2>
              <SpecList rows={creditRows} />
            </section>
          )}
          <section className="rounded-[18px] border border-divider bg-quinary/40 p-5">
            <h2 className="mb-3 type-title-3 font-semibold text-primary">Track Details</h2>
            <SpecList rows={specRows} />
          </section>
        </div>

        {/* Comments */}
        <section className="rounded-[18px] border border-divider bg-quinary/40 p-5">
          <div className="max-h-[480px] overflow-y-auto pr-1 [scrollbar-width:thin]">
            <SoundCloudCommentsPanel
              trackId={scTrack.id}
              compact
              showComposer
              surface="theme"
              canSeek={isPlayingCurrent}
              onSeek={(sec) => seek(sec)}
            />
          </div>
        </section>

        {/* Related tracks */}
        {relatedTracks.length > 0 && (
          <section className="rounded-[18px] border border-divider bg-quinary/40 pt-4 pb-2">
            <div className="mb-2 flex items-center justify-between px-5">
              <h2 className="type-title-3 font-semibold text-primary">Related Tracks</h2>
              <PrefetchLink
                to={`/soundcloud/related/${encodeURIComponent(scTrack.id)}`}
                className="type-callout font-semibold text-[#ff7733] hover:underline"
              >
                See all
              </PrefetchLink>
            </div>
            <TrackList tracks={relatedTracks.slice(0, 8)} variant="playlist" source={relatedSource} />
          </section>
        )}
      </div>
    </div>
  );
}

export default function SoundCloudBehindTrackPage() {
  const trackId = decodeURIComponent(useParams().id ?? '');
  const extension = useExtension();
  const detailsQuery = useSoundCloudTrackDetails(trackId || null);

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  if (detailsQuery.isError && !detailsQuery.data) {
    return (
      <>
        <PageHeader title="Behind this track" back fallback="/home" />
        <LoadError error={detailsQuery.error} onRetry={() => void detailsQuery.refetch()} />
      </>
    );
  }
  if (!detailsQuery.data) {
    if (!trackId) return <EmptyState title="Track not found" detail="Missing SoundCloud track ID." />;
    return <PlainSkeleton />;
  }

  return <BehindTrackContent scTrack={detailsQuery.data} trackId={trackId} />;
}
