/**
 * --------------------------------------------------------
 * Module: Links
 * Feature: Bookmark Extractor Utility
 * Description:
 * Scans the editor DOM container to extract existing bookmarks,
 * calculating their containing page and associated anchor elements.
 * --------------------------------------------------------
 */

import type { BookmarkItem } from '../types';

function getLiveWorkspaceSections(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  const raw = Array.from(document.querySelectorAll<HTMLElement>('section[data-page-id]')).filter(
    (el) =>
      !el.closest('aside, nav, header, [role="dialog"]') &&
      !el.hasAttribute('data-thumb-page-id')
  );
  const seen = new Set<string>();
  const pages: HTMLElement[] = [];
  for (const s of raw) {
    const pid = s.getAttribute('data-page-id');
    if (pid && !seen.has(pid)) {
      seen.add(pid);
      pages.push(s);
    }
  }
  return pages;
}

export const extractBookmarksFromDom = (container: HTMLElement | null): BookmarkItem[] => {
  if (typeof document === 'undefined') return [];

  const scanRoot =
    (document.querySelector('[data-page-wrapper]')?.parentElement as HTMLElement | null) ||
    container;
  if (!scanRoot) return [];

  const elements = Array.from(
    scanRoot.querySelectorAll<HTMLElement>('a[data-bookmark], [data-bookmark-id], a.bookmark-anchor')
  ).filter(
    (el) =>
      !el.closest('aside, nav, [role="dialog"], [data-thumb-page-id]')
  );

  const livePages = getLiveWorkspaceSections();
  const bookmarks: BookmarkItem[] = [];
  const seenIds = new Set<string>();

  elements.forEach((el, index) => {
    const id = el.id || el.getAttribute('data-bookmark-id') || `bookmark_${index}`;
    if (seenIds.has(id)) return;
    seenIds.add(id);

    const name = el.getAttribute('data-bookmark') || el.getAttribute('title') || el.innerText || `Bookmark ${index + 1}`;
    const text = el.innerText || el.textContent || '';

    let pageNumber = 1;
    const pageSec = el.closest<HTMLElement>('section[data-page-id]');
    if (pageSec && livePages.length > 0) {
      const pid = pageSec.getAttribute('data-page-id');
      const idx = livePages.findIndex((p) => p === pageSec || (pid && p.getAttribute('data-page-id') === pid));
      if (idx !== -1) pageNumber = idx + 1;
    }

    bookmarks.push({
      id,
      name: name.trim(),
      text: text.trim(),
      pageNumber,
      createdAt: new Date().toISOString(),
      elementId: el.id || id,
    });
  });

  return bookmarks;
};
