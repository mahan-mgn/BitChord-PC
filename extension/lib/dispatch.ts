import {
  BRIDGE_PROTOCOL,
  errorResponse,
  okResponse,
  type BridgeErrorCode,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
  type BrowserFamily,
  type Capability,
} from '@bitchord/shared/bridge';
import * as discord from './discord';
import { grantedOrigins, lyricsFetch, requestOrigins } from './lyricsFetch';
import * as soundcloud from './soundcloud';
import * as spotify from './spotify';
import { authState, invalidateAccounts, isSessionCookie, selectChannel, setConnected } from './ytAuth';
import { ytFetch } from './ytFetch';

/**
 * The bridge's method table, apart from how messages arrive. The extension's
 * background serves it over runtime messaging; the desktop app (desktop)
 * serves the same table over Electron IPC, with its own `browser` underneath.
 */
export interface DispatchHost {
  /** What `ping` reports as the version. */
  version: string;
  browser: BrowserFamily;
  capabilities: Capability[];
  /** Pushes an event to every open page. */
  broadcast(event: BridgeEvent): void;
  /** Called with the opened tab id when SoundCloud sign-in opens a new tab/window. */
  onSoundCloudSignIn?(tabId: number | undefined): void;
  /** Called when SoundCloud responds with a DataDome verification challenge URL. */
  onSoundCloudChallenge?(challengeUrl: string): void;
}

function createFailureHandler(host: DispatchHost): (id: string, error: unknown) => BridgeResponse {
  return (id: string, error: unknown): BridgeResponse => {
    if (error instanceof soundcloud.SoundCloudChallengeError) {
      host.onSoundCloudChallenge?.(error.challengeUrl);
    }
    const known = (error as { code?: string }).code;
    const code: BridgeErrorCode =
      error instanceof spotify.SpotifyAuthError || error instanceof soundcloud.SoundCloudAuthError
        ? 'unauthenticated'
        : known === 'forbidden' || known === 'unauthenticated' || known === 'permission'
        ? known
        : error instanceof TypeError
          ? 'network'
          : 'internal';
    return errorResponse(id, code, error instanceof Error ? error.message : String(error));
  };
}

