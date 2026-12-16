import type { ImageWrapMode } from "@/features/editor/modules/figures/utils/imageWrap";

export type ShapeCategory =
  | "Lines"
  | "Rectangles"
  | "Basic Shapes"
  | "Block Arrows"
  | "Equation Shapes"
  | "Flowchart"
  | "Stars and Banners"
  | "Callouts";

export interface ShapeItem {
  id: string;
  label: string;
  group: ShapeCategory;
}

export interface CanvasShape {
  id: string;
  type: string;
  label?: string;
  group?: ShapeCategory;
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
  flipH?: boolean;
  flipV?: boolean;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  opacity?: number;
  shadow?: boolean | string;
  zIndex?: number;
  text?: string;
  textColor?: string;
  /** Font size of the shape's text, in points. Defaults to 11pt when unset. */
  fontSize?: number;
  wrapMode?: ImageWrapMode;
  alignment?: "left" | "center" | "right";
  caption?: string;
  selected?: boolean;
}
