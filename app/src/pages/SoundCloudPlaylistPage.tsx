import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  GripVertical,
  Lock,
  Pencil,
  Plus,
  Repeat2,
  Search,
  Trash2,
} from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Dialog, DialogButton, dialogField } from '@/components/Dialog';
import { AlbumActions, sortAlbumTracks, type AlbumSortOrder } from '@/components/music/AlbumActions';
import { Artwork } from '@/components/music/Artwork';
import { DetailHeader, detailButton } from '@/components/music/DetailHeader';
import { formatDuration } from '@/components/music/links';
import { playList, shuffleList } from '@/components/music/play';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, LoadError, LoadMoreFooter, NeedsExtension } from '@/components/music/States';
import { SoundCloudAccountBanner } from '@/components/music/SoundCloudAccountBanner';
import { TrackList } from '@/components/music/TrackList';
import type { HeaderInfo, Track } from '@/data/music/types';
import { soundCloudTrackIdOf, soundCloudTrackToTrack } from '@/data/soundcloud/api';
import {
  isTempSoundCloudPlaylistId,
  useDeleteSoundCloudPlaylist,
  useInfiniteSoundCloudLikedTracks,
  useRenameSoundCloudPlaylist,
  useResolvedTempSoundCloudPlaylistId,
  useSetSoundCloudPlaylistRepost,
  useSoundCloudLibraryState,
  useSoundCloudPlaylist,
  useSoundCloudSearch,
  useTempSoundCloudPlaylistFailed,
  useUpdateSoundCloudPlaylistTracks,
} from '@/data/soundcloud/queries';
import { useExtension } from '@/extension/useExtension';
import { useSoundCloudAuth, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { PlaylistSkeleton } from '@/skeletons/PageSkeletons';
import { toast } from '@/state/toast';
import { detailFooter } from './pageStyles';

function RenamePlaylistDialog({
  playlistId,
  initialTitle,
  initialDescription,
  initialSharing,
  onClose,
}: {
  playlistId: string;
  initialTitle: string;
  initialDescription: string;
  initialSharing: 'public' | 'private';
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [sharing, setSharing] = useState<'public' | 'private'>(initialSharing);
  const rename = useRenameSoundCloudPlaylist();

  const hasChanges =
    title.trim() !== initialTitle.trim() ||
    description.trim() !== initialDescription.trim() ||
    sharing !== initialSharing;
  const scField = `${dialogField} focus-visible:ring-[#ff5500]/60`;
  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed || !hasChanges) return;
    const nextDescription = description.trim();
    const prevDescription = initialDescription.trim();
    onClose();
    rename.mutate(
      {
        playlistId,
        title: trimmed,
        ...(nextDescription !== prevDescription ? { description: nextDescription } : {}),
        sharing,
      },
      {
        onError: (err) =>
          toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update playlist'),
      },
    );
  };

  return (
    <Dialog
      title="Edit Playlist"
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <DialogButton onClick={onClose}>Cancel</DialogButton>
          <DialogButton
            tone="primary"
            type="submit"
            className="!bg-[#ff5500] hover:!bg-[#ff661a]"
            disabled={!title.trim() || !hasChanges}
          >
            Save
          </DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <input
          className={scField}
          type="text"
          value={title}
          placeholder="Playlist title"
          autoFocus
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
        <textarea
          className={`${scField} min-h-[84px] resize-y py-2`}
          value={description}
          placeholder="Description (optional)"
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
        <div className="flex items-center gap-2 pt-0.5">
          <span className="type-callout text-secondary mr-1">Visibility:</span>
          <button
            type="button"
            aria-pressed={sharing === 'public'}
            onClick={() => setSharing('public')}
            className={
              sharing === 'public'
                ? 'rounded-pill bg-pill-bg px-3 py-1 type-callout-emphasized text-pill'
                : 'rounded-pill bg-quinary px-3 py-1 type-callout text-secondary hover:bg-quaternary'
            }
          >
            Public
          </button>
          <button
            type="button"
            aria-pressed={sharing === 'private'}
            onClick={() => setSharing('private')}
            className={
              sharing === 'private'
                ? 'inline-flex items-center gap-1 rounded-pill bg-pill-bg px-3 py-1 type-callout-emphasized text-pill'
                : 'inline-flex items-center gap-1 rounded-pill bg-quinary px-3 py-1 type-callout text-secondary hover:bg-quaternary'
            }
          >
            <Lock size={12} />
            <span>Private</span>
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function AddSoundCloudTracksDialog({
  playlistId,
  playlistTitle,
  existingTrackIds,
  onClose,
}: {
  playlistId: string;
  playlistTitle: string;
  existingTrackIds: Set<string>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const search = useSoundCloudSearch(debounced, 'tracks', 25);
  const updateTracks = useUpdateSoundCloudPlaylistTracks();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 280);
    return () => clearTimeout(t);
  }, [query]);

  const toggle = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = () => {
    if (!selectedIds.length) return;
    const idsToAdd = [...selectedIds];
    onClose();
    updateTracks.mutate(
      { playlistId, addTrackIds: idsToAdd },
      {
        onError: (err) =>
          toast(err instanceof Error && err.message.trim() ? err.message : `Couldn’t add tracks to “${playlistTitle}”`),
      },
    );
  };

  const results = search.data?.tracks ?? [];

  return (
    <Dialog
      title="Add Tracks"
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <DialogButton onClick={onClose}>Cancel</DialogButton>
          <DialogButton
            tone="primary"
            type="submit"
            className="!bg-[#ff5500] hover:!bg-[#ff661a]"
            disabled={!selectedIds.length}
          >
            {selectedIds.length
              ? `Add ${selectedIds.length} ${selectedIds.length === 1 ? 'track' : 'tracks'}`
              : 'Add'}
          </DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-secondary" />
          <input
            className={`${dialogField} pl-9 focus-visible:ring-[#ff5500]/60`}
            type="text"
            value={query}
            placeholder="Search SoundCloud tracks…"
            autoFocus
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </div>
        <div className="max-h-[290px] overflow-y-auto rounded-[12px] border border-divider bg-quinary/30 p-1.5">
          {!debounced ? (
            <p className="py-8 text-center type-callout text-secondary">
              Search by song or artist to batch-add tracks.
            </p>
          ) : search.isPending ? (
            <p className="py-8 text-center type-callout text-secondary">Searching SoundCloud…</p>
          ) : search.isError ? (
            <p className="py-8 text-center type-callout text-red">
              {search.error instanceof Error && search.error.message.trim()
                ? search.error.message
                : 'Couldn’t search SoundCloud tracks.'}
            </p>
          ) : results.length === 0 ? (
            <p className="py-8 text-center type-callout text-secondary">No tracks found.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {results.map((t) => {
                const alreadyIn = existingTrackIds.has(t.id);
                const checked = selectedIds.includes(t.id);
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      disabled={alreadyIn}
                      onClick={() => toggle(t.id)}
                      className="flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left transition-colors hover:bg-quinary disabled:opacity-55"
                    >
                      <span
                        className={
                          checked || alreadyIn
                            ? 'grid size-5 shrink-0 place-items-center rounded-[6px] bg-key text-white'
                            : 'grid size-5 shrink-0 place-items-center rounded-[6px] border border-divider bg-transparent'
                        }
                      >
                        {(checked || alreadyIn) && <Check size={13} strokeWidth={2.6} />}
                      </span>
                      <div className="size-9 shrink-0 overflow-hidden rounded-[6px]">
                        <Artwork src={t.artworkUrl} displayWidth={72} aspect={1} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate type-callout-emphasized text-primary">{t.title}</div>
                        <div className="truncate type-caption-1 text-secondary">{t.artist}</div>
                      </div>
                      <span className="shrink-0 type-caption-1 text-secondary">
                        {alreadyIn ? 'Added' : formatDuration(t.durationSec)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}

const REORDER_ROW_HEIGHT = 54;
const REORDER_VIRTUALIZE_FROM = 80;

export function ReorderTracksEditor({
  tracks,
  saving,
  onSave,
  onCancel,
}: {
  tracks: Track[];
  saving: boolean;
  onSave: (orderedTrackIds: string[]) => void;
  onCancel: () => void;
}) {
  const [items, setItems] = useState<Track[]>(tracks);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useEffect(() => {
    setItems(tracks);
  }, [tracks]);

  useEffect(() => {
    setScrollElement(document.getElementById('scrollable-page'));
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setScrollMargin(el.offsetTop);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [items.length]);

  const virtual = items.length >= REORDER_VIRTUALIZE_FROM;
  const virtualizer = useVirtualizer({
    count: virtual ? items.length : 0,
    getScrollElement: () => scrollElement,
    estimateSize: () => REORDER_ROW_HEIGHT,
    overscan: 10,
    getItemKey: (idx) => items[idx]?.videoId ?? idx,
    scrollMargin,
  });

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    setItems((prev) => {
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      if (!moved) return prev;
      next.splice(to, 0, moved);
      return next;
    });
  };

  const commit = () => {
    const ids = items.map((t) => soundCloudTrackIdOf(t.videoId)).filter((id): id is string => Boolean(id));
    onSave(ids);
  };

  const renderRow = (track: Track, idx: number, style?: React.CSSProperties) => (
    <li
      key={track.videoId}
      style={style}
      draggable
      onDragStart={() => setDragIndex(idx)}
      onDragOver={(e) => {
        e.preventDefault();
        if (overIndex !== idx) setOverIndex(idx);
      }}
      onDragLeave={() => {
        if (overIndex === idx) setOverIndex(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragIndex !== null && dragIndex !== idx) move(dragIndex, idx);
        setDragIndex(null);
        setOverIndex(null);
      }}
      onDragEnd={() => {
        setDragIndex(null);
        setOverIndex(null);
      }}
      data-dragging={dragIndex === idx || undefined}
      data-over={(overIndex === idx && dragIndex !== idx) || undefined}
      className="flex h-[54px] cursor-grab items-center gap-3 rounded-[10px] border-t border-divider px-2.5 transition-colors first:border-t-0 hover:bg-tracklist-hover active:cursor-grabbing data-dragging:opacity-45 data-over:border-t-2 data-over:border-t-key"
    >
      <GripVertical size={16} className="shrink-0 text-tertiary" aria-hidden="true" />
      <span className="w-6 shrink-0 text-right type-callout tabular-nums text-secondary">{idx + 1}</span>
      <div className="size-10 shrink-0 overflow-hidden rounded-[6px]">
        <Artwork src={track.thumbnail} displayWidth={80} aspect={1} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate type-body text-primary">{track.title}</div>
        <div className="truncate type-callout text-secondary">
          {track.artists.map((a) => a.name).join(', ')}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={`Move ${track.title} up`}
          disabled={idx === 0 || saving}
          onClick={() => move(idx, idx - 1)}
          className="grid size-7 place-items-center rounded-full text-secondary hover:bg-quinary hover:text-primary disabled:opacity-30"
        >
          <ArrowUp size={15} />
        </button>
        <button
          type="button"
          aria-label={`Move ${track.title} down`}
          disabled={idx === items.length - 1 || saving}
          onClick={() => move(idx, idx + 1)}
          className="grid size-7 place-items-center rounded-full text-secondary hover:bg-quinary hover:text-primary disabled:opacity-30"
        >
          <ArrowDown size={15} />
        </button>
      </div>
    </li>
  );

  return (
    <section className="mx-(--body-gutter) mt-2 mb-10" aria-label="Reorder playlist tracks">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-divider bg-quinary/45 px-4 py-2.5">
        <span className="type-callout text-secondary">
          Drag rows or use arrows to reorder tracks.
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="inline-flex h-8 items-center rounded-pill bg-quinary px-3.5 type-callout text-primary hover:bg-quaternary disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={commit}
            className="inline-flex h-8 items-center rounded-pill bg-pill-bg px-4 type-callout-emphasized text-pill hover:opacity-90 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save order'}
          </button>
        </div>
      </div>
      {virtual ? (
        <ul
          ref={listRef}
          style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
        >
          {virtualizer.getVirtualItems().map((vItem) =>
            renderRow(items[vItem.index]!, vItem.index, {
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              transform: `translate3d(0, ${vItem.start - virtualizer.options.scrollMargin}px, 0)`,
            }),
          )}
        </ul>
      ) : (
        <ul ref={listRef} className="flex flex-col">
          {items.map((track, idx) => renderRow(track, idx))}
        </ul>
      )}
    </section>
  );
}

export default function SoundCloudPlaylistPage() {
  const rawId = decodeURIComponent(useParams().id ?? '');
  const resolvedId = useResolvedTempSoundCloudPlaylistId(rawId);
  const tempFailed = useTempSoundCloudPlaylistFailed(rawId);
  const id = resolvedId;
  const isTempId = isTempSoundCloudPlaylistId(id);
  const navigate = useNavigate();

  useEffect(() => {
    if (resolvedId !== rawId) {
      navigate(`/soundcloud/playlist/${encodeURIComponent(resolvedId)}`, { replace: true });
    }
  }, [rawId, resolvedId, navigate]);

  useEffect(() => {
    if (isTempSoundCloudPlaylistId(rawId) && tempFailed) {
      navigate('/library/playlists', { replace: true });
    }
  }, [rawId, tempFailed, navigate]);
  const extension = useExtension();
  const auth = useSoundCloudAuth();
  const scSignedIn = useSoundCloudSignedIn();
  const isLikes = id === 'likes';
  const playlist = useSoundCloudPlaylist(isLikes ? '' : id);
  const likesQuery = useInfiniteSoundCloudLikedTracks(50, isLikes && scSignedIn);
  const libraryState = useSoundCloudLibraryState();
  const setRepost = useSetSoundCloudPlaylistRepost();
  const del = useDeleteSoundCloudPlaylist();
  const updateTracks = useUpdateSoundCloudPlaylistTracks();

  const [sort, setSort] = useState<AlbumSortOrder>('default');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [addTracksOpen, setAddTracksOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset all entity-scoped UI/dialog state when navigating between playlists.
  useEffect(() => {
    setSort('default');
    setSearchOpen(false);
    setSearchQuery('');
    setRenameOpen(false);
    setAddTracksOpen(false);
    setReordering(false);
    setConfirmDelete(false);
  }, [id]);

  const firstLikesPage = likesQuery.data?.pages[0];
  const rawData = isLikes ? firstLikesPage : playlist.data;
  const myAvatarUrl = auth.state === 'ready' ? auth.auth.user?.avatarUrl ?? null : null;
  const data = useMemo(
    () => (isLikes && rawData && myAvatarUrl ? { ...rawData, artworkUrl: myAvatarUrl } : rawData),
    [isLikes, rawData, myAvatarUrl],
  );
  usePageTint(useArtworkColor(data?.artworkUrl));

  const myUserId = auth.state === 'ready' ? auth.auth.user?.id : null;
  const isOwned = Boolean(
    data &&
      data.id !== 'likes' &&
      scSignedIn &&
      ((myUserId && data.ownerId === myUserId) || (libraryState.data?.ownedPlaylistIds ?? []).includes(data.id)),
  );

  const rawPlaylistTracks = useMemo(() => {
    if (isLikes) {
      const seen = new Set<string>();
      const out = [];
      for (const page of likesQuery.data?.pages ?? []) {
        for (const t of page.tracks ?? []) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          out.push(t);
        }
      }
      return out;
    }
    return data?.tracks ?? [];
  }, [isLikes, likesQuery.data, data]);

  const tracks = useMemo(() => {
    if (!data) return [];
    return rawPlaylistTracks.map((t, i) => {
      const mapped = soundCloudTrackToTrack(t, i + 1);
      const withAlbum =
        data.isAlbum && !mapped.album ? { ...mapped, album: { name: data.title, id: null } } : mapped;
      return isOwned ? { ...withAlbum, removal: { playlistId: `sc:${data.id}`, setVideoId: t.id } } : withAlbum;
    });
  }, [data, rawPlaylistTracks, isOwned]);

  const existingTrackIdSet = useMemo(
    () => new Set(rawPlaylistTracks.map((t) => t.id)),
    [rawPlaylistTracks],
  );

  const sortedTracks = useMemo(() => sortAlbumTracks(tracks, sort), [tracks, sort]);
  const visibleTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedTracks;
    return sortedTracks.filter(
      (t) => t.title.toLowerCase().includes(q) || t.artists.some((a) => a.name.toLowerCase().includes(q)),
    );
  }, [sortedTracks, searchQuery]);

  if (extension.state === 'missing') return <NeedsExtension what="SoundCloud" />;
  if (isLikes) {
    if (auth.state === 'checking') return <PlaylistSkeleton />;
    if (auth.state === 'unavailable') {
      return (
        <EmptyState
          title="Update the extension"
          detail="This version of the BitChord extension doesn’t include SoundCloud yet."
        />
      );
    }
    if (!scSignedIn) {
      return (
        <>
          <PageHeader title="Liked Tracks" back fallback="/soundcloud" />
          <div className="mt-4">
            <SoundCloudAccountBanner showLikedLink={false} />
          </div>
        </>
      );
    }
  }
  const activeIsError = isLikes ? likesQuery.isError && !likesQuery.data : playlist.isError;
  const activeError = isLikes ? likesQuery.error : playlist.error;
  const activeRefetch = isLikes ? likesQuery.refetch : playlist.refetch;
  if (activeIsError) {
    const isNotFound = activeError instanceof Error && /HTTP 404\b/i.test(activeError.message);
    const displayError = isNotFound ? new Error('This playlist could not be found or is private.') : activeError;
    return (
      <>
        <PageHeader title={isLikes ? 'Liked Tracks' : 'Playlist'} back fallback="/library/playlists" />
        <LoadError error={displayError} onRetry={() => void activeRefetch()} />
      </>
    );
  }
  if (!data) return <PlaylistSkeleton />;

  const total = Math.max(data.trackCount, tracks.length);
  const totalLabel =
    isLikes && likesQuery.hasNextPage && data.trackCount <= tracks.length
      ? `${tracks.length}+ tracks`
      : `${total} ${total === 1 ? 'track' : 'tracks'}`;
  const isSystemPlaylist = data.id.startsWith('soundcloud:system-playlists:') || data.id.includes(':system-playlists:');
  const subtitle =
    data.id === 'likes'
      ? 'SoundCloud Likes'
      : isSystemPlaylist
        ? 'SoundCloud Mix'
        : data.isAlbum
          ? 'SoundCloud Album'
          : 'SoundCloud Playlist';
  const libraryKnown = Boolean(libraryState.data) && !libraryState.isError;
  const saved = (libraryState.data?.likedPlaylistIds ?? []).includes(data.id);
  const reposted = (libraryState.data?.repostedPlaylistIds ?? []).includes(data.id);

  const headerInfo: HeaderInfo = {
    title: data.title,
    subtitle,
    meta: [
      totalLabel,
      data.sharing === 'private' ? 'Private' : null,
    ]
      .filter(Boolean)
      .join(' · '),
    description: data.description ?? null,
    thumbnail: data.artworkUrl,
    artists: data.owner ? [{ name: data.owner, id: data.ownerId ? `sc:${data.ownerId}` : null }] : [],
    explicit: false,
    library: data.id !== 'likes' && !isOwned && scSignedIn ? { playlistId: `sc:${data.id}`, saved } : null,
  };
  const context = { source: { title: data.title, type: 'playlist' as const, id: `soundcloud:${id}` } };

  const extra = (
    <>
      {scSignedIn && data.id !== 'likes' && !isSystemPlaylist && data.sharing !== 'private' && !isTempId && (
        <button
          type="button"
          className={detailButton.circle}
          aria-label={reposted ? 'Unrepost' : 'Repost'}
          aria-pressed={reposted}
          title={reposted ? 'Reposted' : 'Repost'}
          disabled={!libraryKnown}
          onClick={() =>
            setRepost.mutate(
              { playlistId: data.id, reposted: !reposted },
              {
                onError: (err) =>
                  toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t update SoundCloud reposts'),
              },
            )
          }
        >
          <Repeat2 size={18} strokeWidth={2.2} className={reposted ? 'text-[#ff5500]' : undefined} />
        </button>
      )}
      {isOwned && (
        <>
          <button
            type="button"
            className={detailButton.circle}
            aria-label="Add tracks"
            title={isTempId ? 'Syncing new playlist…' : 'Add tracks'}
            disabled={isTempId}
            onClick={() => setAddTracksOpen(true)}
          >
            <Plus size={18} strokeWidth={2.2} />
          </button>
          {tracks.length >= 2 && (
            <button
              type="button"
              className={detailButton.circle}
              aria-label="Reorder tracks"
              aria-pressed={reordering}
              title={isTempId ? 'Syncing new playlist…' : 'Reorder tracks'}
              disabled={isTempId}
              onClick={() => {
                setSort('default');
                setSearchOpen(false);
                setSearchQuery('');
                setReordering((v) => !v);
              }}
            >
              <ArrowUpDown size={16} strokeWidth={2.1} className={reordering ? 'text-[#ff5500]' : undefined} />
            </button>
          )}
          <button
            type="button"
            className={detailButton.circle}
            aria-label="Edit playlist"
            title={isTempId ? 'Syncing new playlist…' : 'Edit playlist'}
            disabled={isTempId}
            onClick={() => setRenameOpen(true)}
          >
            <Pencil size={16} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className={detailButton.circle}
            aria-label="Delete playlist"
            title={isTempId ? 'Syncing new playlist…' : 'Delete playlist'}
            disabled={isTempId}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={16} strokeWidth={2.1} />
          </button>
        </>
      )}
    </>
  );

  return (
    <>
      <DetailHeader
        info={headerInfo}
        source={context.source}
        canPlay={visibleTracks.length > 0}
        onPlay={() => playList(visibleTracks, 0, context)}
        onShuffle={() => shuffleList(visibleTracks, context)}
        extra={extra}
        rightActions={
          <AlbumActions
            kind={data.isAlbum ? 'album' : 'playlist'}
            albumId={`soundcloud:${data.id}`}
            albumTitle={data.title}
            shareLink={data.permalinkUrl ?? `https://soundcloud.com/sets/${data.id}`}
            tracks={tracks}
            context={context}
            sort={sort}
            onChangeSort={setSort}
            searchOpen={searchOpen}
            searchQuery={searchQuery}
            matchCount={visibleTracks.length}
            totalCount={tracks.length}
            onOpenSearch={() => setSearchOpen(true)}
            onSearchChange={setSearchQuery}
            onCloseSearch={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
          />
        }
      />
      {reordering && isOwned ? (
        <ReorderTracksEditor
          tracks={tracks}
          saving={updateTracks.isPending}
          onCancel={() => setReordering(false)}
          onSave={(orderedTrackIds) => {
            updateTracks.mutate(
              { playlistId: data.id, trackIds: orderedTrackIds },
              {
                onSuccess: () => setReordering(false),
                onError: (err) =>
                  toast(err instanceof Error && err.message.trim() ? err.message : 'Couldn’t save playlist order'),
              },
            );
          }}
        />
      ) : visibleTracks.length > 0 ? (
        <>
          <TrackList tracks={visibleTracks} variant="playlist" source={context.source} />
          {isLikes && (
            <LoadMoreFooter
              hasNextPage={likesQuery.hasNextPage}
              isFetchingNextPage={likesQuery.isFetchingNextPage}
              isError={likesQuery.isFetchNextPageError}
              onLoadMore={() => void likesQuery.fetchNextPage()}
            />
          )}
        </>
      ) : tracks.length > 0 ? (
        <EmptyState title="No matching tracks" detail={`No tracks matched “${searchQuery}”.`} />
      ) : (
        <EmptyState title="No tracks yet" detail="This SoundCloud playlist has no playable tracks." />
      )}
      <footer className={detailFooter}>
        <p>Streamed directly from SoundCloud.</p>
      </footer>
      {renameOpen && (
        <RenamePlaylistDialog
          key={data.id}
          playlistId={data.id}
          initialTitle={data.title}
          initialDescription={data.description ?? ''}
          initialSharing={data.sharing === 'private' ? 'private' : 'public'}
          onClose={() => setRenameOpen(false)}
        />
      )}
      {addTracksOpen && (
        <AddSoundCloudTracksDialog
          key={data.id}
          playlistId={data.id}
          playlistTitle={data.title}
          existingTrackIds={existingTrackIdSet}
          onClose={() => setAddTracksOpen(false)}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          key={data.id}
          title={`Delete “${data.title}”?`}
          confirmLabel="Delete"
          onConfirm={() => {
            setConfirmDelete(false);
            navigate('/library/playlists', { replace: true });
            del.mutate(
              { playlistId: data.id },
              {
                onError: (err) =>
                  toast(
                    err instanceof Error && err.message.trim() ? err.message : 'Couldn’t delete playlist',
                    undefined,
                    6000,
                  ),
              },
            );
          }}
          onCancel={() => setConfirmDelete(false)}
        >
          This removes the playlist from your SoundCloud account.
        </ConfirmDialog>
      )}
    </>
  );
}
