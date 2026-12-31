"use client";

import {
  EdgeChange,
  OnConnect,
  OnEdgesChange,
  OnNodesChange,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
} from "@xyflow/react";
import {
  ZustandFuncSelectors,
  createSelectorFunctions,
} from "auto-zustand-selectors-hook";
import { cloneDeep, isEqual, keyBy, round } from "es-toolkit";
import { keys, toPairs, values } from "es-toolkit/compat";
import { nanoid } from "nanoid";
import { ZundoOptions, temporal } from "zundo";
import { StateCreator } from "zustand";
import { createJSONStorage, devtools, persist } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import { createWithEqualityFn } from "zustand/traditional";
import { shallow } from "zustand/vanilla/shallow";

import initialTrees from "@/data/initialTrees";
import type { ContentDomain } from "@/lib/content-domain";
import { AppEdge, cloneEdge, createEdge } from "@/lib/edge";
import { toComputeEdge } from "@/lib/expectedValue";
import { arrangeSubtreeHelper } from "@/lib/layout";
import {
  collectSubtreeNodeIds,
  getNodeToIncomingEdgeMap,
  getParentToChildNodeMap,
  getPasteRootNode,
  getRootNodeId,
  getRootNodeIds,
} from "@/lib/maps";
import { findNearestUpstreamNode } from "@/lib/nearest";
import { AppNode, NodeType, cloneNode, createNode } from "@/lib/node";
import { selectUndoableState } from "@/lib/selectors";
import {
  DecisionTree,
  DecisionTreeUpdatableProperties,
  createTree,
} from "@/lib/tree";
import {
  addChildNodeHelper,
  clearSelections,
  deleteSubTreeHelper,
} from "@/lib/tree-edits";
import { Variable } from "@/lib/variable";
import { warnItemNotFound, warnNoCurrentTree } from "@/utils/warn";

import { withArrangeAnimation } from "../lib/animate";
import { useChatStore } from "./use-chat-store";

export interface TreeStoreState {
  trees: Record<string, DecisionTree>;
  currentTreeId: string | null;
  clipboard?: { nodes: AppNode[]; edges: AppEdge[] };
  display: {
    showEVs?: boolean;
    showPathEVs?: boolean;
    showHistogram?: boolean;
    // NOTE: the histogram and the issues view take the place of the canvas, so
    // only one of them shows at a time
    showIssues?: boolean;
    // NOTE: for suppressing the not-sum-to-one warning on the last edited edge
    lastEditedProbability?: { treeId: string; edgeId: string } | null;
  };

  // Tree management
  createTree: (name: string, description?: string) => string;
  deleteTree: (treeId: string) => void;
  setCurrentTree: (treeId: string) => void;
  duplicateTree: (treeId: string, newName: string) => string;
  loadTree: (treeData: DecisionTree, replace: boolean) => string;
  updateTreeData: (treeData: DecisionTreeUpdatableProperties) => void;
  setContentDomain: (treeId: string, contentDomain: ContentDomain) => void;
  replaceVariables: (
    variables: Array<Omit<Variable, "value"> & { value: string }>,
    scope: Variable["scope"],
  ) => void;

  // Node/Edge operations (work on current tree)
  onNodesChange: OnNodesChange<AppNode>;
  onEdgesChange: OnEdgesChange<AppEdge>;
  onConnect: OnConnect;
  updateNodeData: (id: string, nodeData: Partial<AppNode["data"]>) => void;
  updateEdgeData: (id: string, edgeData: Partial<AppEdge["data"]>) => void;
  updateNoteProperties: (
    id: string,
    properties: Pick<AppNode, "width" | "height">,
  ) => void;
  balanceEdgeProbability: (id: string, significantDigits?: number) => void;
  copy: (stripValues?: boolean) => void;
  paste: (position?: { x: number; y: number }, replaceNodeId?: string) => void;
  reset: () => void;
  createNodeAt: (
    position: { x: number; y: number },
    nodeType: NodeType,
  ) => void;
  createNodeAtFrom: (
    position: { x: number; y: number },
    fromNodeId: string,
    nodeType?: NodeType,
  ) => void;
  insertNodeBefore: (
    nodeId: string,
    nodeType: Extract<NodeType, "chance" | "decision">,
  ) => void;
  createGhostNodeWithArrow: (
    fromNodeId: string,
    position: { x: number; y: number },
    sourceHandle?: string | null,
  ) => void;
  arrange: (rightAligned?: boolean) => void;
  arrangeSubtree: (nodeId: string, rightAligned?: boolean) => void;
  toggleNodeCollapse: (nodeId: string) => void;
  convertNode: (nodeId: string, newNodeType: NodeType) => void;
  selectSubtree: (nodeId: string) => void;
  deleteSubTree: (nodeId: string) => void;
  deleteSelected: () => void;
  connectToNearestNode: (nodeId: string) => void;
  showEVs: (showPathEVs?: boolean) => void;
  showHistogram: () => void;
  showIssues: () => void;
  selectNode: (nodeId: string) => void;
  selectEdge: (edgeId: string) => void;
  /**
   * Makes an edit of several parts to the current tree as one update, and so
   * as one undo step. The edit changes a draft of the tree in place.
   *
   * @param type - The name of the edit, for the devtools
   */
  editCurrentTree: (edit: (tree: DecisionTree) => void, type: string) => void;
}

// QUESTION: should we clear undo stack when switching trees? or better to be safe?
const temporalOptions: ZundoOptions<
  TreeStoreState,
  ReturnType<typeof selectUndoableState>
