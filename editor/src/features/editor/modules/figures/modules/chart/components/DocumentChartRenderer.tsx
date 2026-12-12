import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  ScatterChart,
  Scatter,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  LabelList,
} from 'recharts';
import { Anchor } from 'lucide-react';
import type { ChartModel } from '@/features/editor/modules/figures/modules/chart/types';
import { COLOR_SCHEMES } from '@/features/editor/modules/figures/modules/chart/constants';
import { applyChartFigureStyles } from '@/features/editor/modules/figures/modules/chart/utils';
import {
  FIGURE_REPOSITIONED_EVENT,
  autoScrollWorkspaceDuringDrag,
  beginCrossPageFigureDrag,
  clampFigureDimensions,
  clampFigureOffset,
  endCrossPageFigureDrag,
  getPageContentMetrics,
  getWorkspaceScale,
  getWorkspaceScrollTop,
  reanchorFlowFigureAtClientY,
  requestMoveFigureToPage,
  resolveCrossPageDragTarget,
  triggerWorkspaceReflow,
  updateCrossPageDropPreview,
} from '@/features/editor/modules/figures/utils/figurePositioning';
import {
  getElementPageRelativeCoords,
  isAbsoluteLayerWrapMode,
  isSideFloatWrapMode,
  normalizeImageWrapMode,
  type ImageWrapAlignment,
  type ImageWrapMode,
} from '@/features/editor/modules/figures/utils/imageWrap';
import { useChartContext } from '@/features/editor/modules/figures/modules/chart/context';
import { ChartSpreadsheetEditor } from './ChartSpreadsheetEditor';
import { ChartContextMenu } from './ChartContextMenu';
import { ChangeChartColorModal } from './ChangeChartColorModal';
import { ChartStyleModal } from './ChartStyleModal';
import { SelectDataModal } from './SelectDataModal';
import { ChartLayoutOptions } from './ChartLayoutOptions';
import {
  FIGURE_SELECTION_EVENT,
  isFigureSelected,
  selectFigureElement,
} from '@/features/editor/modules/figures/utils/figureSelection';

const formatPieLabel = ({ name, percent }: { name?: string; percent?: number }) =>
  `${name || ''} ${((percent || 0) * 100).toFixed(0)}%`;

const PIE_MARGIN = { top: 8, right: 8, bottom: 12, left: 8 };
const SCATTER_MARGIN = { top: 10, right: 15, bottom: 20, left: 10 };
const BAR_MARGIN = { top: 10, right: 20, bottom: 15, left: 20 };
const COMMON_MARGIN = { top: 10, right: 15, bottom: 20, left: 10 };

