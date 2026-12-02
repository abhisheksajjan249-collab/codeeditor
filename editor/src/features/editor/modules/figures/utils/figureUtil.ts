/**
 * --------------------------------------------------------
 * Module: Figures / Figure
 * Feature: Figure Utility Functions
 * Description:
 * Helper utilities for generating figure HTML markup,
 * aspect ratio calculations, caption formatting, and container bounds.
 * --------------------------------------------------------
 */

import type { FigureModel } from '../types';
import {
  DEFAULT_IMAGE_WRAP_MODE,
  buildImageWrapStyleString,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
} from './imageWrap';

export const calculateAspectRatio = (width: number, height: number): number => {
  if (height === 0) return 1;
  return Number((width / height).toFixed(2));
};

export const generateFigureHTML = (figure: FigureModel): string => {
  const wrapMode = normalizeImageWrapMode(
    figure.wrapMode ||
      (figure.alignment === 'wrap'
        ? 'square'
        : figure.alignment === 'inline'
          ? 'inline'
          : DEFAULT_IMAGE_WRAP_MODE)
  );
  const alignment: ImageWrapAlignment =
    figure.alignment === 'right' || figure.alignment === 'center' || figure.alignment === 'left'
      ? figure.alignment
      : 'left';

  const figStyleString = buildImageWrapStyleString({
    wrapMode,
    alignment,
    width: figure.width,
  });

  const pictureConfig = encodeURIComponent(
    JSON.stringify({
      id: figure.id,
      src: figure.src,
      title: figure.title || figure.altText || 'Figure',
      mode: figure.caption ? 'withTitle' : 'withoutTitle',
      wrapMode,
      alignment,
      x: 0,
      y: 0,
      width: figure.width,
      height: figure.height || Math.round(figure.width * 0.66),
      rotate: 0,
      selected: true,
    })
  );

  const styleString = `max-width: 100%; width: 100%; ${figure.height ? `height: ${figure.height}px;` : 'height: auto;'} object-fit: ${figure.fitMode}; border: ${figure.borderWidth}px solid ${figure.borderColor}; border-radius: ${figure.borderRadius}px; ${figure.shadow ? 'box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);' : ''}`;

  return `<figure id="${figure.id}" class="editor-figure editor-picture-figure" data-picture-figure="true" data-picture-id="${figure.id}" data-picture-selected="true" data-wrap-mode="${wrapMode}" data-wrap-align="${alignment}" data-picture-config="${pictureConfig}" contenteditable="false" oncontextmenu="event.preventDefault();" style="${figStyleString}"><div class="editor-picture-mount" data-picture-mount-id="${figure.id}" style="width: 100%; display: block;"><img src="${figure.src}" alt="${figure.altText || figure.title}" style="${styleString}" /></div>${figure.caption ? `<figcaption contenteditable="true" style="font-size: 0.875rem; color: #64748b; margin-top: 0.5rem; font-style: italic; outline: none; cursor: text;" onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();}" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();">${figure.caption}</figcaption>` : ''}</figure>`;
};

export const formatFigureCaptionIndex = (index: number, label: string = 'Figure'): string => {
  return `${label} ${index + 1}`;
};

export { generatePictureHTML, generateTitleOnlyHTML } from '../modules/pictures/utils';



