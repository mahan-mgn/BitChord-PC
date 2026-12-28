import { QueryClient } from '@tanstack/react-query';

const NON_RETRYABLE_AUTH_RE = /session expired|sign in to soundcloud|not signed in to soundcloud/i;

/** The app's one query client; modules outside React read cached results from it. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      retry: (failureCount, error) => {
        if (error instanceof Error && NON_RETRYABLE_AUTH_RE.test(error.message)) return false;
        return failureCount < 2;
      },
      refetchOnWindowFocus: false,
    },
  },
});
