import { useEffect, useState } from "react";

/**
 * Whether a sticky bar is currently stuck to the top, i.e. content is scrolling under it.
 * Put the returned ref on a 1px element right before the bar: once that element has
 * scrolled out of view, the bar is stuck. Bars use this to blend into the page until
 * then, and only take a backing when something passes beneath them.
 * A callback ref, so it also works for a bar that appears after the first render.
 */
export function useStuck() {
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!sentinel) return;
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting));
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel]);
  return [setSentinel, stuck] as const;
}

/** Classes for a sticky bar's backing: none at rest, a frosted page-coloured one while stuck. */
export function stuckBacking(stuck: boolean) {
  return stuck ? "border-mail-line bg-background/85 backdrop-blur-md" : "border-transparent bg-transparent";
}
