import { DEFAULT_STYLES } from "../constants/styles.constants";
import type { StyleToken } from "../types/styles.types";

export interface DocxStyleDescriptor {
  id: string;
  name?: string;
}

export interface DocxResolvedStyleIdentity {
  /** Canonical editor style name (matches `StyleToken.name` when mapped). */
  editorStyleName: string;
  /** Original DOCX `w:styleId`, if any. */
  docxStyleId?: string;
  /** Original DOCX `<w:name w:val="..."/>`, if any. */
  docxStyleName?: string;
  /** Heading level 1-9 when the style represents a heading. */
  headingLevel: number | null;
  /** True when the DOCX style did not match a built-in editor token and retains custom identity. */
  isCustomStyle?: boolean;
}

const CANONICAL_TOKENS_BY_LOWER = new Map<string, StyleToken>(
  DEFAULT_STYLES.map((token) => [token.name.toLowerCase(), token])
);

const EXACT_ALIAS_TO_EDITOR_STYLE: Record<string, string> = {
  // Headings 1-9
  heading1: "Heading 1",
  "heading 1": "Heading 1",
  h1: "Heading 1",
  heading2: "Heading 2",
  "heading 2": "Heading 2",
  h2: "Heading 2",
  heading3: "Heading 3",
  "heading 3": "Heading 3",
  h3: "Heading 3",
  heading4: "Heading 4",
  "heading 4": "Heading 4",
  h4: "Heading 4",
  heading5: "Heading 5",
  "heading 5": "Heading 5",
  h5: "Heading 5",
  heading6: "Heading 6",
  "heading 6": "Heading 6",
  h6: "Heading 6",
  heading7: "Heading 7",
  "heading 7": "Heading 7",
  h7: "Heading 7",
  heading8: "Heading 8",
  "heading 8": "Heading 8",
  h8: "Heading 8",
  heading9: "Heading 9",
  "heading 9": "Heading 9",
  h9: "Heading 9",

  // Figure Caption (must precede generic Caption checks)
  figurecaption: "Figure Caption",
  "figure caption": "Figure Caption",
  "figure_caption": "Figure Caption",
  "figure-caption": "Figure Caption",
  figcaption: "Figure Caption",
  illustrationcaption: "Figure Caption",
  "illustration caption": "Figure Caption",

  // Caption
  caption: "Caption",
  tablecaption: "Caption",
  "table caption": "Caption",

  // Footnote
  footnotetext: "Footnote",
  "footnote text": "Footnote",
  footnote: "Footnote",
  endnotetext: "Footnote",
  "endnote text": "Footnote",
  endnote: "Footnote",

  // Document Text / Body Text / Normal
  normal: "Document Text",
  normalweb: "Document Text",
  documenttext: "Document Text",
  "document text": "Document Text",
  bodytext: "Document Text",
  "body text": "Document Text",
  bodytext2: "Document Text",
  bodytext3: "Document Text",
  nospacing: "Document Text",
  "no spacing": "Document Text",
  plain: "Document Text",
  plaintext: "Document Text",

  // Other built-in editor tokens
  document: "Document",
  title: "Title",
  heading: "Heading",
  tabletitle: "Table Title",
  "table title": "Table Title",
  listparagraph: "List Paragraph",
  "list paragraph": "List Paragraph",
};

