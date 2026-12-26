/**
 * How long a download may send nothing before it counts as failed, in milliseconds. A dead link
 * can hang after the headers or partway through the national download. This allows 30 seconds of
 * inactivity, not 30 seconds for the entire file on a slow cellular link.
 */
const STALL_MS = 30_000;

export type StallGuard = {
  /** For the request. It ends when nothing has come for 30 s, or with the caller's signal. */
  readonly signal: AbortSignal;
  /** Something has come, so the 30 s start again. */
  readonly progress: () => void;
  /** The download is over. Whatever is still open is broken off. */
  readonly end: () => void;
};

/** Watches one download. The time runs from this call. `caller` can break the download off. */
export function stallGuard(caller?: AbortSignal): StallGuard {
  const controller = new AbortController();
  const stop = (): void => {
    controller.abort();
  };
  if (caller?.aborted) stop();
  caller?.addEventListener('abort', stop);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progress = (): void => {
    clearTimeout(timer);
    timer = setTimeout(stop, STALL_MS);
  };
  progress();
  return {
    signal: controller.signal,
    progress,
    end: () => {
      clearTimeout(timer);
      caller?.removeEventListener('abort', stop);
      stop();
    },
  };
}
