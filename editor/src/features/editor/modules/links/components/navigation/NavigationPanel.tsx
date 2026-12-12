/**
 * --------------------------------------------------------
 * Module: Links / Navigation
 * Component: NavigationPanel
 * Word-style Navigation Pane providing:
 * - "Search Document" SearchBox with magnifier, clear (x) button & toggles
 * - 4 Sub-Tabs: Headings, Pages, Results, Bookmarks
 * - Real-time synchronization with document cursor/selection, edits,
 *   active page thumbnail centering, and heading tree highlighting.
 * --------------------------------------------------------
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  FileText,
  File,
  Bookmark,
} from 'lucide-react';
import { SearchBox } from './SearchBox';
import { HeadingsTree } from './HeadingsTree';
import { PagesStrip } from './PagesStrip';
import { SearchResults } from './SearchResults';
import { BookmarksList } from './BookmarksList';
import { navigationOutlineService } from '../../services/NavigationOutlineService';
import { navigationPagesService } from '../../services/NavigationPagesService';
import { wordSearchService } from '../../services/wordSearch';
import { bookmarkService } from '../../services/BookmarkService';
import { useNavigationStore } from '../../store/navigationStore';
import { useEditor } from '@/features/editor/context/EditorContext';
import { useBookmarks } from '../../context/BookmarkContext';
import { useDocumentModel } from '@/features/editor/store/documentModel';
import type {
  NavigationSubTab,
  HeadingNode,
  SearchResultItem,
  PageThumbnailItem,
} from '../../types/navigation.types';
import type { BookmarkItem } from '../../types';
import { cn } from '@/lib/utils';

interface NavigationPanelProps {
  initialSubTab?: NavigationSubTab;
}

export function NavigationPanel({ initialSubTab = 'headings' }: NavigationPanelProps) {
  const { editorRef } = useEditor();
  const { refreshBookmarks } = useBookmarks();
  const { model, activePage, setActivePage } = useDocumentModel();

  const {
    query,
    totalCount,
  } = useNavigationStore();

  const [activeSubTab, setActiveSubTab] = useState<NavigationSubTab>(initialSubTab);

  // Data states
  const [headingNodes, setHeadingNodes] = useState<HeadingNode[]>([]);
  const [pages, setPages] = useState<PageThumbnailItem[]>([]);

  // Active item tracking
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [activePageNumber, setActivePageNumber] = useState<number>(1);
  const [selectedBookmarkId, setSelectedBookmarkId] = useState<string | null>(null);

  const editDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mutationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasFollowupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticScrollUntilRef = useRef<number>(0);
  const prevPageHtmlRef = useRef<Record<string, string> | undefined>(undefined);
  const pendingDirtyPagesRef = useRef<Set<string>>(new Set());
  const activeSubTabRef = useRef<NavigationSubTab>(activeSubTab);
  activeSubTabRef.current = activeSubTab;

  // 1. Scan and refresh Headings, Bookmarks & Pages (only cloning visual thumbnails when Pages tab is visible)
  const refreshOutlineAndPages = useCallback(
    (forcePagesRefresh = false) => {
      const root = editorRef.current || (typeof document !== 'undefined' ? document.body : null);
      if (!root) return;

      const flat = navigationOutlineService.extractFlatHeadings(root);
      const tree = navigationOutlineService.buildHeadingTree(flat, query);
      setHeadingNodes(tree);

      const shouldBuildPreviews = forcePagesRefresh || activeSubTabRef.current === 'pages';
      const scannedPages = navigationPagesService.getPages(activePage ?? undefined, model?.pageHtml, {
        buildPreviews: shouldBuildPreviews,
      });
      setPages(scannedPages);

      refreshBookmarks(root);
    },
    [editorRef, query, activePage, model?.pageHtml, refreshBookmarks]
  );

  // Sync active page number when documentModel's activePage changes
  useEffect(() => {
    if (!activePage || !model?.pages?.length) return;
    const idx = model.pages.findIndex((p) => p.id === activePage);
    if (idx >= 0) {
      setActivePageNumber(idx + 1);
    }
  }, [activePage, model?.pages]);

  // Refresh immediately after model layout/section/page/content changes settle in DOM
  useEffect(() => {
    const prevHtml = prevPageHtmlRef.current;
    const currHtml = model?.pageHtml;
    if (prevHtml && currHtml && prevHtml !== currHtml) {
      const changedIds: string[] = [];
      const keys = new Set([...Object.keys(prevHtml), ...Object.keys(currHtml)]);
      keys.forEach((k) => {
        if (prevHtml[k] !== currHtml[k]) changedIds.push(k);
      });
      if (changedIds.length > 0) {
        navigationPagesService.invalidatePages(changedIds);
      }
    }
    prevPageHtmlRef.current = currHtml;

    let rafId = 0;
    const timer = setTimeout(() => {
      rafId = requestAnimationFrame(() => refreshOutlineAndPages());
    }, 60);

    return () => {
      clearTimeout(timer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [model?.pages, model?.sections, model?.pageColor, model?.pageHtml, refreshOutlineAndPages]);

  // When Pages tab is selected, immediately invalidate stale thumbnails & render live clones
  const refreshOutlineAndPagesRef = useRef(refreshOutlineAndPages);
  refreshOutlineAndPagesRef.current = refreshOutlineAndPages;
  useEffect(() => {
    if (activeSubTab === 'pages') {
      navigationPagesService.invalidatePages('all');
      const rafId = requestAnimationFrame(() => refreshOutlineAndPagesRef.current(true));
      return () => cancelAnimationFrame(rafId);
    }
  }, [activeSubTab]);

  // Invalidate all thumbnails when section structure/layout changes
  useEffect(() => {
    navigationPagesService.invalidatePages('all');
  }, [model?.sections, model?.pageColor, model?.pages?.length]);

  // Cleanup thumbnail cache on unmount
  useEffect(() => {
    return () => {
      navigationPagesService.clearCache();
    };
  }, []);

  // Automatically switch to 'results' tab when searching if in pages or bookmarks
  useEffect(() => {
    if (query.trim() && activeSubTab !== 'results' && activeSubTab !== 'headings') {
      setActiveSubTab('results');
    }
  }, [query, activeSubTab]);

  // 2. Selection change listener: Sync active heading & active page with document cursor
  useEffect(() => {
    const handleSelectionChange = () => {
      if (typeof window === 'undefined') return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;

      const anchor = selection.anchorNode;
      if (!anchor) return;

      const element = anchor.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor.parentElement;
      if (!element || element.closest('aside, [data-thumb-page-id]')) return;

      const pageEl = element.closest('section[data-page-id]');
      if (pageEl) {
        const pageId = pageEl.getAttribute('data-page-id');
        if (pageId && pageId !== activePage) {
          setActivePage(pageId);
        }
        const pageNum = navigationOutlineService.getPageNumber(pageEl);
        setActivePageNumber(pageNum);
      }

      const headingEl = element.closest(
        'h1, h2, h3, h4, h5, h6, [data-heading], [data-style*="Heading"], [data-style*="heading"]'
      );
      if (headingEl && headingEl.id) {
        setActiveHeadingId(headingEl.id);
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [activePage, setActivePage]);

  // 3. Real-time MutationObserver + input/change sync for ONLY mutated page(s)
  // Captures text edits, objects (images/charts/shapes/icons/SmartArt), tables, formatting, and H/F edits.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;

    const flushDirtyPages = () => {
      const dirty = Array.from(pendingDirtyPagesRef.current);
      pendingDirtyPagesRef.current.clear();
      if (dirty.length === 0) return;

      navigationPagesService.invalidatePages(dirty);
      requestAnimationFrame(() => refreshOutlineAndPages());

      // Charts/diagrams using <canvas> may finish drawing asynchronously after attribute/DOM update
      const hasCanvas = dirty.some((pid) => {
        const sec = document.querySelector(`section[data-page-id="${pid}"]`);
        return Boolean(sec?.querySelector('canvas'));
      });
      if (hasCanvas) {
        if (canvasFollowupTimerRef.current) clearTimeout(canvasFollowupTimerRef.current);
        canvasFollowupTimerRef.current = setTimeout(() => {
          navigationPagesService.invalidatePages(dirty);
          requestAnimationFrame(() => refreshOutlineAndPages());
        }, 350);
      }
    };

    const scheduleDirtyPage = (pageId: string) => {
      pendingDirtyPagesRef.current.add(pageId);
      if (mutationTimerRef.current) clearTimeout(mutationTimerRef.current);
      mutationTimerRef.current = setTimeout(flushDirtyPages, 120);
    };

    const workspaceRoot =
      document.querySelector('[data-page-wrapper]')?.parentElement || document.body;

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const targetEl = m.target.nodeType === Node.ELEMENT_NODE ? (m.target as HTMLElement) : m.target.parentElement;
        if (!targetEl) continue;
        if (targetEl.closest('aside, nav, [role="dialog"], [data-thumb-page-id]')) continue;
        const pageSec = targetEl.closest('section[data-page-id]');
        const pageId = pageSec?.getAttribute('data-page-id');
        if (pageId) {
          scheduleDirtyPage(pageId);
        }
      }
    });

    observer.observe(workspaceRoot, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'src', 'width', 'height', 'data-wrap-mode', 'data-chart-config', 'data-smartart-config'],
    });

    const handlePageControlInput = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (!target || target.closest('aside, nav, [data-thumb-page-id]')) return;
      const pageSec = target.closest('section[data-page-id]');
      const pageId = pageSec?.getAttribute('data-page-id');
      if (pageId) {
        scheduleDirtyPage(pageId);
      }
    };

    document.addEventListener('input', handlePageControlInput, true);
    document.addEventListener('change', handlePageControlInput, true);
    document.addEventListener('load', handlePageControlInput, true);

    return () => {
      observer.disconnect();
      document.removeEventListener('input', handlePageControlInput, true);
      document.removeEventListener('change', handlePageControlInput, true);
      document.removeEventListener('load', handlePageControlInput, true);
      if (mutationTimerRef.current) clearTimeout(mutationTimerRef.current);
      if (canvasFollowupTimerRef.current) clearTimeout(canvasFollowupTimerRef.current);
    };
  }, [refreshOutlineAndPages]);

  // 4. Sync active page thumbnail with manual workspace scrolling
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleScroll = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest && target.closest('aside')) return;
      if (Date.now() < programmaticScrollUntilRef.current) return;

      if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current);
      scrollSyncTimerRef.current = setTimeout(() => {
        if (Date.now() < programmaticScrollUntilRef.current) return;
        const sections = navigationPagesService.getLivePageSections();
        if (sections.length === 0) return;

        const viewportMid = window.innerHeight * 0.45;
        let bestSection: HTMLElement | null = null;
        let bestDist = Infinity;

        for (const sec of sections) {
          const rect = sec.getBoundingClientRect();
          if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
          const secMid = rect.top + rect.height / 2;
          const dist = Math.abs(secMid - viewportMid);
          if (dist < bestDist) {
            bestDist = dist;
            bestSection = sec;
          }
        }

        if (bestSection) {
          const pid = bestSection.getAttribute('data-page-id');
          if (pid && pid !== activePage) {
            setActivePage(pid);
          }
          const num = navigationOutlineService.getPageNumber(bestSection);
          setActivePageNumber(num);
        }
      }, 100);
    };

    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      if (scrollSyncTimerRef.current) clearTimeout(scrollSyncTimerRef.current);
    };
  }, [activePage, setActivePage]);

  // 5. Document edited while search is active:
  // Re-run search after 500 ms of no typing, and keep current result when possible.
  useEffect(() => {
    const handleDocumentInput = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('aside')) return;
      if (editDebounceTimerRef.current) {
        clearTimeout(editDebounceTimerRef.current);
      }

      editDebounceTimerRef.current = setTimeout(async () => {
        const currentQuery = useNavigationStore.getState().query;
        if (currentQuery.trim()) {
          const prevIdx = useNavigationStore.getState().currentIndex;
          await wordSearchService.search(currentQuery);
          if (prevIdx >= 0) {
            useNavigationStore.getState().setCurrentIndex(prevIdx);
          }
        }
      }, 500);
    };

    document.addEventListener('input', handleDocumentInput);
    return () => {
      document.removeEventListener('input', handleDocumentInput);
      if (editDebounceTimerRef.current) clearTimeout(editDebounceTimerRef.current);
    };
  }, []);

  // Actions
  const handleSelectHeading = (node: HeadingNode) => {
    programmaticScrollUntilRef.current = Date.now() + 700;
    setActiveHeadingId(node.id);
    setActivePageNumber(node.pageNumber);
    navigationOutlineService.navigateToHeading(node);
  };

  const handleSelectPage = (page: PageThumbnailItem) => {
    programmaticScrollUntilRef.current = Date.now() + 700;
    setActivePage(page.pageId);
    setActivePageNumber(page.pageNumber);
    navigationPagesService.navigateToPage(page);
  };

  const handleSelectMatch = (match: SearchResultItem) => {
    programmaticScrollUntilRef.current = Date.now() + 700;
    setActivePageNumber(match.pageNumber);
    const matchingPage = pages.find((p) => p.pageNumber === match.pageNumber);
    if (matchingPage) {
      setActivePage(matchingPage.pageId);
    }
  };

  const handleSelectBookmark = (bm: BookmarkItem) => {
    programmaticScrollUntilRef.current = Date.now() + 700;
    setSelectedBookmarkId(bm.id);
    if (bm.pageNumber) {
      setActivePageNumber(bm.pageNumber);
    }
    const root = editorRef.current || (typeof document !== 'undefined' ? document.body : null);
    bookmarkService.navigateToBookmark(root, bm.id);
  };

  const formattedResultCount = totalCount > 500 ? '500+' : `${totalCount}`;

  const subTabs: {
    id: NavigationSubTab;
    label: string;
    icon: typeof FileText;
    count?: string | number;
  }[] = [
      { id: 'headings', label: 'Headings', icon: FileText },
      { id: 'pages', label: 'Pages', icon: File, count: pages.length },
      {
        id: 'results',
        label: 'Results',
        icon: Search,
        count: totalCount > 0 ? formattedResultCount : undefined,
      },
      { id: 'bookmarks', label: 'Bookmarks', icon: Bookmark },
    ];

  return (
    <div className="flex flex-col w-full h-full select-none space-y-3">
      {/* 1. TOP: "Search Document" Search Box */}
      <SearchBox onSearchComplete={refreshOutlineAndPages} />

      {/* 2. SUB-TABS: Headings | Pages | Results | Bookmarks */}
      <div className="grid grid-cols-4 gap-1 p-0.5 rounded-xl bg-slate-100/80 dark:bg-[#111D29] border border-slate-200 dark:border-[#294564]">
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={cn(
                'flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[11px] font-medium transition-all select-none cursor-pointer',
                isActive
                  ? 'bg-white text-[#1967D2] font-semibold border border-slate-200/80 shadow-xs dark:bg-[#1E3A8A]/40 dark:text-[#60A5FA] dark:border-[#2563EB]'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 stroke-[2]" />
              <span className="truncate">{tab.label}</span>
              {tab.id === 'results' && totalCount > 0 && (
                <span className="text-[9px] px-1 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-200 font-bold">
                  {formattedResultCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 3. ACTIVE VIEW CONTENT */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
        {activeSubTab === 'headings' && (
          <HeadingsTree
            nodes={headingNodes}
            activeHeadingId={activeHeadingId}
            searchQuery={query}
            onSelectHeading={handleSelectHeading}
          />
        )}

        {activeSubTab === 'pages' && (
          <PagesStrip
            pages={pages}
            activePageNumber={activePageNumber}
            activePageId={activePage}
            onSelectPage={handleSelectPage}
          />
        )}

        {activeSubTab === 'results' && (
          <SearchResults onSelectMatch={handleSelectMatch} />
        )}

        {activeSubTab === 'bookmarks' && (
          <BookmarksList
            selectedBookmarkId={selectedBookmarkId}
            onSelectBookmark={handleSelectBookmark}
          />
        )}
      </div>
    </div>
  );
}
