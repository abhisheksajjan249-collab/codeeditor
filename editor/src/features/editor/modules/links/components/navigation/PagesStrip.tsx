/**
 * --------------------------------------------------------
 * Module: Links / Navigation
 * Component: PagesStrip
 * Displays document pages matching Microsoft Word Navigation Pages view:
 * - Responsive miniature paper sheets honoring each page's exact size & orientation
 * - Scaled read-only live page clone (text formatting, images, icons, shapes,
 *   charts, SmartArt, tables, watermarks, headers/footers, borders, page color, columns)
 * - Centered page number / label printed directly beneath
 * - Highlighted active page thumbnail synchronized with cursor & scroll
 * --------------------------------------------------------
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { File } from 'lucide-react';
import type { PageThumbnailItem } from '../../types/navigation.types';
import { cn } from '@/lib/utils';

interface PagesStripProps {
  pages: PageThumbnailItem[];
  activePageNumber: number;
  activePageId?: string | null;
  onSelectPage: (page: PageThumbnailItem) => void;
  className?: string;
}

interface ThumbnailPaperPreviewProps {
  previewElement?: HTMLElement | null;
  revision?: number;
  html?: string;
  widthPx: number;
  heightPx: number;
  pageColor?: string;
}

/**
 * Miniature page preview that scales a full-fidelity read-only clone (or fallback HTML)
 * using the page's exact dimensions (`widthPx` x `heightPx`) so portrait, landscape,
 * headers, footers, watermarks, charts, shapes, SmartArt, borders, and page colors match MS Word.
 */
function ThumbnailPaperPreview({
  previewElement,
  revision,
  html,
  widthPx,
  heightPx,
  pageColor,
}: ThumbnailPaperPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(115 / Math.max(1, widthPx));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateScale = () => {
      const width = el.clientWidth;
      if (width > 0) {
        setScale(width / Math.max(1, widthPx));
      }
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [widthPx]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !previewElement) return;

    let cancelled = false;
    const imgs = Array.from(previewElement.querySelectorAll('img')).filter((img) => !img.complete);

    if (imgs.length === 0) {
      host.replaceChildren(previewElement);
      return;
    }

    // Decode freshly created snapshot images before swapping DOM so thumbnails never flicker
    Promise.all(
      imgs.map((img) =>
        Promise.race([
          img.decode().catch(() => undefined),
          new Promise<void>((r) => setTimeout(r, 120)),
        ])
      )
    ).then(() => {
      if (!cancelled && hostRef.current) {
        hostRef.current.replaceChildren(previewElement);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [previewElement, revision]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full relative overflow-hidden select-none pointer-events-none"
      style={{ backgroundColor: pageColor || '#ffffff' }}
    >
      {previewElement ? (
        <div
          ref={hostRef}
          className="absolute top-0 left-0 origin-top-left pointer-events-none select-none overflow-hidden"
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      ) : html && html.trim().length > 0 ? (
        <div
          data-thumb-editor-page="fallback"
          className="absolute top-0 left-0 origin-top-left pointer-events-none text-black select-none overflow-hidden p-12 text-sm leading-normal [&_table]:border-collapse [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-3 [&_h3]:text-lg [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6"
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div className="w-full h-full" style={{ backgroundColor: pageColor || '#ffffff' }} />
      )}
    </div>
  );
}

interface PageThumbnailCardProps {
  page: PageThumbnailItem;
  isActive: boolean;
  activeButtonRef?: React.Ref<HTMLButtonElement>;
  onSelect: (page: PageThumbnailItem) => void;
}

const PageThumbnailCard = memo(
  function PageThumbnailCard({ page, isActive, activeButtonRef, onSelect }: PageThumbnailCardProps) {
    const widthPx = page.widthPx || 794;
    const heightPx = page.heightPx || 1123;

    return (
      <button
        ref={activeButtonRef}
        type="button"
        data-nav-page-id={page.pageId}
        data-nav-page-number={page.pageNumber}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => onSelect(page)}
        className={cn(
          'group flex flex-col items-center justify-end p-1.5 rounded border-2 transition-all duration-150 cursor-pointer select-none text-center',
          isActive
            ? 'border-[#F59E0B] bg-[#FEF3C7] shadow-sm dark:bg-amber-950/40 dark:border-[#D97706]'
            : 'border-transparent hover:border-slate-300 hover:bg-slate-50 dark:hover:border-slate-700 dark:hover:bg-slate-800/40'
        )}
      >
        <div
          className="w-full bg-white border border-slate-700/80 shadow-xs relative overflow-hidden pointer-events-none select-none rounded-[1px]"
          style={{
            aspectRatio: `${widthPx} / ${heightPx}`,
            backgroundColor: page.pageColor || '#ffffff',
          }}
        >
          <ThumbnailPaperPreview
            previewElement={page.previewElement}
            revision={page.revision}
            html={page.html}
            widthPx={widthPx}
            heightPx={heightPx}
            pageColor={page.pageColor}
          />
        </div>

        <div
          className={cn(
            'mt-1.5 text-xs font-bold transition-colors select-none text-center',
            isActive
              ? 'text-slate-900 dark:text-amber-200'
              : 'text-slate-700 dark:text-slate-300 group-hover:text-slate-900'
          )}
        >
          {page.pageLabel || `${page.pageNumber}`}
        </div>
      </button>
    );
  },
  (prev, next) =>
    prev.isActive === next.isActive &&
    prev.page.pageId === next.page.pageId &&
    prev.page.pageLabel === next.page.pageLabel &&
    prev.page.pageNumber === next.page.pageNumber &&
    prev.page.revision === next.page.revision &&
    prev.page.widthPx === next.page.widthPx &&
    prev.page.heightPx === next.page.heightPx &&
    prev.page.pageColor === next.page.pageColor &&
    prev.page.html === next.page.html
);

export function PagesStrip({
  pages,
  activePageNumber,
  activePageId,
  onSelectPage,
  className,
}: PagesStripProps) {
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  // Auto-scroll active thumbnail card into view when active page selection changes
  useEffect(() => {
    if (activeItemRef.current) {
      activeItemRef.current.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [activePageNumber, activePageId]);

  if (pages.length === 0) {
    return (
      <div className={cn('flex flex-col items-center justify-center p-8 text-center text-slate-400 dark:text-slate-500', className)}>
        <File className="h-8 w-8 mb-2 opacity-40 stroke-[1.5]" />
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          No pages detected
        </p>
        <p className="text-[11px] mt-1 text-slate-500">
          Document pages will appear here automatically.
        </p>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col w-full py-1 space-y-2 select-none', className)}>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(115px,1fr))] gap-2.5 p-1 items-end">
        {pages.map((p) => {
          const isActive = activePageId
            ? p.pageId === activePageId
            : p.pageNumber === activePageNumber || p.isActive;

          return (
            <PageThumbnailCard
              key={p.pageId || p.pageNumber}
              page={p}
              isActive={isActive}
              activeButtonRef={isActive ? activeItemRef : undefined}
              onSelect={onSelectPage}
            />
          );
        })}
      </div>
    </div>
  );
}

