export type HeadingLevel =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9;

const HEADING_NAMES: Record<HeadingLevel, string> = {
  1: "Heading 1",
  2: "Heading 2",
  3: "Heading 3",
  4: "Heading 4",
  5: "Heading 5",
  6: "Heading 6",
  7: "Heading 7",
  8: "Heading 8",
  9: "Heading 9",
};

const NUMBER_CLASS = "editor-heading-number";

const BLOCK_SELECTOR =
  "h1, h2, h3, h4, h5, h6, p, li, blockquote, div";

/**
 * Injects CSS used by the generated heading numbers into document head if missing.
 */
export function injectHeadingNumberingStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("editor-heading-numbering-styles")) return;
  const style = document.createElement("style");
  style.id = "editor-heading-numbering-styles";
  style.textContent = HEADING_NUMBERING_CSS;
  document.head.appendChild(style);
}

/**
 * Returns the heading level from a style name or tag name.
 */
export function getHeadingLevel(
  styleName: string | null | undefined
): HeadingLevel | null {
  if (!styleName) {
    return null;
  }

  const match = styleName.trim().match(/^Heading\s*([1-9])$/i);
  if (match) {
    return Number(match[1]) as HeadingLevel;
  }

  const tagMatch = styleName.trim().match(/^H([1-6])$/i);
  if (tagMatch) {
    return Number(tagMatch[1]) as HeadingLevel;
  }

  return null;
}

/**
 * Returns the heading level (1-9) of a DOM block element, or null if not a heading.
 */
export function getBlockHeadingLevel(
  el: Element | null | undefined
): HeadingLevel | null {
  if (!el) return null;
  const styleName =
    el.getAttribute("data-style-name") ||
    el.getAttribute("data-style") ||
    el.getAttribute("data-heading-level") ||
    el.tagName;

  if (el.hasAttribute("data-heading-level")) {
    const rawLevel = Number(el.getAttribute("data-heading-level"));
    if (rawLevel >= 1 && rawLevel <= 9) {
      return rawLevel as HeadingLevel;
    }
  }

  return getHeadingLevel(styleName);
}

/**
 * Checks whether a DOM element represents a Heading 1-9 block.
 */
export function isHeadingBlock(
  el: Element | null | undefined
): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.hasAttribute("data-editor-page")) return false;
  return getBlockHeadingLevel(el) !== null;
}

/**
 * Returns the closest enclosing Heading 1-9 block within `container`.
 */
export function findClosestHeadingBlock(
  node: Node | null | undefined,
  container?: HTMLElement | null
): HTMLElement | null {
  if (!node) return null;
  let curr: Node | null = node;
  while (curr && curr !== container) {
    if (curr instanceof HTMLElement && isHeadingBlock(curr)) {
      return curr;
    }
    curr = curr.parentNode;
  }
  return null;
}

/**
 * Returns the style name for a heading level.
 */
export function getHeadingStyleName(
  level: HeadingLevel
): string {
  return HEADING_NAMES[level];
}

/**
 * Checks whether a style is one of Heading 1-9.
 */
export function isHeadingStyle(
  styleName: string | null | undefined
): boolean {
  return getHeadingLevel(styleName) !== null;
}

/**
 * Checks whether a node is (or is inside) a generated heading number element.
 */
export function isHeadingNumberNode(node: Node | null | undefined): boolean {
  if (!node) return false;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  return Boolean(el?.closest(`.${NUMBER_CLASS}, [data-generated="true"]`));
}

/**
 * Finds the editable blocks in the editor across contenteditable pages.
 */
function getEditorBlocks(
  editor: HTMLElement
): HTMLElement[] {
  const elements = Array.from(
    editor.querySelectorAll<HTMLElement>(
      "[data-style-name], [data-style], h1, h2, h3, h4, h5, h6"
    )
  );

  return elements.filter((el) => {
    if (el.hasAttribute("data-editor-page")) return false;
    if (!el.closest('[contenteditable="true"]')) return false;
    if (el.closest('[data-editor-ui="true"]')) return false;
    if (
      !editor.closest("[data-hf-container]") &&
      (el.closest("[data-hf-container]") || el.closest("[data-hf-type]"))
    ) {
      return false;
    }
    const name = el.dataset.styleName || el.dataset.style || el.tagName;
    return Boolean(name);
  });
}

/**
 * Get the actual editable text of a block without its generated number or ZWS.
 */
