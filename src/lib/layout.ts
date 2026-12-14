import { hierarchy, tree } from "d3-hierarchy";
import { values } from "es-toolkit/compat";

import { AppEdge, filterTreeEdges } from "./edge";
import { LABEL_MARGIN_PX, getLongStepSourceIds, getStepPx } from "./edge-step";
import {
  DEFAULT_LABEL_SIZE,
  LABEL_FONT_PX,
  LabelSize,
  getMaxLabelPx,
} from "./label-size";
import { collectSubtreeNodeIds, getParentToChildNodeMap } from "./maps";
import { AppNode } from "./node";
import { DecisionTree } from "./tree";

// Default node dimensions for layout when measured dimensions aren't available
// These serve as fallbacks for newly created nodes that haven't been rendered yet
// NOTE: not similar to `measured`. In the demo trees, decision and chance nodes
// measure 34 and terminal nodes 30, so 72 is more than double. Arranging before
// React Flow measures a new node would misplace it, see the HACK in
// handleAddBranch in ContextMenu.tsx.
// TODO: use per-node-type defaults so new nodes can be arranged in the same
// store update that creates them, for one undo step
const DEFAULT_NODE_HEIGHT = 72;

export const MINIMUM_DISTANCE = 10; // Minimum distance between subtree and surrounding nodes

/**
 * Calculates offset to maintain root position after auto arranging.
 *
 * Collision avoidance: If the arranged subtree would overlap with surrounding nodes,
 * the entire subtree (including root) is shifted vertically to find the nearest
 * non-conflicting position. This means the root node position may move on the y-axis.
 *
 * The algorithm:
 * 1. Calculates initial offset to maintain root at its current position
 * 2. Checks for vertical overlaps with surrounding nodes (excluding notes and ghosts)
 * 3. Generates candidate positions above/below each surrounding node
 * 4. Selects the position with minimal adjustment that has no conflicts
 * 5. Applies the adjustment to offsetY, which affects the entire subtree
 */
export function computeLayoutedNodeOffsets(
  layoutedNodes: AppNode[],
  targetNodeId: string,
  nodes: Record<string, AppNode>,
  subtreeNodeIds: Set<string>,
) {
  const rootNode = nodes[targetNodeId]!;

  const layoutedRootNode = layoutedNodes.find(
    (node) => node.id === targetNodeId,
  )!;

  // Calculate initial offset to maintain root position
  const offsetX = rootNode.position.x - layoutedRootNode.position.x;
  let offsetY = rootNode.position.y - layoutedRootNode.position.y;

  // Calculate bounds of the layouted subtree with initial offset
  const subtreeBounds = layoutedNodes.reduce(
    (bounds, node) => {
      const adjustedY = node.position.y + offsetY;
      const nodeHeight = node.measured?.height ?? DEFAULT_NODE_HEIGHT;
      return {
        minY: Math.min(bounds.minY, adjustedY),
        maxY: Math.max(bounds.maxY, adjustedY + nodeHeight),
      };
    },
    { minY: Infinity, maxY: -Infinity },
  );

  // Collect surrounding nodes for collision detection (exclude note and ghost nodes as they're annotations)
  const surroundingNodes = values(nodes).filter(
    (node) =>
      !subtreeNodeIds.has(node.id) &&
      !node.hidden &&
      node.type !== "note" &&
      node.type !== "ghost",
  );

  // Check for overlaps with surrounding nodes and adjust if needed
  if (surroundingNodes.length > 0) {
    // Find the best position by analyzing all potential placements
    const currentSubtreeMinY = subtreeBounds.minY;
    const currentSubtreeMaxY = subtreeBounds.maxY;
    const subtreeHeight = currentSubtreeMaxY - currentSubtreeMinY;

    // Generate potential Y positions: above and below each surrounding node
    const potentialPositions: number[] = [];

    for (const surroundingNode of surroundingNodes) {
      const surroundingY = surroundingNode.position.y;
      const surroundingHeight = surroundingNode.measured?.height ?? 50; // Default height

      // Position above the surrounding node (subtree bottom should be MINIMUM_DISTANCE above surrounding top)
      potentialPositions.push(surroundingY - MINIMUM_DISTANCE - subtreeHeight);
      // Position below the surrounding node (subtree top should be MINIMUM_DISTANCE below surrounding bottom)
      potentialPositions.push(
        surroundingY + surroundingHeight + MINIMUM_DISTANCE,
      );
    }

    // Also consider the current position
    potentialPositions.push(currentSubtreeMinY);

    // Find the position with minimal adjustment that has no conflicts
    let bestAdjustment = 0;
    let minAdjustmentMagnitude = Infinity;

    for (const candidateMinY of potentialPositions) {
      const candidateMaxY = candidateMinY + subtreeHeight;
      const candidateAdjustment = candidateMinY - currentSubtreeMinY;

      // Check if this position has any conflicts
      let hasConflict = false;
      for (const surroundingNode of surroundingNodes) {
        const surroundingY = surroundingNode.position.y;
        const surroundingHeight = surroundingNode.measured?.height ?? 50; // Default height
        const surroundingMinY = surroundingY;
        const surroundingMaxY = surroundingY + surroundingHeight;

        // Check for overlap: two rectangles overlap if they overlap in both dimensions
        // Since we only care about vertical positioning, check vertical overlap with minimum distance
        const subtreeWithDistanceMinY = candidateMinY - MINIMUM_DISTANCE;
        const subtreeWithDistanceMaxY = candidateMaxY + MINIMUM_DISTANCE;

        if (
          subtreeWithDistanceMinY < surroundingMaxY &&
          subtreeWithDistanceMaxY > surroundingMinY
        ) {
          hasConflict = true;
          break;
        }
      }

      // If no conflict and smaller adjustment, use this position
      if (!hasConflict) {
        const adjustmentMagnitude = Math.abs(candidateAdjustment);
        if (adjustmentMagnitude < minAdjustmentMagnitude) {
          minAdjustmentMagnitude = adjustmentMagnitude;
          bestAdjustment = candidateAdjustment;
        }
      }
    }

    // Apply the best adjustment found
    offsetY += bestAdjustment;
  }
  return { offsetX, offsetY };
}

