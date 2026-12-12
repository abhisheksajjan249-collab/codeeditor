import type { CanvasShape } from "../types/shape";
import {
  buildImageWrapStyleString,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from "@/features/editor/modules/figures/utils/imageWrap";

export function createShapeId(): string {
  return `shape-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function generateShapeHTML(
  shapeType: string,
  options?: {
    width?: number;
    height?: number;
    fillColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
    wrapMode?: ImageWrapMode;
    alignment?: ImageWrapAlignment;
    caption?: string;
  }
): string {
  const id = createShapeId();
  const width = options?.width || 140;
  const height = options?.height || 100;
  const fillColor = options?.fillColor || "transparent";
  const strokeColor = options?.strokeColor || "#000000";
  const strokeWidth = options?.strokeWidth || 1.5;
  const wrapMode = normalizeImageWrapMode(options?.wrapMode, "square");
  const alignment: ImageWrapAlignment = options?.alignment || "left";
  const caption = options?.caption || "";

  const config: CanvasShape = {
    id,
    type: shapeType,
    x: 0,
    y: 0,
    width,
    height,
    rotate: 0,
    fillColor,
    strokeColor,
    strokeWidth,
    wrapMode,
    alignment,
    caption,
    selected: true,
  };

  const encodedConfig = encodeURIComponent(JSON.stringify(config));
  const figureStyle = buildImageWrapStyleString({
    wrapMode,
    alignment,
    width,
    x: 0,
    y: 0,
  });

  return `
<figure id="${id}" class="editor-figure editor-shape-figure" data-shape-figure="true" data-shape-id="${id}" data-shape-type="${shapeType}" data-shape-selected="true" data-wrap-mode="${wrapMode}" data-wrap-align="${alignment}" data-shape-config="${encodedConfig}" contenteditable="false" oncontextmenu="event.preventDefault();" style="${figureStyle}">
  <div class="editor-shape-mount" data-shape-mount-id="${id}" style="width: 100%; min-height: ${height}px; display: flex; align-items: center; justify-content: center;"></div>
  ${caption ? `<figcaption style="margin-top: 6px; font-size: 10.5pt; font-weight: 600; color: #475569; text-align: center; font-family: Calibri, 'Segoe UI', Arial, sans-serif;">${caption}</figcaption>` : ""}
</figure>
<p><br/></p>
`.trim();
}