export function getBlockText(
  block: HTMLElement
): string {
  const clone = block.cloneNode(true) as HTMLElement;

  clone
    .querySelectorAll(`.${NUMBER_CLASS}, [data-generated="true"]`)
    .forEach((element) => {
      element.remove();
    });

  return (clone.textContent ?? "").replace(/\u200B/g, "");
}

/**
 * Remove any existing generated number elements and heading-number attrs inside `root`.
 */
export function removeHeadingNumbersFromElement(
  root: ParentNode
): void {
  root
    .querySelectorAll(`.${NUMBER_CLASS}, [data-generated="true"]`)
    .forEach((element) => {
      element.remove();
    });

  if (root instanceof HTMLElement && root.dataset.headingNumber) {
    delete root.dataset.headingNumber;
  }
  if (typeof Element !== "undefined" && root instanceof Element) {
    root.querySelectorAll<HTMLElement>("[data-heading-number]").forEach((el) => {
      delete el.dataset.headingNumber;
    });
  }
}

function removeNumber(block: HTMLElement): void {
  removeHeadingNumbersFromElement(block);
}

/**
 * Strips any orphaned `.editor-heading-number` spans inside non-heading blocks
 * (for example after native merges or pastes).
 */
export function cleanupOrphanedNumberSpans(container: HTMLElement): void {
  container
    .querySelectorAll<HTMLElement>(`.${NUMBER_CLASS}`)
    .forEach((span) => {
      const parentBlock = span.parentElement;
      if (
        !parentBlock ||
        !isHeadingBlock(parentBlock) ||
        parentBlock.getAttribute("data-heading-numbering") === "none" ||
        span !== parentBlock.firstElementChild
      ) {
        span.remove();
      }
    });
}

/**
 * Creates the numbering element.
 */
function createNumberElement(
  number: string
): HTMLSpanElement {
  const span = document.createElement("span");

  span.className = NUMBER_CLASS;

  span.setAttribute(
    "contenteditable",
    "false"
  );

  span.dataset.generated = "true";

  span.textContent = `${number} `;

  return span;
}

/**
 * Returns the DOM boundary immediately after any leading generated number span in `block`.
 */
export function getHeadingEditableStartPoint(
  block: HTMLElement
): { node: Node; offset: number } {
  let childIndex = 0;
  while (
    childIndex < block.childNodes.length &&
    isHeadingNumberNode(block.childNodes[childIndex])
  ) {
    childIndex++;
  }

  const nextNode = block.childNodes[childIndex];
  if (nextNode && nextNode.nodeType === Node.TEXT_NODE) {
    return { node: nextNode, offset: 0 };
  }
  return { node: block, offset: childIndex };
}

/**
 * Builds a Range spanning the full editable content of `block` (excluding generated numbering).
 */
export function getHeadingContentRange(block: HTMLElement): Range {
  const range = document.createRange();
  const start = getHeadingEditableStartPoint(block);
  range.setStart(start.node, start.offset);
  range.setEnd(block, block.childNodes.length);
  return range;
}

/**
 * Places a collapsed caret immediately inside the editable portion of `block`.
 */
export function placeCaretInHeading(
  block: HTMLElement,
  at: "start" | "end" = "start"
): void {
  const sel = window.getSelection();
  if (!sel) return;

  const range = document.createRange();
  if (at === "start") {
    const start = getHeadingEditableStartPoint(block);
    range.setStart(start.node, start.offset);
    range.collapse(true);
  } else {
    const last = findLastEditableTextNode(block);
    if (last) {
      range.setStart(last, last.data.length);
      range.collapse(true);
    } else {
      const start = getHeadingEditableStartPoint(block);
      range.setStart(start.node, start.offset);
      range.collapse(true);
    }
  }

  sel.removeAllRanges();
  sel.addRange(range);
}

function findFirstEditableTextNode(root: Node): Text | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!isHeadingNumberNode(node)) {
      return node as Text;
    }
  }
  return null;
}

function findLastEditableTextNode(root: Node): Text | null {
  let last: Text | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!isHeadingNumberNode(node)) {
      last = node as Text;
    }
  }
  return last;
}

/**
 * Ensures the browser caret / selection is not trapped inside a `contenteditable="false"`
 * numbering span inside `block`.
 */
