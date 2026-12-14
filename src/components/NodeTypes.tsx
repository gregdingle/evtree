import { ReactNode, useEffect, useState } from "react";

import { Handle, NodeProps, Position } from "@xyflow/react";

import { useShowEVs, useTreeCanvas } from "@/hooks/use-tree-canvas";
import { useTreeStore } from "@/hooks/use-tree-store";
import { normalizeTerminalValue, safeEvalExpr } from "@/lib/expectedValue";
import { AppNode } from "@/lib/node";
import {
  selectCollapsible,
  selectCurrentCurrency,
  selectCurrentRounding,
  selectCurrentTerminalValueDisplay,
  selectCurrentVariables,
  selectHasParentNode,
  selectNetExpectedValue,
  selectPathProbability,
  selectShowPathEVs,
} from "@/lib/selectors";
import { variablesToRecord } from "@/lib/variable";
import {
  formatCost,
  formatProbability,
  formatValue,
  isNumericEqual,
} from "@/utils/format";

import { InlineEdit } from "./InlineEdit";
import { GhostNode, NoteNode } from "./NoteNode";
import { WarningCircle } from "./WarningCircle";

//
// NOTE: adapted from example at
// https://codesandbox.io/p/sandbox/react-flow-node-shapes-k47gz?file=%2Fsrc%2Freact-flow-renderer%2Fstyles.css%3A17%2C1-24%2C1
// see also https://reactflow.dev/learn/customization/custom-nodes
// see also https://github.com/SilverDecisions/SilverDecisions/wiki/Gallery
//

interface BaseNodeProps {
  data: AppNode["data"];
  id: string;
  selected: boolean;
  children: ReactNode;
  isCollapsed: boolean;
  hasParent: boolean;
}

const BaseNode = ({
  children,
  id,
  selected,
  hasParent,
  data,
}: BaseNodeProps) => {
  const pathValue = useTreeStore((state) => selectNetExpectedValue(state, id));
  // NOTE: Responsive design! No toolbar for below medium size screens, so always showEVs
  const showEVs = useShowEVs();
  const { isStatic } = useTreeCanvas();
  const showPathEVs = useTreeStore(selectShowPathEVs);
  const currency = useTreeStore(selectCurrentCurrency);
  const rounding = useTreeStore(selectCurrentRounding);
  const isZeroProbability = useTreeStore(
    (state) => selectPathProbability(state, id) === 0,
  );

  const shouldShowPathEV = showEVs && (showPathEVs || !hasParent);
  const { updateNodeData } = useTreeStore.getState();

  return (
    <div
      className={`nopan group relative ${selected ? "cursor-move" : "cursor-pointer"} ${showEVs && isZeroProbability ? "opacity-50" : ""} z-10`}
    >
      {/*
        NOTE: no cost in a static view, where it would be over the label of the
        branch that leads to the node. The values in the view are net of it.
      */}
      {data.costExpr && !isStatic && (
        // NOTE: offsets above and below a node are in em, not rem, so that
        // they grow with the text, see the Label Size setting in TreeCanvas.tsx.
        // At the small size, 1em is 16px, which is what the rem values were.
        // TODO: consider making the cost text color red like the node itself to
        // signify negative value as opposed to green of expected value... on
        // the other hand, the expected value still shows as green when negative,
        // so maybe it's okay to leave the cost text in the default color for
        // now, or make both red when negative.
        <div className=" absolute top-[-1.625em] left-1/2 -translate-x-1/2 transform text-center whitespace-nowrap">
          <InlineEdit
            value={data.costExpr}
            onCommit={(value) => updateNodeData(id, { costExpr: value })}
            displayFormatter={(cost) => formatCost(cost, currency, rounding)}
          />
        </div>
      )}
      {children}
      {shouldShowPathEV && (
        <div
          // TODO: consider making the path EV text color red when negative. See
          // also TODO above about the cost text.
          className={`
            absolute
            left-1/2
            -translate-x-1/2
            transform
            border-green-500
            text-center
            whitespace-nowrap
            text-green-600 italic
            dark:text-green-400
            ${hasParent ? "" : "font-semibold"}
            ${hasParent ? "bottom-[-2em] border" : "bottom-[-2.25em] border-3"}
            rounded-md
            px-1
          `}
        >
          {pathValue === null
            ? "???"
            : formatValue(pathValue, currency, rounding)}
        </div>
      )}
    </div>
  );
};

