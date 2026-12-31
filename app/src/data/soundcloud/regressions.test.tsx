// @vitest-environment happy-dom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectedExtension, SoundCloudPlaylist, SoundCloudTrack } from '@bitchord/shared/bridge';
import { streamForKey } from '@/addons/resolve';
import { useAddons } from '@/addons/store';
import { PlaylistChoices } from '@/components/music/TrackMenu';
import {
  clearSoundCloudPlaylistTombstone,
  fetchSoundCloudPlaylists,
  getSoundCloudPlaylistMeta,
  getSoundCloudTrackMeta,
  rememberSoundCloudPlaylist,
  rememberSoundCloudTrack,
  soundCloudTrackKey,
} from '@/data/soundcloud/api';
import {
  soundCloudKeys,
  useDeleteSoundCloudPlaylist,
  useSetSoundCloudTrackLike,
  useUpdateSoundCloudPlaylistTracks,
} from '@/data/soundcloud/queries';
import {
  clearPendingSoundCloudVerificationsForTest,
  handleSoundCloudVerificationEvent,
  runSoundCloudWriteWithVerification,
} from '@/data/soundcloud/verification';
import { extensionQueryKey } from '@/extension/useExtension';
import { adoptSoundCloudAuthState, soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import { SoundCloudCommentsPanel } from '@/shell/SoundCloudCommentsPanel';
import { useToast } from '@/state/toast';

function installMockExtension(callImpl: ReturnType<typeof vi.fn>) {
  const extension: DetectedExtension = {
    info: { version: '1.0.0', protocol: 1, browser: 'chromium', capabilities: ['soundcloud'] },
    bridge: {
      call: callImpl,
      subscribe: () => () => {},
    } as unknown as DetectedExtension['bridge'],
  };
  queryClient.setQueryData(extensionQueryKey, extension);
  return extension;
}

const sampleTrack: SoundCloudTrack = {
  id: '101',
  title: 'Track One',
  artist: 'Artist A',
  artistId: '1',
  artistAvatarUrl: null,
  artworkUrl: null,
  durationSec: 180,
  permalinkUrl: null,
  genre: null,
  playbackCount: 100,
  snipped: false,
};

const samplePlaylist: SoundCloudPlaylist = {
  id: '501',
  title: 'My Playlist',
  owner: 'Alice',
  ownerId: '1',
  artworkUrl: null,
  trackCount: 1,
  permalinkUrl: null,
  isAlbum: false,
  sharing: 'private',
  tracks: [sampleTrack],
};

describe('SoundCloud P1 regressions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    queryClient.clear();
    clearPendingSoundCloudVerificationsForTest();
    useToast.getState().dismiss();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
    clearPendingSoundCloudVerificationsForTest();
    vi.restoreAllMocks();
  });

  it('P1 #4: track-menu New Playlist offers Private/Public and defaults to Private', async () => {
    const callMock = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'soundcloud.playlists') return [];
      if (method === 'soundcloud.libraryState') {
        return {
          likedTrackIds: [],
          repostedTrackIds: [],
          likedPlaylistIds: [],
          repostedPlaylistIds: [],
          followingIds: [],
          ownedPlaylistIds: [],
        };
      }
      if (method === 'soundcloud.createPlaylist') {
        return { ...samplePlaylist, title: String(params.title), sharing: params.sharing };
      }
      return {};
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudAuthQueryKey, {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '1', name: 'Alice', handle: 'alice', avatarUrl: null },
      problem: null,
    });
    queryClient.setQueryData(soundCloudKeys.playlists, []);
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [],
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlaylistChoices videoId={soundCloudTrackKey('101')} onDone={() => {}} onBack={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const newBtn = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('New Playlist'));
    expect(newBtn).toBeTruthy();
    await act(async () => {
      newBtn!.click();
    });

    const privateBtn = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Private');
    const publicBtn = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Public');
    expect(privateBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(publicBtn?.getAttribute('aria-pressed')).toBe('false');

    const input = container.querySelector('input[type="text"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Late Night Mix');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(callMock).toHaveBeenCalledWith(
      'soundcloud.createPlaylist',
      { title: 'Late Night Mix', sharing: 'private', trackIds: ['101'] },
      expect.any(Object),
    );
  });

  it('P1 #6: switching SoundCloud accounts clears all account-scoped caches and metadata maps', () => {
    rememberSoundCloudTrack(sampleTrack);
    rememberSoundCloudPlaylist(samplePlaylist);
    queryClient.setQueryData(soundCloudAuthQueryKey, {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '1', name: 'Alice', handle: 'alice', avatarUrl: null },
      problem: null,
    });
    queryClient.setQueryData(soundCloudKeys.playlists, [samplePlaylist]);
    queryClient.setQueryData(soundCloudKeys.user('1'), { user: { id: '1', name: 'Alice' } });
    queryClient.setQueryData(soundCloudKeys.selections, [{ id: 's1', title: 'For Alice', playlists: [samplePlaylist] }]);

    adoptSoundCloudAuthState({
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '2', name: 'Bob', handle: 'bob', avatarUrl: null },
      problem: null,
    });

    expect(getSoundCloudTrackMeta(soundCloudTrackKey('101'))).toBeNull();
    expect(getSoundCloudPlaylistMeta('501')).toBeNull();
    expect(queryClient.getQueryData(soundCloudKeys.playlists)).toBeUndefined();
    expect(queryClient.getQueryData(soundCloudKeys.user('1'))).toBeUndefined();
    expect(queryClient.getQueryData(soundCloudKeys.selections)).toBeUndefined();
  });

  it('P1 #8: retries DataDome-blocked write exactly once after verification completes and reports dismissal with Retry', async () => {
    let calls = 0;
    const promise = runSoundCloudWriteWithVerification('Repost track', async () => {
      calls++;
      if (calls === 1) throw new Error('SoundCloud verification required — complete the check in the verification window');
      return { ok: true };
    });

    await Promise.resolve();
    handleSoundCloudVerificationEvent({ status: 'completed' });
    await expect(promise).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);

    const dismissedPromise = runSoundCloudWriteWithVerification('Repost track', async () => {
      throw new Error('SoundCloud verification required — complete the check in the verification window');
    });
    await Promise.resolve();
    handleSoundCloudVerificationEvent({ status: 'dismissed' });
    await expect(dismissedPromise).rejects.toThrow(/verification was closed/i);
    expect(useToast.getState().current?.action?.label).toBe('Retry');
  });

  it('P1 #9 & #10: refuses snipped previews and MP3-HLS / Opus-HLS streams on download', async () => {
    useAddons.setState({ soundCloudStreamFormat: 'auto' });
    const callMock = vi.fn();
    installMockExtension(callMock);

    // P1 #9: snipped preview refused
    callMock.mockResolvedValueOnce({
      url: 'https://cf-media.sndcdn.com/preview.mp3',
      transport: null,
      codec: 'mp3',
      kbps: 128,
      snipped: true,
    });
    await expect(streamForKey(soundCloudTrackKey('999'), { forDownload: true })).rejects.toThrow(/30-second preview/i);

    // P1 #10: MP3-HLS refused with clear message
    callMock.mockResolvedValueOnce({
      url: 'https://cf-hls-media.sndcdn.com/playlist.m3u8',
      transport: 'hls',
      codec: 'mp3',
      kbps: 128,
      snipped: false,
    });
    await expect(streamForKey(soundCloudTrackKey('888'), { forDownload: true })).rejects.toThrow(/MP3-HLS/i);

    // P1 #10: Opus-HLS refused with clear message
    callMock.mockResolvedValueOnce({
      url: 'https://cf-hls-opus-media.sndcdn.com/playlist.m3u8',
      transport: 'hls',
      codec: 'opus',
      kbps: 64,
      snipped: false,
    });
    await expect(streamForKey(soundCloudTrackKey('777'), { forDownload: true })).rejects.toThrow(/OPUS-HLS/i);
  });

  it('P1 #3 (UI optimistic): handles simultaneous add+remove and trackIds: []', async () => {
    const t2: SoundCloudTrack = { ...sampleTrack, id: '102', title: 'Track Two' };
    rememberSoundCloudTrack(t2);
    const callMock = vi.fn(async (_method: string, params: Record<string, unknown>) => {
      if (Array.isArray(params.trackIds) && params.trackIds.length === 0) {
        return { ...samplePlaylist, tracks: [], trackCount: 0 };
      }
      return { ...samplePlaylist, tracks: [t2], trackCount: 1 };
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudKeys.playlist('501'), samplePlaylist);

    function Harness() {
      const update = useUpdateSoundCloudPlaylistTracks();
      return (
        <>
          <button
            data-testid="add-remove"
            onClick={() => update.mutate({ playlistId: '501', addTrackIds: ['102'], removeTrackId: '101' })}
          />
          <button
            data-testid="clear"
            onClick={() => update.mutate({ playlistId: '501', trackIds: [] })}
          />
        </>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await act(async () => {
      (container.querySelector('[data-testid="add-remove"]') as HTMLButtonElement).click();
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('501'))?.tracks?.map((t) => t.id)).toEqual(['102']);

    await act(async () => {
      (container.querySelector('[data-testid="clear"]') as HTMLButtonElement).click();
    });
    const cleared = queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('501'));
    expect(cleared?.tracks).toEqual([]);
    expect(cleared?.trackCount).toBe(0);
  });

  it('P1 #7: does not blindly roll back like state on timeout/unknown outcome', async () => {
    const callMock = vi.fn(async (method: string) => {
      if (method === 'soundcloud.setTrackLike') {
        throw new Error('Request timed out after 30000ms');
      }
      return {
        likedTrackIds: ['101'],
        repostedTrackIds: [],
        likedPlaylistIds: [],
        repostedPlaylistIds: [],
        followingIds: [],
        ownedPlaylistIds: [],
      };
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [],
    });

    function Harness() {
      const like = useSetSoundCloudTrackLike();
      return (
        <button
          data-testid="like"
          onClick={() => like.mutate({ trackId: '101', liked: true })}
        />
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await act(async () => {
      (container.querySelector('[data-testid="like"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Must not revert '101' back to unliked on timeout; it reconciles via refetch instead.
    expect(
      queryClient.getQueryData<{ likedTrackIds: string[] }>(soundCloudKeys.libraryState)?.likedTrackIds,
    ).toContain('101');
  });

  it('P1 #12: clears comment draft when switching from track A to track B', async () => {
    const callMock = vi.fn(async (method: string) => {
      if (method === 'soundcloud.comments') return { comments: [], nextHref: null };
      return {};
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudAuthQueryKey, {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '1', name: 'Alice', handle: 'alice', avatarUrl: null },
      problem: null,
    });

    const renderTrack = async (trackId: string) => {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[`/track/${trackId}`]}>
              <Routes>
                <Route path="/track/:id" element={<SoundCloudCommentsPanel trackId={trackId} showComposer />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>,
        );
      });
    };

    await renderTrack('track-a');
    const input = container.querySelector('input[placeholder="Write a comment…"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Draft for track A');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(input.value).toBe('Draft for track A');

    await renderTrack('track-b');
    const inputAfter = container.querySelector('input[placeholder="Write a comment…"]') as HTMLInputElement;
    expect(inputAfter.value).toBe('');
  });

  it('P2 #19: loading more comments merges into the shared query cache so waveform pins/live pill see beyond page 1', async () => {
    const page1 = {
      comments: [
        { id: 'c1', body: 'First', author: 'A', authorId: '1', authorAvatarUrl: null, timestampMs: 1000, createdAt: null },
      ],
      nextHref: 'https://api-v2.soundcloud.com/tracks/track-x/comments?offset=1',
    };
    const page2 = {
      comments: [
        { id: 'c1', body: 'First', author: 'A', authorId: '1', authorAvatarUrl: null, timestampMs: 1000, createdAt: null },
        { id: 'c2', body: 'Second', author: 'B', authorId: '2', authorAvatarUrl: null, timestampMs: 90000, createdAt: null },
      ],
      nextHref: null,
    };
    const callMock = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'soundcloud.comments') return params.cursor ? page2 : page1;
      return {};
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudKeys.comments('track-x', 60), page1);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <SoundCloudCommentsPanel trackId="track-x" showComposer={false} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const loadMoreBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Load more comments'),
    );
    expect(loadMoreBtn).toBeTruthy();
    await act(async () => {
      loadMoreBtn!.click();
    });

    const cached = queryClient.getQueryData<{ comments: Array<{ id: string }>; nextHref: string | null }>(
      soundCloudKeys.comments('track-x', 60),
    );
    expect(cached?.comments.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(cached?.nextHref).toBeNull();
  });

  it('smoke fix: deleted playlist is not resurrected by a lagging eventual-consistency refetch, and 500 error rolls back visibly', async () => {
    clearSoundCloudPlaylistTombstone('501');
    const keepPlaylist: SoundCloudPlaylist = { ...samplePlaylist, id: '502', title: 'Keep Me' };
    const callMock = vi.fn(async (method: string) => {
      if (method === 'soundcloud.deletePlaylist') return { ok: true };
      if (method === 'soundcloud.playlists') {
        // Simulate SoundCloud read replica still returning deleted playlist 501 (now 0 tracks)
        return [{ ...samplePlaylist, tracks: [], trackCount: 0 }, keepPlaylist];
      }
      return {};
    });
    installMockExtension(callMock);
    queryClient.setQueryData(soundCloudKeys.playlists, [samplePlaylist, keepPlaylist]);
    queryClient.setQueryData(soundCloudKeys.playlist('501'), samplePlaylist);

    function Harness() {
      const del = useDeleteSoundCloudPlaylist();
      return (
        <button
          data-testid="del"
          onClick={() => del.mutate({ playlistId: '501' })}
        />
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await act(async () => {
      (container.querySelector('[data-testid="del"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const refetched = await fetchSoundCloudPlaylists();
    expect(refetched.map((p) => p.id)).toEqual(['502']);
    expect(getSoundCloudPlaylistMeta('501')).toBeNull();

    // Non-404 error must restore snapshot so deletion failure is not silently swallowed.
    clearSoundCloudPlaylistTombstone('502');
    callMock.mockImplementationOnce(async () => {
      throw new Error('SoundCloud API HTTP 500');
    });
    queryClient.setQueryData(soundCloudKeys.playlists, [keepPlaylist]);
    const onError = vi.fn();
    function ErrHarness() {
      const del = useDeleteSoundCloudPlaylist();
      return (
        <button
          data-testid="del-err"
          onClick={() => del.mutate({ playlistId: '502' }, { onError })}
        />
      );
    }
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ErrHarness />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      (container.querySelector('[data-testid="del-err"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.map((p) => p.id)).toEqual(['502']);
  });
});
