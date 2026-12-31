/// <reference types="jest" />
import { values } from "es-toolkit/compat";

import { createEdge } from "../lib/edge";
import { AppNode } from "../lib/node";
import { DecisionTree } from "../lib/tree";
import {
  pauseTreeHistory,
  redoTree,
  resumeTreeHistory,
  undoTree,
  useTreeStore,
} from "./use-tree-store";

jest.mock("nanoid", () => {
  let nextId = 0;
  return { nanoid: () => `copied-${++nextId}` };
});

describe("paste", () => {
  const node = (
    id: string,
    type: AppNode["type"],
    x: number,
    y: number,
    selected = false,
  ): AppNode => ({
    id,
    type,
    position: { x, y },
    data: { description: id },
    selected,
  });

  const first = createEdge("source", "first", true, {
    label: "first branch",
    probabilityExpr: "0.3",
  });
  const second = createEdge("source", "second", true, {
    label: "second branch",
    probabilityExpr: "0.7",
  });
  const child = createEdge("first", "child", true, { label: "child branch" });
  const existing = createEdge("target", "existing", false);
  const parent = createEdge("parent", "target", false);

  beforeEach(() => {
    const tree: DecisionTree = {
      id: "tree",
      name: "Tree",
      createdAt: "2026-01-01",
      nodes: {
        source: node("source", "chance", 0, 0),
        first: node("first", "chance", 216, 0, true),
        second: node("second", "terminal", 216, 150, true),
        child: node("child", "terminal", 432, 0, true),
        parent: node("parent", "chance", 584, 0),
        target: node("target", "decision", 800, 0),
        existing: node("existing", "terminal", 1016, 0),
        terminal: node("terminal", "terminal", 800, 500),
      },
      edges: {
        [first.id]: first,
        [second.id]: second,
        [child.id]: child,
        [existing.id]: existing,
        [parent.id]: parent,
      },
    };
    useTreeStore.setState({ trees: { tree }, currentTreeId: "tree" });
  });

  test("attaches copied incoming branches while preserving the target and its subtree", () => {
    useTreeStore.getState().copy();
    useTreeStore.getState().paste(undefined, "target");

    const tree = useTreeStore.getState().trees["tree"]!;
    expect(tree.nodes["target"]).toBeDefined();
    expect(tree.nodes["existing"]).toBeDefined();
    expect(tree.edges[existing.id]).toBeDefined();
    expect(tree.edges[parent.id]).toBeDefined();

    const pastedFirst = values(tree.nodes).find(
      (item) => item.id !== "first" && item.data.description === "first",
    )!;
    const pastedSecond = values(tree.nodes).find(
      (item) => item.id !== "second" && item.data.description === "second",
    )!;
    const pastedChild = values(tree.nodes).find(
      (item) => item.id !== "child" && item.data.description === "child",
    )!;
    const pastedEdges = values(tree.edges);
    expect(pastedEdges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "target",
          target: pastedFirst.id,
          data: first.data,
        }),
        expect.objectContaining({
          source: "target",
          target: pastedSecond.id,
          data: second.data,
        }),
        expect.objectContaining({
          source: pastedFirst.id,
          target: pastedChild.id,
          data: child.data,
        }),
      ]),
    );
    expect(pastedFirst.position.x).toBeGreaterThan(
      tree.nodes["target"]!.position.x,
    );
    expect(pastedFirst.position.y).toBeGreaterThan(
      tree.nodes["existing"]!.position.y,
    );
    expect(pastedSecond.position.y - pastedFirst.position.y).toBe(150);
  });

  test("attaches to the selected node when pasting with the keyboard", () => {
    useTreeStore.getState().copy();
    useTreeStore.getState().onNodesChange([
      { id: "first", type: "select", selected: false },
      { id: "second", type: "select", selected: false },
      { id: "child", type: "select", selected: false },
      { id: "target", type: "select", selected: true },
    ]);
    useTreeStore.getState().paste();

    const tree = useTreeStore.getState().trees["tree"]!;
    expect(tree.nodes["target"]).toBeDefined();
    expect(
      values(tree.edges).filter((edge) => edge.source === "target"),
    ).toHaveLength(3);
  });

  test("keeps attached branches hidden under a collapsed target", () => {
    useTreeStore.getState().copy();
    useTreeStore.getState().toggleNodeCollapse("target");
    useTreeStore.getState().paste(undefined, "target");

    let tree = useTreeStore.getState().trees["tree"]!;
    const pastedNodes = values(tree.nodes).filter((item) =>
      item.id.startsWith("copied-"),
    );
    const pastedEdges = values(tree.edges).filter((edge) =>
      pastedNodes.some((item) => item.id === edge.target),
    );
    expect(pastedNodes).toHaveLength(3);
    expect(pastedEdges).toHaveLength(3);
    expect(pastedNodes.every((item) => item.hidden && !item.selected)).toBe(
      true,
    );
    expect(pastedEdges.every((edge) => edge.hidden && !edge.selected)).toBe(
      true,
    );

    useTreeStore.getState().toggleNodeCollapse("target");
    tree = useTreeStore.getState().trees["tree"]!;
    expect(pastedNodes.every((item) => !tree.nodes[item.id]!.hidden)).toBe(
      true,
    );
  });

  test("does not attach branches to a terminal node", () => {
    const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
    useTreeStore.getState().copy();
    const before = useTreeStore.getState().trees["tree"];
    useTreeStore.getState().paste(undefined, "terminal");
    expect(warning).toHaveBeenCalled();
    expect(useTreeStore.getState().trees["tree"]).toEqual(before);
    warning.mockRestore();
  });

  test("does not replace a node when the clipboard has no nodes", () => {
    const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
    useTreeStore.setState({ clipboard: { nodes: [], edges: [first] } });
    const before = useTreeStore.getState().trees["tree"];
    useTreeStore.getState().paste(undefined, "target");
    expect(warning).toHaveBeenCalled();
    expect(useTreeStore.getState().trees["tree"]).toEqual(before);
    warning.mockRestore();
  });

  test("does nothing when pasting a copy of a node onto itself", () => {
    useTreeStore.getState().selectSubtree("first");
    useTreeStore.getState().copy();
    const before = useTreeStore.getState().trees["tree"];
    useTreeStore.getState().paste(undefined, "first");
    expect(useTreeStore.getState().trees["tree"]).toEqual(before);

    // Also with the copied node still selected and no explicit target
    useTreeStore.getState().selectSubtree("second");
    useTreeStore.getState().copy();
    const beforeSelected = useTreeStore.getState().trees["tree"];
    useTreeStore.getState().paste();
    expect(useTreeStore.getState().trees["tree"]).toEqual(beforeSelected);
  });

  test("uses the real root of the paste when it was copied after its children", () => {
    // insertNodeBefore adds the new parent after its children in tree order
    useTreeStore.getState().insertNodeBefore("first", "decision");
    const inserted = values(useTreeStore.getState().trees["tree"]!.nodes).find(
      (item) => item.type === "decision" && item.id !== "target",
    )!;
    useTreeStore.getState().selectSubtree(inserted.id);
    useTreeStore.getState().copy();
    expect(useTreeStore.getState().clipboard!.nodes.at(-1)!.id).toBe(
      inserted.id,
    );

    // Pasting onto the real root is a no-op
    const before = useTreeStore.getState().trees["tree"];
    useTreeStore.getState().paste(undefined, inserted.id);
    expect(useTreeStore.getState().trees["tree"]).toEqual(before);

    // Replacing a node connects its incoming edge to the copy of the root
    useTreeStore.getState().paste(undefined, "target");
    const tree = useTreeStore.getState().trees["tree"]!;
    const fromParent = values(tree.edges).filter(
      (edge) => edge.source === "parent",
    );
    expect(fromParent).toHaveLength(1);
    const pastedRoot = tree.nodes[fromParent[0]!.target]!;
    expect(pastedRoot.type).toBe("decision");
    expect(pastedRoot.id).not.toBe(inserted.id);
    // No node has more than one incoming edge
    const incomingCounts = new Map<string, number>();
    values(tree.edges).forEach((edge) =>
      incomingCounts.set(
        edge.target,
        (incomingCounts.get(edge.target) ?? 0) + 1,
      ),
    );
    expect(Math.max(...incomingCounts.values())).toBe(1);
  });

  test("still pastes onto a non-root node of the copied subtree", () => {
    useTreeStore.getState().selectSubtree("first");
    useTreeStore.getState().copy();
    useTreeStore.getState().paste(undefined, "child");

    const tree = useTreeStore.getState().trees["tree"]!;
    expect(tree.nodes["child"]).toBeUndefined();
    expect(
      values(tree.nodes).filter((item) => item.data.description === "first"),
    ).toHaveLength(2);
  });

  test("still replaces a target when the copied subtree has no incoming branch", () => {
    useTreeStore.getState().selectSubtree("first");
    useTreeStore.getState().copy();
    useTreeStore.getState().paste(undefined, "target");

    const tree = useTreeStore.getState().trees["tree"]!;
    expect(tree.nodes["target"]).toBeUndefined();
    expect(tree.nodes["existing"]).toBeUndefined();
    expect(
      values(tree.nodes).filter((item) => item.data.description === "first"),
    ).toHaveLength(2);
  });
});