const DecisionNode = ({ data, selected, id }: NodeProps<AppNode>) => {
  const { isCollapsed } = useTreeStore((state) => selectCollapsible(state, id));
  const hasParent = useTreeStore((state) => selectHasParentNode(state, id));
  return (
    <BaseNode
      data={data}
      id={id}
      selected={selected}
      isCollapsed={isCollapsed}
      hasParent={hasParent}
    >
      <div
        className={`
          bg-sky-400
          p-3.5
          ${selected ? "border-3 border-blue-500" : "border-3 border-sky-500"}
        `}
      >
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={!hasParent}
          className="opacity-0 group-hover:opacity-100"
        />
        <Handle
          type="source"
          position={Position.Right}
          className={
            isCollapsed
              ? "collapsed opacity-100" // NOTE: always show handle when collapsed, because that is the collapsed indicator
              : "opacity-0 group-hover:opacity-100"
          }
          isConnectable={isCollapsed ? false : true}
        />
      </div>
    </BaseNode>
  );
};

const ChanceNode = ({ data, selected, id }: NodeProps<AppNode>) => {
  const { isCollapsed } = useTreeStore((state) => selectCollapsible(state, id));
  const hasParent = useTreeStore((state) => selectHasParentNode(state, id));
  return (
    <BaseNode
      data={data}
      id={id}
      selected={selected}
      isCollapsed={isCollapsed}
      hasParent={hasParent}
    >
      <div
        className={`
          rounded-full
          bg-rose-400
        p-3.5
        ${selected ? "border-3 border-blue-500" : "border-3 border-rose-500"}
      `}
      >
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={!hasParent}
          // See https://reactflow.dev/learn/customization/handles#hiding-handles
          className={`opacity-0 group-hover:opacity-100 ${!hasParent ? "" : "invisible"}`}
        />
        <Handle
          type="source"
          position={Position.Right}
          className={
            isCollapsed
              ? "collapsed opacity-100"
              : "opacity-0 group-hover:opacity-100"
          }
          isConnectable={isCollapsed ? false : true}
        />
      </div>
    </BaseNode>
  );
};

