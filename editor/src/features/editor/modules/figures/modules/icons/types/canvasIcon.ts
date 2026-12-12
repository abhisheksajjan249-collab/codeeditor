import type { ImageWrapMode } from "@/features/editor/modules/figures/utils/imageWrap";

export interface CanvasIcon {
  id: string;
  icon: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
  color: string;
  selected: boolean;
  zIndex: number;
  wrapMode?: ImageWrapMode;
  alignment?: 'left' | 'center' | 'right';
  caption?: string;
}
