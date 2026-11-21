// Starts loading every URL and resolves when they have ALL finished (loaded
// or failed) — or after `maxWaitMs`, whichever comes first. It never
// rejects: the caller's only question is "may I start the clock now?",
// and a diagram that fails or hangs must not freeze the quiz.
//
// A failed image gets one retry after a short pause, because the usual
// cause is transient (the free-tier API waking up, a network blip) and
// starting the clock on a question the student can't see is the unfair
// outcome we're trying to avoid.
//
// Loading through `new Image()` also warms the browser cache, so the real
// <img> tags that render a moment later show instantly.
export function preloadImages(urls: string[], maxWaitMs: number, retryDelayMs = 600) {
  let cancelled = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const loadOnce = (url: string) =>
    new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      timers.add(t);
    });

  const loadWithRetry = async (url: string) => {
    if (await loadOnce(url)) return;
    if (cancelled) return;
    await pause(retryDelayMs);
    if (cancelled) return;
    await loadOnce(url);
  };

  const done = new Promise<void>((resolve) => {
    const cap = setTimeout(resolve, maxWaitMs);
    timers.add(cap);
    Promise.all(urls.map(loadWithRetry)).then(() => resolve());
  });

  return {
    done,
    cancel() {
      cancelled = true;
      timers.forEach(clearTimeout);
    },
  };
}