const TerminalNode = ({ data, selected, id }: NodeProps<AppNode>) => {
  const { updateNodeData } = useTreeStore.getState();

  const pathProbability = useTreeStore((state) =>
    selectPathProbability(state, id),
  );
  const isZeroProbability = pathProbability === 0;
  const hasParent = useTreeStore((state) => selectHasParentNode(state, id));
  // NOTE: Responsive design! No toolbar for below medium size screens, so always showEVs
  const showEVs = useShowEVs();
  const showPathProbability = showEVs && pathProbability !== null;
  const variables = useTreeStore(selectCurrentVariables);

  const currency = useTreeStore(selectCurrentCurrency);
  const rounding = useTreeStore(selectCurrentRounding);
  const terminalValueDisplay = useTreeStore(selectCurrentTerminalValueDisplay);

  const pathValue = useTreeStore((state) => selectNetExpectedValue(state, id));
  const valueExpr = data.valueExpr;

  // QUESTION: consolidate isParseable and parsedValue logic?
  const [isParseable, setIsParseable] = useState(true);
  const [parsedValue, setParsedValue] = useState<number | null>(null);

  useEffect(() => {
    // NOTE: if value is unset, consider it parseable
    if (valueExpr === undefined) {
      // TODO: fix this lint error instead of suppressing it
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsParseable(true);
      setParsedValue(null);
    } else {
      const parsed = safeEvalExpr(
        valueExpr,
        variablesToRecord(variables, "value"),
        null,
      );
      if (parsed === null) {
        setIsParseable(false);
        setParsedValue(null);
      } else {
        setIsParseable(true);
        setParsedValue(parsed);
      }
    }
  }, [variables, valueExpr]);

  // NOTE: the value, and the path probability under it, are centered on the
  // middle of the triangle, which is 15px down and does not grow with the
  // text. The offsets in em grow with the text, see the Label Size setting in
  // TreeCanvas.tsx. At the small size, 1em is 16px, which gives -10px, 2px and
  // 16px, as these were in rem.
  const topOffset = showPathProbability
    ? "top-[calc(15px-1.5625em)]"
    : "top-[calc(15px-0.8125em)]";
  return (
    <div
      // QUESTION: should also "nodrag" when not selected?
      className={`nopan group relative ${selected ? "cursor-move" : "cursor-pointer"} ${showEVs && isZeroProbability ? "opacity-50" : ""}`}
    >
      <div className="relative">
        {/* Selection border triangle (outer) */}
        <div
          className={`
            absolute
            size-0
            border-y-19
            border-r-32
            border-l-0
            border-y-transparent
            border-l-transparent
            ${selected ? "border-r-blue-500" : "border-r-green-500"}
          `}
          style={{ top: "-4px", left: "-3px" }}
        />
        {/* Main triangle */}
        <div
          // NOTE: this wacky CSS creates the triangle shape
          className={`
            relative
            size-0
            border-y-15
            border-r-24
            border-l-0
            border-y-transparent
            border-r-green-400
            border-l-transparent
          `}
          style={{ left: "2px" }}
        />
      </div>
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={!hasParent}
        // See https://reactflow.dev/learn/customization/handles#hiding-handles
        className={`opacity-0 group-hover:opacity-100 ${!hasParent ? "" : "invisible"}`}
      />
      <div
        className={`absolute left-9 w-fit ${topOffset} z-10 flex items-center gap-1 whitespace-nowrap`}
      >
        <InlineEdit
          value={data.valueExpr}
          onCommit={(value) =>
            updateNodeData(id, {
              valueExpr:
                value === undefined
                  ? undefined
                  : normalizeTerminalValue(value, rounding),
            })
          }
          displayFormatter={() =>
            isParseable && pathValue !== null
              ? formatValue(
                  // QUESTION: also support terminalValueDisplay === 'formula' for displaying data.valueExpr?
                  terminalValueDisplay === "net" ? pathValue : parsedValue,
                  currency,
                  rounding,
                )
              : "???"
          }
          inputClassName="px-[3px] py-0 mt-0.5"
          displayClassName={
            // NOTE: show how the value is computed when evaluated value differs
            (isParseable &&
            pathValue !== null &&
            // QUESTION: used parsed value here?
            terminalValueDisplay === "net" &&
            // NOTE: do not italicize in common case of no difference
            !isNumericEqual(pathValue, valueExpr)
              ? "italic "
              : "") +
            // HACK: copied from InlineEdit defaultDisplayClassName
            "cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 px-1.5 py-0.5 -mx-1 rounded"
          }
          allowEmpty={true}
        >
          {!isParseable && (
            <WarningCircle tooltip="Incomplete value expression. Click to edit." />
          )}
        </InlineEdit>
      </div>
      {showPathProbability && (
        <div className={`absolute top-[calc(15px+0.0625em)] left-9 italic`}>
          {
            // NOTE: don't show the ??? placeholder for null pathProbability
            formatProbability(pathProbability, 1, "")
          }
        </div>
      )}
    </div>
  );
};

export const nodeTypes = {
  chance: ChanceNode,
  decision: DecisionNode,
  terminal: TerminalNode,
  note: NoteNode,
  ghost: GhostNode,
};