function ensureSelectionAfterNumberSpan(
  block: HTMLElement,
  numberSpan: HTMLElement
): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  const range = sel.getRangeAt(0);
  if (!block.contains(range.startContainer)) return;

  const isBeforeOrInsideSpan =
    numberSpan.contains(range.startContainer) ||
    (range.startContainer === block && range.startOffset === 0) ||
    range.comparePoint(numberSpan, numberSpan.childNodes.length) > 0;

  if (!isBeforeOrInsideSpan) return;

  try {
    const firstText = findFirstEditableTextNode(block);
    const updated = range.cloneRange();
    if (firstText) {
      updated.setStart(firstText, 0);
    } else {
      updated.setStartAfter(numberSpan);
    }
    if (range.collapsed) {
      updated.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(updated);
  } catch {
    // ignore invalid selection adjustment
  }
}

/**
 * Renumbers all Heading 1-9 blocks across document.
 */
export function updateHeadingNumbers(
  editor?: HTMLElement | null
): void {
  injectHeadingNumberingStyles();

  const root =
    editor?.closest<HTMLElement>("main, body") ||
    document.querySelector<HTMLElement>("main") ||
    editor ||
    (typeof document !== "undefined" ? document.body : null);

  if (!root) return;

  if (editor) {
    cleanupOrphanedNumberSpans(editor);
  }

  const counters: number[] = Array(9).fill(0);
  const blocks = getEditorBlocks(root);

  blocks.forEach((block) => {
    const styleName =
      block.dataset.styleName ||
      block.dataset.style ||
      block.tagName;

    const level = getHeadingLevel(styleName);

    if (!level || block.getAttribute("data-heading-numbering") === "none") {
      removeNumber(block);
      delete block.dataset.headingPending;
      return;
    }

    const editableText = getBlockText(block).trim();
    const isPendingEmpty = block.hasAttribute("data-heading-pending");

    if (editableText.length > 0 && isPendingEmpty) {
      delete block.dataset.headingPending;
    }

    // Never leave an orphaned number inside an empty heading block that was emptied
    if (editableText.length === 0 && !isPendingEmpty) {
      removeNumber(block);
      return;
    }

    counters[level - 1]++;

    /*
     * Reset all deeper levels.
     */
    for (let index = level; index < 9; index++) {
      counters[index] = 0;
    }

    /*
     * Build:
     * H1 -> 1
     * H2 -> 1.1
     * H3 -> 1.1.1
     */
    const number = counters
      .slice(0, level)
      .join(".");
    const expectedText = `${number} `;

    const existingSpans = Array.from(
      block.querySelectorAll<HTMLElement>(`.${NUMBER_CLASS}`)
    );

    if (
      existingSpans.length === 1 &&
      existingSpans[0] === block.firstElementChild &&
      existingSpans[0].previousSibling === null
    ) {
      if (existingSpans[0].textContent !== expectedText) {
        existingSpans[0].textContent = expectedText;
      }
      return;
    }

    removeNumber(block);

    const numberElement = createNumberElement(number);

    /*
     * Put the number at the beginning of the existing block.
     */
    block.insertBefore(
      numberElement,
      block.firstChild
    );

    ensureSelectionAfterNumberSpan(block, numberElement);
  });
}

/**
 * Apply the style marker to a block.
 */
export function setHeadingStyleMarker(
  block: HTMLElement,
  styleName: string
): void {
  block.dataset.styleName = styleName;
  block.dataset.style = styleName;

  const level = getHeadingLevel(styleName);

  if (level === null) {
    delete block.dataset.headingPending;
    removeNumber(block);
  }
}

/**
 * Remove heading numbering and heading metadata from a block.
 */
export function clearHeadingNumbering(
  block: HTMLElement
): void {
  removeNumber(block);

  delete block.dataset.styleName;
  delete block.dataset.style;
  delete block.dataset.headingNumber;
  delete block.dataset.headingPending;
  delete block.dataset.headingLevel;
}

/**
 * Converts a heading block into a plain `<p>` element, stripping numbering and heading metadata.
 */
