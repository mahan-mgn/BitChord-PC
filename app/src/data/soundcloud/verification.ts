import type { SoundCloudVerificationEvent } from '@bitchord/shared/bridge';
import { toast } from '@/state/toast';

interface PendingChallengeRetry {
  label: string;
  retry: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  retried: boolean;
}

const pending = new Set<PendingChallengeRetry>();

export function isSoundCloudChallengeError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /verification required|captcha-delivery|datadome/i.test(err.message);
}

export function isTimeoutOrUnknownOutcomeError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /timed?\s*out|timeout|outcome is unknown|aborted/i.test(err.message);
}

/**
 * Handles a `soundcloud.verification` bridge event from desktop or extension.
 * On `completed`, retries each DataDome-blocked operation at most once.
 * On `dismissed`, rejects with a full actionable message and shows a Retry toast.
 */
export function handleSoundCloudVerificationEvent(event: SoundCloudVerificationEvent): void {
  const entries = [...pending];
  if (entries.length === 0) return;

  if (event.status === 'completed') {
    pending.clear();
    for (const entry of entries) {
      if (entry.retried) {
        entry.reject(new Error('SoundCloud verification did not clear the block. Please try again.'));
        continue;
      }
      entry.retried = true;
      void entry.retry().then(
        (res) => entry.resolve(res),
        (err) => {
          if (isSoundCloudChallengeError(err)) {
            toast(
              'SoundCloud still requested verification after completing the check. Please try again.',
              { label: 'Retry', run: () => void entry.retry().catch(() => undefined) },
              8000,
            );
          }
          entry.reject(err);
        },
      );
    }
    return;
  }

  if (event.status === 'dismissed') {
    pending.clear();
    const message =
      event.message?.trim() ||
      'SoundCloud verification was closed before finishing. No change was saved.';
    for (const entry of entries) {
      toast(
        message,
        { label: 'Retry', run: () => void entry.retry().catch(() => undefined) },
        8000,
      );
      entry.reject(new Error(message));
    }
  }
}

/**
 * Wraps a SoundCloud write action so if SoundCloud edge-blocks it with a
 * DataDome verification challenge (before origin execution), the action waits
 * for verification to finish and automatically retries exactly once.
 */
export async function runSoundCloudWriteWithVerification<T>(
  label: string,
  action: () => Promise<T>,
  opts: { canWaitForWindow?: boolean; waitTimeoutMs?: number } = {},
): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (!isSoundCloudChallengeError(err)) throw err;
    const canWait = opts.canWaitForWindow ?? true;
    if (!canWait) {
      const msg =
        'SoundCloud requires verification in your browser before this action can run. Complete the check in the opened tab, then retry.';
      toast(msg, { label: 'Retry', run: () => void action().catch(() => undefined) }, 8000);
      throw new Error(msg);
    }
    toast(
      'SoundCloud verification required — complete the check in the verification window and BitChord will retry automatically.',
      undefined,
      8000,
    );
    const waitMs = opts.waitTimeoutMs ?? 120_000;
    return new Promise<T>((resolve, reject) => {
      const entry: PendingChallengeRetry = {
        label,
        retry: action,
        resolve: resolve as (v: unknown) => void,
        reject,
        retried: false,
      };
      pending.add(entry);
      const timer = setTimeout(() => {
        if (!pending.delete(entry)) return;
        const msg = 'SoundCloud verification timed out before completing. Please retry.';
        toast(msg, { label: 'Retry', run: () => void action().catch(() => undefined) }, 8000);
        reject(new Error(msg));
      }, waitMs);
      const origResolve = entry.resolve;
      const origReject = entry.reject;
      entry.resolve = (v) => {
        clearTimeout(timer);
        origResolve(v);
      };
      entry.reject = (r) => {
        clearTimeout(timer);
        origReject(r);
      };
    });
  }
}

export function clearPendingSoundCloudVerificationsForTest(): void {
  pending.clear();
}
