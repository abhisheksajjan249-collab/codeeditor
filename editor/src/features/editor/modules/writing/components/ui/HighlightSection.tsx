import { HIGHLIGHT_COLORS } from "../../constants/writing.constants";

interface HighlightSectionProps {
  onApply: (color: string) => void;
  onClear: () => void;
}

export default function HighlightSection({
  onApply,
  onClear,
}: HighlightSectionProps) {
  return (
    <section className="mb-6">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Text Highlight
      </h3>

      <div className="grid grid-cols-5 gap-2">
        {HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color.name}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onApply(color.value)}
            title={color.name}
            aria-label={`Apply ${color.name} highlight`}
            className="h-7 w-7 rounded border border-secondary transition hover:scale-105 hover:border-muted-foreground cursor-pointer"
            style={{
              backgroundColor: color.value,
            }}
          />
        ))}
      </div>

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClear}
        title="Remove Highlight"
        aria-label="Remove Highlight"
        className="mt-2.5 w-full rounded-md border border-secondary px-2.5 py-1.5 text-xs font-medium text-secondary-foreground transition hover:bg-muted cursor-pointer"
      >
        Remove Highlight
      </button>
    </section>
  );
}
