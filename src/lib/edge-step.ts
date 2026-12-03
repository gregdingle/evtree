import { values } from "es-toolkit/compat";

import { filterTreeEdges } from "./edge";
import { AppNode } from "./node";
import { DecisionTree } from "./tree";

/**
 * Where the vertical segment of an edge is, as the length of the horizontal
 * segment before it, from the source node, in pixels of the canvas.
 *
 * NOTE: short, so that the branches of a node split close to it. Long only
 * where a short one would cross the value of a terminal node, see
 * getLongStepSourceIds.
 */
export const SHORT_STEP_PX = 40;
export const LONG_STEP_PX = 80;

/**
 * How far right of a terminal node its value and path probability reach, like
 * "-$243K P=1.5%", which is about 62 pixels when measured
 *
 * TODO: a longer amount, like "-$1.25M P=12.5%", reaches further. Measure the
 * text, if this is not enough.
 */
const TERMINAL_TEXT_PX = 80;

/** The height of the two lines of text of a terminal node, about its middle */
const TERMINAL_TEXT_HALF_HEIGHT_PX = 20;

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
        stepX <= textLeft + TERMINAL_TEXT_PX &&
        y + TERMINAL_TEXT_HALF_HEIGHT_PX >= top &&
        y - TERMINAL_TEXT_HALF_HEIGHT_PX <= bottom
      );
    });
    if (isCrossing) {
      ids.add(sourceId);
    }
  });
  return ids;
}