export function createDispatcher(host: DispatchHost): (request: BridgeRequest) => Promise<BridgeResponse> {
  const { broadcast } = host;
  const failure = createFailureHandler(host);

  return async function handle(request: BridgeRequest): Promise<BridgeResponse> {
    if (request.protocol !== BRIDGE_PROTOCOL) {
      return errorResponse(
        request.id,
        'protocol',
        `The page speaks bridge protocol ${request.protocol}; this extension speaks ${BRIDGE_PROTOCOL}. Update whichever is older.`,
      );
    }
    try {
      switch (request.method) {
        case 'ping':
          return okResponse<'ping'>(request.id, {
            version: host.version,
            protocol: BRIDGE_PROTOCOL,
            browser: host.browser,
            capabilities: host.capabilities,
          });
        case 'yt.fetch':
          return okResponse<'yt.fetch'>(request.id, await ytFetch((request as BridgeRequest<'yt.fetch'>).params));
        case 'yt.authState':
          return okResponse<'yt.authState'>(
            request.id,
            await authState((request as BridgeRequest<'yt.authState'>).params.refresh === true),
          );
        case 'yt.selectChannel': {
          const state = await selectChannel((request as BridgeRequest<'yt.selectChannel'>).params.channelId);
          broadcast({ event: 'yt.authState', data: state });
          return okResponse<'yt.selectChannel'>(request.id, state);
        }
        case 'yt.setConnected': {
          const state = await setConnected((request as BridgeRequest<'yt.setConnected'>).params.connected === true);
          broadcast({ event: 'yt.authState', data: state });
          return okResponse<'yt.setConnected'>(request.id, state);
        }
        case 'lyrics.fetch':
          return okResponse<'lyrics.fetch'>(request.id, await lyricsFetch((request as BridgeRequest<'lyrics.fetch'>).params));
        case 'lyrics.permissions':
          return okResponse<'lyrics.permissions'>(request.id, {
            granted: await grantedOrigins((request as BridgeRequest<'lyrics.permissions'>).params.origins ?? []),
          });
        case 'lyrics.requestPermissions':
          await requestOrigins((request as BridgeRequest<'lyrics.requestPermissions'>).params.origins ?? []);
          return okResponse<'lyrics.requestPermissions'>(request.id, {});
        case 'spotify.authState': {
          if ((request as BridgeRequest<'spotify.authState'>).params.refresh) spotify.invalidateSession();
          return okResponse<'spotify.authState'>(request.id, await spotify.authState());
        }
        case 'spotify.setConnected': {
          const state = await spotify.setConnected((request as BridgeRequest<'spotify.setConnected'>).params.connected === true);
          broadcast({ event: 'spotify.authState', data: state });
          return okResponse<'spotify.setConnected'>(request.id, state);
        }
        case 'spotify.signIn':
          await browser.tabs.create({ url: 'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F' });
          return okResponse<'spotify.signIn'>(request.id, {});
        case 'spotify.playlists': {
          const { offset } = (request as BridgeRequest<'spotify.playlists'>).params;
          return okResponse<'spotify.playlists'>(request.id, await spotify.playlists(offset ?? 0));
        }
        case 'spotify.tracks': {
          const { playlistId, offset } = (request as BridgeRequest<'spotify.tracks'>).params;
          return okResponse<'spotify.tracks'>(request.id, await spotify.tracks(playlistId, offset ?? 0));
        }
        case 'spotify.playlist':
          return okResponse<'spotify.playlist'>(
            request.id,
            await spotify.playlistInfo((request as BridgeRequest<'spotify.playlist'>).params.playlistId),
          );
        case 'spotify.searchTracks':
          return okResponse<'spotify.searchTracks'>(
            request.id,
            await spotify.searchTracks((request as BridgeRequest<'spotify.searchTracks'>).params.query),
          );
        case 'spotify.canvas':
          return okResponse<'spotify.canvas'>(request.id, {
            url: await spotify.canvas((request as BridgeRequest<'spotify.canvas'>).params.trackId),
          });
        case 'soundcloud.authState': {
          if ((request as BridgeRequest<'soundcloud.authState'>).params.refresh) soundcloud.invalidateSession();
          return okResponse<'soundcloud.authState'>(request.id, await soundcloud.authState());
        }
        case 'soundcloud.setConnected': {
          const state = await soundcloud.setConnected((request as BridgeRequest<'soundcloud.setConnected'>).params.connected === true);
          broadcast({ event: 'soundcloud.authState', data: state });
          return okResponse<'soundcloud.setConnected'>(request.id, state);
        }
        case 'soundcloud.signIn': {
          await soundcloud.prepareSignIn();
          const tab = await browser.tabs.create({ url: 'https://soundcloud.com/signin' });
          host.onSoundCloudSignIn?.(tab?.id);
          return okResponse<'soundcloud.signIn'>(request.id, {});
        }
        case 'soundcloud.libraryState':
          return okResponse<'soundcloud.libraryState'>(
            request.id,
            await soundcloud.libraryState((request as BridgeRequest<'soundcloud.libraryState'>).params.refresh === true),
          );
        case 'soundcloud.search': {
          const { query, kind, limit, offset } = (request as BridgeRequest<'soundcloud.search'>).params;
          return okResponse<'soundcloud.search'>(request.id, await soundcloud.search(query, kind, limit, offset));
        }
        case 'soundcloud.suggestions': {
          const { query, limit } = (request as BridgeRequest<'soundcloud.suggestions'>).params;
          return okResponse<'soundcloud.suggestions'>(request.id, await soundcloud.suggestions(query, limit));
        }
        case 'soundcloud.stream': {
          const { trackId, format } = (request as BridgeRequest<'soundcloud.stream'>).params;
          return okResponse<'soundcloud.stream'>(request.id, await soundcloud.stream(trackId, format));
        }
        case 'soundcloud.resolve':
          return okResponse<'soundcloud.resolve'>(
            request.id,
            await soundcloud.resolve((request as BridgeRequest<'soundcloud.resolve'>).params.url),
          );
        case 'soundcloud.playlist': {
          const { playlistId, limit, cursor } = (request as BridgeRequest<'soundcloud.playlist'>).params;
          return okResponse<'soundcloud.playlist'>(request.id, await soundcloud.playlist(playlistId, limit, cursor));
        }
        case 'soundcloud.userSummary':
          return okResponse<'soundcloud.userSummary'>(
            request.id,
            await soundcloud.userSummary((request as BridgeRequest<'soundcloud.userSummary'>).params.userId),
          );
        case 'soundcloud.user':
          return okResponse<'soundcloud.user'>(
            request.id,
            await soundcloud.user((request as BridgeRequest<'soundcloud.user'>).params.userId),
          );
        case 'soundcloud.playlists':
          return okResponse<'soundcloud.playlists'>(request.id, await soundcloud.playlists());
        case 'soundcloud.selections':
          return okResponse<'soundcloud.selections'>(request.id, await soundcloud.selections());
        case 'soundcloud.charts': {
          const { kind, genre, limit, offset } = (request as BridgeRequest<'soundcloud.charts'>).params;
          return okResponse<'soundcloud.charts'>(request.id, await soundcloud.charts(kind, genre, limit, offset));
        }
        case 'soundcloud.streamFeed': {
          const { limit, cursor } = (request as BridgeRequest<'soundcloud.streamFeed'>).params;
          return okResponse<'soundcloud.streamFeed'>(request.id, await soundcloud.streamFeed(limit, cursor));
        }
        case 'soundcloud.history':
          return okResponse<'soundcloud.history'>(
            request.id,
            await soundcloud.history((request as BridgeRequest<'soundcloud.history'>).params.limit),
          );
        case 'soundcloud.recordPlay': {
          const { trackId, contextUrn } = (request as BridgeRequest<'soundcloud.recordPlay'>).params;
          return okResponse<'soundcloud.recordPlay'>(request.id, await soundcloud.recordPlay(trackId, contextUrn));
        }
        case 'soundcloud.reposts': {
          const { limit, cursor } = (request as BridgeRequest<'soundcloud.reposts'>).params;
          return okResponse<'soundcloud.reposts'>(request.id, await soundcloud.reposts(limit, cursor));
        }
        case 'soundcloud.following':
          return okResponse<'soundcloud.following'>(request.id, await soundcloud.following());
        case 'soundcloud.followers': {
          const { userId, limit, cursor } = (request as BridgeRequest<'soundcloud.followers'>).params;
          return okResponse<'soundcloud.followers'>(request.id, await soundcloud.followers(userId, limit, cursor));
        }
        case 'soundcloud.userFollowings': {
          const { userId, limit, cursor } = (request as BridgeRequest<'soundcloud.userFollowings'>).params;
          return okResponse<'soundcloud.userFollowings'>(
            request.id,
            await soundcloud.userFollowings(userId, limit, cursor),
          );
        }
        case 'soundcloud.related': {
          const { trackId, limit } = (request as BridgeRequest<'soundcloud.related'>).params;
          return okResponse<'soundcloud.related'>(request.id, await soundcloud.related(trackId, limit));
        }
        case 'soundcloud.relatedArtists': {
          const { userId, limit } = (request as BridgeRequest<'soundcloud.relatedArtists'>).params;
          return okResponse<'soundcloud.relatedArtists'>(request.id, await soundcloud.relatedArtists(userId, limit));
        }
        case 'soundcloud.trackDetails':
          return okResponse<'soundcloud.trackDetails'>(
            request.id,
            await soundcloud.trackDetails((request as BridgeRequest<'soundcloud.trackDetails'>).params.trackId),
          );
        case 'soundcloud.waveform': {
          const { trackId, waveformUrl } = (request as BridgeRequest<'soundcloud.waveform'>).params;
          return okResponse<'soundcloud.waveform'>(request.id, await soundcloud.waveform(trackId, waveformUrl));
        }
        case 'soundcloud.comments': {
          const { trackId, limit, cursor } = (request as BridgeRequest<'soundcloud.comments'>).params;
          return okResponse<'soundcloud.comments'>(request.id, await soundcloud.comments(trackId, limit, cursor));
        }
        case 'soundcloud.postComment': {
          const { trackId, body, timestampMs } = (request as BridgeRequest<'soundcloud.postComment'>).params;
          return okResponse<'soundcloud.postComment'>(request.id, await soundcloud.postComment(trackId, body, timestampMs));
        }
        case 'soundcloud.setTrackLike': {
          const { trackId, liked } = (request as BridgeRequest<'soundcloud.setTrackLike'>).params;
          return okResponse<'soundcloud.setTrackLike'>(request.id, await soundcloud.setTrackLike(trackId, liked));
        }
        case 'soundcloud.setTrackRepost': {
          const { trackId, reposted } = (request as BridgeRequest<'soundcloud.setTrackRepost'>).params;
          return okResponse<'soundcloud.setTrackRepost'>(request.id, await soundcloud.setTrackRepost(trackId, reposted));
        }
        case 'soundcloud.setPlaylistLike': {
          const { playlistId, liked } = (request as BridgeRequest<'soundcloud.setPlaylistLike'>).params;
          return okResponse<'soundcloud.setPlaylistLike'>(
            request.id,
            await soundcloud.setPlaylistLike(playlistId, liked),
          );
        }
        case 'soundcloud.setPlaylistRepost': {
          const { playlistId, reposted } = (request as BridgeRequest<'soundcloud.setPlaylistRepost'>).params;
          return okResponse<'soundcloud.setPlaylistRepost'>(
            request.id,
            await soundcloud.setPlaylistRepost(playlistId, reposted),
          );
        }
        case 'soundcloud.setFollow': {
          const { userId, following: follow } = (request as BridgeRequest<'soundcloud.setFollow'>).params;
          return okResponse<'soundcloud.setFollow'>(request.id, await soundcloud.setFollow(userId, follow));
        }
        case 'soundcloud.createPlaylist': {
          const { title, sharing, trackIds } = (request as BridgeRequest<'soundcloud.createPlaylist'>).params;
          return okResponse<'soundcloud.createPlaylist'>(
            request.id,
            await soundcloud.createPlaylist(title, sharing, trackIds),
          );
        }
        case 'soundcloud.updatePlaylistTracks': {
          const { playlistId, trackIds, addTrackIds, removeTrackId } = (
            request as BridgeRequest<'soundcloud.updatePlaylistTracks'>
          ).params;
          return okResponse<'soundcloud.updatePlaylistTracks'>(
            request.id,
            await soundcloud.updatePlaylistTracks(playlistId, { trackIds, addTrackIds, removeTrackId }),
          );
        }
        case 'soundcloud.renamePlaylist': {
          const { playlistId, title, description, sharing } = (
            request as BridgeRequest<'soundcloud.renamePlaylist'>
          ).params;
          return okResponse<'soundcloud.renamePlaylist'>(
            request.id,
            await soundcloud.renamePlaylist(playlistId, title, description, sharing),
          );
        }
        case 'soundcloud.deletePlaylist':
          return okResponse<'soundcloud.deletePlaylist'>(
            request.id,
            await soundcloud.deletePlaylist((request as BridgeRequest<'soundcloud.deletePlaylist'>).params.playlistId),
          );
        case 'discord.state':
          return okResponse<'discord.state'>(request.id, await discord.discordState());
        case 'discord.connect':
          if (!discord.AVAILABLE) return errorResponse(request.id, 'unsupported', 'This build leaves Discord out.');
          await discord.openConnectPage();
          return okResponse<'discord.connect'>(request.id, {});
        case 'discord.disconnect':
          return okResponse<'discord.disconnect'>(request.id, await discord.disconnect());
        case 'discord.setEnabled':
          return okResponse<'discord.setEnabled'>(
            request.id,
            await discord.setEnabled((request as BridgeRequest<'discord.setEnabled'>).params.enabled === true),
          );
        case 'discord.presence': {
          const { track, options } = (request as BridgeRequest<'discord.presence'>).params;
          await discord.setPresence(track, options);
          return okResponse<'discord.presence'>(request.id, {});
        }
        default:
          return errorResponse(request.id, 'unsupported', `${request.method} isn't available in this version of the extension.`);
      }
    } catch (error) {
      return failure(request.id, error);
    }
  };
}