> = {
  // NOTE: every update of the tree is an undo step, with no throttle. What
  // updates the tree many times for one edit, like a drag or typing in a
  // field, holds the history meanwhile, see pauseTreeHistory. There was a
  // throttle here for those, of 400 ms. It also dropped or merged steps of
  // edits that came close together, like several edits by the AI.
  partialize: selectUndoableState,
  // NOTE: deep isEqual instead of shallow. this is needed to prevent
  // spurious undo states. see createWithEqualityFn in contrast.
  // TODO: figure out if this is a perf problem, figure out how to
  // minimize store updates. see partialize already developed to reduce
  // undo.
  equality: isEqual,
};

const middlewares = (
  // NOTE: see https://github.com/pmndrs/zustand/issues/1013 for complex typing
  f: StateCreator<TreeStoreState, [["zustand/devtools", unknown]]>,
) =>
  persist(
    // NOTE: ts-ignore not ts-expect-error because TS 5 (build) errors here but TS 7 (VS Code native preview) does not
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore - Complex middleware type chain issue with immer/devtools/temporal
    temporal(immer(devtools(f)), temporalOptions),
    {
      // TODO: develop migration and invalidation protocol...
      // maybe using `merge` function of `persist`...
      // but for now just increment v number
      // NOTE: the key kept its name when the store was renamed to the tree
      // store, because the trees of every user are saved under it
      name: "evtree-storage-v6",
      storage: createJSONStorage(() => window.localStorage),
    },
  );

