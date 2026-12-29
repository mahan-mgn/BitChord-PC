import { Heart, User } from 'lucide-react';
import { config } from '@/config';
import { PrefetchLink } from '@/components/PrefetchLink';
import { stateStyles } from '@/components/music/States';
import {
  openSoundCloudSignIn,
  useRefreshSoundCloudAuth,
  useSetSoundCloudConnected,
  useSoundCloudAuth,
} from '@/extension/useSoundCloudAuth';

export function SoundCloudAccountBanner({ showLikedLink = true }: { showLikedLink?: boolean }) {
  const auth = useSoundCloudAuth();
  const connect = useSetSoundCloudConnected();
  const retry = useRefreshSoundCloudAuth();
  if (auth.state !== 'ready') return null;

  const state = auth.auth;
  const sessionExpired = Boolean(state.problem && /session expired/i.test(state.problem));
  if (state.signedIn && sessionExpired) {
    return (
      <div className="mx-(--body-gutter) mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          {state.user?.avatarUrl ? (
            <img src={state.user.avatarUrl} alt="" className="size-10 rounded-full object-cover opacity-75" />
          ) : (
            <span className="grid size-10 place-items-center rounded-full bg-[#ff5500]/75 font-semibold text-white">SC</span>
          )}
          <div className="min-w-0">
            <div className="truncate type-body-emphasized text-primary">
              {state.user?.name ?? 'SoundCloud Account'} · Session expired
            </div>
            <div className="type-caption-1 text-secondary">
              Sign in again to restore Liked Tracks, Stream, Reposts, Following and playlists.
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={stateStyles.button}
            disabled={connect.isPending || retry.isPending}
            onClick={openSoundCloudSignIn}
          >
            Sign In
          </button>
          <button
            type="button"
            className="rounded-pill border border-quaternary px-3 py-1.5 type-callout text-secondary hover:bg-quaternary hover:text-primary"
            disabled={connect.isPending || retry.isPending}
            onClick={() => retry.mutate()}
          >
            Retry
          </button>
          <button
            type="button"
            className="rounded-pill border border-quaternary px-3 py-1.5 type-callout text-secondary hover:bg-quaternary hover:text-primary"
            disabled={connect.isPending}
            onClick={() => connect.mutate(false)}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  }
  if (state.signedIn) {
    const profilePath = state.user?.id ? `/soundcloud/artist/${encodeURIComponent(state.user.id)}` : null;
    return (
      <div className="mx-(--body-gutter) mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-quinary px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          {profilePath ? (
            <PrefetchLink to={profilePath} className="flex min-w-0 items-center gap-3 group/scme">
              {state.user?.avatarUrl ? (
                <img src={state.user.avatarUrl} alt="" className="size-10 rounded-full object-cover" />
              ) : (
                <span className="grid size-10 place-items-center rounded-full bg-[#ff5500] font-semibold text-white">SC</span>
              )}
              <div className="min-w-0">
                <div className="truncate type-body-emphasized text-primary group-hover/scme:underline">
                  {state.user?.name ?? 'SoundCloud Account'}
                </div>
                <div className="truncate type-caption-1 text-secondary">
                  {state.user?.handle ? `@${state.user.handle} · ` : ''}Connected for Liked Tracks, Stream & Playlists
                </div>
              </div>
            </PrefetchLink>
          ) : (
            <>
              {state.user?.avatarUrl ? (
                <img src={state.user.avatarUrl} alt="" className="size-10 rounded-full object-cover" />
              ) : (
                <span className="grid size-10 place-items-center rounded-full bg-[#ff5500] font-semibold text-white">SC</span>
              )}
              <div className="min-w-0">
                <div className="truncate type-body-emphasized text-primary">{state.user?.name ?? 'SoundCloud Account'}</div>
                <div className="truncate type-caption-1 text-secondary">
                  {state.user?.handle ? `@${state.user.handle} · ` : ''}Connected for Liked Tracks, Stream & Playlists
                </div>
              </div>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {profilePath && (
            <PrefetchLink
              to={profilePath}
              className="inline-flex items-center gap-1.5 rounded-pill border border-quaternary px-3.5 py-1.5 type-callout-emphasized text-primary hover:bg-quaternary"
            >
              <User size={14} />
              <span>My Profile</span>
            </PrefetchLink>
          )}
          {showLikedLink && (
            <PrefetchLink
              to="/soundcloud/playlist/likes"
              className="inline-flex items-center gap-1.5 rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill hover:opacity-90"
            >
              <Heart size={14} />
              <span>Liked Tracks</span>
            </PrefetchLink>
          )}
          <button
            type="button"
            className="rounded-pill border border-quaternary px-3 py-1.5 type-callout text-secondary hover:bg-quaternary hover:text-primary"
            disabled={connect.isPending}
            onClick={() => connect.mutate(false)}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  }

  const [detail, action] = !state.browserSignedIn
    ? ['Sign in to SoundCloud to access your Stream, Likes, Reposts, Following and playlists.', 'Sign In']
    : !state.connected
      ? [
          config.desktop
            ? 'You’re signed in to SoundCloud. Connect to show your library and stream here.'
            : 'You’re signed in to SoundCloud in this browser. Connect to show your library and stream here.',
          'Connect',
        ]
      : [state.problem ?? 'Couldn’t read your SoundCloud account.', 'Try Again'];

  return (
    <div className="mx-(--body-gutter) mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-quinary px-4 py-3">
      <p className="type-callout text-secondary">{detail}</p>
      <button
        type="button"
        className={stateStyles.button}
        disabled={connect.isPending || retry.isPending}
        onClick={() =>
          !state.browserSignedIn ? openSoundCloudSignIn() : !state.connected ? connect.mutate(true) : retry.mutate()
        }
      >
        {action}
      </button>
    </div>
  );
}
