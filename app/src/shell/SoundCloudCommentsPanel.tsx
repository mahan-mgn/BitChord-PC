import type { SoundCloudComment } from '@bitchord/shared/bridge';
import { Loader2, MessageSquare, Send } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fetchSoundCloudComments } from '@/data/soundcloud/api';
import { usePostSoundCloudComment, useSoundCloudComments } from '@/data/soundcloud/queries';
import { useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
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
}: {
  trackId: string;
  compact?: boolean;
  canSeek?: boolean;
  onSeek?: (seconds: number) => void;
}) {
  const { data, isPending, isError, refetch } = useSoundCloudComments(trackId, 60, Boolean(trackId));
  const [extraComments, setExtraComments] = useState<SoundCloudComment[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sortMode, setSortMode] = useState<'timed' | 'recent'>('timed');
  const [playheadSec, setPlayheadSec] = useState<number>(() => getPlayhead()?.sec ?? 0);
  const [draft, setDraft] = useState('');
  const [includeTimestamp, setIncludeTimestamp] = useState(true);
  const scSignedIn = useSoundCloudSignedIn();
  const postComment = usePostSoundCloudComment();
  const seek = usePlayer((s) => s.seek);

  useEffect(() => {
    setExtraComments([]);
    setNextCursor(data?.nextHref ?? null);
  }, [trackId, data?.nextHref]);

  useEffect(() => {
    if (!canSeek || compact) return;
    const update = () => setPlayheadSec(getPlayhead()?.sec ?? 0);
    update();
    const id = setInterval(update, 800);
    return () => clearInterval(id);
  }, [canSeek, compact]);

  const allComments = useMemo(() => {
    const base = data?.comments ?? [];
    if (extraComments.length === 0) return base;
    const seen = new Set(base.map((c) => c.id));
    return [...base, ...extraComments.filter((c) => !seen.has(c.id))];
  }, [data?.comments, extraComments]);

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
    setLoadingMore(true);
    try {
      const page = await fetchSoundCloudComments(trackId, 60, nextCursor);
      setExtraComments((prev) => [...prev, ...page.comments]);
      setNextCursor(page.nextHref);
    } finally {
      setLoadingMore(false);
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
    const currentSec = getPlayhead()?.sec ?? playheadSec;
    const timestampMs = includeTimestamp && currentSec >= 0 ? Math.round(currentSec * 1000) : null;
    postComment.mutate(
      { trackId, body: text, timestampMs },
      {
        onSuccess: () => {
          setDraft('');
          toast(timestampMs != null ? `Comment posted at ${clock(timestampMs / 1000)}` : 'Comment posted');
        },
        onError: () => toast('Couldn’t post comment'),
      },
    );
  };

  return (
    <div className={compact ? 'border-t border-white/12 pt-3' : 'flex min-h-0 flex-1 flex-col pt-3'}>
      <div className={`flex items-center justify-between gap-2 ${compact ? 'pb-2' : 'pb-3'}`}>
        <div className="flex items-center gap-2">
          <MessageSquare size={compact ? 14 : 16} className="text-white/70" />
          <h3 className={compact ? 'text-[13px] font-semibold text-white/90' : 'type-title-2 text-primary'}>
            Comments
          </h3>
          {allComments.length > 0 && (
            <span className="rounded-pill bg-white/12 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white/75">
              {allComments.length}
              {nextCursor ? '+' : ''}
            </span>
          )}
        </div>
        {allComments.length > 1 && (
          <div className="flex items-center gap-1 rounded-pill bg-white/8 p-0.5 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setSortMode('timed')}
              className={`rounded-pill px-2 py-0.5 transition-colors ${
                sortMode === 'timed' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              Timeline
            </button>
            <button
              type="button"
              onClick={() => setSortMode('recent')}
              className={`rounded-pill px-2 py-0.5 transition-colors ${
                sortMode === 'recent' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              Recent
            </button>
          </div>
        )}
      </div>

      {isPending ? (
        <div className="flex items-center justify-center py-8 text-white/55">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : isError ? (
        <div className="flex items-center justify-between rounded-[12px] bg-white/6 px-3 py-2.5 text-[12px] text-white/70">
          <span>Couldn’t load comments.</span>
          <button
            type="button"
            onClick={() => void refetch()}
            className="rounded-pill bg-white/12 px-2.5 py-1 font-medium text-white hover:bg-white/20"
          >
            Retry
          </button>
        </div>
      ) : sortedComments.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-white/50">No comments yet on SoundCloud.</p>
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
                  active ? 'bg-white/16 ring-1 ring-white/25' : 'bg-white/[0.05] hover:bg-white/[0.09]'
                }`}
              >
                {comment.authorAvatarUrl ? (
                  <img
                    src={comment.authorAvatarUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="mt-0.5 size-7 shrink-0 rounded-full object-cover bg-white/10"
                  />
                ) : (
                  <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-white/14 text-[11px] font-semibold text-white/80">
                    {comment.author.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="truncate text-[12px] font-semibold text-white/90">{comment.author}</span>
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
                              ? 'bg-[#ff5500]/22 text-[#ff884d] hover:bg-[#ff5500] hover:text-white'
                              : 'bg-white/12 text-white/70'
                        }`}
                      >
                        at {clock(comment.timestampMs / 1000)}
                      </button>
                    )}
                    {relDate && <span className="ml-auto text-[10px] text-white/40">{relDate}</span>}
                  </div>
                  <p className="mt-0.5 text-[12.5px] leading-[17px] break-words text-white/82">{comment.body}</p>
                </div>
              </div>
            );
          })}
          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-[12px] bg-white/10 py-2 text-[12px] font-medium text-white/85 transition-colors hover:bg-white/16 disabled:opacity-50"
            >
              {loadingMore && <Loader2 size={13} className="animate-spin" />}
              {loadingMore ? 'Loading…' : 'Load more comments'}
            </button>
          )}
        </div>
      )}
      {!compact && scSignedIn && (
        <form onSubmit={handleSubmit} className="mt-3 flex shrink-0 flex-col gap-1.5 border-t border-white/12 pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={includeTimestamp}
              onClick={() => setIncludeTimestamp((v) => !v)}
              title="Toggle posting at the current playback time"
              className={`shrink-0 rounded-pill px-2 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
                includeTimestamp
                  ? 'bg-[#ff5500]/28 text-[#ff9b66] hover:bg-[#ff5500]/40'
                  : 'bg-white/10 text-white/55 hover:bg-white/18'
              }`}
            >
              {includeTimestamp ? `at ${clock(playheadSec)}` : 'No timestamp'}
            </button>
            <span className="ml-auto text-[10px] text-white/40">{draft.length}/1000</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={draft}
              maxLength={1000}
              onChange={(e) => setDraft(e.currentTarget.value)}
              placeholder="Write a comment…"
              className="min-w-0 flex-1 rounded-pill border border-white/12 bg-white/[0.08] px-3.5 py-2 text-[12.5px] text-white placeholder:text-white/45 focus:border-[#ff5500]/60 focus:outline-none"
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