// NOTE: default selector changed to shallow for less re-renders
const useTreeStoreBase = createWithEqualityFn<TreeStoreState>()(
  middlewares((set, get) => ({
    trees: initialTrees,
    currentTreeId: "tree-1", // Default to the first tree
    clipboard: { nodes: [], edges: [] },
    display: {},

    // Tree management functions
    // QUESTION: include tree management in undo/redo? it is strange to undo across
    // tree creation boundary
    createTree: (name: string, description?: string) => {
      const newTree = createTree(name, description);
      set(
        (state) => {
          state.trees[newTree.id] = newTree;
          state.currentTreeId = newTree.id;

          // Clear any display settings
          state.display = {};

          return state;
        },
        undefined,
        { type: "createTree", name, description },
      );
      return newTree.id;
    },

    deleteTree: (treeId: string) => {
      set(
        (state) => {
          delete state.trees[treeId];
          // If we deleted the current tree, switch to another one
          if (state.currentTreeId === treeId) {
            const remainingTreeIds = keys(state.trees);
            state.currentTreeId =
              remainingTreeIds.length > 0 ? remainingTreeIds[0]! : null;
          }
          return state;
        },
        undefined,
        { type: "deleteTree", treeId },
      );
      // NOTE: the chat with AI about a tree goes with the tree, because it
      // may hold a confidential case description, see use-chat-store.ts. It
      // does not come back if the deletion of the tree is undone.
      useChatStore.getState().deleteChat(treeId);
    },

    loadTree: (treeData: DecisionTree, replace: boolean) => {
      // NOTE: Always assign a new ID to avoid accidental overwrite old versions
      const treeId = replace ? treeData.id : nanoid(12);
      set(
        (state) => {
          // QUESTION: should do something about duplicate tree names?
          const loadedTree: DecisionTree = {
            ...treeData,
            id: treeId,
            // QUESTION: is it conventional to update these dates on load?
            updatedAt: new Date().toISOString(),
          };
          state.trees[treeId] = loadedTree;
          state.currentTreeId = treeId;
          state.display.lastEditedProbability = null;
          // NOTE: show the canvas, so that React Flow renders and measures the
          // nodes of the loaded tree. An arrange of nodes that have not been
          // measured uses DEFAULT_NODE_HEIGHT, see layout.ts.
          state.display.showHistogram = false;
          state.display.showIssues = false;
          return state;
        },
        undefined,
        { type: "loadTree", treeName: treeData.name, replace },
      );
      return treeId;
    },

    setCurrentTree: (treeId: string) => {
      set(
        (state) => {
          // Clear selections in current tree before switching
          if (state.currentTreeId) {
            const currentTree = state.trees[state.currentTreeId];
            if (currentTree) {
              // Clear node and edge selections
              clearSelections(currentTree);
            }
          }

          // Clear any display settings
          // TODO: this also turns off Calculate, see showEVs, so a user who
          // is comparing the expected values of two trees has to turn it on
          // again after every switch. Needs some thinking. Either keep
          // Calculate on across trees, and reset only what belongs to one
          // tree, like lastEditedProbability. Or keep the display of each
          // tree with the tree, so that a tree comes back in the view it was
          // left in: Calculate, and the canvas, histogram or issues. See also
          // loadTree, which resets less than this does, and the TODO in
          // builder/page.tsx about the active view in the hash of the URL,
          // because a share link would then have to say which view to open.
          state.display = {};

          // Switch to new tree
          state.currentTreeId = treeId;
          return state;
        },
        undefined,
        { type: "setCurrentTree", treeId },
      );
    },

    duplicateTree: (treeId: string, newName: string) => {
      const newTreeId = nanoid(12);
      set(
        (state) => {
          const sourceTree = state.trees[treeId];
          if (sourceTree) {
            state.trees[newTreeId] = {
              ...sourceTree,
              id: newTreeId,
              name: newName,
              // QUESTION: is it conventional to update these dates on duplicate?
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            state.currentTreeId = newTreeId;
          }
          return state;
        },
        undefined,
        { type: "duplicateTree", treeId, newName },
      );
      return newTreeId;
    },

    updateTreeData: (treeData: DecisionTreeUpdatableProperties) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            toPairs(treeData).forEach(([key, value]) => {
              if (value !== undefined) {
                // @ts-expect-error - Dynamic assignment is safe here since keys are from DecisionTreeUpdatableProperties
                tree[key] = value;
              }
            });
          }),
        undefined,
        { type: "updateTreeData", updates: treeData },
      );
    },

    // NOTE: what the AI detected the tree to be about. Not an edit of the
    // user, so not an undo step and no new date, see selectUndoableState.
    setContentDomain: (treeId: string, contentDomain: ContentDomain) => {
      set(
        (state) => {
          const tree = state.trees[treeId];
          if (!tree) {
            warnItemNotFound("Tree", treeId);
            return state;
          }
          tree.contentDomain = contentDomain;
          return state;
        },
        undefined,
        { type: "setContentDomain", treeId, contentDomain },
      );
    },

    replaceVariables: (
      newVariables: Array<Omit<Variable, "value"> & { value: string }>,
      scope: Variable["scope"],
    ) => {
      const filteredVariables = newVariables
        .filter(({ name }) => name.trim()) // remove empty named variables
        .map(({ name, value }) => {
          const numValue = parseFloat(value.trim() || "0"); // replace '' with 0
          if (Number.isFinite(numValue)) {
            return {
              name: name.trim(),
              value: numValue,
              scope: scope,
            };
          }
          return null;
        })
        .filter((v) => v !== null);

      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            tree.variables = (tree.variables ?? [])
              .filter((v) => v.scope !== scope)
              .concat(filteredVariables);
          }),
        undefined,
        { type: "replaceVariables", variables: filteredVariables },
      );
    },

    onNodesChange(changes) {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            // NOTE: not for a selection or a measurement, which are not edits,
            // and not for each frame of a drag, only for its end, because the
            // list of trees in the side panel renders again for a new date
            if (
              changes.some(
                (change) =>
                  change.type !== "select" &&
                  change.type !== "dimensions" &&
                  !(change.type === "position" && change.dragging),
              )
            ) {
              touchTree(tree);
            }
            // TODO: React Flow 13 passes a NodeChangeset class instead of a
            // NodeChange[] array. Update applyNodeChanges and changes.length.
            const updatedNodesArray = applyNodeChanges(
              changes,
              values(tree.nodes),
            );
            tree.nodes = keyBy(updatedNodesArray, (node) => node.id);
          }),
        undefined,
        { type: "onNodesChange", changesCount: changes.length },
      );
    },

    onEdgesChange(changes) {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            if (changes.some((change) => change.type !== "select")) {
              touchTree(tree);
            }
            // TODO: React Flow 13 passes an EdgeChangeset class instead of an
            // EdgeChange[] array. Update changes.forEach, applyEdgeChanges and
            // changes.length.
            // NOTE: Special case: Delete any ghost nodes when their arrow edges
            // are removed.
            changes.forEach((change) => {
              if (change.type === "remove") {
                const edge = tree.edges[change.id];
                if (
                  edge?.type === "arrow" &&
                  tree.nodes[edge.target]?.type === "ghost"
                ) {
                  delete tree.nodes[edge.target];
                }
              }
            });

            const updatedEdgesArray = applyEdgeChanges(
              changes,
              values(tree.edges),
            );
            tree.edges = keyBy(updatedEdgesArray, (edge) => edge.id);
          }),
        undefined,
        { type: "onEdgesChange", changesCount: changes.length },
      );
    },

    onConnect: (connection) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const { source: fromNodeId, target: nodeId } = connection;
            clearSelections(tree);
            const newEdge = createEdge(fromNodeId, nodeId);
            const updatedEdgesArray = addEdge(newEdge, values(tree.edges));
            tree.edges = keyBy(updatedEdgesArray, (edge) => edge.id);
          }),
        undefined,
        {
          type: "onConnect",
          source: connection.source,
          target: connection.target,
        },
      );
    },

    updateNodeData: (id, nodeData) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const node = tree.nodes[id];
            if (node) {
              node.data = { ...node.data, ...nodeData };
            } else {
              warnItemNotFound("Node", id, "data update");
            }
          }),
        undefined,
        { type: "updateNodeData", id, nodeData },
      );
    },

    updateEdgeData: (id, edgeData) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const edge = tree.edges[id];
            if (edge) {
              if (
                edgeData &&
                "probabilityExpr" in edgeData &&
                edgeData.probabilityExpr !== edge.data?.probabilityExpr
              ) {
                state.display.lastEditedProbability = {
                  treeId: tree.id,
                  edgeId: id,
                };
              }
              edge.data = {
                ...edge.data,
                ...edgeData,
              };
            } else {
              warnItemNotFound("Edge", id, "data update");
            }
          }),
        undefined,
        { type: "updateEdgeData", edgeId: id, updates: edgeData },
      );
    },

    updateNoteProperties: (
      id: string,
      properties: Pick<AppNode, "width" | "height">,
    ) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const node = tree.nodes[id];
            if (node) {
              Object.assign(node, properties);
            } else {
              warnItemNotFound("Node", id, "note properties update");
            }
          }),
        undefined,
        { type: "updateNoteProperties", id, properties },
      );
    },

    balanceEdgeProbability(id, significantDigits = 6) {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const targetEdge = tree.edges[id];
            if (!targetEdge) {
              warnItemNotFound("Edge", id, "balance edge probability");
              return;
            }

            // Find all sibling edges (edges from the same source node)
            const siblingEdges = values(tree.edges).filter(
              (edge) => edge.source === targetEdge.source,
            );

            // Calculate sum of existing probabilities excluding the current edge
            const existingProbabilitySum = siblingEdges
              .filter((edge) => edge.id !== id)
              .reduce((sum, edge) => {
                const computeEdge = toComputeEdge(edge, tree.variables);
                const probability = computeEdge.data?.probability;
                return sum + (probability ?? 0);
              }, 0);

            // Set the remaining probability for the target edge
            const balancedProbability = Math.max(
              0,
              // NOTE: rounding can leave the total off from 1 by up to
              // 0.5 * 10^-significantDigits, like 0.9999997 or 1.0000003 when
              // a sibling is 1/3. That's within the warning tolerance of
              // selectShouldShowProbabilityWarning, and negligible for EVs.
              round(1.0 - existingProbabilitySum, significantDigits),
            );

            const edge = tree.edges[id];
            if (edge && edge.data) {
              edge.data.probabilityExpr = balancedProbability.toString();
            } else {
              warnItemNotFound("Edge", id, "data update");
            }
          }),
        undefined,
        { type: "balanceEdgeProbability", id },
      );
    },

    copy: (stripData = false) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            // NOTE: important to cloneDeep to avoid reference issues!
            let copiedNodes = cloneDeep(
              values(tree.nodes).filter((node) => node.selected),
            );
            let copiedEdges = cloneDeep(
              values(tree.edges).filter((edge) => edge.selected),
            );

            if (stripData) {
              copiedNodes = copiedNodes.map((node) => ({
                ...node,
                data: {},
              }));

              copiedEdges = copiedEdges.map((edge) => ({
                ...edge,
                data: {},
              }));
            }

            state.clipboard = {
              nodes: copiedNodes,
              edges: copiedEdges,
            };
          }),
        undefined,
        { type: "copy", stripData },
      );
    },

    paste: (position?: { x: number; y: number }, replaceNodeId?: string) => {
      const { clipboard } = get();
      if (!clipboard) return;

      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            const PASTE_OFFSET = 50;
            const nodeIdMap = new Map<string, string>();

            // Check if exactly one node is selected for replacement
            const selectedNodes = values(tree.nodes).filter(
              (node) => node.selected,
            );
            const targetNode = replaceNodeId
              ? tree.nodes[replaceNodeId]
              : selectedNodes.length === 1
                ? selectedNodes[0]
                : undefined;
            if (replaceNodeId && !targetNode) {
              warnItemNotFound("Node", replaceNodeId, "paste");
              return;
            }
            if (targetNode && clipboard.nodes.length === 0) {
              // An empty node selection must not replace the target.
              console.warn(
                "[EVTree] Copy at least one node to paste onto a node.",
              );
              return;
            }
            const copiedNodeIds = new Set(
              clipboard.nodes.map((node) => node.id),
            );
            const pasteRoot = getPasteRootNode(
              clipboard.nodes,
              clipboard.edges,
            );

            // NOTE: pasting a copy of a node onto itself is a no-op, like
            // right after copying a node, which stays selected
            if (targetNode && targetNode.id === pasteRoot?.id) {
              return;
            }
            const incomingBranches = clipboard.edges.filter(
              (edge) =>
                edge.type !== "arrow" &&
                !copiedNodeIds.has(edge.source) &&
                copiedNodeIds.has(edge.target),
            );
            const isAttachingBranches =
              !!targetNode && incomingBranches.length > 0;
            if (
              isAttachingBranches &&
              targetNode.type !== "chance" &&
              targetNode.type !== "decision"
            ) {
              // Terminal nodes cannot have children.
              console.warn(
                "[EVTree] Branches can only be pasted onto a chance or decision node.",
              );
              return;
            }

            // Clear selections
            // NOTE: after the pastes above that do nothing
            touchTree(tree);
            clearSelections(tree);

            if (isAttachingBranches && targetNode) {
              const anchor = clipboard.nodes.find(
                (node) => node.id === incomingBranches[0]!.target,
              )!;
              const incomingBranchIds = new Set(
                incomingBranches.map((edge) => edge.id),
              );
              const isCollapsed = values(tree.edges).some(
                (edge) =>
                  edge.type !== "arrow" &&
                  edge.source === targetNode.id &&
                  tree.nodes[edge.target]?.hidden,
              );
              const descendants = collectSubtreeNodeIds(tree, targetNode.id);
              let pasteY = targetNode.position.y;
              if (descendants.size > 1) {
                for (const id of descendants) {
                  const node = tree.nodes[id];
                  if (id !== targetNode.id && node && !node.hidden) {
                    pasteY = Math.max(pasteY, node.position.y + 150);
                  }
                }
              }
              const minCopiedY = clipboard.nodes.reduce(
                (minY, node) => Math.min(minY, node.position.y),
                anchor.position.y,
              );

              clipboard.nodes.forEach((clipboardNode) => {
                const newNode = cloneNode(clipboardNode, {
                  x:
                    targetNode.position.x +
                    216 +
                    clipboardNode.position.x -
                    anchor.position.x,
                  y: pasteY + clipboardNode.position.y - minCopiedY,
                });
                if (isCollapsed) {
                  newNode.hidden = true;
                  newNode.selected = false;
                }
                tree.nodes[newNode.id] = newNode;
                nodeIdMap.set(clipboardNode.id, newNode.id);
              });

              clipboard.edges.forEach((clipboardEdge) => {
                const newTargetId = nodeIdMap.get(clipboardEdge.target);
                const newSourceId =
                  nodeIdMap.get(clipboardEdge.source) ??
                  (incomingBranchIds.has(clipboardEdge.id)
                    ? targetNode.id
                    : undefined);
                if (!newTargetId) return;
                if (newSourceId) {
                  const newEdge = cloneEdge(
                    clipboardEdge,
                    newSourceId,
                    newTargetId,
                  );
                  if (isCollapsed) {
                    newEdge.hidden = true;
                    newEdge.selected = false;
                  }
                  tree.edges[newEdge.id] = newEdge;
                }
              });
            } else if (targetNode) {
              const nodeToReplace = targetNode;

              // Get the position and incoming edge info BEFORE deletion
              const replacementPosition = nodeToReplace.position;
              const nodeToIncomingEdgeMap = getNodeToIncomingEdgeMap(
                tree.edges,
              );
              const incomingEdgeId = nodeToIncomingEdgeMap[nodeToReplace.id];
              const incomingEdge = incomingEdgeId
                ? tree.edges[incomingEdgeId]
                : null;

              // NOTE: the incoming edge is deleted with the subtree, then
              // recreated below from the saved incomingEdge to connect the
              // first pasted node
              deleteSubTreeHelper(tree, nodeToReplace.id);

              // Paste nodes at the replacement position
              clipboard.nodes.forEach((clipboardNode) => {
                // Root goes to the exact replacement position, others keep
                // their position relative to the root
                const position = {
                  x:
                    replacementPosition.x +
                    (clipboardNode.position.x - pasteRoot!.position.x),
                  y:
                    replacementPosition.y +
                    (clipboardNode.position.y - pasteRoot!.position.y),
                };
                const newNode = cloneNode(clipboardNode, position);
                tree.nodes[newNode.id] = newNode;
                nodeIdMap.set(clipboardNode.id, newNode.id);
              });

              // Paste edges
              clipboard.edges.forEach((clipboardEdge) => {
                const newSourceId = nodeIdMap.get(clipboardEdge.source);
                const newTargetId = nodeIdMap.get(clipboardEdge.target);

                if (newSourceId && newTargetId) {
                  const newEdge = cloneEdge(
                    clipboardEdge,
                    newSourceId,
                    newTargetId,
                  );
                  tree.edges[newEdge.id] = newEdge;
                }
              });

              // Connect the pasted root to the incoming edge if it existed
              if (incomingEdge && pasteRoot) {
                const firstPastedNodeId = nodeIdMap.get(pasteRoot.id);
                if (firstPastedNodeId) {
                  clearSelections(tree);
                  const reconnectionEdge = createEdge(
                    incomingEdge.source,
                    firstPastedNodeId,
                    true,
                    incomingEdge.data,
                  );
                  tree.edges[reconnectionEdge.id] = reconnectionEdge;
                  // QUESTION: Also arrange the new subtree?
                }
              }
            } else {
              // Normal paste behavior - clear selections and paste with offset or explicit position

              let pasteOffsetX = PASTE_OFFSET;
              let pasteOffsetY = PASTE_OFFSET;

              if (position && pasteRoot) {
                // If position is provided, calculate offset to place the root at that position
                pasteOffsetX = position.x - pasteRoot.position.x;
                pasteOffsetY = position.y - pasteRoot.position.y;
              }

              // First pass: create nodes with offset positions and build ID mapping
              clipboard.nodes.forEach((clipboardNode) => {
                const nodePosition = {
                  x: clipboardNode.position.x + pasteOffsetX,
                  y: clipboardNode.position.y + pasteOffsetY,
                };
                const newNode = cloneNode(clipboardNode, nodePosition);
                tree.nodes[newNode.id] = newNode;
                nodeIdMap.set(clipboardNode.id, newNode.id);
              });

              // Second pass: create edges with updated source/target IDs
              clipboard.edges.forEach((clipboardEdge) => {
                const newSourceId = nodeIdMap.get(clipboardEdge.source);
                const newTargetId = nodeIdMap.get(clipboardEdge.target);

                if (newSourceId && newTargetId) {
                  const newEdge = cloneEdge(
                    clipboardEdge,
                    newSourceId,
                    newTargetId,
                  );
                  tree.edges[newEdge.id] = newEdge;
                }
              });
            }
          }),
        undefined,
        { type: "paste" },
      );
    },

    reset: () => {
      const { currentTreeId } = get();
      if (!currentTreeId) {
        warnNoCurrentTree("reset");
        return;
      }

      set(
        (state) => ({
          ...state,
          trees: initialTrees,
          clipboard: { nodes: [], edges: [] },
          display: { ...state.display, lastEditedProbability: null },
        }),
        undefined,
        { type: "reset" },
      );
    },

    createNodeAt: (position, nodeType) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            clearSelections(tree);
            const newNode = createNode(position, nodeType);
            tree.nodes[newNode.id] = newNode;
          }),
        undefined,
        { type: "createNodeAt", nodeType, position },
      );
    },

    createNodeAtFrom: (position, fromNodeId, nodeType = "chance") => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            addChildNodeHelper(tree, position, fromNodeId, nodeType);
          }),
        undefined,
        { type: "createNodeAtFrom", position, fromNodeId, nodeType },
      );
    },

    insertNodeBefore: (nodeId, nodeType) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const node = tree.nodes[nodeId];
            if (!node) {
              warnItemNotFound("Node", nodeId, "insert node");
              return;
            }

            const incomingEdgeMap = getNodeToIncomingEdgeMap(tree.edges);
            const incomingEdgeId = incomingEdgeMap[nodeId];
            const incomingEdge = incomingEdgeId
              ? tree.edges[incomingEdgeId]
              : undefined;
            let rootId = getRootNodeId(tree, nodeId);
            if (!tree.nodes[rootId]) {
              warnItemNotFound("Node", rootId, "insert node");
              return;
            }

            clearSelections(tree);
            const newNode = createNode(
              {
                x: node.position.x - 250,
                y: node.position.y,
              },
              nodeType,
            );
            tree.nodes[newNode.id] = newNode;

            if (incomingEdge) {
              const rewiredEdge = cloneEdge(
                incomingEdge,
                incomingEdge.source,
                newNode.id,
              );
              rewiredEdge.selected = false;
              delete tree.edges[incomingEdge.id];
              tree.edges[rewiredEdge.id] = rewiredEdge;
              if (
                state.display.lastEditedProbability?.treeId === tree.id &&
                state.display.lastEditedProbability.edgeId === incomingEdge.id
              ) {
                state.display.lastEditedProbability.edgeId = rewiredEdge.id;
              }
            } else {
              rootId = newNode.id;
            }

            const newEdge = createEdge(newNode.id, nodeId, false);
            tree.edges[newEdge.id] = newEdge;
            arrangeSubtreeHelper(tree, rootId);
          }),
        undefined,
        { type: "insertNodeBefore", nodeId, nodeType },
      );
    },

    createGhostNodeWithArrow: (fromNodeId, position, sourceHandle) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            clearSelections(tree);
            // Create a ghost node at the drop position
            const ghostNode = createNode(position, "ghost", false);
            // Mark it as a ghost node so we can style it differently
            // ghostNode.draggable = false;
            // ghostNode.selectable = false;

            // Create an arrow edge from the source note to the ghost node
            const arrowEdge = createEdge(
              fromNodeId,
              ghostNode.id,
              false,
              {},
              "arrow",
            );

            // Set the source handle if provided
            if (sourceHandle) {
              arrowEdge.sourceHandle = sourceHandle;
            }

            tree.nodes[ghostNode.id] = ghostNode;
            tree.edges[arrowEdge.id] = arrowEdge;
          }),
        undefined,
        { type: "createGhostNodeWithArrow", fromNodeId, position },
      );
    },

    arrange: (rightAligned = false) => {
      withArrangeAnimation(() =>
        set(
          (state) =>
            withCurrentTree(state, (tree) => {
              touchTree(tree);
              getRootNodeIds(tree.nodes, tree.edges).forEach((rootId) => {
                arrangeSubtreeHelper(tree, rootId, rightAligned);
              });
            }),
          undefined,
          { type: "arrange", rightAligned },
        ),
      );
    },

    arrangeSubtree: (nodeId: string, rightAligned = false) => {
      withArrangeAnimation(() =>
        set(
          (state) =>
            withCurrentTree(state, (tree) => {
              touchTree(tree);
              arrangeSubtreeHelper(tree, nodeId, rightAligned);
            }),
          undefined,
          { type: "arrangeSubtree", nodeId, rightAligned },
        ),
      );
    },

    toggleNodeCollapse: (nodeId: string) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const parentToChildMap = getParentToChildNodeMap(tree.edges);
            const nodeToIncomingEdgeMap = getNodeToIncomingEdgeMap(tree.edges);

            // Check if any children exist to determine if we should collapse or expand
            const children = parentToChildMap[nodeId] ?? [];
            if (children.length === 0) return; // No children to collapse/expand

            // Determine toggle state based on first child's current hidden state
            const shouldHide = !tree.nodes[children[0]!]?.hidden;

            const toggleDescendants = (currentNodeId: string) => {
              const nodeChildren = parentToChildMap[currentNodeId] ?? [];
              nodeChildren.forEach((childNodeId) => {
                tree.nodes[childNodeId]!.hidden = shouldHide;
                const incomingEdgeId = nodeToIncomingEdgeMap[childNodeId];
                tree.edges[incomingEdgeId!]!.hidden = shouldHide;
                toggleDescendants(childNodeId);
              });
            };

            toggleDescendants(nodeId);
          }),
        undefined,
        { type: "toggleNodeCollapse", nodeId },
      );
    },

    convertNode: (nodeId: string, newNodeType: NodeType) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const node = tree.nodes[nodeId];
            if (!node) {
              warnItemNotFound("Node", nodeId, "convert node");
              return;
            }

            // Update the node type while preserving all other properties
            const updatedNode: AppNode = {
              ...node,
              type: newNodeType,
            };

            tree.nodes[nodeId] = updatedNode;
          }),
        undefined,
        { type: "convertNode", nodeId, newNodeType },
      );
    },

    selectSubtree: (nodeId: string) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            const rootNode = tree.nodes[nodeId];
            if (!rootNode) {
              warnItemNotFound("Node", nodeId, "select subtree");
              return;
            }

            clearSelections(tree);

            const parentToChildMap = getParentToChildNodeMap(tree.edges);
            const nodeToIncomingEdgeMap = getNodeToIncomingEdgeMap(tree.edges);

            const selectDescendants = (currentNodeId: string) => {
              const children = parentToChildMap[currentNodeId] ?? [];
              children.forEach((childNodeId) => {
                selectDescendants(childNodeId);
              });
              // NOTE: don't select incoming edge to the root itself. A copied
              // incoming edge makes paste attach the subtree as a new branch
              // instead of replacing the target node, which would change
              // "Copy Subtree" in ContextMenu. To copy a branch with its
              // probability, shift-click the incoming edge too.
              if (currentNodeId !== nodeId) {
                tree.edges[nodeToIncomingEdgeMap[currentNodeId]!]!.selected =
                  true;
              }
              tree.nodes[currentNodeId]!.selected = true;
            };

            selectDescendants(nodeId);
          }),
        undefined,
        { type: "selectSubtree", nodeId },
      );
    },

    deleteSubTree: (nodeId: string) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            deleteSubTreeHelper(tree, nodeId);
          }),
        undefined,
        { type: "deleteSubtree", nodeId },
      );
    },

    // NOTE: the React Flow built-in delete key is routed here via
    // onBeforeDelete in MainTreeView.tsx, for one undo step
    deleteSelected: () => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            // Delete subtrees of all selected nodes to ensure valid tree where
            // all edges are connecting
            values(tree.nodes)
              .filter((node) => node.selected)
              .forEach((node) => deleteSubTreeHelper(tree, node.id));

            // Delete edges individually
            // TODO: React Flow 13 changesets replace EdgeChange[] arrays. Check
            // that applyEdgeChanges still accepts this, or delete from
            // tree.edges directly.
            const edgeChanges: EdgeChange<AppEdge>[] = values(tree.edges)
              .filter((edge) => edge.selected)
              .map((edge) => ({
                type: "remove",
                id: edge.id,
              }));
            tree.edges = keyBy(
              applyEdgeChanges(edgeChanges, values(tree.edges)),
              (edge) => edge.id,
            );
          }),
        undefined,
        {
          type: "deleteSelected",
        },
      );
    },

    connectToNearestNode: (nodeId: string) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            const selectedNode = tree.nodes[nodeId];
            if (!selectedNode) {
              warnItemNotFound("Node", nodeId, "connect to nearest node");
              return;
            }

            const nodeToIncomingEdgeMap = getNodeToIncomingEdgeMap(tree.edges);
            // Node already has an incoming edge, cannot connect
            if (nodeToIncomingEdgeMap[selectedNode.id]) {
              console.warn("[EVTree] Node already has an incoming connection");
              return;
            }

            const nearestNode = findNearestUpstreamNode(
              tree.nodes,
              selectedNode,
            );

            if (!nearestNode) {
              console.warn("[EVTree] No suitable upstream node found");
              return;
            }

            clearSelections(tree);
            const newEdge = createEdge(nearestNode.id, selectedNode.id);

            tree.edges[newEdge.id] = newEdge;
          }),
        undefined,
        { type: "connectToNearestNode", nodeId },
      );
    },

    showEVs: (showPathEVs?: boolean) => {
      set(
        (state) => {
          // NOTE: see ToolbarButton for available combinations
          if (
            // button click with selected option
            showPathEVs !== undefined &&
            showPathEVs !== state.display.showPathEVs
          ) {
            state.display.showPathEVs = showPathEVs;
            if (!state.display.showEVs) {
              state.display.showEVs = true;
            }
          } else {
            // hotkey toggle
            state.display.showEVs = !state.display.showEVs;
          }
          return state;
        },
        undefined,
        { type: "showEVs", showPathEVs },
      );
    },

    showHistogram: () => {
      set(
        (state) => {
          state.display.showHistogram = !state.display.showHistogram;
          state.display.showIssues = false;
          return state;
        },
        undefined,
        { type: "showHistogram" },
      );
    },

    showIssues: () => {
      set(
        (state) => {
          state.display.showIssues = !state.display.showIssues;
          state.display.showHistogram = false;
          return state;
        },
        undefined,
        { type: "showIssues" },
      );
    },

    // NOTE: for selecting a node from outside the canvas, like the issues view,
    // so that the side panel shows its properties
    selectNode: (nodeId) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            clearSelections(tree);
            const node = tree.nodes[nodeId];
            if (node) {
              node.selected = true;
            }
          }),
        undefined,
        { type: "selectNode", nodeId },
      );
    },

    // NOTE: the same, for a branch
    selectEdge: (edgeId) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            clearSelections(tree);
            const edge = tree.edges[edgeId];
            if (edge) {
              edge.selected = true;
            }
          }),
        undefined,
        { type: "selectEdge", edgeId },
      );
    },

    // NOTE: for the tools of the chat with AI, see chat-tools.ts. An edit by
    // the AI is often of several parts, like new probabilities for every
    // branch of a node, and has to be one undo step.
    editCurrentTree: (edit, type) => {
      set(
        (state) =>
          withCurrentTree(state, (tree) => {
            touchTree(tree);
            edit(tree);
          }),
        undefined,
        { type },
      );
    },
  })),
  // NOTE: shallow, not deep isEqual, as the default for all selectors. Most
  // selectors return primitives, and immer keeps unchanged nodes and edges as
  // the same objects, so shallow is enough for arrays like selectCurrentNodes.
  // Deep isEqual would walk every node for every subscriber on every update,
  // like each frame of a drag. Pass isEqual per call for selectors that build
  // new nested objects, see LeftSidePanel and Histogram. The `measured` updates
  // from onNodesChange are real changes that React Flow needs, so no equality
  // fn should skip them.
  shallow,
);

