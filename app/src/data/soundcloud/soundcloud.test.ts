import { describe, expect, it, vi } from 'vitest';
import { useAddons } from '@/addons/store';
import { isAddonKey, parseTrackKey, streamForKey } from '@/addons/resolve';
import { artistHref, browseHref, hrefFor } from '@/components/music/links';
import { fetchSongInfo } from '@/data/music/songInfo';
import { extensionQueryKey } from '@/extension/useExtension';
import { queryClient } from '@/lib/queryClient';
import { setCatalogSource, useCatalogStore } from '@/state/catalog';
import type { SoundCloudPlaylist, SoundCloudTrack, SoundCloudUser } from '@bitchord/shared/bridge';
import {
  createSoundCloudPlaylist,
  fetchSoundCloudCharts,
  fetchSoundCloudRelated,
  fetchSoundCloudStream,
  fetchSoundCloudUser,
  filterVisibleSoundCloudTracks,
  formatSoundCloudLicense,
  getSoundCloudTrackMeta,
  isSoundCloudKey,
  isSoundCloudUrl,
  parseSoundCloudTags,
  parseSoundCloudTimestampSec,
  pickSoundCloudLatestRelease,
  setSoundCloudTrackLike,
  soundCloudPlaylistToMusicItem,
  soundCloudTrackIdOf,
  soundCloudTrackKey,
  soundCloudTrackToMusicItem,
  soundCloudTrackToTrack,
  soundCloudUserToMusicItem,
} from './api';
import { findSoundCloudGenreSpec, soundCloudCategoryGroups } from './catalog';
import { soundCloudGenreArtworkQuery, soundCloudKeys } from './queries';

const SAMPLE_TRACK: SoundCloudTrack = {
  id: '2054032840',
  title: 'Night Ride',
  artist: 'Synthwave Radio',
  artistId: '998877',
  artistAvatarUrl: 'https://i1.sndcdn.com/avatars-0001-large.jpg',
  artworkUrl: 'https://i1.sndcdn.com/artworks-0001-t500x500.jpg',
  durationSec: 214,
  permalinkUrl: 'https://soundcloud.com/synthwave/night-ride',
  genre: 'Electronic',
  playbackCount: 45_200,
  snipped: false,
  likesCount: 1200,
  repostsCount: 340,
  commentCount: 42,
  releaseDate: '2025-04-12T00:00:00Z',
  labelName: 'Neon Records',
  bpm: 124,
  license: 'all-rights-reserved',
  tagList: 'synthwave retrowave',
};

const SAMPLE_PLAYLIST: SoundCloudPlaylist = {
  id: '123456',
  title: 'Late Night Drives',
  owner: 'Synthwave Radio',
  ownerId: '998877',
  artworkUrl: 'https://i1.sndcdn.com/artworks-0002-t500x500.jpg',
  trackCount: 18,
  permalinkUrl: 'https://soundcloud.com/synthwave/sets/late-night-drives',
  isAlbum: false,
};

const SAMPLE_USER: SoundCloudUser = {
  id: '998877',
  name: 'Synthwave Radio',
  handle: 'synthwave',
  avatarUrl: 'https://i1.sndcdn.com/avatars-0001-t500x500.jpg',
  followersCount: 12_400,
  trackCount: 37,
  description: 'Retro electronic mixes',
  permalinkUrl: 'https://soundcloud.com/synthwave',
};

function installMockBridge(mockBridgeCall: ReturnType<typeof vi.fn>) {
  queryClient.setQueryData(extensionQueryKey, {
    info: {
      version: '0.4.4',
      protocol: 1,
      browser: 'chromium',
      capabilities: ['soundcloud'],
    },
    bridge: { call: mockBridgeCall },
  });
}

