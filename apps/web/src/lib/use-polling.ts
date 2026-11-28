"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Loads data, then keeps reloading every `intervalMs` while `isActive` says it
 * can still change. It also reloads on `refresh()` and when the window regains
 * focus. Requests never overlap, and the last good data stays on screen while
 * the server is unreachable.
 *
 * `load` and `isActive` must be stable functions.
 */
export function usePolling<T>(
  load: (signal: AbortSignal) => Promise<T>,
  isActive: (data: T) => boolean,
  intervalMs = 2000,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function run() {
      try {
        const next = await load(abort.signal);
        if (abort.signal.aborted) return;
        setData(next);
        setError(null);
        if (isActive(next)) timer = setTimeout(run, intervalMs);
      } catch (caught) {
        if (abort.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : "Something went wrong");
        // Keep trying, more slowly, so the page recovers on its own.
        timer = setTimeout(run, intervalMs * 2);
      }
    }
    void run();

    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [load, isActive, intervalMs, generation]);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  return { data, error, refresh };
}