export function convertHeadingBlockToParagraph(
  block: HTMLElement,
  options: { empty?: boolean; preserveAlignment?: boolean } = {}
): HTMLElement {
  const { empty = false, preserveAlignment = true } = options;

  clearHeadingNumbering(block);

  const p = document.createElement("p");
  if (preserveAlignment && block.style.textAlign) {
    p.style.textAlign = block.style.textAlign;
  }

  if (empty) {
    p.innerHTML = "<br>";
  } else {
    while (block.firstChild) {
      const child = block.firstChild;
      if (isHeadingNumberNode(child)) {
        block.removeChild(child);
      } else {
        p.appendChild(child);
      }
    }
    const remainingText = (p.textContent || "").replace(/\u200B/g, "").trim();
    const hasMedia = Boolean(p.querySelector("img, figure, table, svg, br"));
    if (!remainingText && !hasMedia) {
      p.innerHTML = "<br>";
    }
  }

  const parent = block.parentElement;
  if (block.tagName === "LI" && parent && (parent.tagName === "OL" || parent.tagName === "UL")) {
    const parentListParent = parent.parentElement;
    if (parentListParent) {
      // Lift out of list cleanly so we never leave <p> inside <ol>/<ul> or an empty list
      const nextLi = block.nextElementSibling;
      if (!block.previousElementSibling && !nextLi) {
        parentListParent.replaceChild(p, parent);
      } else if (!block.previousElementSibling) {
        parentListParent.insertBefore(p, parent);
        block.remove();
      } else if (!nextLi) {
        parentListParent.insertBefore(p, parent.nextSibling);
        block.remove();
      } else {
        const trailingList = document.createElement(parent.tagName.toLowerCase());
        let cursor: ChildNode | null = nextLi;
        while (cursor) {
          const next: ChildNode | null = cursor.nextSibling;
          trailingList.appendChild(cursor);
          cursor = next;
        }
        block.remove();
        parentListParent.insertBefore(p, parent.nextSibling);
        parentListParent.insertBefore(trailingList, p.nextSibling);
      }
      return p;
    }
  }

  if (block.parentNode) {
    block.parentNode.replaceChild(p, block);
  }
  return p;
}

/**
 * Checks whether a selection `range` covers the complete editable content of `block`.
 */
export function isCompleteHeadingSelected(
  block: HTMLElement,
  range: Range
): boolean {
  if (!range.intersectsNode(block)) return false;

  const fullText = getBlockText(block).trim();
  if (fullText.length === 0) {
    return true;
  }

  const contentRange = getHeadingContentRange(block);

  // Build clipped intersection range within `block`'s editable portion
  const clipped = document.createRange();
  try {
    if (range.compareBoundaryPoints(Range.START_TO_START, contentRange) <= 0) {
      clipped.setStart(contentRange.startContainer, contentRange.startOffset);
    } else {
      clipped.setStart(range.startContainer, range.startOffset);
    }

    if (range.compareBoundaryPoints(Range.END_TO_END, contentRange) >= 0) {
      clipped.setEnd(contentRange.endContainer, contentRange.endOffset);
    } else {
      clipped.setEnd(range.endContainer, range.endOffset);
    }
  } catch {
    return false;
  }

  const startsAtOrBeforeEditableStart =
    range.compareBoundaryPoints(Range.START_TO_START, contentRange) <= 0 ||
    isPointAtEditableStartOfHeading(block, range.startContainer, range.startOffset);

  const endsAtOrAfterEditableEnd =
    range.compareBoundaryPoints(Range.END_TO_END, contentRange) >= 0 ||
    isPointAtEditableEndOfHeading(block, range.endContainer, range.endOffset);

  if (startsAtOrBeforeEditableStart && endsAtOrAfterEditableEnd) {
    return true;
  }

  const selectedEditableText = clipped
    .toString()
    .replace(/\u200B/g, "")
    .trim();

  return (
    selectedEditableText.length > 0 &&
    selectedEditableText === fullText &&
    startsAtOrBeforeEditableStart &&
    endsAtOrAfterEditableEnd
  );
}

function getEditableTextBeforePoint(
  block: HTMLElement,
  targetNode: Node,
  targetOffset: number
): string {
  const preRange = document.createRange();
  const start = getHeadingEditableStartPoint(block);
  try {
    preRange.setStart(start.node, start.offset);
    preRange.setEnd(targetNode, targetOffset);
  } catch {
    return "";
  }
  const frag = preRange.cloneContents();
  frag.querySelectorAll?.(`.${NUMBER_CLASS}, [data-generated="true"]`).forEach((el) => el.remove());
  return (frag.textContent || "").replace(/\u200B/g, "");
}

function getEditableTextAfterPoint(
  block: HTMLElement,
  targetNode: Node,
  targetOffset: number
): string {
  const postRange = document.createRange();
  try {
    postRange.setStart(targetNode, targetOffset);
    postRange.setEnd(block, block.childNodes.length);
  } catch {
    return "";
  }
  const frag = postRange.cloneContents();
  frag.querySelectorAll?.(`.${NUMBER_CLASS}, [data-generated="true"]`).forEach((el) => el.remove());
  if (frag.querySelector?.("img, figure, table, svg")) {
    return "__MEDIA__";
  }
  return (frag.textContent || "").replace(/\u200B/g, "");
}

