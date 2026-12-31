import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { DetectedExtension, SoundCloudAuthState } from '@bitchord/shared/bridge';
import { resetSoundCloudAccountCaches } from '@/data/soundcloud/api';
import { handleSoundCloudVerificationEvent } from '@/data/soundcloud/verification';
import { queryClient } from '@/lib/queryClient';
import { extensionQueryKey, useExtension } from './useExtension';

export const soundCloudAuthQueryKey = ['soundcloud', 'auth'] as const;

const SIGNED_OUT: SoundCloudAuthState = {
  browserSignedIn: false,
  connected: true,
  signedIn: false,
  user: null,
  problem: null,
};

function detected(): DetectedExtension | null {
  return queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey) ?? null;
}

export const soundCloudSupported = (extension: DetectedExtension | null = detected()) =>
  !!extension?.info.capabilities.includes('soundcloud');

export function adoptSoundCloudAuthState(state: SoundCloudAuthState): void {
  const before = queryClient.getQueryData<SoundCloudAuthState>(soundCloudAuthQueryKey);
  queryClient.setQueryData(soundCloudAuthQueryKey, state);
  const changed =
    before !== undefined && (before.signedIn !== state.signedIn || before.user?.id !== state.user?.id);
  if (changed) {
    resetSoundCloudAccountCaches(state.signedIn);
  }
}

const adopt = adoptSoundCloudAuthState;

async function readAuth(refresh: boolean): Promise<SoundCloudAuthState> {
  const extension = detected();
  if (!extension || !soundCloudSupported(extension)) return SIGNED_OUT;
  const state = await extension.bridge.call('soundcloud.authState', { refresh }, { timeoutMs: 25_000 });
  adopt(state);
  return state;
}

export type SoundCloudAuthStatus =
  | { state: 'checking' }
  | { state: 'unavailable' }
  | { state: 'ready'; auth: SoundCloudAuthState };

export function useSoundCloudAvailable(): boolean {
  const extension = useExtension();
  return extension.state === 'present' && soundCloudSupported(extension.extension);
}

export function useSoundCloudAuth(): SoundCloudAuthStatus {
  const extension = useExtension();
  const present = extension.state === 'present' ? extension.extension : null;
  const enabled = soundCloudSupported(present);
  const query = useQuery({
    queryKey: soundCloudAuthQueryKey,
    queryFn: () => readAuth(false),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  useEffect(() => {
    if (!present || !enabled) return;
    return present.bridge.subscribe((event) => {
      if (event.event === 'soundcloud.authState') adopt(event.data);
      else if (event.event === 'soundcloud.verification') handleSoundCloudVerificationEvent(event.data);
    });
  }, [present, enabled]);

  if (extension.state === 'checking' || (enabled && query.isPending)) return { state: 'checking' };
  if (!enabled) return { state: 'unavailable' };
  return { state: 'ready', auth: query.data ?? SIGNED_OUT };
}

export function useSoundCloudSignedIn(): boolean {
  const status = useSoundCloudAuth();
  return status.state === 'ready' && status.auth.signedIn;
}

export function useSetSoundCloudConnected() {
  return useMutation({
    mutationFn: async (connected: boolean) => {
      const extension = detected();
      if (!extension) throw new Error('The extension is not installed');
      return extension.bridge.call('soundcloud.setConnected', { connected });
    },
    onSuccess: adopt,
  });
}

export function useRefreshSoundCloudAuth() {
  return useMutation({ mutationFn: () => readAuth(true) });
}

export function openSoundCloudSignIn(): void {
  void detected()?.bridge.call('soundcloud.signIn', {});
}