/**
 * Layout nodes using D3 hierarchy tree layout.
 * Uses left-to-right (LR) layout direction.
 *
 * @param nodes - Array of nodes to layout
 * @param edges - Array of edges
 * @param nodeSpacing - Spacing between nodes { horizontal, vertical }
 * @param rightAligned - Whether to right-align all terminal nodes
 *
 * @see https://reactflow.dev/examples/layout/auto-layout
 * @see https://d3js.org/d3-hierarchy/tree
 * @see https://codesandbox.io/p/sandbox/react-flow-d3-hierarchy-7p8xnf
 *
 * NOTE: the Bathtub Blues demo tree, src/data/demo-bathtub-tree.json, is a
 * good test of it, see layout.test.ts
 */
export const getLayoutedElementsD3 = (
  rootNodeId: string,
  nodes: AppNode[],
  edges: AppEdge[],
  // NOTE: the same spacing for every column and row. Room for long labels is
  // made after, see widenColumnsForLabels, and for the value of a terminal
  // node, by a placeholder, see buildHierarchy.
  // NOTE: the defaults of nodeSpacing and separate are used only by tests:
  // the app passes its own, 240 by 120 and 0.25 and 1.33, see
  // arrangeSubtreeHelper.
  nodeSpacing = { horizontal: 200, vertical: 150 },
  separate = { siblings: 0.5, parents: 2 },
  rightAligned = false,
): { nodes: AppNode[]; edges: AppEdge[] } => {
  const childrenMap = getParentToChildNodeMap(edges);

  // Build hierarchy data structure
  interface HierarchyNode {
    id: string;
    children?: HierarchyNode[];
    isPlaceholder?: boolean;
  }

  const buildHierarchy = (nodeId: string): HierarchyNode => {
    const children = childrenMap[nodeId];
    if (!children) {
      // NOTE: a placeholder child, in the next column, for the value of a
      // terminal node, which reaches into that column. The tree layout keeps
      // nodes apart only from nodes in the same column, so without it a node
      // of the next column could be placed against the value. Only in the
      // layout: it is never a node of the tree. Not with right-aligned, where
      // there is no column after the terminal nodes.
      return rightAligned
        ? { id: nodeId }
        : {
            id: nodeId,
            children: [{ id: `${nodeId}-placeholder`, isPlaceholder: true }],
          };
    }

    // Build child hierarchies first
    const childHierarchies = children.map(buildHierarchy);

    // Sort children by their original vertical position to preserve user intent
    childHierarchies.sort((a, b) => {
      const nodeA = nodes.find((n) => n.id === a.id);
      const nodeB = nodes.find((n) => n.id === b.id);
      const posA = nodeA?.position.y ?? 0;
      const posB = nodeB?.position.y ?? 0;
      return posA - posB; // Ascending order (top to bottom)
    });

    return {
      id: nodeId,
      children: childHierarchies,
    };
  };

  const hierarchyData = buildHierarchy(rootNodeId);

  // Create D3 hierarchy
  const root = hierarchy(hierarchyData);

  // Create tree layout with improved separation to reduce crossings
  const treeLayout = tree<HierarchyNode>()
    .nodeSize([nodeSpacing.vertical, nodeSpacing.horizontal])
    .separation((a, b) => {
      // NOTE: one row between the value of a terminal node and a node of the
      // next column, as between sibling terminal nodes
      if (a.data.isPlaceholder || b.data.isPlaceholder) {
        return 1;
      }
      // Increase separation based on subtree sizes to reduce crossings
      if (a.parent === b.parent) {
        // Siblings: use more space for larger subtrees
        // NOTE: not counting placeholders, see buildHierarchy
        const countNodes = (d: typeof a) =>
          d.descendants().filter((n) => !n.data.isPlaceholder).length;
        const aSize = countNodes(a);
        const bSize = countNodes(b);
        const avgSize = (aSize + bSize) / 2;
        return Math.max(1, Math.sqrt(avgSize) * separate.siblings);
      }
      // Different parents: more separation
      return separate.parents;
    });

  // Apply layout
  treeLayout(root);

  // Right-aligned mode: align all terminal nodes to the same depth
  // while maintaining depth-first ordering to prevent branch crossings
  if (rightAligned) {
    applyRightAlignedLayout(
      root,
      edges,
      hierarchyData,
      nodeSpacing,
      separate.parents,
    );
  }

  // Create node position map
  const nodePositions = new Map<string, { x: number; y: number }>();
  root.each((d) => {
    if (d.data.isPlaceholder) {
      return;
    }
    const node = nodes.find((n) => n.id === d.data.id);
    const height = node?.measured?.height ?? DEFAULT_NODE_HEIGHT;

    // D3 tree uses (x, y) where x is the perpendicular axis
    // For LR layout: swap x and y
    const [primaryAxis, secondaryAxis] = [d.y ?? 0, d.x ?? 0];

    nodePositions.set(d.data.id, {
      x: primaryAxis,
      y: secondaryAxis - height / 2,
    });
  });

  // Apply positions to nodes
  const newNodes: AppNode[] = nodes.map((node) => {
    const position = nodePositions.get(node.id);
    if (!position) {
      // Keep original position for nodes not in tree (e.g., note nodes, ghost nodes)
      return node;
    }

    const newNode: AppNode = {
      ...node,
      position,
    };

    return newNode;
  });

  return { nodes: newNodes, edges };
};