/**
 * A sign-in or sign-out elsewhere in the browser: re-reads the accounts and
 * tells the open pages. Signing in sets several cookies in a burst; this
 * answers the last one.
 */
export function createCookieWatcher(
  broadcast: (event: BridgeEvent) => void,
): (cookie: Browser.cookies.Cookie, removed?: boolean) => void {
  let cookieTimer: ReturnType<typeof setTimeout> | undefined;
  let spotifyCookieTimer: ReturnType<typeof setTimeout> | undefined;
  let soundCloudCookieTimer: ReturnType<typeof setTimeout> | undefined;
  return (cookie, removed) => {
    if (soundcloud.isSessionCookie(cookie)) {
      clearTimeout(soundCloudCookieTimer);
      soundCloudCookieTimer = setTimeout(() => {
        void (removed ? soundcloud.syncCookieSession() : soundcloud.rememberCookieToken(cookie.value).then(() => soundcloud.syncCookieSession()))
          .then((data) => broadcast({ event: 'soundcloud.authState', data }))
          .catch((error: unknown) => console.warn('BitChord: reading the SoundCloud session failed', error));
      }, 1000);
      return;
    }
    if (spotify.isSessionCookie(cookie)) {
      spotify.invalidateSession();
      clearTimeout(spotifyCookieTimer);
      spotifyCookieTimer = setTimeout(() => {
        spotify
          .authState()
          .then((data) => broadcast({ event: 'spotify.authState', data }))
          .catch((error: unknown) => console.warn('BitChord: reading the Spotify session failed', error));
      }, 1000);
      return;
    }
    if (!isSessionCookie(cookie)) return;
    invalidateAccounts();
    clearTimeout(cookieTimer);
    cookieTimer = setTimeout(() => {
      authState(true)
        .then((data) => broadcast({ event: 'yt.authState', data }))
        .catch((error: unknown) => console.warn('BitChord: reading the YouTube session failed', error));
    }, 1000);
  };
}
