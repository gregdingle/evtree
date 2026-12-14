/**
 * The size of the text on the canvas, see the Label Size setting in
 * TreeProperties.tsx and how it is applied in TreeCanvas.tsx
 */
export type LabelSize = "small" | "large";

export const DEFAULT_LABEL_SIZE: LabelSize = "large";

/** The size of the text of a label, in pixels, see TreeCanvas.tsx */
export const LABEL_FONT_PX: Record<LabelSize, number> = {
  small: 16,
  large: 20,
};

/**
 * The widest a label of an edge is, in em, so that a long label wraps, even
 * on a long edge, see EdgeTypes.tsx, and so that a column is not made wider
 * than this for it when arranging, see widenColumnsForLabels in layout.ts.
 * Past 3 lines at this width, a label is cut off, see isClamped in
 * InlineEdit.tsx.
 */
const MAX_LABEL_EM = 16;

export function getMaxLabelPx(labelSize: LabelSize): number {
  return MAX_LABEL_EM * LABEL_FONT_PX[labelSize];
}