/**
 * Builds a map of node IDs to their depth-first traversal positions.
 * Used for ordering terminal nodes in right-aligned layout to prevent branch crossings.
 */
function buildDepthFirstPositionMap(hierarchyData: {
  id: string;
  children?: unknown[];
}): Map<string, number> {
  const order: string[] = [];
  const traverse = (node: { id: string; children?: unknown[] }) => {
    order.push(node.id);
    if (node.children) {
      for (const child of node.children) {
        traverse(child as { id: string; children?: unknown[] });
      }
    }
  };
  traverse(hierarchyData);

  const positionMap = new Map<string, number>();
  order.forEach((id, index) => positionMap.set(id, index));
  return positionMap;
}

/**
 * Applies right-aligned layout to terminal nodes.
 * Aligns all terminal nodes to the same depth while maintaining depth-first ordering
 * to prevent branch crossings.
 * Uses left-to-right (LR) layout direction.
 */
function applyRightAlignedLayout(
  root: ReturnType<typeof hierarchy<{ id: string }>>,
  edges: AppEdge[],
  hierarchyData: { id: string; children?: unknown[] },
  nodeSpacing: { horizontal: number; vertical: number },
  parentsSeparation = 1,
): void {
  const childrenMap = getParentToChildNodeMap(edges);
  type HierarchyNodeType = ReturnType<typeof hierarchy<{ id: string }>>;

  // Find all terminal nodes (leaf nodes with no children)
  const terminalNodes: HierarchyNodeType[] = [];
  root.each((d) => {
    const isTerminal = (childrenMap[d.data.id]?.length ?? 0) === 0;
    if (isTerminal) terminalNodes.push(d);
  });

  if (terminalNodes.length === 0) return;

  // Find the rightmost depth for alignment (LR layout uses y axis)
  const maxDepth = Math.max(...terminalNodes.map((n) => n.y ?? 0));

  // Build depth-first ordering from hierarchyData (respects original vertical ordering)
  const depthFirstPosition = buildDepthFirstPositionMap(hierarchyData);

  // Sort terminals by depth-first position to prevent branch crossings
  terminalNodes.sort(
    (a, b) =>
      (depthFirstPosition.get(a.data.id) ?? 0) -
      (depthFirstPosition.get(b.data.id) ?? 0),
  );

  // Calculate spacing and center position (LR layout uses vertical spacing for y axis)
  // NOTE: one row between terminals of the same parent, and more between
  // terminals of different parents, like the separation of the tree layout
  const gaps = terminalNodes
    .slice(1)
    .map(
      (terminal, index) =>
        nodeSpacing.vertical *
        (terminal.parent === terminalNodes[index]!.parent
          ? 1
          : parentsSeparation),
    );
  const originalPositions = terminalNodes.map((t) => t.x ?? 0);
  const avgPosition =
    originalPositions.reduce((sum, pos) => sum + pos, 0) /
    originalPositions.length;
  const totalHeight = gaps.reduce((sum, gap) => sum + gap, 0);
  let currentPosition = avgPosition - totalHeight / 2;

  // Position terminals (LR layout: y is depth, x is position)
  terminalNodes.forEach((terminal, index) => {
    terminal.y = maxDepth;
    terminal.x = currentPosition;
    currentPosition += gaps[index] ?? 0;
  });

  // NOTE: then each other node between its first and last child, from the
  // terminal nodes up, as the tree layout places a node. Left where the tree
  // layout put them, the nodes could have branches that cross, because the
  // terminal nodes have moved. In depth-first order, the terminal nodes of a
  // node are next to each other, so its branches stay between them.
  root.eachAfter((node) => {
    if (node.children && node.children.length > 0) {
      const xs = node.children.map((child) => child.x ?? 0);
      node.x = (Math.min(...xs) + Math.max(...xs)) / 2;
    }
  });
}