describe("selectNode", () => {
  test("should select only the node", () => {
    const { currentTreeId, trees } = useTreeStore.getState();
    const tree = trees[currentTreeId!]!;
    const [first, second] = Object.keys(tree.nodes);
    useTreeStore.setState({
      trees: {
        ...trees,
        [tree.id]: {
          ...tree,
          nodes: {
            ...tree.nodes,
            [first!]: { ...tree.nodes[first!]!, selected: true },
          },
        },
      },
    });

    useTreeStore.getState().selectNode(second!);

    const state = useTreeStore.getState();
    const selected = values(state.trees[tree.id]!.nodes)
      .filter((node) => node.selected)
      .map((node) => node.id);
    expect(selected).toEqual([second]);
  });
});

describe("selectEdge", () => {
  test("should select only the edge", () => {
    const { currentTreeId, trees } = useTreeStore.getState();
    const tree = trees[currentTreeId!]!;
    const [nodeId] = Object.keys(tree.nodes);
    const [edgeId] = Object.keys(tree.edges);
    useTreeStore.getState().selectNode(nodeId!);

    useTreeStore.getState().selectEdge(edgeId!);

    const state = useTreeStore.getState().trees[tree.id]!;
    expect(values(state.nodes).filter((node) => node.selected)).toEqual([]);
    expect(
      values(state.edges)
        .filter((edge) => edge.selected)
        .map((edge) => edge.id),
    ).toEqual([edgeId]);
  });
});

