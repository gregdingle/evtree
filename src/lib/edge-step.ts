import { values } from "es-toolkit/compat";

import { filterTreeEdges } from "./edge";
import { DEFAULT_LABEL_SIZE, LabelSize } from "./label-size";
import { AppNode } from "./node";
import { DecisionTree } from "./tree";

/**
 * Where the vertical segment of an edge is, as the length of the horizontal
 * segment before it, from the source node, in pixels of the canvas.
 *
 * NOTE: short, so that the branches of a node split close to it. Long only
 * where a short one would cross the value of a terminal node, see
 * getLongStepSourceIds.
 *
 * NOTE: the short step does not depend on the size of the text, the long step
 * does, see getStepPx
 */
export const SHORT_STEP_PX = 40;
const LONG_STEP_PX = 76;

/**
 * The space between the label of an edge and the vertical segment, on each
 * side, see EdgeTypes.tsx
 */
export const LABEL_MARGIN_PX = 6;

/**
 * How far right of a terminal node its value and path probability reach, at
 * the small label size, see getLongStepSourceIds: about 12 pixels to the text,
 * then the wider of its two lines. Measured in italic at 16 pixels, the
 * probability "P=12.5%" is 65 to 67 pixels wide, and an amount of 8
 * characters, like "-$12.35M", 70 in Avenir Next and 72 in Nunito Sans, so 84
 * in all. A longer amount reaches further, and could be crossed by an edge.
 *
 * NOTE: a constant, not from the text, because the value shown is computed,
 * and this is used where the computed values are not at hand
 */
const TERMINAL_TEXT_PX = 85;

/**
 * The height of the two lines of text of a terminal node, about its middle, at
 * the small label size
 */
const TERMINAL_TEXT_HALF_HEIGHT_PX = 20;

/**
 * How much bigger the text of a node is than at the small label size, for the
 * long step and the text of a terminal node, see the Label Size setting in
 * TreeCanvas.tsx. Large is text-xl, 20px, from 16px.
 */
const LABEL_SCALE: Record<LabelSize, number> = { small: 1, large: 1.25 };

/** Where the vertical segment of an edge is, see SHORT_STEP_PX */
export function getStepPx(
  isLongStep: boolean,
  labelSize: LabelSize = DEFAULT_LABEL_SIZE,
): number {
  return isLongStep ? LONG_STEP_PX * LABEL_SCALE[labelSize] : SHORT_STEP_PX;
}

function getCenterY(node: AppNode): number {
  return node.position.y + (node.measured?.height ?? 0) / 2;
}

/**
 * Returns the ids of the nodes whose edges need the long step, because the
 * vertical segment of their edges, at the short step, would cross the text of
 * a terminal node, like a node and a terminal node in the same column, with
 * the terminal node between the children of the node.
 *
 * NOTE: the same step for every edge of a node, so that its branches split at
 * one place
 */
export function getLongStepSourceIds(tree: DecisionTree): Set<string> {
  const nodes = values(tree.nodes);
  const terminals = nodes.filter((node) => node.type === "terminal");
  const childIds: Record<string, string[]> = {};
  filterTreeEdges(values(tree.edges)).forEach((edge) => {
    (childIds[edge.source] ??= []).push(edge.target);
  });

  const scale = LABEL_SCALE[tree.labelSize ?? DEFAULT_LABEL_SIZE];
  const textPx = TERMINAL_TEXT_PX * scale;
  const halfHeightPx = TERMINAL_TEXT_HALF_HEIGHT_PX * scale;

  const ids = new Set<string>();
  Object.entries(childIds).forEach(([sourceId, targetIds]) => {
    const source = tree.nodes[sourceId];
    const children = targetIds
      .map((id) => tree.nodes[id])
      .filter((node) => node !== undefined);
    if (!source || children.length === 0) {
      return;
    }
    const stepX =
      source.position.x + (source.measured?.width ?? 0) + SHORT_STEP_PX;
    const ys = [source, ...children].map(getCenterY);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    const isCrossing = terminals.some((terminal) => {
      const textLeft = terminal.position.x + (terminal.measured?.width ?? 0);
      const y = getCenterY(terminal);
      return (
        stepX >= textLeft &&
        stepX <= textLeft + textPx &&
        y + halfHeightPx >= top &&
        y - halfHeightPx <= bottom
      );
    });
    if (isCrossing) {
      ids.add(sourceId);
    }
  });
  return ids;
}
