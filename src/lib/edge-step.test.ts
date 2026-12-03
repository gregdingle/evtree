import { AppEdge, createEdge } from "./edge";
import { getLongStepSourceIds } from "./edge-step";
import { AppNode, NodeType } from "./node";
import { DecisionTree } from "./tree";

/**
 * Builds a tree from rows of [id, parent id, type, x, y], with every node 30
 * pixels square, like a chance node on the canvas
 */
function buildTree(
  rows: [string, string | null, NodeType, number, number][],
): DecisionTree {
  const nodes: Record<string, AppNode> = {};
  const edges: Record<string, AppEdge> = {};
  rows.forEach(([id, parentId, type, x, y]) => {
    nodes[id] = {
      id,
      type,
      position: { x, y },
      measured: { width: 30, height: 30 },
      data: {},
    };
    if (parentId) {
      const edge = createEdge(parentId, id, false, {});
      edges[edge.id] = edge;
    }
  });
  return { id: "t", name: "Test", createdAt: "", nodes, edges };
}

describe("getLongStepSourceIds", () => {
  test("should give the long step to a node with a terminal node between its children in its column", () => {
    // NOTE: like "Liability" and the terminal node of "No liability" in
    // Hapless Harvest, with the terminal node below the node
    const tree = buildTree([
      ["root", null, "chance", 0, 300],
      ["node", "root", "chance", 250, 100],
      ["end", "root", "terminal", 250, 300],
      ["a", "node", "terminal", 500, 0],
      ["b", "node", "terminal", 500, 400],
    ]);
    expect([...getLongStepSourceIds(tree)]).toEqual(["node"]);
  });

  test("should give the short step when the terminal node is not between the children", () => {
    const tree = buildTree([
      ["root", null, "chance", 0, 300],
      ["node", "root", "chance", 250, 100],
      ["end", "root", "terminal", 250, 500],
      ["a", "node", "terminal", 500, 0],
      ["b", "node", "terminal", 500, 200],
    ]);
    expect(getLongStepSourceIds(tree).size).toBe(0);
  });

  test("should give the short step when the terminal node is in another column", () => {
    const tree = buildTree([
      ["root", null, "chance", 0, 300],
      ["node", "root", "chance", 250, 100],
      ["end", "root", "terminal", 500, 300],
      ["a", "node", "terminal", 600, 0],
      ["b", "node", "terminal", 600, 400],
    ]);
    expect(getLongStepSourceIds(tree).size).toBe(0);
  });
});