describe('SoundCloud keys and URLs', () => {
  it('encodes track keys using the shared addon key scheme', () => {
    const key = soundCloudTrackKey('2054032840');
    expect(key).toBe('src:soundcloud::2054032840');
    expect(isSoundCloudKey(key)).toBe(true);
    expect(isAddonKey(key)).toBe(true);
    expect(parseTrackKey(key)).toEqual({ configId: 'soundcloud', trackId: '2054032840' });
    expect(soundCloudTrackIdOf(key)).toBe('2054032840');
    expect(isSoundCloudKey('dQw4w9WgXcQ')).toBe(false);
    expect(soundCloudTrackIdOf('src:tidal::123')).toBeNull();
  });

  it('recognizes SoundCloud URLs and rejects unrelated hosts', () => {
    expect(isSoundCloudUrl('https://soundcloud.com/artist/track')).toBe(true);
    expect(isSoundCloudUrl('https://m.soundcloud.com/artist/sets/mix')).toBe(true);
    expect(isSoundCloudUrl('https://on.soundcloud.com/abc123')).toBe(true);
    expect(isSoundCloudUrl('https://music.youtube.com/watch?v=123')).toBe(false);
    expect(isSoundCloudUrl('not a url')).toBe(false);
  });

  it('parses SoundCloud #t= timestamp fragments', () => {
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b#t=1:30')).toBe(90);
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b#t=1:02:03')).toBe(3723);
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b#t=75')).toBe(75);
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b#t=1h2m3s')).toBe(3723);
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b')).toBeNull();
    expect(parseSoundCloudTimestampSec('https://soundcloud.com/a/b#t=0:00')).toBeNull();
  });
});