describe("loadTree", () => {
  test("should show the canvas in place of the issues view", () => {
    const { currentTreeId, trees } = useTreeStore.getState();
    const tree = trees[currentTreeId!]!;
    useTreeStore.getState().showIssues();
    expect(useTreeStore.getState().display.showIssues).toBe(true);

    useTreeStore.getState().loadTree(tree, false);

    const state = useTreeStore.getState();
    expect(state.currentTreeId).not.toBe(tree.id);
    expect(state.display.showIssues).toBe(false);
    expect(state.display.showHistogram).toBe(false);
  });
});

describe("undo history", () => {
  const getPastCount = () => useTreeStore.temporal.getState().pastStates.length;
  const getName = () => {
    const { trees, currentTreeId } = useTreeStore.getState();
    return trees[currentTreeId!]!.name;
  };
  const setName = (name: string) =>
    useTreeStore.getState().updateTreeData({ name });

  beforeEach(() => {
    resumeTreeHistory();
    setName("Start");
    useTreeStore.temporal.getState().clear();
  });

  test("should make every update an undo step, however close together", () => {
    setName("A");
    setName("B");
    setName("C");
    expect(getPastCount()).toBe(3);
    undoTree();
    expect(getName()).toBe("B");
    undoTree();
    undoTree();
    expect(getName()).toBe("Start");
  });

  test("should make what happens while the history is held one undo step", () => {
    setName("Before");
    pauseTreeHistory();
    setName("T");
    setName("Ty");
    setName("Typed");
    expect(getPastCount()).toBe(1);
    expect(resumeTreeHistory()).toBe(true);
    expect(getPastCount()).toBe(2);

    undoTree();
    expect(getName()).toBe("Before");
    redoTree();
    expect(getName()).toBe("Typed");
  });

  test("should add no undo step when nothing changed while held", () => {
    pauseTreeHistory();
    setName("Other");
    setName("Start");
    resumeTreeHistory();
    expect(getPastCount()).toBe(0);
  });

  test("should take holding twice, and resuming without a hold", () => {
    expect(resumeTreeHistory()).toBe(false);
    pauseTreeHistory();
    setName("A");
    pauseTreeHistory();
    setName("B");
    resumeTreeHistory();
    expect(resumeTreeHistory()).toBe(false);
    expect(getPastCount()).toBe(1);
    undoTree();
    expect(getName()).toBe("Start");
  });

  test("should undo what was done while held, when undo comes before the resume", () => {
    setName("Before");
    pauseTreeHistory();
    setName("Typed");
    undoTree();
    expect(getName()).toBe("Before");
    // And updates are steps again
    setName("After");
    undoTree();
    expect(getName()).toBe("Before");
  });

  test("should make an edit of several parts one undo step", () => {
    useTreeStore.getState().editCurrentTree((tree) => {
      tree.name = "Edited";
      tree.description = "In one update";
    }, "test");
    expect(getPastCount()).toBe(1);
    undoTree();
    expect(getName()).toBe("Start");
  });
});

