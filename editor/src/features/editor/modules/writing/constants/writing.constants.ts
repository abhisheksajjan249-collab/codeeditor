import type {
  AlignmentTool,
  CaseAction,
  FormattingTool,
  ListTool,
  WritingColor,
} from "../types/writing.types";

/* ============================================================
   CASE TOOLS
============================================================ */

export const CASE_ACTIONS: CaseAction[] = [
  {
    label: "Sentence case",
    tags: ["sentence", "case"],
    transform: (value) =>
      value
        .toLowerCase()
        .replace(
          /(^\s*\w|[.!?]\s+\w)/g,
          (character) => character.toUpperCase()
        ),
  },
  {
    label: "Title Case",
    tags: ["title", "case"],
    transform: (value) =>
      value.replace(
        /\w\S*/g,
        (word) =>
          word[0].toUpperCase() +
          word.slice(1).toLowerCase()
      ),
  },
  {
    label: "UPPER CASE",
    tags: ["upper", "case", "capitalize"],
    transform: (value) => value.toUpperCase(),
  },
  {
    label: "lower case",
    tags: ["lower", "case"],
    transform: (value) => value.toLowerCase(),
  },
  {
    label: "Toggle Case",
    tags: ["toggle", "case", "invert"],
    transform: (value) =>
      value
        .split("")
        .map((character) =>
          character === character.toUpperCase()
            ? character.toLowerCase()
            : character.toUpperCase()
        )
        .join(""),
  },
  {
    label: "Normalize",
    tags: ["normalize", "case", "space", "whitespace", "clean"],
    transform: (value) =>
      value.replace(/\s+/g, " ").trim(),
  },
];

/* ============================================================
   TEXT FORMATTING
============================================================ */

export const FORMATTING_TOOLS: FormattingTool[] = [
  {
    name: "Bold",
    cmd: "bold",
    shortcut: "Ctrl+B",
    tags: ["bold", "emphasis", "formatting", "strong"],
  },
  {
    name: "Italic",
    cmd: "italic",
    shortcut: "Ctrl+I",
    tags: ["italic", "emphasis", "formatting", "slant"],
  },
  {
    name: "Underline",
    cmd: "underline",
    shortcut: "Ctrl+U",
    tags: ["underline", "emphasis", "formatting"],
  },
  {
    name: "Strikethrough",
    cmd: "strikeThrough",
    tags: ["strikethrough", "formatting", "line", "cross"],
  },
  {
    name: "Subscript",
    cmd: "subscript",
    tags: ["subscript", "formatting", "lower", "math"],
  },
  {
    name: "Superscript",
    cmd: "superscript",
    tags: ["superscript", "formatting", "upper", "math", "power"],
  },
];

/* ============================================================
   FONT COLORS
============================================================ */

export const THEME_COLORS: WritingColor[] = [
  {
    name: "Black",
    value: "#000000",
  },
  {
    name: "Dark Gray",
    value: "#4b5563",
  },
  {
    name: "Light Gray",
    value: "#d1d5db",
  },
  {
    name: "Blue",
    value: "#3b82f6",
  },
  {
    name: "Red",
    value: "#ef4444",
  },
  {
    name: "Green",
    value: "#10b981",
  },
  {
    name: "Purple",
    value: "#8b5cf6",
  },
];

/* ============================================================
   HIGHLIGHT COLORS (Microsoft Word Standard Palette)
============================================================ */

export const HIGHLIGHT_COLORS: WritingColor[] = [
  { name: "Yellow", value: "#FFFF00" },
  { name: "Bright Green", value: "#00FF00" },
  { name: "Turquoise", value: "#00FFFF" },
  { name: "Pink", value: "#FF00FF" },
  { name: "Blue", value: "#0000FF" },
  { name: "Red", value: "#FF0000" },
  { name: "Dark Blue", value: "#000080" },
  { name: "Teal", value: "#008080" },
  { name: "Green", value: "#008000" },
  { name: "Violet", value: "#800080" },
  { name: "Dark Red", value: "#800000" },
  { name: "Dark Yellow", value: "#808000" },
  { name: "Gray", value: "#808080" },
  { name: "Light Gray", value: "#C0C0C0" },
  { name: "Black", value: "#000000" },
];

/* ============================================================
   ALIGNMENT
============================================================ */

export const ALIGNMENT_TOOLS: AlignmentTool[] = [
  {
    name: "Align Left",
    cmd: "justifyLeft",
    tags: ["align", "left", "justify"],
  },
  {
    name: "Align Center",
    cmd: "justifyCenter",
    tags: ["align", "center", "middle"],
  },
  {
    name: "Align Right",
    cmd: "justifyRight",
    tags: ["align", "right"],
  },
  {
    name: "Justify",
    cmd: "justifyFull",
    tags: ["align", "justify", "full"],
  },
];

/* ============================================================
   LISTS
============================================================ */

export const LIST_TOOLS: ListTool[] = [
  {
    name: "Bullets",
    cmd: "insertUnorderedList",
    type: "bullets",
    tags: ["bullets", "list", "unordered"],
  },
  {
    name: "Numbering",
    cmd: "insertOrderedList",
    type: "numbering",
    tags: ["numbering", "list", "ordered"],
  },
  {
    name: "Multilevel List",
    type: "multilevel",
    tags: ["multilevel", "list", "headings"],
  },
];

/* ============================================================
   DEFAULT VALUES
============================================================ */

export const DEFAULT_HIGHLIGHT_COLOR = "#FFFF00";

export const NO_HIGHLIGHT_COLOR = "transparent";

export const DEFAULT_BULLET_SYMBOL = "●";

export const DEFAULT_BULLET_STYLE = "disc";

export const DEFAULT_NUMBERING_STYLE = "decimal";