function normalizeKey(value: string | undefined | null): string {
  return (value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function matchSingleIdentifier(
  raw: string | undefined | null,
  styleType?: "paragraph" | "character" | "table" | "numbering"
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lower = normalizeKey(trimmed);
  const compact = lower.replace(/\s+/g, "");

  if (styleType === "paragraph" && /\bchar$/i.test(lower)) {
    return null;
  }

  if (EXACT_ALIAS_TO_EDITOR_STYLE[lower]) {
    return EXACT_ALIAS_TO_EDITOR_STYLE[lower];
  }
  if (EXACT_ALIAS_TO_EDITOR_STYLE[compact]) {
    return EXACT_ALIAS_TO_EDITOR_STYLE[compact];
  }

  // Heading N patterns like "Heading 1", "heading1" (avoid promoting character styles when paragraph)
  const hMatch =
    styleType === "paragraph"
      ? /^(?:heading|h)\s*([1-9])$/i.exec(lower)
      : /^(?:heading|h)\s*([1-9])(?:\s*char)?$/i.exec(lower);
  if (hMatch) {
    return `Heading ${hMatch[1]}`;
  }

  if (/^fig(?:ure)?\s*caption$/i.test(lower)) {
    return "Figure Caption";
  }

  if (/^footnote(?:\s*text)?$/i.test(lower)) {
    return "Footnote";
  }

  return null;
}

export function getHeadingLevelFromStyleName(styleName: string | null | undefined): number | null {
  if (!styleName) return null;
  const m = /^heading\s*([1-9])$/i.exec(styleName.trim());
  return m ? Number(m[1]) : null;
}

export function getDefaultStyleTokenByName(name: string | null | undefined): StyleToken | undefined {
  if (!name) return undefined;
  return CANONICAL_TOKENS_BY_LOWER.get(name.trim().toLowerCase());
}

/**
 * Resolves a DOCX paragraph style chain (`[directStyle, ...basedOnChain]`)
 * and optional `<w:outlineLvl>` into the editor's canonical style identity.
 * Inspects style IDs first, then `<w:name>`, walking `basedOn` from child to root.
 */
export function resolveCanonicalStyleFromDocx(options: {
  styleId?: string;
  chain: DocxStyleDescriptor[];
  outlineLevel?: number | null;
  isFootnoteContext?: boolean;
  styleType?: "paragraph" | "character" | "table" | "numbering";
}): DocxResolvedStyleIdentity {
  const { styleId, chain, outlineLevel, isFootnoteContext, styleType } = options;
  const direct = chain[0];
  const docxStyleId = direct?.id || (styleId ? styleId : undefined);
  const docxStyleName = direct?.name;

  // 1. Check direct style ID & name first, then walk basedOn inheritance chain.
  // Defer generic "Document Text" (Normal) ancestor matches until outlineLvl is checked
  // so custom heading styles based on Normal with outlineLvl 0-8 still resolve as headings.
  let deferredGenericBase: string | null = null;
  for (const entry of chain) {
    const candidate =
      matchSingleIdentifier(entry.id, styleType) ||
      matchSingleIdentifier(entry.name, styleType);
    if (candidate) {
      if (candidate === "Document Text" && entry !== direct && !isFootnoteContext) {
        if (!deferredGenericBase) deferredGenericBase = candidate;
        continue;
      }
      return {
        editorStyleName: candidate,
        docxStyleId,
        docxStyleName,
        headingLevel: getHeadingLevelFromStyleName(candidate),
      };
    }
  }

  // Fallback check on raw styleId even if missing from styles.xml
  const rawMatch = matchSingleIdentifier(styleId, styleType);
  if (rawMatch) {
    return {
      editorStyleName: rawMatch,
      docxStyleId,
      docxStyleName,
      headingLevel: getHeadingLevelFromStyleName(rawMatch),
    };
  }

  // 2. Respect OOXML outlineLvl (0-8 -> Heading 1-9; 9 = body text)
  if (typeof outlineLevel === "number" && outlineLevel >= 0 && outlineLevel <= 8) {
    const level = outlineLevel + 1;
    return {
      editorStyleName: `Heading ${level}`,
      docxStyleId,
      docxStyleName,
      headingLevel: level,
    };
  }

  // 3. Footnote XML context defaults to Footnote
  if (isFootnoteContext) {
    return {
      editorStyleName: "Footnote",
      docxStyleId,
      docxStyleName,
      headingLevel: null,
    };
  }

  if (deferredGenericBase) {
    return {
      editorStyleName: deferredGenericBase,
      docxStyleId,
      docxStyleName,
      headingLevel: null,
      isCustomStyle: Boolean(docxStyleId),
    };
  }

  // 4. Custom named style or unstyled paragraph defaults to Document Text while preserving custom identity
  const customOrDefault = "Document Text";
  return {
    editorStyleName: customOrDefault,
    docxStyleId,
    docxStyleName,
    headingLevel: null,
    isCustomStyle: Boolean(docxStyleId || docxStyleName),
  };
}

/**
 * Maps an editor style name to a standard OOXML `w:styleId` for DOCX export.
 */
export function mapEditorStyleToDocxStyleId(styleName: string | null | undefined): string | null {
  if (!styleName) return null;
  const lower = normalizeKey(styleName);
  const hMatch = /^heading\s*([1-9])$/i.exec(lower);
  if (hMatch) return `Heading${hMatch[1]}`;
  if (lower === "document text" || lower === "document" || lower === "normal") return "Normal";
  if (lower === "no spacing" || lower === "nospacing") return "NoSpacing";
  if (lower === "caption") return "Caption";
  if (lower === "figure caption") return "FigureCaption";
  if (lower === "footnote") return "FootnoteText";
  if (lower === "title") return "Title";
  if (lower === "heading") return "Heading";
  if (lower === "table title") return "TableTitle";
  if (lower === "list paragraph") return "ListParagraph";
  return null;
}

/**
 * Resolves the active editor style name from a DOM node inside an editor page.
 */
export function resolveActiveElementStyleName(
  node: Node | null | undefined,
  pageEl?: HTMLElement | null
): string | null {
  if (!node) return null;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  if (!el) return null;

  const block = el.closest<HTMLElement>(
    "h1, h2, h3, h4, h5, h6, p, blockquote, li"
  );
  if (!block || block.hasAttribute("data-editor-page")) return null;
  if (pageEl && !pageEl.contains(block)) return null;

  const explicit =
    block.getAttribute("data-style-name") ||
    block.getAttribute("data-style");
  if (explicit) {
    const canonical = getDefaultStyleTokenByName(explicit);
    return canonical ? canonical.name : explicit;
  }

  const explicitLevel = block.getAttribute("data-heading-level");
  if (explicitLevel && /^[1-9]$/.test(explicitLevel)) {
    return `Heading ${explicitLevel}`;
  }

  const tag = block.tagName.toLowerCase();
  if (/^h([1-6])$/.test(tag)) {
    return `Heading ${tag.slice(1)}`;
  }

  return "Document Text";
}