function isPointAtEditableStartOfHeading(
  block: HTMLElement,
  node: Node,
  offset: number
): boolean {
  if (!block.contains(node)) return false;
  if (isHeadingNumberNode(node)) return true;
  return getEditableTextBeforePoint(block, node, offset).length === 0;
}

function isPointAtEditableEndOfHeading(
  block: HTMLElement,
  node: Node,
  offset: number
): boolean {
  if (!block.contains(node)) return false;
  return getEditableTextAfterPoint(block, node, offset).length === 0;
}

function didSelectionTouchBlockBoundary(block: HTMLElement, range: Range): boolean {
  if (!block.contains(range.startContainer) || !block.contains(range.endContainer)) {
    return true;
  }
  if (
    range.startContainer === block &&
    range.startOffset === 0 &&
    range.endContainer === block &&
    range.endOffset === block.childNodes.length
  ) {
    return true;
  }
  return false;
}

function removeListItemAndEmptyParentList(li: HTMLElement, container: HTMLElement): HTMLElement | null {
  const list = li.parentElement;
  const siblingBlock =
    (li.previousElementSibling as HTMLElement | null) ||
    (li.nextElementSibling as HTMLElement | null);
  li.remove();

  if (list && (list.tagName === "OL" || list.tagName === "UL") && list.querySelectorAll(":scope > li").length === 0) {
    const fallbackTarget =
      (list.previousElementSibling as HTMLElement | null) ||
      (list.nextElementSibling as HTMLElement | null);
    list.remove();
    if (container.children.length === 0) {
      const emptyP = document.createElement("p");
      emptyP.innerHTML = "<br>";
      container.appendChild(emptyP);
      return emptyP;
    }
    return fallbackTarget;
  }
  return siblingBlock;
}

function removeHeadingBlockCompletely(
  block: HTMLElement,
  container: HTMLElement,
  preferNextFocus: boolean
): void {
  const parentLi = block.closest("li");
  if (parentLi && container.contains(parentLi)) {
    const isWholeLiHeading =
      parentLi === block ||
      parentLi.textContent?.replace(/\u200B/g, "").trim() === block.textContent?.replace(/\u200B/g, "").trim();

    if (isWholeLiHeading) {
      const target = removeListItemAndEmptyParentList(parentLi, container);
      if (target) {
        placeCaretAtElement(target, "start");
      }
      return;
    }
  }

  const prev = block.previousElementSibling as HTMLElement | null;
  const next = block.nextElementSibling as HTMLElement | null;
  block.remove();

  if (container.children.length === 0) {
    const p = document.createElement("p");
    p.innerHTML = "<br>";
    container.appendChild(p);
    placeCaretAtElement(p, "start");
    return;
  }

  const focusTarget = preferNextFocus ? (next || prev) : (prev || next);
  if (focusTarget) {
    placeCaretAtElement(focusTarget, preferNextFocus && next ? "start" : "end");
  }
}

