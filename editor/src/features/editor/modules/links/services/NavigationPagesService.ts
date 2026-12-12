/**
 * --------------------------------------------------------
 * Module: Links / Navigation
 * Service: NavigationPagesService
 * Scans document pages, creates isolated read-only live thumbnail
 * clones per page with dirty-page caching, tracks active page,
 * and manages page jumps.
 * --------------------------------------------------------
 */

import { createReadOnlyPagePreviewClone } from '@/features/editor/utils/exportSnapshotUtil';
import type { PageThumbnailItem } from '../types/navigation.types';

interface CachedPageThumbnail {
  signature: string;
  previewElement: HTMLElement;
  revision: number;
  widthPx: number;
  heightPx: number;
  pageColor: string;
}

export interface GetPagesOptions {
  buildPreviews?: boolean;
}

export class NavigationPagesService {
  private thumbnailCache = new Map<string, CachedPageThumbnail>();
  private dirtyPageIds = new Set<string>();
  private dirtyAll = false;

  /** Marks specific page IDs (or all pages) as needing a fresh thumbnail clone. */
  public invalidatePages(pageIds?: string[] | 'all'): void {
    if (!pageIds || pageIds === 'all') {
      this.dirtyAll = true;
      return;
    }
    pageIds.forEach((id) => {
      if (id) this.dirtyPageIds.add(id);
    });
  }

  /** Releases cached cloned elements cleanly. */
  public clearCache(): void {
    this.thumbnailCache.clear();
    this.dirtyPageIds.clear();
    this.dirtyAll = false;
  }

  /** Queries top-level live workspace page sections, strictly excluding UI sidebars/nav/thumbnails. */
  public getLivePageSections(): HTMLElement[] {
    if (typeof document === 'undefined') return [];

    const rawSections = Array.from(
      document.querySelectorAll<HTMLElement>('section[data-page-id]')
    ).filter((el) => {
      return (
        !el.closest('aside') &&
        !el.closest('[role="dialog"]') &&
        !el.closest('header') &&
        !el.closest('nav') &&
        !el.hasAttribute('data-thumb-page-id')
      );
    });

    const seenPageIds = new Set<string>();
    const pageSections: HTMLElement[] = [];

    for (const sec of rawSections) {
      const pid = sec.getAttribute('data-page-id');
      if (pid && !seenPageIds.has(pid)) {
        seenPageIds.add(pid);
        pageSections.push(sec);
      }
    }

    return pageSections;
  }

  private computeSectionSignature(el: HTMLElement, modelHtml?: string): string {
    const w = el.style.width || String(el.offsetWidth || 794);
    const h = el.style.height || String(el.offsetHeight || 1123);
    const bg = el.style.backgroundColor || '#ffffff';
    const editorArea =
      el.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]') ||
      el.querySelector<HTMLElement>('[data-editor-page]');
    const cols = editorArea?.style.columnCount || '';
    const gap = editorArea?.style.columnGap || '';
    const pad = editorArea
      ? `${editorArea.style.paddingTop}|${editorArea.style.paddingBottom}|${editorArea.style.paddingLeft}|${editorArea.style.paddingRight}`
      : '';
    const borderCss = el.querySelector('[data-page-border="true"]')?.getAttribute('style') || '';
    const wmText = el.querySelector('[data-watermark="text"]')?.getAttribute('style') || '';
    const wmTextContent = el.querySelector('[data-watermark="text"]')?.textContent || '';
    const wmImg = el.querySelector('[data-watermark="image"] img')?.getAttribute('src')?.length || 0;
    const hdr = el.querySelector('[data-hf-container="header"]');
    const ftr = el.querySelector('[data-hf-container="footer"]');
    const hfSig = `${hdr?.textContent?.length ?? -1}:${hdr?.innerHTML.length ?? -1}|${ftr?.textContent?.length ?? -1}:${ftr?.innerHTML.length ?? -1}`;
    const bodySig = `${editorArea?.innerHTML.length ?? 0}:${modelHtml?.length ?? 0}:${el.querySelectorAll('canvas,svg,img,table,input,textarea').length}`;