describe("the date of the last update of a tree", () => {
  const CREATED = "2026-01-01T00:00:00.000Z";
  const EDITED = "2026-02-02T00:00:00.000Z";
  const getDate = (treeId: string) =>
    useTreeStore.getState().trees[treeId]?.updatedAt;
  const getTreeName = () => useTreeStore.getState().trees["edited"]!.name;
  const setName = (name: string) =>
    useTreeStore.getState().updateTreeData({ name });

  beforeEach(() => {
    const tree = (id: string): DecisionTree => ({
      id,
      name: id,
      createdAt: CREATED,
      updatedAt: CREATED,
      nodes: {},
      edges: {},
    });
    // NOTE: the trees are set at the time that they are created, because
    // setting them is a change to them too
    jest.useFakeTimers().setSystemTime(new Date(CREATED));
    useTreeStore.setState({
      trees: { edited: tree("edited"), other: tree("other") },
      currentTreeId: "edited",
    });
    useTreeStore.temporal.getState().clear();
    jest.setSystemTime(new Date(EDITED));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("should be set by an edit, for the edited tree only", () => {
    setName("Renamed");
    expect(getDate("edited")).toBe(EDITED);
    expect(getDate("other")).toBe(CREATED);
    // And the date is not an undo step of its own
    expect(useTreeStore.temporal.getState().pastStates).toHaveLength(1);
  });

  test("should not be set by a selection", () => {
    useTreeStore.getState().setCurrentTree("other");
    expect(getDate("edited")).toBe(CREATED);
    expect(getDate("other")).toBe(CREATED);
  });

  test("should not be set by deleting or duplicating another tree", () => {
    useTreeStore.getState().duplicateTree("other", "Copy");
    expect(getDate("edited")).toBe(CREATED);
    expect(getDate("other")).toBe(CREATED);
    useTreeStore.getState().deleteTree("other");
    expect(getDate("edited")).toBe(CREATED);
  });

  test("should be set once by edits while the history is held, when it is taken up again", () => {
    pauseTreeHistory();
    setName("T");
    setName("Ty");
    expect(getDate("edited")).toBe(CREATED);
    resumeTreeHistory();
    expect(getDate("edited")).toBe(EDITED);
    expect(getDate("other")).toBe(CREATED);
    // And the edits and the date are one undo step
    expect(useTreeStore.temporal.getState().pastStates).toHaveLength(1);
  });

  test("should be set by an edit while the history is held, when an undo comes first", () => {
    pauseTreeHistory();
    setName("Typed");
    undoTree();
    expect(useTreeStore.getState().trees["edited"]!.name).toBe("edited");
    expect(getDate("edited")).toBe(EDITED);
    expect(getDate("other")).toBe(CREATED);
  });

  test("should not be set by a selection in the tree", () => {
    useTreeStore.getState().selectNode("none");
    expect(getDate("edited")).toBe(CREATED);
  });

  test("should be kept by an undo and a redo, for the trees that they do not change", () => {
    setName("Renamed");
    const LATER = "2026-03-03T00:00:00.000Z";
    jest.setSystemTime(new Date(LATER));
    undoTree();
    expect(getTreeName()).toBe("edited");
    expect(getDate("edited")).toBe(LATER);
    expect(getDate("other")).toBe(CREATED);
    redoTree();
    expect(getTreeName()).toBe("Renamed");
    expect(getDate("edited")).toBe(LATER);
    expect(getDate("other")).toBe(CREATED);
    // And the redo is still one step back
    undoTree();
    expect(getTreeName()).toBe("edited");
  });
});

describe("what a tree is about", () => {
  const getTree = () => useTreeStore.getState().trees["tree"]!;

  beforeEach(() => {
    useTreeStore.setState({
      trees: {
        tree: {
          id: "tree",
          name: "Tree",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          nodes: {},
          edges: {},
        },
      },
      currentTreeId: "tree",
    });
    useTreeStore.temporal.getState().clear();
  });

  test("should be kept without an undo step or a new date, as it is no edit", () => {
    useTreeStore.getState().setContentDomain("tree", "legal");
    expect(getTree().contentDomain).toBe("legal");
    expect(getTree().updatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(useTreeStore.temporal.getState().pastStates).toHaveLength(0);
  });

  test("should stay through an undo and a redo of an edit before it", () => {
    useTreeStore.getState().updateTreeData({ name: "Renamed" });
    useTreeStore.getState().setContentDomain("tree", "general");
    undoTree();
    expect(getTree().name).toBe("Tree");
    expect(getTree().contentDomain).toBe("general");
    redoTree();
    expect(getTree().name).toBe("Renamed");
    expect(getTree().contentDomain).toBe("general");
  });
});