function placeCaretAtElement(el: HTMLElement, at: "start" | "end"): void {
  if (isHeadingBlock(el)) {
    placeCaretInHeading(el, at);
    return;
  }

  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();

  if (at === "start") {
    const first = findFirstEditableTextNode(el);
    if (first) {
      range.setStart(first, 0);
    } else {
      range.setStart(el, 0);
    }
  } else {
    const last = findLastEditableTextNode(el);
    if (last) {
      range.setStart(last, last.data.length);
    } else {
      range.setStart(el, el.childNodes.length);
    }
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function findDirectBlocks(container: HTMLElement): HTMLElement[] {
  const blocks = Array.from(
    container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)
  ).filter((el) => {
    if (el === container || el.hasAttribute("data-editor-page")) return false;
    if (el.closest('[data-editor-ui="true"]')) return false;
    if (el.tagName === "DIV" && el.querySelector("h1,h2,h3,h4,h5,h6,p,li,blockquote")) {
      return false;
    }
    return true;
  });
  return blocks;
}

/**
 * Handles Backspace and Delete inside or spanning Heading 1-9 blocks so that
 * numbering and heading text act as a single logical unit.
 * Returns `true` if the key event was handled and default behavior was prevented.
 */
export function handleHeadingKeyboardDeletion(
  e: KeyboardEvent | React.KeyboardEvent,
  container: HTMLElement
): boolean {
  if (e.key !== "Backspace" && e.key !== "Delete") return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;

  const range = sel.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return false;
  }

  // ------------------------------------------------------------------
  // CASE 1: Non-collapsed selection
  // ------------------------------------------------------------------
  if (!range.collapsed) {
    const headingBlocks = findDirectBlocks(container).filter(
      (b) => isHeadingBlock(b) && range.intersectsNode(b)
    );

    if (headingBlocks.length === 0) {
      return false;
    }

    // Single heading block intersected
    if (headingBlocks.length === 1) {
      const heading = headingBlocks[0];
      const touchesOutside =
        !heading.contains(range.startContainer) || !heading.contains(range.endContainer);

      if (!touchesOutside) {
        if (!isCompleteHeadingSelected(heading, range)) {
          // Partial text selected (e.g. "uit" in "1 Fruits"): clamp out of number span and let native delete run
          if (isHeadingNumberNode(range.startContainer)) {
            const start = getHeadingEditableStartPoint(heading);
            range.setStart(start.node, start.offset);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          return false;
        }

        // Complete single heading selected -> delete text + numbering + heading style
        e.preventDefault();
        const touchedOuter = didSelectionTouchBlockBoundary(heading, range);
        if (touchedOuter && container.children.length > 1) {
          removeHeadingBlockCompletely(heading, container, e.key === "Delete");
        } else {
          const emptyP = convertHeadingBlockToParagraph(heading, {
            empty: true,
            preserveAlignment: false,
          });
          placeCaretAtElement(emptyP, "start");
        }
        updateHeadingNumbers(container);
        return true;
      }
    }

    // Multi-block selection intersecting one or more headings
    e.preventDefault();
    const startBlock =
      findClosestHeadingBlock(range.startContainer, container) ||
      ((range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement)?.closest<HTMLElement>(BLOCK_SELECTOR) ?? null);
    const endBlock =
      findClosestHeadingBlock(range.endContainer, container) ||
      ((range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement)?.closest<HTMLElement>(BLOCK_SELECTOR) ?? null);

    const startHeadingFull =
      startBlock && isHeadingBlock(startBlock) && isCompleteHeadingSelected(startBlock, range);
    const endHeadingFull =
      endBlock && isHeadingBlock(endBlock) && isCompleteHeadingSelected(endBlock, range);

    // Clamp range start out of generated numbering span so partial start headings preserve their span cleanly
    if (startBlock && isHeadingBlock(startBlock) && !startHeadingFull && isHeadingNumberNode(range.startContainer)) {
      const startPt = getHeadingEditableStartPoint(startBlock);
      range.setStart(startPt.node, startPt.offset);
    }

    // Remove intermediate or fully-selected heading blocks cleanly
    const toRemove = headingBlocks.filter((hb) => {
      if (hb === startBlock && !startHeadingFull) return false;
      if (hb === endBlock && !endHeadingFull) return false;
      return isCompleteHeadingSelected(hb, range);
    });

    range.deleteContents();

    toRemove.forEach((hb) => {
      if (hb.isConnected) {
        const parentLi = hb.closest("li");
        if (parentLi && container.contains(parentLi) && parentLi === hb) {
          removeListItemAndEmptyParentList(parentLi, container);
        } else {
          hb.remove();
        }
      }
    });

    // If start and end blocks remain partially merged or detached, merge trailing surviving text cleanly
    if (
      startBlock &&
      startBlock.isConnected &&
      endBlock &&
      endBlock.isConnected &&
      startBlock !== endBlock &&
      !startHeadingFull &&
      !endHeadingFull
    ) {
      removeHeadingNumbersFromElement(endBlock);
      const mergePoint = findLastEditableTextNode(startBlock);
      const mergeOffset = mergePoint ? mergePoint.data.length : startBlock.childNodes.length;
      while (endBlock.firstChild) {
        startBlock.appendChild(endBlock.firstChild);
      }
      endBlock.remove();
      const caretRange = document.createRange();
      if (mergePoint) {
        caretRange.setStart(mergePoint, mergeOffset);
      } else {
        caretRange.setStart(startBlock, mergeOffset);
      }
      caretRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caretRange);
    }

    // Clean up any heading that ended up empty after deletion
    if (startBlock && startBlock.isConnected && isHeadingBlock(startBlock)) {
      if (getBlockText(startBlock).trim().length === 0) {
        if (container.children.length > 1 && startHeadingFull) {
          removeHeadingBlockCompletely(startBlock, container, e.key === "Delete");
        } else {
          const emptyP = convertHeadingBlockToParagraph(startBlock, {
            empty: true,
            preserveAlignment: false,
          });
          placeCaretAtElement(emptyP, "start");
        }
      }
    }

    if (endBlock && endBlock.isConnected && isHeadingBlock(endBlock)) {
      if (getBlockText(endBlock).trim().length === 0) {
        const emptyP = convertHeadingBlockToParagraph(endBlock, {
          empty: true,
          preserveAlignment: false,
        });
        placeCaretAtElement(emptyP, "start");
      }
    }

    if (container.children.length === 0) {
      const p = document.createElement("p");
      p.innerHTML = "<br>";
      container.appendChild(p);
      placeCaretAtElement(p, "start");
    }

    cleanupOrphanedNumberSpans(container);
    updateHeadingNumbers(container);
    return true;
  }

  // ------------------------------------------------------------------
  // CASE 2: Collapsed caret inside a Heading 1-9 block
  // ------------------------------------------------------------------
  const heading = findClosestHeadingBlock(range.startContainer, container);
  if (!heading) {
    // Also guard Delete at end of a normal block immediately preceding a numbered heading
    if (e.key === "Delete") {
      const currentBlock = (
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement
      )?.closest<HTMLElement>(BLOCK_SELECTOR);

      if (
        currentBlock &&
        container.contains(currentBlock) &&
        currentBlock.nextElementSibling &&
        isHeadingBlock(currentBlock.nextElementSibling) &&
        isPointAtEditableEndOfHeading(currentBlock, range.startContainer, range.startOffset)
      ) {
        e.preventDefault();
        const nextHeading = currentBlock.nextElementSibling as HTMLElement;
        removeHeadingNumbersFromElement(nextHeading);
        const joinText = findLastEditableTextNode(currentBlock);
        const joinOffset = joinText ? joinText.data.length : currentBlock.childNodes.length;
        // Clear trailing <br> in empty current block before merging
        if (
          currentBlock.childNodes.length === 1 &&
          currentBlock.firstChild instanceof HTMLBRElement
        ) {
          currentBlock.innerHTML = "";
        }
        while (nextHeading.firstChild) {
          currentBlock.appendChild(nextHeading.firstChild);
        }
        nextHeading.remove();
        if (currentBlock.childNodes.length === 0) {
          currentBlock.innerHTML = "<br>";
        }
        const caret = document.createRange();
        if (joinText && joinText.isConnected) {
          caret.setStart(joinText, joinOffset);
        } else {
          caret.setStart(currentBlock, 0);
        }
        caret.collapse(true);
        sel.removeAllRanges();
        sel.addRange(caret);
        updateHeadingNumbers(container);
        return true;
      }
    }
    return false;
  }

  const editableText = getBlockText(heading).trim();

  // 2A. Empty numbered heading -> clear numbering & turn into plain <p><br></p>
  if (editableText.length === 0) {
    e.preventDefault();
    const emptyP = convertHeadingBlockToParagraph(heading, {
      empty: true,
      preserveAlignment: false,
    });
    placeCaretAtElement(emptyP, "start");
    updateHeadingNumbers(container);
    return true;
  }

  const atStart = isPointAtEditableStartOfHeading(
    heading,
    range.startContainer,
    range.startOffset
  );
  const atEnd = isPointAtEditableEndOfHeading(
    heading,
    range.startContainer,
    range.startOffset
  );

  // 2B. Backspace at the very start of heading text (e.g. `1 |Fruits`):
  // Convert heading back to normal paragraph keeping text intact and renumbering subsequent headings.
  if (e.key === "Backspace" && atStart) {
    e.preventDefault();
    const p = convertHeadingBlockToParagraph(heading, {
      empty: false,
      preserveAlignment: true,
    });
    placeCaretAtElement(p, "start");
    updateHeadingNumbers(container);
    return true;
  }

  // 2C. Deleting the very last remaining character of the heading (`1 F|` + Backspace or `1 |F` + Delete):
  // Clean up both character and heading numbering so no orphaned number stays behind.
  const willEmptySingleChar =
    editableText.length === 1 &&
    ((e.key === "Backspace" && atEnd && !atStart) ||
      (e.key === "Delete" && atStart && !atEnd));

  if (willEmptySingleChar) {
    e.preventDefault();
    const emptyP = convertHeadingBlockToParagraph(heading, {
      empty: true,
      preserveAlignment: false,
    });
    placeCaretAtElement(emptyP, "start");
    updateHeadingNumbers(container);
    return true;
  }

  // 2D. Delete at the very end of heading text (`1 Fruits|`):
  // Merge the next sibling block cleanly without pulling in its generated number span.
  if (e.key === "Delete" && atEnd) {
    const nextEl = heading.nextElementSibling as HTMLElement | null;
    if (nextEl && container.contains(nextEl)) {
      e.preventDefault();
      if (isHeadingBlock(nextEl)) {
        removeHeadingNumbersFromElement(nextEl);
      }
      const joinText = findLastEditableTextNode(heading);
      const joinOffset = joinText ? joinText.data.length : heading.childNodes.length;
      const nextText = (nextEl.textContent || "").replace(/\u200B/g, "").trim();
      const nextHasMedia = Boolean(nextEl.querySelector("img, figure, table, svg"));
      if (nextText.length > 0 || nextHasMedia) {
        while (nextEl.firstChild) {
          if (nextEl.firstChild instanceof HTMLBRElement && !nextEl.firstChild.nextSibling) {
            nextEl.removeChild(nextEl.firstChild);
          } else {
            heading.appendChild(nextEl.firstChild);
          }
        }
      }
      nextEl.remove();

      const caret = document.createRange();
      if (joinText && joinText.isConnected) {
        caret.setStart(joinText, joinOffset);
      } else {
        placeCaretInHeading(heading, "end");
        updateHeadingNumbers(container);
        return true;
      }
      caret.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caret);
      updateHeadingNumbers(container);
      return true;
    }
  }

  return false;
}