    return `${w}x${h}|${bg}|${cols}:${gap}|${pad}|${borderCss.length}|${wmText.length}:${wmTextContent}|${wmImg}|${hfSig}|${bodySig}`;
  }

  /**
   * Scans all workspace pages and returns synchronized thumbnail descriptors + isolated
   * read-only scaled DOM clones (rebuilding only dirty/changed pages).
   */
  public getPages(
    activePageId?: string,
    pageHtmlMap?: Record<string, string>,
    options: GetPagesOptions = {}
  ): PageThumbnailItem[] {
    const buildPreviews = options.buildPreviews !== false;
    const pageSections = this.getLivePageSections();
    const activeIds = new Set(pageSections.map((s, idx) => s.getAttribute('data-page-id') || `page_${idx + 1}`));

    // Prune deleted pages from cache to avoid memory leaks
    for (const cachedKey of Array.from(this.thumbnailCache.keys())) {
      if (!activeIds.has(cachedKey)) {
        this.thumbnailCache.delete(cachedKey);
      }
    }

    const items = pageSections.map((el, index) => {
      const pageId = el.getAttribute('data-page-id') || `page_${index + 1}`;
      const editorArea =
        el.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]') ||
        el.querySelector<HTMLElement>('[data-editor-page]') ||
        el;

      const rawText = (editorArea.innerText || editorArea.textContent || '').trim().replace(/\s+/g, ' ');
      const snippet = rawText.length > 120 ? `${rawText.substring(0, 117)}...` : rawText || 'Empty page';
      const html = pageHtmlMap?.[pageId] || editorArea.innerHTML || '';

      const badgeEl = el.querySelector<HTMLElement>('.absolute.-left-12');
      const badgeText = badgeEl?.innerText?.trim();
      const pageLabel = badgeText && badgeText.length > 0 ? badgeText : `${index + 1}`;
      const parsedNum = parseInt(pageLabel, 10);
      const pageNumber = !isNaN(parsedNum) ? parsedNum : index + 1;

      const rect = el.getBoundingClientRect();
      const zoomScale = el.offsetWidth > 0 && rect.width > 0 ? rect.width / el.offsetWidth : 1;
      const widthPx =
        Number.parseFloat(el.style.width) || el.offsetWidth || Math.round(rect.width / zoomScale) || 794;
      const heightPx =
        Number.parseFloat(el.style.height) || el.offsetHeight || Math.round(rect.height / zoomScale) || 1123;
      const pageColor = el.style.backgroundColor || '#ffffff';

      let cached = this.thumbnailCache.get(pageId);
      const sig = this.computeSectionSignature(el, pageHtmlMap?.[pageId]);

      if (
        buildPreviews &&
        (!cached || this.dirtyAll || this.dirtyPageIds.has(pageId) || cached.signature !== sig)
      ) {
        const snapshot = createReadOnlyPagePreviewClone(el);
        cached = {
          signature: sig,
          previewElement: snapshot.element,
          revision: (cached?.revision ?? 0) + 1,
          widthPx: snapshot.widthPx,
          heightPx: snapshot.heightPx,
          pageColor: snapshot.pageColor,
        };
        this.thumbnailCache.set(pageId, cached);
      }

      return {
        pageNumber,
        pageLabel,
        pageId,
        snippet,
        html,
        previewElement: cached?.previewElement ?? null,
        revision: cached?.revision ?? 0,
        widthPx: cached?.widthPx ?? widthPx,
        heightPx: cached?.heightPx ?? heightPx,
        pageColor: cached?.pageColor ?? pageColor,
        element: el,
        isActive: activePageId ? activePageId === pageId : index === 0,
      };
    });

    if (buildPreviews) {
      this.dirtyAll = false;
      this.dirtyPageIds.clear();
    }

    return items;
  }

  /**
   * Smoothly scrolls to the selected page and focuses its editor.
   */
  public navigateToPage(item: PageThumbnailItem): boolean {
    const liveTarget =
      (item.element && item.element.isConnected ? item.element : null) ||
      this.getLivePageSections().find((s) => s.getAttribute('data-page-id') === item.pageId);

    if (!liveTarget) return false;
    liveTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });

    const editable =
      liveTarget.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]') ||
      liveTarget.querySelector<HTMLElement>('[contenteditable="true"]');
    if (editable) {
      try {
        editable.focus({ preventScroll: true });
      } catch {
        try {
          editable.focus();
        } catch {
          // Ignore
        }
      }
    }
    return true;
  }
}

export const navigationPagesService = new NavigationPagesService();
