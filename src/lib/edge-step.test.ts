import { AppEdge, createEdge } from "./edge";
import { getLongStepSourceIds, getStepPx } from "./edge-step";
import { LabelSize } from "./label-size";
import { AppNode, NodeType } from "./node";
import { DecisionTree } from "./tree";

/**
 * Builds a tree from rows of [id, parent id, type, x, y], with every node 30
 * pixels square, like a chance node on the canvas
 */
function buildTree(
  rows: [string, string | null, NodeType, number, number][],
  labelSize?: LabelSize,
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
  return { id: "t", name: "Test", createdAt: "", nodes, edges, labelSize };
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

  test("should reach further for the text of a terminal node at the large label size", () => {
    // NOTE: the text of the terminal node is 22 pixels below the lowest child,
    // which is clear of it at the small size, 20, and not at the large, 25
    const rows: [string, string | null, NodeType, number, number][] = [
      ["root", null, "chance", 0, 300],
      ["node", "root", "chance", 250, 100],
      ["end", "root", "terminal", 250, 222],
      ["a", "node", "terminal", 500, 0],
      ["b", "node", "terminal", 500, 200],
    ];
    expect(getLongStepSourceIds(buildTree(rows, "small")).size).toBe(0);
    expect([...getLongStepSourceIds(buildTree(rows, "large"))]).toEqual([
      "node",
    ]);
    // NOTE: large is the default
    expect([...getLongStepSourceIds(buildTree(rows))]).toEqual(["node"]);
  });
});

describe("getStepPx", () => {
  test("should make only the long step longer at the large label size", () => {
    expect(getStepPx(false, "small")).toBe(getStepPx(false, "large"));
    expect(getStepPx(true, "small")).toBe(80);
    expect(getStepPx(true, "large")).toBe(100);
  });
});