/**
 * Cleans up any heading block that became empty due to a native deletion/cut
 * (e.g. Ctrl+Backspace, Ctrl+Delete, Ctrl+X) so no orphaned heading or number remains.
 */
export function cleanupEmptyDeletedHeadingAfterInput(
  e: Event,
  container: HTMLElement
): void {
  const inputEvent = e as InputEvent;
  const inputType = inputEvent?.inputType || "";
  if (!inputType.startsWith("delete")) return;

  const sel = window.getSelection();
  const anchorNode = sel?.anchorNode || null;
  const activeBlock = findClosestHeadingBlock(anchorNode, container);

  const blocks = findDirectBlocks(container).filter((b) => isHeadingBlock(b));
  blocks.forEach((b) => {
    if (getBlockText(b).trim().length === 0) {
      const wasActive = b === activeBlock;
      const p = convertHeadingBlockToParagraph(b, {
        empty: true,
        preserveAlignment: false,
      });
      if (wasActive) {
        placeCaretAtElement(p, "start");
      }
    }
  });
}

/**
 * Handles plain `Enter` at the end of a styled heading (especially Heading 7-9
 * which use `<p data-style="Heading 7..9">`) so Chrome does not clone heading
 * numbering metadata onto the newly created blank line below.
 */
export function handleHeadingEnterCleanup(
  heading: HTMLElement | null,
  container: HTMLElement
): void {
  if (!heading || !container.isConnected) return;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  const anchorNode = sel.anchorNode;
  const newBlock = (
    anchorNode?.nodeType === Node.ELEMENT_NODE
      ? (anchorNode as HTMLElement)
      : anchorNode?.parentElement
  )?.closest<HTMLElement>(BLOCK_SELECTOR);

  if (
    newBlock &&
    newBlock !== heading &&
    container.contains(newBlock) &&
    isHeadingBlock(newBlock) &&
    getBlockText(newBlock).trim().length === 0
  ) {
    const emptyP = convertHeadingBlockToParagraph(newBlock, {
      empty: true,
      preserveAlignment: false,
    });
    placeCaretAtElement(emptyP, "start");
  }

  updateHeadingNumbers(container);
}

/**
 * CSS used by the generated heading number.
 */
export const HEADING_NUMBERING_CSS = `
.editor-heading-number {
  display: inline-block;
  margin-right: 0.5em;
  font-weight: 700;
  color: #0f172a;
  text-decoration: none !important;
  user-select: none;
  pointer-events: none;
}

.editor-heading-number[data-generated="true"] {
  user-select: none;
}
`;