/**
 * The average width of a character of a label, in em. A little over what was
 * measured on the labels of a tree: 0.445 in Avenir Next, 0.441 in Nunito
 * Sans, 0.435 in Arial, so that capitals and digits fit too.
 */
const LABEL_CHAR_EM = 0.5;

/**
 * The width that a label needs to fit in two lines, estimated from the number
 * of characters of the longer line, at the best break between two words, and
 * no wider than getMaxLabelPx. A label of one word is one line.
 */
export function estimateLabelWidthPx(
  label: string,
  labelSize: LabelSize,
): number {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return 0;
  }
  const text = words.join(" ");
  let chars = text.length;
  let breakAt = -1;
  words.slice(0, -1).forEach((word) => {
    breakAt += word.length + 1;
    chars = Math.min(chars, Math.max(breakAt, text.length - breakAt - 1));
  });
  return Math.min(
    getMaxLabelPx(labelSize),
    chars * LABEL_CHAR_EM * LABEL_FONT_PX[labelSize],
  );
}

/**
 * Widens a column of the arranged subtree where the label of an edge would
 * not fit after the elbow, by moving the columns to its right, see
 * estimateLabelWidthPx. The long step, see getLongStepSourceIds, makes a
 * column wider, where it used to make the label narrower.
 *
 * NOTE: a column is never made narrower than the layout made it. Only edges
 * to the next column count: an edge that spans more columns, as to a terminal
 * node with right-aligned, has the room of all of them.
 */
