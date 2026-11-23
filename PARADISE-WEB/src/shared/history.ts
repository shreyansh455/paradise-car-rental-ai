import { useEffect, useRef } from 'react';

/*
 * The website switches pages in memory (no URLs per page). These helpers put page changes and open overlays into the
 * browser history, so the phone's Back button steps back inside the site instead of leaving it (BUG-056).
 *
 *   history.state = { page }                 a page of the site (App pushes one per page change)
 *   history.state = { page, overlay: n }     the same page with a menu / panel open (useBackToClose)
 */

/** While `open`, Back closes the overlay (menu, chat panel) instead of leaving the page. */
export function useBackToClose(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const base = (history.state ?? {}) as Record<string, unknown>;
    const mine = ((base.overlay as number | undefined) ?? 0) + 1;
    history.pushState({ ...base, overlay: mine }, '');
    let popped = false;
    const onPop = () => {
      popped = true;
      closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed by the page itself (✕, a tap outside, a link). Remove the entry added above, unless Back already did, or
      // a page change has replaced it meanwhile (App replaces an overlay entry with the new page). Deferred, so a page
      // change in the same click is recorded first.
      window.setTimeout(() => {
        if (!popped && (history.state as { overlay?: number } | null)?.overlay === mine) history.back();
      }, 0);
    };
  }, [open]);
}
