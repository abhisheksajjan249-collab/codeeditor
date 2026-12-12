/**
 * --------------------------------------------------------
 * Module: Links
 * Feature: Bookmark Service
 * Description:
 * Manages document bookmark creation, wrapping selected text in bookmark anchors,
 * unwrapping/deletion without text loss, smooth scrolling navigation, and visual flash highlights.
 * --------------------------------------------------------
 */

import type { BookmarkItem } from '../types';
import { extractBookmarksFromDom } from '../utils/extractBookmarks';
import { generateReferenceId } from '../utils/generateReferenceId';

export class BookmarkService {
  /** Captures a cloned Range if the current selection sits inside a live document page body. */
  captureLiveEditorRange(): Range | null {
    if (typeof window === 'undefined') return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const r = sel.getRangeAt(0);
    const node = r.commonAncestorContainer;
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
    if (!el || el.closest('aside, nav, [role="dialog"], [data-thumb-page-id]')) return null;
    const pageBody = el.closest('[data-editor-page][contenteditable="true"]');
    return pageBody ? r.cloneRange() : null;
  }

  /** Resolves the live editable page body element from saved range, ref, or activePageId. */
  resolveTargetEditor(
    preferredEditor?: HTMLElement | null,
    activePageId?: string | null,
    savedRange?: Range | null
  ): HTMLElement | null {
    const rangeContainer = savedRange?.commonAncestorContainer;
    const rangeHost = rangeContainer
      ? ((rangeContainer.nodeType === Node.ELEMENT_NODE
          ? (rangeContainer as HTMLElement)
          : rangeContainer.parentElement)?.closest('[data-editor-page][contenteditable="true"]') as HTMLElement | null)
      : null;

    if (rangeHost && rangeHost.isConnected) return rangeHost;
    if (preferredEditor && preferredEditor.isConnected) return preferredEditor;
    if (typeof document === 'undefined') return null;
    if (activePageId) {
      const byId = document.querySelector<HTMLElement>(
        `[data-editor-page="${CSS.escape(activePageId)}"][contenteditable="true"]`
      );
      if (byId) return byId;
    }
    return (
      document.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]:focus') ||
      document.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]')
    );
  }

  /**
   * Scans editor for all bookmarks and their locations.
   */
  listBookmarks(container: HTMLElement | null): BookmarkItem[] {
    return extractBookmarksFromDom(container);
  }

  /**
   * Creates a bookmark at the current cursor position or wraps selection.
   */
  createBookmark(
    editor: HTMLElement | null,
    bookmarkName: string,
    savedRange?: Range | null
  ): BookmarkItem | null {
    const trimmedName = bookmarkName.trim();
    if (!trimmedName) return null;

    // Resolve target page editable root: savedRange host -> provided editor (if connected) -> focused/active editor -> first page
    const rangeContainer = savedRange?.commonAncestorContainer;
    const rangeHost =
      rangeContainer
        ? ((rangeContainer.nodeType === Node.ELEMENT_NODE
            ? (rangeContainer as HTMLElement)
            : rangeContainer.parentElement)?.closest('[data-editor-page][contenteditable="true"]') as HTMLElement | null)
        : null;

    const targetEditor =
      (rangeHost && rangeHost.isConnected ? rangeHost : null) ||
      (editor && editor.isConnected ? editor : null) ||
      (typeof document !== 'undefined'
        ? (document.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]:focus') ||
          document.querySelector<HTMLElement>('[data-editor-page][contenteditable="true"]'))
        : null);

    if (!targetEditor) return null;

    const id = generateReferenceId('bookmark', trimmedName);

    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    let range: Range | null =
      savedRange && targetEditor.contains(savedRange.commonAncestorContainer) ? savedRange : null;

    if (!range && selection && selection.rangeCount > 0) {
      const currentR = selection.getRangeAt(0);
      if (targetEditor.contains(currentR.commonAncestorContainer)) {
        range = currentR;
      }
    }

    const anchor = document.createElement('a');
    anchor.id = id;
    anchor.setAttribute('data-bookmark', trimmedName);
    anchor.setAttribute('data-bookmark-id', id);
    anchor.className = 'bookmark-anchor inline-flex items-center gap-0.5 bg-amber-100/90 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 border-b border-amber-500 font-medium px-1 py-0.5 rounded transition-all duration-300';
    anchor.title = `Bookmark: ${trimmedName}`;

    let bookmarkElement: HTMLElement;
    const selectedText = range ? range.toString().trim() : '';

    if (range && selectedText.length > 0) {
      try {
        range.surroundContents(anchor);
      } catch {
        const fragment = range.extractContents();
        anchor.appendChild(fragment);
        range.insertNode(anchor);
      }
      if (!anchor.textContent?.trim().startsWith('🔖')) {
        anchor.prepend(document.createTextNode('🔖 '));
      }
      bookmarkElement = anchor;
    } else if (range) {
      anchor.innerHTML = `🔖 ${escapeHtml(trimmedName)}`;
      try {
        // If inside a placeholder empty <p><br></p>, clear the trailing placeholder <br> cleanly
        const startEl =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;
        const pBlock = startEl?.closest('p');
        if (pBlock && !pBlock.textContent?.trim() && pBlock.querySelectorAll('br').length === 1 && !pBlock.querySelector('img, svg, table')) {
          pBlock.innerHTML = '';
          pBlock.appendChild(anchor);
        } else {
          range.deleteContents();
          range.insertNode(anchor);
        }
      } catch {
        const lastP = targetEditor.querySelector('p:last-of-type');
        if (lastP && targetEditor.contains(lastP)) {
          lastP.appendChild(anchor);
        } else {
          const p = document.createElement('p');
          p.appendChild(anchor);
          targetEditor.appendChild(p);
        }
      }
      bookmarkElement = anchor;
    } else {
      // Fallback: place cleanly inside last paragraph (or new paragraph) on page
      anchor.innerHTML = `🔖 ${escapeHtml(trimmedName)}`;
      const paragraphs = targetEditor.querySelectorAll('p');
      const lastP = paragraphs.length > 0 ? paragraphs[paragraphs.length - 1] : null;
      if (lastP) {
        if (!lastP.textContent?.trim() && lastP.querySelectorAll('br').length === 1 && !lastP.querySelector('img, svg, table')) {
          lastP.innerHTML = '';
        } else if (lastP.lastChild) {
          lastP.appendChild(document.createTextNode(' '));
        }
        lastP.appendChild(anchor);
      } else {
        const p = document.createElement('p');
        p.appendChild(anchor);
        targetEditor.appendChild(p);
      }
      bookmarkElement = anchor;
    }

    // Add space after inserted bookmark and place caret right after it
    if (!selectedText) {
      const space = document.createTextNode('\u00A0');
      bookmarkElement.after(space);
      try {
        if (selection) {
          const afterRange = document.createRange();
          afterRange.setStartAfter(space);
          afterRange.collapse(true);
          selection.removeAllRanges();
          selection.addRange(afterRange);
        }
      } catch {
        // Ignore caret placement errors
      }
    }

    // Compute accurate 1-based page number from top-level workspace sections
    let pageNumber = 1;
    const pageSec = bookmarkElement.closest<HTMLElement>('section[data-page-id]');
    if (pageSec && typeof document !== 'undefined') {
      const liveSections = Array.from(document.querySelectorAll<HTMLElement>('section[data-page-id]')).filter(
        (el) => !el.closest('aside, nav, header, [role="dialog"]') && !el.hasAttribute('data-thumb-page-id')
      );
      const pid = pageSec.getAttribute('data-page-id');
      const idx = liveSections.findIndex((s) => s === pageSec || (pid && s.getAttribute('data-page-id') === pid));
      if (idx !== -1) pageNumber = idx + 1;
    }

    // Dispatch input event so React Workspace onInput & documentModel sync immediately
    targetEditor.dispatchEvent(new Event('input', { bubbles: true }));

    return {
      id,
      name: trimmedName,
      text: bookmarkElement.innerText.trim(),
      pageNumber,
      createdAt: new Date().toISOString(),
      elementId: id,
    };
  }

  private findLiveBookmarkElement(container: HTMLElement | null, idOrName: string): HTMLElement | null {
    if (!idOrName) return null;
    const escaped = CSS.escape(idOrName);
    const selector = `#${escaped}, [data-bookmark="${escaped}"], [data-bookmark-id="${escaped}"]`;
    const findIn = (searchRoot: Element | Document): HTMLElement | null => {
      const matches = Array.from(searchRoot.querySelectorAll<HTMLElement>(selector));
      return matches.find((el) => !el.closest('aside, nav, [role="dialog"], [data-thumb-page-id]')) || null;
    };
    return (container ? findIn(container) : null) || (typeof document !== 'undefined' ? findIn(document) : null);
  }

  /**
   * Deletes bookmark anchor without deleting the inner text.
   */
  deleteBookmark(container: HTMLElement | null, idOrName: string): boolean {
    const target = this.findLiveBookmarkElement(container, idOrName);
    if (!target) return false;

    const ownerEditor = (target.closest('[data-editor-page][contenteditable="true"]') as HTMLElement | null) || container;
    const parent = target.parentNode;
    if (!parent) return false;

    while (target.firstChild) {
      parent.insertBefore(target.firstChild, target);
    }
    parent.removeChild(target);
    parent.normalize();

    ownerEditor?.dispatchEvent(new Event('input', { bubbles: true }));

    return true;
  }

  /**
   * Navigates to target bookmark, smoothly scrolls into view, selects text, and applies highlight flash effect.
   */
  navigateToBookmark(container: HTMLElement | null, idOrName: string): boolean {
    const target = this.findLiveBookmarkElement(container, idOrName);

    if (!target) return false;

    // Smoothly scroll into center view
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

    // Select the bookmark element contents in the editor so selection is visually clear
    try {
      const sel = window.getSelection();
      if (sel) {
        const r = document.createRange();
        r.selectNodeContents(target);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } catch {
      // ignore
    }

    // Apply temporary highlight flash effect
    this.applyFlashEffect(target);

    return true;
  }


  /**
   * Applies temporary glowing pulse effect to an element.
   */
  applyFlashEffect(element: HTMLElement, durationMs = 2500): void {
    const originalStyle = element.getAttribute('style') || '';

    element.style.transition = 'all 0.3s ease';
    element.style.backgroundColor = '#fef08a'; // Tailwind yellow-200
    element.style.color = '#854d0e';
    element.style.outline = '2px solid #eab308';
    element.style.borderRadius = '4px';
    element.style.boxShadow = '0 0 12px rgba(234, 179, 8, 0.6)';

    setTimeout(() => {
      element.style.transition = 'all 0.8s ease';
      element.style.backgroundColor = '';
      element.style.color = '';
      element.style.outline = '';
      element.style.boxShadow = '';
      if (originalStyle) {
        element.setAttribute('style', originalStyle);
      } else {
        element.removeAttribute('style');
      }
    }, durationMs);
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[char] ?? char;
  });
}

export const bookmarkService = new BookmarkService();
