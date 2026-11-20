/** Include JS-driven map movement, not just CSS transitions. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && (
    document.documentElement.dataset.a11yReducemotion === 'true' ||
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}