// TODO: consider more 3rd party libs like shared-zustand for sharing across tabs
// from https://zustand.docs.pmnd.rs/integrations/third-party-libraries

// NOTE: see https://github.com/Albert-Gao/auto-zustand-selectors-hook
export const useTreeStore = createSelectorFunctions(
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore - see note in middlewares above
  useTreeStoreBase,
) as typeof useTreeStoreBase & ZustandFuncSelectors<TreeStoreState>;

function withCurrentTree(
  state: TreeStoreState,
  callback: (tree: DecisionTree) => void,
): TreeStoreState {
  const { currentTreeId } = state;
  if (!currentTreeId) {
    warnNoCurrentTree();
    return state;
  }
  const tree = state.trees[currentTreeId];
  if (tree) {
    callback(tree);
  } else {
    warnItemNotFound("Tree", currentTreeId);
  }
  return state;
}

type UndoableState = ReturnType<typeof selectUndoableState>;

/**
 * Sets the date of the last update of a tree to now. Called by each
 * operation of the store that edits a tree, and not by one that only selects
 * in it.
 *
 * NOTE: an operation that is added and edits a tree has to call this too.
 *
 * NOTE: while the undo history is held, the date is not set until it is taken
 * up again, see heldTreeIds.
 *
 * NOTE: there was a handler here that set the date whenever a change was
 * saved to the undo history, in place of a call in each operation. It never
 * set a date, because it got a copy of the tree, see selectUndoableState.
 *
 * NOTE: the list of trees in the side panel is sorted by these dates, see
 * LeftSidePanel.tsx.
 */