describe('SoundCloud mappers, genres, and routes', () => {
  it('maps a SoundCloud track to Track and caches its metadata', () => {
    const track = soundCloudTrackToTrack(SAMPLE_TRACK, 3);
    expect(track).toMatchObject({
      videoId: 'src:soundcloud::2054032840',
      title: 'Night Ride',
      artists: [{ name: 'Synthwave Radio', id: 'sc:998877' }],
      album: null,
      durationSec: 214,
      index: 3,
      plays: '45.2K plays',
    });
    const withAlbum = soundCloudTrackToTrack({
      ...SAMPLE_TRACK,
      publisherMetadata: { albumTitle: 'Midnight Signals' },
    });
    expect(withAlbum.album).toEqual({ name: 'Midnight Signals', id: null });
    expect(getSoundCloudTrackMeta(track.videoId)?.permalinkUrl).toBe('https://soundcloud.com/synthwave/night-ride');
    expect(artistHref(track.artists[0]!.id)).toBe('/soundcloud/artist/998877');

    const withoutPlays = soundCloudTrackToTrack({ ...SAMPLE_TRACK, playbackCount: null });
    expect(withoutPlays.plays).toBe('SoundCloud');
  });

  it('labels snipped tracks as previews', () => {
    const item = soundCloudTrackToMusicItem({ ...SAMPLE_TRACK, snipped: true });
    expect(item.subtitle).toBe('Synthwave Radio · Preview');
  });

  it('maps SoundCloud playlists, albums, and users to navigable MusicItems', () => {
    const playlist = soundCloudPlaylistToMusicItem(SAMPLE_PLAYLIST);
    expect(playlist.kind).toBe('soundcloud-playlist');
    expect(playlist.subtitle).toBe('Synthwave Radio · 18 tracks');
    expect(hrefFor(playlist)).toBe('/soundcloud/playlist/123456');

    const album = soundCloudPlaylistToMusicItem({ ...SAMPLE_PLAYLIST, isAlbum: true });
    expect(album.subtitle).toBe('Album · Synthwave Radio · 18 tracks');

    const user = soundCloudUserToMusicItem(SAMPLE_USER);
    expect(user.kind).toBe('soundcloud-artist');
    expect(user.subtitle).toBe('12.4K followers');
    expect(hrefFor(user)).toBe('/soundcloud/artist/998877');
  });

  it('resolves SoundCloud genre specs, category groups, and browse hrefs', () => {
    const groups = soundCloudCategoryGroups();
    expect(groups).toHaveLength(2);
    expect(groups[0]!.title).toBe('Charts');
    expect(groups[1]!.title).toBe('Genres');
    expect(groups[1]!.categories.length).toBeGreaterThanOrEqual(25);

    const spec = findSoundCloudGenreSpec('chart_top_electronic');
    expect(spec.genreUrn).toBe('soundcloud:genres:electronic');
    expect(browseHref({ browseId: 'sc:genre:chart_top_electronic', params: null })).toBe(
      '/soundcloud/genre/chart_top_electronic',
    );
  });

  it('persists catalog source transitions cleanly', () => {
    setCatalogSource('soundcloud');
    expect(useCatalogStore.getState().source).toBe('soundcloud');
    setCatalogSource('youtube');
    expect(useCatalogStore.getState().source).toBe('youtube');
  });

  it('caches track metadata from artist tracks, likes, and reposts', async () => {
    const mockBridgeCall = vi.fn();
    installMockBridge(mockBridgeCall);

    const likedTrack: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '3000001',
      title: 'Liked Track',
      permalinkUrl: 'https://soundcloud.com/other/liked',
    };
    const repostedTrack: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '3000002',
      title: 'Reposted Track',
      permalinkUrl: 'https://soundcloud.com/other/reposted',
    };
    mockBridgeCall.mockResolvedValueOnce({
      user: SAMPLE_USER,
      tracks: [SAMPLE_TRACK],
      playlists: [SAMPLE_PLAYLIST],
      likes: [likedTrack],
      likedPlaylists: [],
      reposts: [repostedTrack],
      repostedPlaylists: [SAMPLE_PLAYLIST],
    });

    const profile = await fetchSoundCloudUser('998877');
    expect(profile.likes).toHaveLength(1);
    expect(profile.reposts).toHaveLength(1);
    expect(profile.repostedPlaylists).toHaveLength(1);
    expect(getSoundCloudTrackMeta(soundCloudTrackKey('3000001'))?.permalinkUrl).toBe('https://soundcloud.com/other/liked');
    expect(getSoundCloudTrackMeta(soundCloudTrackKey('3000002'))?.permalinkUrl).toBe('https://soundcloud.com/other/reposted');
  });

  it('calls charts, related, mutations, and populates Song Info for SoundCloud tracks', async () => {
    const mockBridgeCall = vi.fn();
    installMockBridge(mockBridgeCall);

    mockBridgeCall.mockResolvedValueOnce({ tracks: [SAMPLE_TRACK], nextOffset: 30 });
    const charts = await fetchSoundCloudCharts('top', 'soundcloud:genres:electronic', 30, 0);
    expect(charts.tracks).toHaveLength(1);
    expect(mockBridgeCall).toHaveBeenLastCalledWith(
      'soundcloud.charts',
      { kind: 'top', genre: 'soundcloud:genres:electronic', limit: 30, offset: 0 },
      { timeoutMs: 25_000 },
    );

    mockBridgeCall.mockResolvedValueOnce([SAMPLE_TRACK]);
    const related = await fetchSoundCloudRelated('2054032840', 25);
    expect(related).toHaveLength(1);

    mockBridgeCall.mockResolvedValueOnce({ ok: true });
    await setSoundCloudTrackLike('2054032840', true);
    expect(mockBridgeCall).toHaveBeenLastCalledWith(
      'soundcloud.setTrackLike',
      { trackId: '2054032840', liked: true },
      { timeoutMs: 30_000 },
    );

    mockBridgeCall.mockResolvedValueOnce(SAMPLE_PLAYLIST);
    const created = await createSoundCloudPlaylist('My Mix', 'private', ['2054032840']);
    expect(created.id).toBe('123456');

    mockBridgeCall.mockResolvedValueOnce(SAMPLE_TRACK);
    const track = soundCloudTrackToTrack(SAMPLE_TRACK);
    const info = await fetchSongInfo(track.videoId, track);
    expect(info.failed).toBe(false);
    expect(info.album).toBe('Neon Records');
    expect(info.releaseDate).toBe('2025-04-12');
    expect(info.views).toBe('45200');
    expect(info.likes).toBe('1.2K');
    expect(info.comments).toBe('42');
    expect(info.credits.some((c) => c.role === 'BPM' && c.text === '124')).toBe(true);

    const noLabelTrack: SoundCloudTrack = { ...SAMPLE_TRACK, id: '2054032841', labelName: null };
    mockBridgeCall.mockResolvedValueOnce(noLabelTrack);
    const noLabelMapped = soundCloudTrackToTrack(noLabelTrack);
    const noLabelInfo = await fetchSongInfo(noLabelMapped.videoId, noLabelMapped);
    expect(noLabelInfo.album).toBeNull();
  });

  it('marks preview flag, filters only snipped previews, and passes preferred stream format', async () => {
    const fullShort: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '101',
      title: '25s Interlude',
      durationSec: 25,
      snipped: false,
    };
    const snippedPreview: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '102',
      title: 'Go+ Snipped Track',
      durationSec: 30,
      snipped: true,
    };

    expect(soundCloudTrackToTrack(fullShort).preview).toBe(false);
    expect(soundCloudTrackToTrack(snippedPreview).preview).toBe(true);
    expect(soundCloudTrackToMusicItem(fullShort).preview).toBe(false);
    expect(soundCloudTrackToMusicItem(snippedPreview).preview).toBe(true);

    expect(filterVisibleSoundCloudTracks([fullShort, snippedPreview], false).map((t) => t.id)).toEqual(['101', '102']);
    expect(filterVisibleSoundCloudTracks([fullShort, snippedPreview], true).map((t) => t.id)).toEqual(['101']);

    const mockBridgeCall = vi.fn().mockResolvedValueOnce({
      url: 'https://cf-media.sndcdn.com/test.mp3',
      transport: null,
      codec: 'mp3',
      kbps: 128,
      snipped: false,
    });
    installMockBridge(mockBridgeCall);
    useAddons.getState().setSoundCloudStreamFormat('mp3');
    await fetchSoundCloudStream('101');
    expect(mockBridgeCall).toHaveBeenLastCalledWith('soundcloud.stream', { trackId: '101', format: 'mp3' }, { timeoutMs: 25_000 });

    // Downloading while Data Saver (opus) is active falls back to 'auto' so downloads remain assemblable.
    mockBridgeCall.mockResolvedValueOnce({
      url: 'https://cf-hls-media.sndcdn.com/test.m3u8',
      transport: 'hls',
      codec: 'aac',
      kbps: 160,
      snipped: false,
    });
    useAddons.getState().setSoundCloudStreamFormat('opus');
    const dlStream = await streamForKey(soundCloudTrackKey('101'), { forDownload: true });
    expect(dlStream?.format.codec).toBe('aac');
    expect(mockBridgeCall).toHaveBeenLastCalledWith('soundcloud.stream', { trackId: '101', format: 'auto' }, { timeoutMs: 25_000 });
    useAddons.getState().setSoundCloudStreamFormat('auto');
  });

  it('picks the newest single or album/EP as Latest Release and caches topTracks', async () => {
    const oldTrack: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '1',
      title: 'Old Single',
      releaseDate: '2024-05-01T00:00:00Z',
    };
    const newTrack: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '2',
      title: 'SPOOKY',
      releaseDate: '2026-02-01T00:00:00Z',
    };
    const album2025: SoundCloudPlaylist = {
      ...SAMPLE_PLAYLIST,
      id: '100',
      title: 'YOUNG MORVARID',
      isAlbum: true,
      releaseDate: '2025-08-01T00:00:00Z',
      setType: 'album',
    };
    const epSameDay: SoundCloudPlaylist = {
      ...album2025,
      id: '101',
      title: 'Winter EP',
      releaseDate: '2026-02-01T00:00:00Z',
      setType: 'ep',
    };
    const playlist2026: SoundCloudPlaylist = {
      ...SAMPLE_PLAYLIST,
      id: '102',
      title: 'Random Playlist',
      isAlbum: false,
      releaseDate: '2026-12-01T00:00:00Z',
      setType: null,
    };

    const latestSingle = pickSoundCloudLatestRelease([oldTrack, newTrack], [album2025, playlist2026]);
    expect(latestSingle?.item.title).toBe('SPOOKY');
    expect(latestSingle?.item.subtitle).toBe('Single • 2026');
    expect(latestSingle?.recentLabel).toBe('Recent Single');
    expect(latestSingle?.track?.id).toBe('2');
    expect(latestSingle?.playlist).toBeNull();

    const latestEp = pickSoundCloudLatestRelease([oldTrack, newTrack], [album2025, epSameDay, playlist2026]);
    expect(latestEp?.item.title).toBe('Winter EP');
    expect(latestEp?.item.subtitle).toBe('EP • 2026');
    expect(latestEp?.recentLabel).toBe('Recent EP');
    expect(latestEp?.playlist?.id).toBe('101');
    expect(latestEp?.track).toBeNull();

    const topTrack: SoundCloudTrack = {
      ...SAMPLE_TRACK,
      id: '9001',
      title: 'Top Hit',
      permalinkUrl: 'https://soundcloud.com/artist/top-hit',
    };
    const mockBridgeCall = vi.fn().mockResolvedValueOnce({
      user: SAMPLE_USER,
      tracks: [oldTrack],
      topTracks: [topTrack],
      playlists: [album2025],
      likes: [],
      likedPlaylists: [],
      reposts: [],
      repostedPlaylists: [],
    });
    installMockBridge(mockBridgeCall);
    const profile = await fetchSoundCloudUser('998877');
    expect(profile.topTracks).toHaveLength(1);
    expect(getSoundCloudTrackMeta(soundCloudTrackKey('9001'))?.permalinkUrl).toBe(
      'https://soundcloud.com/artist/top-hit',
    );
  });

  it('parses SoundCloud quoted tags and formats licenses for Behind this track', () => {
    expect(parseSoundCloudTags('synthwave "lo-fi hip hop" ambient Synthwave')).toEqual([
      'synthwave',
      'lo-fi hip hop',
      'ambient',
    ]);
    expect(parseSoundCloudTags('')).toEqual([]);
    expect(formatSoundCloudLicense('all-rights-reserved')).toBe('All Rights Reserved');
    expect(formatSoundCloudLicense('cc-by-nc-sa')).toBe('Creative Commons BY-NC-SA');
    expect(formatSoundCloudLicense('cc0')).toBe('Public Domain (CC0)');
    expect(formatSoundCloudLicense(null)).toBeNull();
  });

  it('resolves SoundCloud genre artwork from cache or limited chart fetch', async () => {
    const mockBridgeCall = vi.fn();
    installMockBridge(mockBridgeCall);
    queryClient.removeQueries({ queryKey: ['soundcloud', 'charts'] });
    queryClient.removeQueries({ queryKey: ['soundcloud', 'genreArtwork'] });

    // Cached chart data avoids an extra bridge request.
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:electronic', 24), {
      tracks: [{ ...SAMPLE_TRACK, artworkUrl: null }, SAMPLE_TRACK],
      nextOffset: null,
    });
    const fromCache = await queryClient.fetchQuery(
      soundCloudGenreArtworkQuery('top', 'soundcloud:genres:electronic'),
    );
    expect(fromCache).toBe(SAMPLE_TRACK.artworkUrl);
    expect(mockBridgeCall).not.toHaveBeenCalled();

    // Uncached genre fetches a small chart page and returns the first non-null artwork.
    mockBridgeCall.mockResolvedValueOnce({
      tracks: [{ ...SAMPLE_TRACK, id: '500', artworkUrl: null }, { ...SAMPLE_TRACK, id: '501', artworkUrl: 'https://i1.sndcdn.com/artworks-501-large.jpg' }],
      nextOffset: null,
    });
    const fromApi = await queryClient.fetchQuery(
      soundCloudGenreArtworkQuery('top', 'soundcloud:genres:techno'),
    );
    expect(fromApi).toBe('https://i1.sndcdn.com/artworks-501-large.jpg');
    expect(mockBridgeCall).toHaveBeenCalledWith(
      'soundcloud.charts',
      { kind: 'top', genre: 'soundcloud:genres:techno', limit: 5, offset: 0 },
      { timeoutMs: 25_000 },
    );
  });
});
