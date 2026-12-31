import type { SoundCloudCommentsResult } from '@bitchord/shared/bridge';
import { Loader2, MessageSquare, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchSoundCloudComments } from '@/data/soundcloud/api';
import { soundCloudKeys, usePostSoundCloudComment, useSoundCloudComments } from '@/data/soundcloud/queries';
import { useSoundCloudAuth } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import { getPlayhead, usePlayer } from '@/state/player';
import { toast } from '@/state/toast';
import { clock } from './useScrubber';

function formatRelativeDate(raw: string | null): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.floor(mo / 12)}y`;
}

export function SoundCloudCommentsPanel({
  trackId,
  compact = false,
  canSeek = true,
  onSeek,
  surface = 'dark',
  showComposer = !compact,
}: {
  trackId: string;
  compact?: boolean;
  canSeek?: boolean;
  onSeek?: (seconds: number) => void;
  /** `'dark'` for frosted-dark overlays (FullScreenPlayer, SongInfoDialog); `'theme'` for normal pages. */
  surface?: 'dark' | 'theme';
  /** Show the comment input form when signed in to SoundCloud. Defaults to `!compact`. */
  showComposer?: boolean;
}) {
  const themed = surface === 'theme';
  const tone = {
    rootBorder: themed ? 'border-divider' : 'border-white/12',
    icon: themed ? 'text-secondary' : 'text-white/70',
    headingCompact: themed ? 'text-[13px] font-semibold text-primary' : 'text-[13px] font-semibold text-white/90',
    badge: themed ? 'bg-quaternary text-secondary' : 'bg-white/12 text-white/75',
    sortWrap: themed ? 'bg-quaternary/80' : 'bg-white/8',
    sortActive: themed ? 'bg-pill-bg text-pill' : 'bg-white/20 text-white',
    sortIdle: themed ? 'text-secondary hover:text-primary' : 'text-white/60 hover:text-white',
    spinner: themed ? 'text-secondary' : 'text-white/55',
    errorCard: themed ? 'bg-quinary text-secondary' : 'bg-white/6 text-white/70',
    retryBtn: themed ? 'bg-quaternary text-primary hover:bg-tertiary/35' : 'bg-white/12 text-white hover:bg-white/20',
    empty: themed ? 'text-secondary' : 'text-white/50',
    card: themed ? 'bg-quinary/70 hover:bg-quaternary/75' : 'bg-white/[0.05] hover:bg-white/[0.09]',
    cardActive: themed ? 'bg-quaternary ring-1 ring-divider' : 'bg-white/16 ring-1 ring-white/25',
    avatarBg: themed ? 'bg-quaternary' : 'bg-white/10',
    avatarFallback: themed ? 'bg-quaternary text-primary' : 'bg-white/14 text-white/80',
    author: themed ? 'text-primary' : 'text-white/90',
    timeDisabled: themed ? 'bg-quaternary text-secondary' : 'bg-white/12 text-white/70',
    relDate: themed ? 'text-tertiary' : 'text-white/40',
    body: themed ? 'text-primary/90' : 'text-white/82',
    loadMore: themed ? 'bg-quaternary text-primary hover:bg-tertiary/35' : 'bg-white/10 text-white/85 hover:bg-white/16',
    composerBorder: themed ? 'border-divider' : 'border-white/12',
    composerCounter: themed ? 'text-tertiary' : 'text-white/40',
    composerTimeOn: themed ? 'bg-[#ff5500]/16 text-[#ff5500] hover:bg-[#ff5500]/26' : 'bg-[#ff5500]/28 text-[#ff9b66] hover:bg-[#ff5500]/40',
    composerTimeOff: themed ? 'bg-quaternary text-secondary hover:text-primary' : 'bg-white/10 text-white/55 hover:bg-white/18',
    composerInput: themed
      ? 'border-divider bg-quinary text-primary placeholder:text-tertiary focus:border-[#ff5500]/60'
      : 'border-white/12 bg-white/[0.08] text-white placeholder:text-white/45 focus:border-[#ff5500]/60',
  };
  const trackGenRef = useRef(0);
  const { data, isPending, isError, refetch } = useSoundCloudComments(trackId, 60, Boolean(trackId));
  const [loadingMore, setLoadingMore] = useState(false);
  const [sortMode, setSortMode] = useState<'timed' | 'recent'>('timed');
  const [playheadSec, setPlayheadSec] = useState<number>(() => getPlayhead()?.sec ?? 0);
  const [draft, setDraft] = useState('');
  const [includeTimestamp, setIncludeTimestamp] = useState(true);
  const scAuth = useSoundCloudAuth();
  const scSessionExpired = scAuth.state === 'ready' && Boolean(scAuth.auth.problem && /session expired/i.test(scAuth.auth.problem));
  const scSignedIn = scAuth.state === 'ready' && scAuth.auth.signedIn && !scSessionExpired;
  const postComment = usePostSoundCloudComment();
  const seek = usePlayer((s) => s.seek);
  const nextCursor = data?.nextHref ?? null;

  useEffect(() => {
    trackGenRef.current += 1;
    setDraft('');
    setLoadingMore(false);
  }, [trackId]);

  useEffect(() => {
    if (!canSeek || (compact && !showComposer)) return;
    const update = () => setPlayheadSec(getPlayhead()?.sec ?? 0);
    update();
    const id = setInterval(update, 800);
    return () => clearInterval(id);
  }, [canSeek, compact, showComposer]);

  const allComments = data?.comments ?? [];

  const sortedComments = useMemo(() => {
    if (sortMode === 'recent') return allComments;
    return [...allComments].sort((a, b) => {
      if (a.timestampMs != null && b.timestampMs != null) return a.timestampMs - b.timestampMs;
      if (a.timestampMs != null) return -1;
      if (b.timestampMs != null) return 1;
      return 0;
    });
  }, [allComments, sortMode]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const gen = trackGenRef.current;
    const reqTrackId = trackId;
    setLoadingMore(true);
    try {
      const page = await fetchSoundCloudComments(reqTrackId, 60, nextCursor);
      if (trackGenRef.current !== gen) return;
      // Merge extra pages directly into the shared query cache so waveform pins
      // and the FullScreenPlayer live pill see comments beyond the first 60,
      // and changing nextHref never wipes already-loaded pages.
      queryClient.setQueryData<SoundCloudCommentsResult>(soundCloudKeys.comments(reqTrackId, 60), (prev) => {
        if (!prev) return page;
        const seen = new Set(prev.comments.map((c) => c.id));
        return {
          comments: [...prev.comments, ...page.comments.filter((c) => !seen.has(c.id))],
          nextHref: page.nextHref,
        };
      });
    } catch (err) {
      if (trackGenRef.current !== gen) return;
      toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t load more comments');
    } finally {
      if (trackGenRef.current === gen) setLoadingMore(false);
    }
  };

  const handleJump = (timestampMs: number) => {
    if (!canSeek) return;
    const sec = timestampMs / 1000;
    if (onSeek) onSeek(sec);
    else seek(sec);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || postComment.isPending || !scSignedIn) return;
    if (text.length > 1000) {
      toast('Comments must be 1000 characters or fewer.');
      return;
    }
    const gen = trackGenRef.current;
    const submitTrackId = trackId;
    const currentSec = canSeek ? (getPlayhead()?.sec ?? playheadSec) : -1;
    const timestampMs = canSeek && includeTimestamp && currentSec >= 0 ? Math.round(currentSec * 1000) : null;
    postComment.mutate(
      { trackId: submitTrackId, body: text, timestampMs },
      {
        onSuccess: () => {
          if (trackGenRef.current === gen) setDraft('');
          toast(timestampMs != null ? `Comment posted at ${clock(timestampMs / 1000)}` : 'Comment posted');
        },
        onError: (err) =>
          toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t post comment'),
      },
    );
  };

  return (
    <div className={compact ? `border-t ${themed ? 'border-transparent pt-0' : `${tone.rootBorder} pt-3`}` : 'flex min-h-0 flex-1 flex-col pt-3'}>
      <div className={`flex items-center justify-between gap-2 ${compact ? 'pb-2' : 'pb-3'}`}>
        <div className="flex items-center gap-2">
          <MessageSquare size={compact ? 14 : 16} className={tone.icon} />
          <h3 className={compact ? tone.headingCompact : 'type-title-2 text-primary'}>
            Comments
          </h3>
          {allComments.length > 0 && (
            <span className={`rounded-pill px-2 py-0.5 text-[11px] font-medium tabular-nums ${tone.badge}`}>
              {allComments.length}
              {nextCursor ? '+' : ''}
            </span>
          )}
        </div>
        {allComments.length > 1 && (
          <div className={`flex items-center gap-1 rounded-pill p-0.5 text-[11px] font-medium ${tone.sortWrap}`}>
            <button
              type="button"
              onClick={() => setSortMode('timed')}
              className={`rounded-pill px-2 py-0.5 transition-colors ${
                sortMode === 'timed' ? tone.sortActive : tone.sortIdle
              }`}
            >
              Timeline
            </button>
            <button
              type="button"
              onClick={() => setSortMode('recent')}
              className={`rounded-pill px-2 py-0.5 transition-colors ${
                sortMode === 'recent' ? tone.sortActive : tone.sortIdle
              }`}
            >
              Recent
            </button>
          </div>
        )}
      </div>

      {isPending ? (
        <div className={`flex items-center justify-center py-8 ${tone.spinner}`}>
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : isError ? (
        <div className={`flex items-center justify-between rounded-[12px] px-3 py-2.5 text-[12px] ${tone.errorCard}`}>
          <span>Couldn’t load comments.</span>
          <button
            type="button"
            onClick={() => void refetch()}
            className={`rounded-pill px-2.5 py-1 font-medium ${tone.retryBtn}`}
          >
            Retry
          </button>
        </div>
      ) : sortedComments.length === 0 ? (
        <p className={`py-6 text-center text-[13px] ${tone.empty}`}>No comments yet on SoundCloud.</p>
      ) : (
        <div className={compact ? 'space-y-2.5' : 'min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 [scrollbar-width:none]'}>
          {sortedComments.map((comment) => {
            const active =
              canSeek &&
              !compact &&
              comment.timestampMs != null &&
              Math.abs(playheadSec - comment.timestampMs / 1000) <= 3.5;
            const relDate = formatRelativeDate(comment.createdAt);
            return (
              <div
                key={comment.id}
                className={`flex items-start gap-2.5 rounded-[12px] px-2.5 py-2 transition-colors ${
                  active ? tone.cardActive : tone.card
                }`}
              >
                {comment.authorAvatarUrl ? (
                  <img
                    src={comment.authorAvatarUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className={`mt-0.5 size-7 shrink-0 rounded-full object-cover ${tone.avatarBg}`}
                  />
                ) : (
                  <div className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${tone.avatarFallback}`}>
                    {comment.author.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className={`truncate text-[12px] font-semibold ${tone.author}`}>{comment.author}</span>
                    {comment.timestampMs != null && (
                      <button
                        type="button"
                        disabled={!canSeek}
                        onClick={() => handleJump(comment.timestampMs!)}
                        title={canSeek ? `Jump to ${clock(comment.timestampMs / 1000)}` : undefined}
                        className={`rounded-pill px-1.5 py-0.5 text-[10px] font-semibold tabular-nums transition-colors ${
                          active
                            ? 'bg-[#ff5500] text-white'
                            : canSeek
                              ? themed
                                ? 'bg-[#ff5500]/16 text-[#ff5500] hover:bg-[#ff5500] hover:text-white'
                                : 'bg-[#ff5500]/22 text-[#ff884d] hover:bg-[#ff5500] hover:text-white'
                              : tone.timeDisabled
                        }`}
                      >
                        at {clock(comment.timestampMs / 1000)}
                      </button>
                    )}
                    {relDate && <span className={`ml-auto text-[10px] ${tone.relDate}`}>{relDate}</span>}
                  </div>
                  <p dir="auto" className={`mt-0.5 text-start text-[12.5px] leading-[17px] break-words ${tone.body}`}>{comment.body}</p>
                </div>
              </div>
            );
          })}
          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-[12px] py-2 text-[12px] font-medium transition-colors disabled:opacity-50 ${tone.loadMore}`}
            >
              {loadingMore && <Loader2 size={13} className="animate-spin" />}
              {loadingMore ? 'Loading…' : 'Load more comments'}
            </button>
          )}
        </div>
      )}
      {showComposer && !scSignedIn && (
        <p className={`mt-3 shrink-0 border-t pt-3 text-center text-[12px] ${tone.composerBorder} ${tone.empty}`}>
          {scSessionExpired ? 'Your SoundCloud session expired — sign in again to post comments.' : 'Sign in to SoundCloud to post a comment.'}
        </p>
      )}
      {showComposer && scSignedIn && (
        <form onSubmit={handleSubmit} className={`mt-3 flex shrink-0 flex-col gap-1.5 border-t pt-3 ${tone.composerBorder}`}>
          <div className="flex items-center gap-2">
            {canSeek && (
              <button
                type="button"
                aria-pressed={includeTimestamp}
                onClick={() => setIncludeTimestamp((v) => !v)}
                title="Toggle posting at the current playback time"
                className={`shrink-0 rounded-pill px-2 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
                  includeTimestamp ? tone.composerTimeOn : tone.composerTimeOff
                }`}
              >
                {includeTimestamp ? `at ${clock(playheadSec)}` : 'No timestamp'}
              </button>
            )}
            <span className={`ml-auto text-[10px] ${tone.composerCounter}`}>{draft.length}/1000</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="auto"
              value={draft}
              maxLength={1000}
              onChange={(e) => setDraft(e.currentTarget.value)}
              placeholder="Write a comment…"
              className={`min-w-0 flex-1 rounded-pill border px-3.5 py-2 text-[12.5px] focus:outline-none ${tone.composerInput}`}
            />
            <button
              type="submit"
              disabled={!draft.trim() || postComment.isPending}
              aria-label="Post comment"
              className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ff5500] text-white transition-opacity hover:opacity-90 disabled:opacity-35"
            >
              {postComment.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