function touchTree(tree: DecisionTree) {
  if (heldState) {
    heldTreeIds.add(tree.id);
    return;
  }
  // QUESTION: use dayjs for timestamps?
  tree.updatedAt = new Date().toISOString();
}

/**
 * The trees that were edited while the undo history was held, see
 * pauseTreeHistory. Their dates are set when it is taken up again.
 *
 * NOTE: as with the undo step, so that a drag, which edits the tree on every
 * frame, or typing in a field, on every key, sets the date once, at its end.
 * The list of trees in the side panel renders again for every new date.
 */
const heldTreeIds = new Set<string>();

/**
 * Goes back or forward in the undo history, and keeps the dates of the last
 * update of the trees.
 *
 * NOTE: the dates are not part of the undoable state, so that a new date is
 * not an undo step, see selectUndoableState. Hence an undo or a redo brings
 * back every tree with no date, and the dates are put back here. The same for
 * what a tree is about, see setContentDomain. The current
 * tree gets a new date, when it is the same tree after as before, because the
 * step then changed it.
 */
function stepTreeHistory(step: "undo" | "redo") {
  resumeTreeHistory();
  const pastState = useTreeStoreBase.getState();
  useTreeStoreBase.temporal.getState()[step]();
  useTreeStoreBase.setState(
    (state) => {
      for (const tree of Object.values(state.trees)) {
        const pastTree = pastState.trees[tree.id];
        tree.updatedAt = pastTree?.updatedAt ?? tree.updatedAt;
        // NOTE: also not undoable, see setContentDomain
        tree.contentDomain = pastTree?.contentDomain ?? tree.contentDomain;
      }
      const tree = state.trees[state.currentTreeId ?? ""];
      if (tree && state.currentTreeId === pastState.currentTreeId) {
        touchTree(tree);
      }
    },
    undefined,
    { type: "keepTreeDates" },
  );
}

