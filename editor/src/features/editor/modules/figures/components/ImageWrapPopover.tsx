/**
 * --------------------------------------------------------
 * Module: Figures
 * Feature: Microsoft Word-Style Wrap Text Picker Popover
 * Description:
 * Displays all 7 Microsoft Word text-wrapping modes with clear visual icons
 * and optional left/right wrap alignment toggle when side-wrapping is active.
 * --------------------------------------------------------
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { AlignLeft, AlignCenter, AlignRight, X } from "lucide-react";
import {
  IMAGE_WRAP_OPTIONS,
  isSideFloatWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from "../utils/imageWrap";

interface ImageWrapPopoverProps {
  isOpen: boolean;
  wrapMode: ImageWrapMode;
  alignment?: ImageWrapAlignment;
  anchorRef: React.RefObject<HTMLElement | null>;
  onSelectWrap: (mode: ImageWrapMode) => void;
  onSelectAlignment?: (align: ImageWrapAlignment) => void;
  onClose: () => void;
}

const WrapModeGlyph: React.FC<{ mode: ImageWrapMode }> = ({ mode }) => {
  switch (mode) {
    case "inline":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <line x1="2" y1="5" x2="26" y2="5" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="3" y="9" width="9" height="8" rx="1" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
          <line x1="14" y1="12" x2="26" y2="12" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="16" x2="26" y2="16" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "square":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <rect x="2" y="4" width="10" height="10" rx="1" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
          <line x1="14" y1="5" x2="26" y2="5" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="9" x2="26" y2="9" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="13" x2="26" y2="13" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="17" x2="26" y2="17" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "tight":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <circle cx="7" cy="11" r="5" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
          <line x1="12" y1="5" x2="26" y2="5" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="9" x2="26" y2="9" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="13" x2="26" y2="13" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="12" y1="17" x2="26" y2="17" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "through":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <path d="M 3 16 L 8 5 L 13 16 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
          <line x1="11" y1="6" x2="26" y2="6" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="13" y1="10" x2="26" y2="10" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="14" y1="14" x2="26" y2="14" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="18" x2="26" y2="18" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "topBottom":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <line x1="2" y1="4" x2="26" y2="4" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="8" y="7" width="12" height="8" rx="1" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
          <line x1="2" y1="18" x2="26" y2="18" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "behind":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <rect x="7" y="4" width="14" height="14" rx="1.5" fill="#cbd5e1" opacity="0.55" />
          <line x1="2" y1="6" x2="26" y2="6" stroke="#3b82f6" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="11" x2="26" y2="11" stroke="#3b82f6" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="16" x2="26" y2="16" stroke="#3b82f6" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "inFront":
      return (
        <svg width="28" height="22" viewBox="0 0 28 22" fill="none">
          <line x1="2" y1="6" x2="26" y2="6" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="11" x2="26" y2="11" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="2" y1="16" x2="26" y2="16" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="7" y="4" width="14" height="14" rx="1.5" fill="#e2e8f0" stroke="#475569" strokeWidth="1.2" />
        </svg>
      );
  }
};

export const ImageWrapPopover: React.FC<ImageWrapPopoverProps> = ({
  isOpen,
  wrapMode,
  alignment = "left",
  anchorRef,
  onSelectWrap,
  onSelectAlignment,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const panelW = panelRef.current?.offsetWidth || 248;
      const panelH = panelRef.current?.offsetHeight || 310;
      const padding = 10;

      let left = rect.left;
      if (left + panelW > window.innerWidth - padding) {
        left = Math.max(padding, window.innerWidth - panelW - padding);
      }
      let top = rect.bottom + 6;
      if (top + panelH > window.innerHeight - padding) {
        top = Math.max(padding, rect.top - panelH - 6);
      }
      setCoords({ top: Math.round(top), left: Math.round(left) });
    };

    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [isOpen, anchorRef]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        (!anchorRef.current || !anchorRef.current.contains(target))
      ) {
        onClose();
      }
    };
    window.addEventListener("pointerdown", handleOutside);
    return () => window.removeEventListener("pointerdown", handleOutside);
  }, [isOpen, anchorRef, onClose]);

  if (!isOpen) return null;

  return ReactDOM.createPortal(
    <div
      ref={panelRef}
      data-editor-ui="true"
      data-wrap-popover="true"
      style={{
        top: coords ? `${coords.top}px` : "0px",
        left: coords ? `${coords.left}px` : "0px",
        visibility: coords ? "visible" : "hidden",
      }}
      className="fixed z-50 w-62 rounded-xl border border-secondary bg-card p-2.5 text-foreground shadow-xl dark:border-muted dark:bg-[#111D29]"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-secondary pb-1.5 mb-2 dark:border-muted">
        <span className="text-xs font-semibold">Wrap Text</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-muted-foreground hover:bg-muted"
          title="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-1">
        {IMAGE_WRAP_OPTIONS.map((opt) => {
          const active = wrapMode === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              data-wrap-option={opt.mode}
              onClick={() => {
                onSelectWrap(opt.mode);
              }}
              className={`w-full flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                active
                  ? "bg-primary/10 text-primary font-semibold ring-1 ring-primary/40"
                  : "hover:bg-muted text-secondary-foreground dark:text-muted-foreground"
              }`}
              title={opt.description}
            >
              <span className="shrink-0 flex items-center justify-center rounded border border-secondary bg-background p-0.5 dark:border-muted">
                <WrapModeGlyph mode={opt.mode} />
              </span>
              <span className="truncate">{opt.label}</span>
            </button>
          );
        })}
      </div>

      {(isSideFloatWrapMode(wrapMode) || wrapMode === "topBottom") && onSelectAlignment && (
        <div className="mt-2 pt-2 border-t border-secondary dark:border-muted flex items-center justify-between">
          <span className="text-[11px] font-medium text-muted-foreground">Position</span>
          <div className="flex items-center gap-1 bg-muted rounded-md p-0.5">
            <button
              type="button"
              onClick={() => onSelectAlignment("left")}
              title="Float / Align Left"
              className={`p-1 rounded ${
                alignment === "left" ? "bg-card text-primary shadow-2xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <AlignLeft className="h-3.5 w-3.5" />
            </button>
            {wrapMode === "topBottom" && (
              <button
                type="button"
                onClick={() => onSelectAlignment("center")}
                title="Align Center"
                className={`p-1 rounded ${
                  alignment === "center" ? "bg-card text-primary shadow-2xs" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectAlignment("right")}
              title="Float / Align Right"
              className={`p-1 rounded ${
                alignment === "right" ? "bg-card text-primary shadow-2xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <AlignRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
