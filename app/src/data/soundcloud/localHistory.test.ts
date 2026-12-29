// @vitest-environment happy-dom
import type { SoundCloudTrack } from '@bitchord/shared/bridge';
import { beforeEach, describe, expect, it } from 'vitest';
import { mergeSoundCloudHistory, useSoundCloudLocalHistory } from './localHistory';

function makeTrack(id: string, title: string): SoundCloudTrack {
  return {
    id,
    title,
    artist: 'Artist',
    artistId: null,
    artistAvatarUrl: null,
    artworkUrl: null,
    durationSec: 180,
    permalinkUrl: null,
    genre: null,
    playbackCount: null,
    snipped: false,
  };
}

beforeEach(() => {
  useSoundCloudLocalHistory.setState({ byUser: {} });
});

describe('SoundCloud local Recently Played history', () => {
  it('places newly played tracks at index 0, deduplicates repeats, and isolates accounts', () => {
    const store = useSoundCloudLocalHistory.getState();
    store.record('user-1', makeTrack('1', 'First'));
    store.record('user-1', makeTrack('2', 'Second'));
    store.record('user-1', makeTrack('1', 'First'));
    store.record('user-2', makeTrack('9', 'Other User'));

    const merged = mergeSoundCloudHistory(
      useSoundCloudLocalHistory.getState().byUser['user-1'],
      [makeTrack('2', 'Second'), makeTrack('3', 'From Server')],
      50,
    );

    expect(merged.map((t) => t.id)).toEqual(['1', '2', '3']);
    expect(useSoundCloudLocalHistory.getState().byUser['user-2']?.map((t) => t.id)).toEqual(['9']);
  });
});