// The state from before the history was held, see pauseTreeHistory
let heldState: UndoableState | null = null;

/**
 * Holds the undo history, for something that updates the tree many times for
 * what is one edit to the user: a drag, which updates it on every frame, or
 * typing in a field, which updates it on every key. Follow with
 * resumeTreeHistory, which makes it one undo step.
 *
 * NOTE: this is the pattern of zundo for a drag, pause and resume. But a
 * resume alone would leave what happened meanwhile out of the history, and
 * the next undo would go back past it. So the state from before is kept
 * here, and saved to the history on resume.
 *
 * NOTE: anything else that changes the tree meanwhile is part of the same
 * step, like an edit by the AI that lands while a field has focus.
 *
 * NOTE: holding twice is the same as once, and resuming without a hold does
 * nothing, so the two do not have to be paired exactly. A drag or a field can
 * end without its event, like when a field is removed while it has focus.
 */
export function pauseTreeHistory() {
  if (heldState) {
    return;
  }
  heldState = selectUndoableState(useTreeStoreBase.getState());
  useTreeStoreBase.temporal.getState().pause();
}

/**
 * Takes up the undo history again after pauseTreeHistory, with one undo step
 * for everything that changed meanwhile. Returns whether it was held.
 */
export function resumeTreeHistory(): boolean {
  if (!heldState) {
    return false;
  }
  const pastState = heldState;
  heldState = null;
  const temporal = useTreeStoreBase.temporal.getState();
  temporal.resume();
  const currentState = selectUndoableState(useTreeStoreBase.getState());
  if (!isEqual(pastState, currentState)) {
    // NOTE: what the middleware calls after an update, with the state from
    // before it
    // @ts-expect-error - typed for the whole state, and gets the undoable part
    temporal._handleSet(pastState, undefined, currentState);
  }
  if (heldTreeIds.size > 0) {
    const treeIds = [...heldTreeIds];
    heldTreeIds.clear();
    useTreeStoreBase.setState(
      (state) => {
        for (const treeId of treeIds) {
          const tree = state.trees[treeId];
          if (tree) {
            touchTree(tree);
          }
        }
      },
      undefined,
      { type: "touchHeldTrees" },
    );
  }
  return true;
}

/**
 * Undoes the last edit to a tree.
 *
 * NOTE: after taking up the history, in case it is held, so that what was
 * done meanwhile is the step that is undone, and not the one before it
 */
export function undoTree() {
  stepTreeHistory("undo");
}

export function redoTree() {
  stepTreeHistory("redo");
}