const COMMON_TICK = { fontSize: 11, fill: '#64748b' };
const COMMON_AXIS_LINE = { stroke: '#cbd5e1' };
const TOOLTIP_CURSOR = { strokeDasharray: '3 3' };
const ACTIVE_DOT = { r: 6 };
const BAR_RADIUS_VERTICAL: [number, number, number, number] = [4, 4, 0, 0];
const BAR_RADIUS_HORIZONTAL: [number, number, number, number] = [0, 4, 4, 0];
interface DocumentChartRendererProps {
  chart: ChartModel;
  figureEl?: HTMLElement;
  onUpdateChart: (updated: ChartModel) => void;
  onDeleteChart: () => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const DocumentChartRenderer: React.FC<DocumentChartRendererProps> = ({
  chart,
  figureEl: propFigureEl,
  onUpdateChart,
  onDeleteChart,
}) => {
  const {
    activeChartId,
    setActiveChart,
    isSpreadsheetOpen,
    setIsSpreadsheetOpen,
    setIsChangeTypeModalOpen,
    isSelectDataModalOpen,
    setIsSelectDataModalOpen,
    isColorModalOpen,
    setIsColorModalOpen,
    isStyleModalOpen,
    setIsStyleModalOpen,
    changeColorScheme,
    changeChartStyle,
    switchRowColumn,
    refreshActiveChart,
  } = useChartContext();

  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [isLayoutOptionsOpen, setIsLayoutOptionsOpen] = useState(false);

  // Position and dimension state synchronized with chart model
  const [x, setX] = useState<number>(chart.position?.x || 0);
  const [y, setY] = useState<number>(chart.position?.y || 0);
  const [width, setWidth] = useState<number>(chart.width || 560);
  const [height, setHeight] = useState<number>(chart.height || 340);

  const containerRef = useRef<HTMLDivElement>(null);
  const layoutButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (activeChartId !== chart.id) {
      setIsLayoutOptionsOpen(false);
    }
  }, [activeChartId, chart.id]);

  const getFigureElement = (): HTMLElement | null => {
    return propFigureEl || containerRef.current?.closest('.editor-chart-figure') || null;
  };

  // Sync state if chart prop updates
  useEffect(() => {
    if (chart.position) {
      setX(chart.position.x || 0);
      setY(chart.position.y || 0);
    }
  }, [chart.position?.x, chart.position?.y]);

  useEffect(() => {
    if (chart.width) setWidth(chart.width);
    if (chart.height) setHeight(chart.height);
  }, [chart.width, chart.height]);

  // Synchronize figure element styles (position, transform, dimensions, layout mode)
  useEffect(() => {
    const el = getFigureElement();
    if (!el || el.hasAttribute('data-dragging-figure')) return;
    applyChartFigureStyles(el, {
      ...chart,
      width,
      height,
      position: { x, y },
    });
  }, [width, height, x, y, chart.wrapMode, chart.alignment, chart.positionMode, propFigureEl]);

  const stateRef = useRef({ x, y, width, height });
  stateRef.current = { x, y, width, height };

  // Clamp chart dimensions and offsets to page boundaries on mount & layout reflow
  useEffect(() => {
    const clampToPage = () => {
      const el = getFigureElement();
      if (!el || el.hasAttribute('data-dragging-figure')) return;
      const cur = stateRef.current;
      const effectiveWrap = normalizeImageWrapMode(chart.wrapMode, 'topBottom');
      const isAbsolute =
        isAbsoluteLayerWrapMode(effectiveWrap) ||
        (effectiveWrap !== 'inline' && chart.positionMode === 'fixPosition');
      const clampedDims = clampFigureDimensions(el, cur.width, cur.height, {
        minWidth: 240,
        minHeight: 160,
      });
      const clampedPos = isAbsolute
        ? clampFigureOffset(
            el,
            cur.x,
            cur.y,
            clampedDims.width,
            clampedDims.height,
            { isAbsolute: true }
          )
        : { x: 0, y: 0 };

      if (
        clampedDims.width !== cur.width ||
        clampedDims.height !== cur.height ||
        clampedPos.x !== cur.x ||
        clampedPos.y !== cur.y
      ) {
        setWidth(clampedDims.width);
        setHeight(clampedDims.height);
        setX(clampedPos.x);
        setY(clampedPos.y);
      }
    };

    const handleRepositioned = (ev: Event) => {
      const el = getFigureElement();
      const detail = (ev as CustomEvent<{
        figureEl?: HTMLElement;
        x?: number;
        y?: number;
        wrapMode?: ImageWrapMode;
        alignment?: ImageWrapAlignment;
      }>).detail;
      if (!el || !detail || detail.figureEl !== el) return;
      const nextX = typeof detail.x === 'number' ? detail.x : stateRef.current.x;
      const nextY = typeof detail.y === 'number' ? detail.y : stateRef.current.y;
      setX(nextX);
      setY(nextY);
      stateRef.current.x = nextX;
      stateRef.current.y = nextY;
      onUpdateChart({
        ...chart,
        position: { x: nextX, y: nextY },
        ...(detail.wrapMode ? { wrapMode: detail.wrapMode } : {}),
        ...(detail.alignment ? { alignment: detail.alignment } : {}),
        updatedAt: new Date().toISOString(),
      });
    };

    clampToPage();
    window.addEventListener('editor:reflow', clampToPage);
    window.addEventListener(FIGURE_REPOSITIONED_EVENT, handleRepositioned);
    return () => {
      window.removeEventListener('editor:reflow', clampToPage);
      window.removeEventListener(FIGURE_REPOSITIONED_EVENT, handleRepositioned);
    };
  }, [propFigureEl, chart.wrapMode, chart.positionMode]);

  const isPrimarySelected = activeChartId === chart.id;
  const [isMultiSelected, setIsMultiSelected] = useState<boolean>(() =>
    isFigureSelected(propFigureEl || null)
  );
  const isSelected = isPrimarySelected || isMultiSelected;
  const isEditingThisChart = isSpreadsheetOpen && isPrimarySelected;

  useEffect(() => {
    const syncSelection = () => {
      const el = getFigureElement();
      setIsMultiSelected(isFigureSelected(el));
    };
    syncSelection();
    window.addEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    return () => {
      window.removeEventListener(FIGURE_SELECTION_EVENT, syncSelection);
    };
  }, [propFigureEl]);

  // Derive Recharts dataset from categories & series
  const rechartsData = useMemo(() => {
    return chart.categories.map((cat, catIdx) => {
      const row: Record<string, string | number | null> = { category: cat };
      chart.series.forEach((s) => {
        const raw = s.values[catIdx];
        if (raw === '' || raw === null || raw === undefined) {
          row[s.name] = null;
        } else {
          const num = typeof raw === 'number' ? raw : parseFloat(raw);
          row[s.name] = isNaN(num) ? null : num;
        }
      });
      return row;
    });
  }, [chart.categories, chart.series]);

  // Derive Scatter dataset (memoized to prevent unstable array references across renders)
  const scatterPoints = useMemo(() => {
    if (chart.chartType !== 'scatter') return [];
    return chart.categories
      .map((cat, idx) => {
        const raw = chart.series[0]?.values[idx];
        if (raw === '' || raw === null || raw === undefined) return null;
        const num = typeof raw === 'number' ? raw : parseFloat(raw);
        if (isNaN(num)) return null;
        return {
          x: (idx + 1) * 10,
          y: num,
          name: cat,
        };
      })
      .filter((pt): pt is { x: number; y: number; name: string } => pt !== null);
  }, [chart.chartType, chart.categories, chart.series]);

  // Derive Pie dataset (memoized to prevent infinite update loop in Recharts)
  const pieData = useMemo(() => {
    if (chart.chartType !== 'pie' && chart.chartType !== 'doughnut') return [];
    return chart.categories
      .map((cat, idx) => {
        const raw = chart.series[0]?.values[idx];
        if (raw === '' || raw === null || raw === undefined) return null;
        const num = typeof raw === 'number' ? raw : parseFloat(raw);
        if (isNaN(num)) return null;
        return {
          name: cat,
          value: num,
        };
      })
      .filter((pt): pt is { name: string; value: number } => pt !== null);
  }, [chart.chartType, chart.categories, chart.series]);

  // Derive active color palette
  const activePalette = useMemo(() => {
    const scheme = COLOR_SCHEMES.find((s) => s.id === chart.colorScheme);
    return scheme ? scheme.colors : COLOR_SCHEMES[0].colors;
  }, [chart.colorScheme]);

  const seriesDots = useMemo(() => {
    return chart.series.map((s, idx) => {
      const color = s.color || activePalette[idx % activePalette.length];
      return { r: 4, fill: '#ffffff', stroke: color, strokeWidth: 2 };
    });
  }, [chart.series, activePalette]);

  const xAxisLabelScatter = useMemo(() => chart.showXAxisTitle ? { value: chart.xAxisTitle || 'X Axis', position: 'insideBottom' as const, offset: 0, fontSize: 11 } : undefined, [chart.showXAxisTitle, chart.xAxisTitle]);
  const yAxisLabelScatter = useMemo(() => chart.showYAxisTitle ? { value: chart.yAxisTitle || 'Y Axis', angle: -90, position: 'insideLeft' as const, fontSize: 11 } : undefined, [chart.showYAxisTitle, chart.yAxisTitle]);
  const xAxisLabelBar = useMemo(() => chart.showXAxisTitle ? { value: chart.xAxisTitle || 'Values', position: 'insideBottom' as const, offset: 0, fontSize: 11 } : undefined, [chart.showXAxisTitle, chart.xAxisTitle]);
  const xAxisLabelCommon = useMemo(() => chart.showXAxisTitle ? { value: chart.xAxisTitle || 'Categories', position: 'insideBottom' as const, offset: 0, fontSize: 11 } : undefined, [chart.showXAxisTitle, chart.xAxisTitle]);
  const yAxisLabelCommon = useMemo(() => chart.showYAxisTitle ? { value: chart.yAxisTitle || 'Values', angle: -90, position: 'insideLeft' as const, offset: 5, fontSize: 11 } : undefined, [chart.showYAxisTitle, chart.yAxisTitle]);

  const handleChartClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.closest('input') ||
        target.closest('textarea') ||
        target.closest('.chart-spreadsheet-editor') ||
        target.closest('figcaption'))
    ) {
      const el = getFigureElement();
      if (el) {
        selectFigureElement(el, { additive: false, focus: false });
      }
      setActiveChart(chart);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = getFigureElement();
    if (el && !isFigureSelected(el)) {
      selectFigureElement(el, { additive: false, focus: true });
    }
    setActiveChart(chart);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
  };

  const handleToggleSpreadsheet = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setActiveChart(chart);
    setIsSpreadsheetOpen((prev) => !prev);
  };

  const handleTitleChange = (newTitle: string) => {
    onUpdateChart({
      ...chart,
      title: newTitle,
      caption: chart.caption || `Figure: ${newTitle}`,
      updatedAt: new Date().toISOString(),
    });
  };

  // Pointer drag handler for moving chart smoothly via CSS transform
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Do NOT start dragging if user is clicking inside interactive elements
    if (
      target.closest('input') ||
      target.closest('button') ||
      target.closest('textarea') ||
      target.closest('.chart-spreadsheet-editor') ||
      target.closest('[role="dialog"]') ||
      target.closest('.resize-handle') ||
      target.closest('[data-editor-ui="true"]') ||
      target.closest('figcaption')
    ) {
      return;
    }

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    e.preventDefault();
    e.stopPropagation();
    const figTarget = getFigureElement();
    if (additive && figTarget) {
      const stillSelected = selectFigureElement(figTarget, {
        additive: true,
        focus: true,
      });
      if (stillSelected) {
        setActiveChart(chart);
      } else if (activeChartId === chart.id) {
        setActiveChart(null);
      }
      return;
    }

    if (figTarget) {
      selectFigureElement(figTarget, { additive: false, focus: true });
    }
    setActiveChart(chart);

    const startX = e.clientX;
    const startY = e.clientY;
    const el = getFigureElement();
    const startScrollTop = getWorkspaceScrollTop(el);
    const initialX = chart.position?.x ?? x ?? 0;
    const initialY = chart.position?.y ?? y ?? 0;
    const scale = el ? getWorkspaceScale(el) : 1;

    let isDraggingStarted = false;
    let prevSectionZIndex = '';
    let curX = initialX;
    let curY = initialY;

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore
    }

    const onPointerMove = (moveEv: PointerEvent) => {
      moveEv.preventDefault();

      const deltaScreenX = moveEv.clientX - startX;
      const rawDeltaY = moveEv.clientY - startY;

      if (!isDraggingStarted && Math.hypot(deltaScreenX, rawDeltaY) > 3) {
        isDraggingStarted = true;
        if (el) {
          prevSectionZIndex = beginCrossPageFigureDrag(el);
        }
        document.body.style.cursor = 'move';
        document.body.style.userSelect = 'none';
      }

      if (!isDraggingStarted) return;

      autoScrollWorkspaceDuringDrag(moveEv.clientY, el);

      const deltaScreenY = rawDeltaY + (getWorkspaceScrollTop(el) - startScrollTop);
      const deltaX = Math.round(deltaScreenX / scale);
      const deltaY = Math.round(deltaScreenY / scale);
      const effectiveWrap = normalizeImageWrapMode(chart.wrapMode, 'topBottom');
      const isAbsolute =
        isAbsoluteLayerWrapMode(effectiveWrap) ||
        (effectiveWrap !== 'inline' && chart.positionMode === 'fixPosition');

      if (el) {
        const clampedPos = clampFigureOffset(
          el,
          initialX + deltaX,
          initialY + deltaY,
          width,
          height,
          {
            isAbsolute,
            currentLeft: isAbsolute ? 0 : parseFloat(el.style.left) || 0,
            currentTop: isAbsolute ? 0 : parseFloat(el.style.top) || 0,
            allowCrossPageY: true,
          }
        );
        curX = clampedPos.x;
        curY = clampedPos.y;
        el.style.left = `${curX}px`;
        el.style.top = `${curY}px`;
        el.style.transform = 'none';

        const dragTarget = resolveCrossPageDragTarget(el, moveEv.clientY);
        updateCrossPageDropPreview(dragTarget, el);
      } else {
        curX = initialX + deltaX;
        curY = initialY + deltaY;
      }

      setX(curX);
      setY(curY);
    };

    const onPointerUp = (upEv: PointerEvent) => {
      upEv.preventDefault();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      try {
        if (targetEl && targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }

      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      if (!isDraggingStarted) {
        if (el) endCrossPageFigureDrag(el, prevSectionZIndex);
        return;
      }

      if (el) {
        const dragTarget = resolveCrossPageDragTarget(el, upEv.clientY);
        endCrossPageFigureDrag(el, prevSectionZIndex);
        const sourcePageEl = el.closest<HTMLElement>(
          '[data-editor-page][contenteditable="true"], [contenteditable="true"][data-page-id]:not([data-hf-type])'
        );

        const effectiveWrap = normalizeImageWrapMode(chart.wrapMode, 'topBottom');
        if (dragTarget && dragTarget.kind !== 'same' && sourcePageEl) {
          requestMoveFigureToPage({
            figureEl: el,
            sourcePageEl,
            target: dragTarget,
            width,
            height,
            wrapMode: effectiveWrap,
            alignment: chart.alignment || 'left',
          });
          return;
        }

        const isAbsolute =
          isAbsoluteLayerWrapMode(effectiveWrap) ||
          (effectiveWrap !== 'inline' && chart.positionMode === 'fixPosition');
        if (isAbsolute) {
          const samePagePos = clampFigureOffset(
            el,
            curX,
            curY,
            width,
            height,
            { isAbsolute: true }
          );
          curX = samePagePos.x;
          curY = samePagePos.y;
          el.style.left = `${curX}px`;
          el.style.top = `${curY}px`;
          setX(curX);
          setY(curY);
          onUpdateChart({
            ...chart,
            position: { x: curX, y: curY },
            updatedAt: new Date().toISOString(),
          });
        } else {
          const figCenterX = el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
          let targetAlign = chart.alignment || 'center';
          if (isSideFloatWrapMode(effectiveWrap)) {
            const metrics = getPageContentMetrics(el);
            if (metrics) {
              const pageRect = metrics.pageEl.getBoundingClientRect();
              const pageMid = pageRect.left + pageRect.width / 2;
              targetAlign = figCenterX > pageMid ? 'right' : 'left';
            }
          }
          if (sourcePageEl) {
            reanchorFlowFigureAtClientY(el, sourcePageEl, upEv.clientY);
          }
          curX = 0;
          curY = 0;
          el.style.left = '0px';
          el.style.top = '0px';
          setX(0);
          setY(0);
          onUpdateChart({
            ...chart,
            alignment: targetAlign,
            position: { x: 0, y: 0 },
            updatedAt: new Date().toISOString(),
          });
          triggerWorkspaceReflow(el);
        }
        return;
      }

      onUpdateChart({
        ...chart,
        position: { x: curX, y: curY },
        updatedAt: new Date().toISOString(),
      });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  // Pointer handler for 8 resize handles with anchor corner stability
  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: ResizeHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;

    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // ignore
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = width;
    const startHeight = height;
    const startXPos = chart.position?.x ?? x ?? 0;
    const startYPos = chart.position?.y ?? y ?? 0;
    const el = getFigureElement();
    const scale = el ? getWorkspaceScale(el) : 1;

    const minWidth = 240;
    const minHeight = 160;

    document.body.style.userSelect = 'none';

    let curW = startWidth;
    let curH = startHeight;
    let curX = startXPos;
    let curY = startYPos;

    const onPointerMove = (moveEv: PointerEvent) => {
      moveEv.preventDefault();
      const deltaX = Math.round((moveEv.clientX - startX) / scale);
      const deltaY = Math.round((moveEv.clientY - startY) / scale);

      let newWidth = startWidth;
      let newHeight = startHeight;
      let newX = startXPos;
      let newY = startYPos;

      if (handle.includes('e')) {
        newWidth = Math.max(minWidth, startWidth + deltaX);
      } else if (handle.includes('w')) {
        newWidth = Math.max(minWidth, startWidth - deltaX);
        newX = startXPos + (startWidth - newWidth);
      }

      if (handle.includes('s')) {
        newHeight = Math.max(minHeight, startHeight + deltaY);
      } else if (handle.includes('n')) {
        newHeight = Math.max(minHeight, startHeight - deltaY);
        newY = startYPos + (startHeight - newHeight);
      }

      const clampedDims = el
        ? clampFigureDimensions(el, newWidth, newHeight, {
            minWidth,
            minHeight,
          })
        : { width: Math.max(minWidth, newWidth), height: Math.max(minHeight, newHeight) };

      if (handle.includes('w')) {
        newX = startXPos + (startWidth - clampedDims.width);
      }
      if (handle.includes('n')) {
        newY = startYPos + (startHeight - clampedDims.height);
      }

      const effectiveWrap = normalizeImageWrapMode(chart.wrapMode, 'topBottom');
      const isAbsolute =
        isAbsoluteLayerWrapMode(effectiveWrap) ||
        (effectiveWrap !== 'inline' && chart.positionMode === 'fixPosition');
      const clampedPos =
        el && isAbsolute
          ? clampFigureOffset(el, newX, newY, clampedDims.width, clampedDims.height, {
              isAbsolute: true,
            })
          : isAbsolute
            ? { x: newX, y: newY }
            : { x: 0, y: 0 };

      curW = clampedDims.width;
      curH = clampedDims.height;
      curX = clampedPos.x;
      curY = clampedPos.y;

      setWidth(curW);
      setHeight(curH);
      setX(curX);
      setY(curY);

      if (el) {
        el.style.width = `${curW}px`;
        el.style.left = `${curX}px`;
        el.style.top = `${curY}px`;
        el.style.transform = 'none';
      }
    };

    const onPointerUp = (upEv: PointerEvent) => {
      upEv.preventDefault();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      try {
        if (targetEl && targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }

      document.body.style.userSelect = '';

      onUpdateChart({
        ...chart,
        width: curW,
        height: curH,
        position: { x: curX, y: curY },
        updatedAt: new Date().toISOString(),
      });
      triggerWorkspaceReflow(el);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  // Helper to render series elements
  const renderSeriesElements = () => {
    return chart.series.map((s, idx) => {
      const color = s.color || activePalette[idx % activePalette.length];

      switch (chart.chartType) {
        case 'column':
          return (
            <Bar
              key={s.id}
              dataKey={s.name}
              fill={color}
              radius={BAR_RADIUS_VERTICAL}
              name={s.name}
            >
              {chart.showDataLabels && <LabelList dataKey={s.name} position="top" fill="#475569" fontSize={10} />}
            </Bar>
          );

        case 'stackedColumn':
          return (
            <Bar
              key={s.id}
              dataKey={s.name}
              stackId="stacked1"
              fill={color}
              name={s.name}
            >
              {chart.showDataLabels && <LabelList dataKey={s.name} position="center" fill="#ffffff" fontSize={10} />}
            </Bar>
          );

        case 'bar':
        case 'horizontalBar':
          return (
            <Bar
              key={s.id}
              dataKey={s.name}
              fill={color}
              radius={BAR_RADIUS_HORIZONTAL}
              name={s.name}
            >
              {chart.showDataLabels && <LabelList dataKey={s.name} position="right" fill="#475569" fontSize={10} />}
            </Bar>
          );

        case 'line':
          return (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.name}
              stroke={color}
              strokeWidth={2.5}
              dot={seriesDots[idx]}
              activeDot={ACTIVE_DOT}
              name={s.name}
            >
              {chart.showDataLabels && <LabelList dataKey={s.name} position="top" fill="#475569" fontSize={10} />}
            </Line>
          );

        case 'area':
          return (
            <Area
              key={s.id}
              type="monotone"
              dataKey={s.name}
              stroke={color}
              strokeWidth={2}
              fill={color}
              fillOpacity={0.25}
              name={s.name}
            >
              {chart.showDataLabels && <LabelList dataKey={s.name} position="top" fill="#475569" fontSize={10} />}
            </Area>
          );

        case 'combo':
          if (idx === 0) {
            return (
              <Bar
                key={s.id}
                dataKey={s.name}
                fill={color}
                radius={BAR_RADIUS_VERTICAL}
                name={s.name}
              />
            );
          }
          return (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.name}
              stroke={color}
              strokeWidth={2.5}
              dot={seriesDots[idx]}
              name={s.name}
            />
          );

        default:
          return null;
      }
    });
  };

  // Render chart body
  const renderVisualization = () => {
    const effectiveChartHeight = isSpreadsheetOpen ? Math.min(height, 260) : height;

    // Pie / Doughnut uses first series mapped over categories
    if (chart.chartType === 'pie' || chart.chartType === 'doughnut') {
      const isDoughnut = chart.chartType === 'doughnut';

      return (
        <ResponsiveContainer width="100%" height={effectiveChartHeight}>
          <PieChart margin={PIE_MARGIN}>
            <Tooltip />
            {chart.showLegend && (
              <Legend verticalAlign={chart.legendPosition === 'top' ? 'top' : 'bottom'} height={28} />
            )}
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="48%"
              innerRadius={isDoughnut ? 52 : 0}
              outerRadius={85}
              label={chart.showDataLabels ? formatPieLabel : undefined}
            >
              {pieData.map((_, index) => (
                <Cell key={`cell-${index}`} fill={activePalette[index % activePalette.length]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      );
    }

    // Scatter Chart
    if (chart.chartType === 'scatter') {
      return (
        <ResponsiveContainer width="100%" height={effectiveChartHeight}>
          <ScatterChart margin={SCATTER_MARGIN}>
            {chart.showGridlines && <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />}
            <XAxis
              type="number"
              dataKey="x"
              name={chart.xAxisTitle || 'X Axis'}
              tick={COMMON_TICK}
              label={xAxisLabelScatter}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={chart.yAxisTitle || 'Y Axis'}
              tick={COMMON_TICK}
              label={yAxisLabelScatter}
            />
            <Tooltip cursor={TOOLTIP_CURSOR} />
            {chart.showLegend && <Legend verticalAlign="bottom" height={28} />}
            <Scatter
              name={chart.series[0]?.name || 'Series 1'}
              data={scatterPoints}
              fill={activePalette[0]}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      );
    }

    // Horizontal Bar / Bar
    if (chart.chartType === 'bar' || chart.chartType === 'horizontalBar') {
      return (
        <ResponsiveContainer width="100%" height={effectiveChartHeight}>
          <BarChart
            data={rechartsData}
            layout="vertical"
            margin={BAR_MARGIN}
          >
            {chart.showGridlines && <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />}
            <XAxis
              type="number"
              tick={COMMON_TICK}
              axisLine={COMMON_AXIS_LINE}
              label={xAxisLabelBar}
            />
            <YAxis
              dataKey="category"
              type="category"
              tick={COMMON_TICK}
              axisLine={COMMON_AXIS_LINE}
            />
            <Tooltip cursor={TOOLTIP_CURSOR} />
            {chart.showLegend && (
              <Legend verticalAlign={chart.legendPosition === 'top' ? 'top' : 'bottom'} height={28} />
            )}
            {renderSeriesElements()}
          </BarChart>
        </ResponsiveContainer>
      );
    }

    // Standard Cartesian Charts (Column, Stacked Column, Line, Area, Combo)
    const ChartContainerComponent =
      chart.chartType === 'line'
        ? LineChart
        : chart.chartType === 'area'
        ? AreaChart
        : chart.chartType === 'combo'
        ? ComposedChart
        : BarChart;

    return (
      <ResponsiveContainer width="100%" height={effectiveChartHeight}>
        <ChartContainerComponent data={rechartsData} margin={COMMON_MARGIN}>
          {chart.showGridlines && <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />}
          <XAxis
            dataKey="category"
            tick={COMMON_TICK}
            axisLine={COMMON_AXIS_LINE}
            label={xAxisLabelCommon}
          />
          <YAxis
            tick={COMMON_TICK}
            axisLine={COMMON_AXIS_LINE}
            label={yAxisLabelCommon}
          />
          <Tooltip cursor={TOOLTIP_CURSOR} />
          {chart.showLegend && (
            <Legend
              verticalAlign={chart.legendPosition === 'top' ? 'top' : 'bottom'}
              align={chart.legendPosition === 'left' ? 'left' : chart.legendPosition === 'right' ? 'right' : 'center'}
              height={28}
            />
          )}
          {renderSeriesElements()}
        </ChartContainerComponent>
      </ResponsiveContainer>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`chart-editing-workspace w-full group ${
        isEditingThisChart
          ? 'flex flex-col gap-2 p-2 bg-muted/60 rounded-xl border border-success-500/30 shadow-xs'
          : isSelected
          ? 'relative ring-2 ring-primary rounded-lg shadow-xs cursor-grab active:cursor-grabbing'
          : 'relative hover:ring-1 hover:ring-secondary rounded-lg cursor-pointer'
      }`}
      onClick={handleChartClick}
      onContextMenu={handleContextMenu}
      onPointerDown={handleDragPointerDown}
    >
      {/* SPREADSHEET DATA EDITOR (DOCKED DIRECTLY ABOVE THIS ORIGINAL CHART) */}
      {isEditingThisChart && (
        <div data-editor-ui="true">
          <ChartSpreadsheetEditor
            chart={chart}
            onUpdateChart={onUpdateChart}
            onClose={() => setIsSpreadsheetOpen(false)}
            onOpenChangeType={() => setIsChangeTypeModalOpen(true)}
          />
        </div>
      )}

      {/* ORIGINAL CHART FRAME (CLEAN Visual Frame without floating toolbar overlay) */}
      <div
        className="chart-display-frame w-full p-2 rounded-lg select-none"
        style={{
          position: 'relative',
          zIndex: chart.wrapMode === 'behind' ? 0 : (chart.wrapMode === 'inFront' ? 25 : 10),
          backgroundColor: chart.wrapMode === 'behind' ? 'transparent' : (chart.backgroundColor || '#ffffff'),
          borderRadius: `${chart.borderRadius || 8}px`,
          border: isEditingThisChart
            ? '1px solid #e2e8f0'
            : chart.borderWidth && chart.borderWidth > 0 && chart.borderColor
              ? `${chart.borderWidth}px solid ${chart.borderColor}`
              : undefined,
          boxShadow: isEditingThisChart ? '0 1px 2px 0 rgba(0,0,0,0.04)' : undefined,
        }}
        onContextMenu={handleContextMenu}
      >
        {/* EDITABLE CHART TITLE */}
        {chart.showTitle !== false && (
          <div
            className={`w-full mb-1.5 ${
              chart.titleAlignment === 'left'
                ? 'text-left'
                : chart.titleAlignment === 'right'
                ? 'text-right'
                : 'text-center'
            }`}
          >
            <input
              type="text"
              value={chart.title}
              onChange={(e) => handleTitleChange(e.target.value)}
              className="text-base font-bold text-foreground bg-transparent outline-none border-b border-transparent hover:border-border focus:border-primary transition-colors px-1"
              placeholder="Enter Chart Title"
            />
          </div>
        )}

        {/* VISUALIZATION CONTAINER */}
        <div className="w-full overflow-hidden">{renderVisualization()}</div>
      </div>

      {/* 8 INTERACTIVE RESIZE HANDLES & ANCHOR WHEN SELECTED */}
      {isSelected && !isEditingThisChart && (
        <>
          {/* Visual selection outline overlay when selected (renders above text at z-30) */}
          <div
            data-editor-ui="true"
            className="absolute inset-0 ring-2 ring-primary rounded-lg pointer-events-none z-30"
          />

          {/* Anchor indicator for text-wrapping modes (MS Word-style) */}
          {chart.wrapMode && chart.wrapMode !== 'inline' && (
            <div
              data-editor-ui="true"
              className="absolute -left-7 top-1 text-brand dark:text-sky-400 select-none pointer-events-none z-30"
              title="Anchored to text"
            >
              <Anchor className="w-4 h-4" />
            </div>
          )}
          {/* Top-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'nw')}
            className="resize-handle absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-nwse-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart"
          />
          {/* Top-Middle */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'n')}
            className="resize-handle absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-ns-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart height"
          />
          {/* Top-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'ne')}
            className="resize-handle absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-nesw-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart"
          />
          {/* Middle-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'e')}
            className="resize-handle absolute top-1/2 right-0 translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-ew-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart width"
          />
          {/* Bottom-Right */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'se')}
            className="resize-handle absolute bottom-0 right-0 translate-x-1/2 translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-nwse-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart"
          />
          {/* Bottom-Middle */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 's')}
            className="resize-handle absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-ns-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart height"
          />
          {/* Bottom-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'sw')}
            className="resize-handle absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-nesw-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart"
          />
          {/* Middle-Left */}
          <div
            data-editor-ui="true"
            onPointerDown={(e) => handleResizePointerDown(e, 'w')}
            className="resize-handle absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-card border-2 border-primary rounded-xs shadow-xs cursor-ew-resize z-30 hover:scale-125 transition-transform"
            title="Resize chart width"
          />

          {/* WORD-STYLE FLOATING SIDE ACTION (Layout Options) */}
          <div
            data-editor-ui="true"
            className="absolute top-0 -right-10 flex flex-col gap-1.5 z-40 select-none"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {/* Button 1: Layout Options */}
            <button
              ref={layoutButtonRef}
              type="button"
              title="Layout Options"
              onClick={(e) => {
                e.stopPropagation();
                setIsLayoutOptionsOpen((prev) => !prev);
              }}
              className={`w-7.5 h-7.5 rounded-xs flex items-center justify-center shadow-md border transition-all cursor-pointer ${
                isLayoutOptionsOpen
                  ? 'bg-[#242424] border-sky-400 ring-1 ring-sky-400'
                  : 'bg-[#2b2b2b] border-[#555555] hover:border-border'
              }`}
            >
              <svg width="20" height="18" viewBox="0 0 20 18" fill="none">
                <line x1="2" y1="3" x2="18" y2="3" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
                <line x1="2" y1="7" x2="18" y2="7" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
                <path d="M 4 16 C 4 9, 16 9, 16 16" stroke="#ffffff" strokeWidth="2" fill="none" strokeLinecap="round" />
                <line x1="2" y1="16" x2="3" y2="16" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
                <line x1="17" y1="16" x2="18" y2="16" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>

            {/* Exact Layout Options Popup (Microsoft Word Style) */}
            <ChartLayoutOptions
              chart={chart}
              isOpen={isLayoutOptionsOpen}
              onClose={() => setIsLayoutOptionsOpen(false)}
              onUpdateChart={(nextChart) => {
                const el = getFigureElement();
                const prevAbs =
                  chart.wrapMode === 'behind' ||
                  chart.wrapMode === 'inFront' ||
                  (chart.wrapMode !== 'inline' && chart.positionMode === 'fixPosition');
                const nextAbs =
                  nextChart.wrapMode === 'behind' ||
                  nextChart.wrapMode === 'inFront' ||
                  (nextChart.wrapMode !== 'inline' && nextChart.positionMode === 'fixPosition');
                let finalChart = nextChart;
                if (!prevAbs && nextAbs && el) {
                  const coords = getElementPageRelativeCoords(el);
                  const clamped = clampFigureOffset(
                    el,
                    coords.x,
                    coords.y,
                    nextChart.width || width,
                    nextChart.height || height,
                    { isAbsolute: true }
                  );
                  finalChart = {
                    ...nextChart,
                    position: clamped,
                  };
                }
                onUpdateChart(finalChart);
                if (el) {
                  applyChartFigureStyles(el, finalChart);
                  triggerWorkspaceReflow(el);
                }
              }}
              onSeeMore={() => setIsSpreadsheetOpen(true)}
              anchorRef={layoutButtonRef}
            />
          </div>
        </>
      )}

      {/* CHART CONTEXT MENU */}
      {contextMenuPos && (
        <ChartContextMenu
          x={contextMenuPos.x}
          y={contextMenuPos.y}
          isSpreadsheetOpen={isSpreadsheetOpen}
          onClose={() => setContextMenuPos(null)}
          onDelete={onDeleteChart}
          onChangeType={() => {
            setActiveChart(chart);
            setIsChangeTypeModalOpen(true);
          }}
          onSelectData={() => {
            setActiveChart(chart);
            setIsSelectDataModalOpen(true);
          }}
          onChangeColors={() => {
            setActiveChart(chart);
            setIsColorModalOpen(true);
          }}
          onChartStyle={() => {
            setActiveChart(chart);
            setIsStyleModalOpen(true);
          }}
          onSwitchRowColumn={() => {
            setActiveChart(chart);
            switchRowColumn();
          }}
          onRefresh={() => {
            setActiveChart(chart);
            refreshActiveChart();
          }}
          onToggleEditData={handleToggleSpreadsheet}
        />
      )}

      {/* SELECT DATA MODAL */}
      {isPrimarySelected && (
        <SelectDataModal
          isOpen={isSelectDataModalOpen}
          chart={chart}
          onClose={() => setIsSelectDataModalOpen(false)}
          onUpdateChart={onUpdateChart}
        />
      )}

      {/* CHANGE COLOR MODAL */}
      {isPrimarySelected && (
        <ChangeChartColorModal
          isOpen={isColorModalOpen}
          activeSchemeId={chart.colorScheme}
          onClose={() => setIsColorModalOpen(false)}
          onSelectScheme={(schemeId) => {
            setActiveChart(chart);
            changeColorScheme(schemeId);
          }}
        />
      )}

      {/* CHART STYLE MODAL */}
      {isPrimarySelected && (
        <ChartStyleModal
          isOpen={isStyleModalOpen}
          activeStyleId={chart.chartStyle}
          onClose={() => setIsStyleModalOpen(false)}
          onSelectStyle={(styleId) => {
            setActiveChart(chart);
            changeChartStyle(styleId);
          }}
        />
      )}
    </div>
  );
};