export function widenColumnsForLabels(
  tree: DecisionTree,
  subtreeNodeIds: Set<string>,
): void {
  const labelSize = tree.labelSize ?? DEFAULT_LABEL_SIZE;
  const longStepIds = getLongStepSourceIds(tree);
  const nodes = [...subtreeNodeIds]
    .map((id) => tree.nodes[id])
    .filter((node) => node !== undefined);
  const columnXs = [
    ...new Set(nodes.map((node) => Math.round(node.position.x))),
  ].sort((a, b) => a - b);

  // the extra width that each column needs, by its x
  const extraPx = new Map<number, number>();
  filterTreeEdges(values(tree.edges)).forEach((edge) => {
    const source = tree.nodes[edge.source];
    const target = tree.nodes[edge.target];
    if (
      !source ||
      !target ||
      !subtreeNodeIds.has(source.id) ||
      !subtreeNodeIds.has(target.id)
    ) {
      return;
    }
    const sourceX = Math.round(source.position.x);
    const nextColumnX = columnXs.find((x) => x > sourceX);
    if (Math.round(target.position.x) !== nextColumnX) {
      return;
    }
    const gapPx =
      target.position.x - source.position.x - (source.measured?.width ?? 0);
    const neededPx =
      getStepPx(longStepIds.has(source.id), labelSize) +
      estimateLabelWidthPx(edge.data?.label ?? "", labelSize) +
      2 * LABEL_MARGIN_PX;
    if (neededPx > gapPx) {
      extraPx.set(
        sourceX,
        Math.max(extraPx.get(sourceX) ?? 0, neededPx - gapPx),
      );
    }
  });
  if (extraPx.size === 0) {
    return;
  }

  nodes.forEach((node) => {
    const x = Math.round(node.position.x);
    let shiftPx = 0;
    extraPx.forEach((extra, columnX) => {
      if (columnX < x) {
        shiftPx += extra;
      }
    });
    node.position = { ...node.position, x: node.position.x + shiftPx };
  });
}

export function arrangeSubtreeHelper(
  tree: DecisionTree,
  rootNodeId: string,
  rightAligned = false,
) {
  // Collect all nodes in the subtree
  const subtreeNodeIds = collectSubtreeNodeIds(tree, rootNodeId);

  // Extract subtree nodes and edges
  const subtreeNodes = Array.from(subtreeNodeIds).map((id) => tree.nodes[id]!);
  const subtreeEdges = values(tree.edges).filter(
    (edge) =>
      subtreeNodeIds.has(edge.source) && subtreeNodeIds.has(edge.target),
  );

  // Apply layout to the subtree
  const { nodes: layoutedNodes } = getLayoutedElementsD3(
    rootNodeId,
    subtreeNodes,
    subtreeEdges,
    // NOTE: the width of a column, which is the segment of an edge before its
    // elbow plus the segment after it, where the label is. Was 280 with a step
    // of 80. Now 240, shorter by as much as the short step is, so that the
    // segment after the elbow, and so the label, is as long as before. See
    // SHORT_STEP_PX in edge-step.ts.
    { horizontal: 240, vertical: 120 },
    // NOTE: nodes with different parents are 1.33 rows apart, from 1.5, for
    // more even space between groups of branches
    { siblings: 0.25, parents: 1.33 },
    rightAligned,
  );

  const { offsetX, offsetY } = computeLayoutedNodeOffsets(
    layoutedNodes,
    rootNodeId,
    tree.nodes,
    subtreeNodeIds,
  );

  // Update positions of nodes in the subtree with final offset
  layoutedNodes.forEach((layoutedNode) => {
    tree.nodes[layoutedNode.id]!.position = {
      x: layoutedNode.position.x + offsetX,
      y: layoutedNode.position.y + offsetY,
    };
  });

  widenColumnsForLabels(tree, subtreeNodeIds);
}
