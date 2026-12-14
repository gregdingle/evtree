import {
  BaseEdge,
  EdgeLabelRenderer,
  EdgeProps,
  Position,
  getStraightPath,
} from "@xyflow/react";

import { useShowEVs, useTreeCanvas } from "@/hooks/use-tree-canvas";
import { useTreeStore } from "@/hooks/use-tree-store";
import { AppEdge } from "@/lib/edge";
import { LABEL_MARGIN_PX, getStepPx } from "@/lib/edge-step";
import { getMaxLabelPx } from "@/lib/label-size";
import { convertProbabilityInputToDecimal } from "@/lib/percentage";
import {
  selectComputedProbability,
  selectHasDecisionNodeSource,
  selectIsLongStepSource,
  selectPathProbability,
  selectShouldShowProbabilityWarning,
} from "@/lib/selectors";
import { getSmoothStepPathWithAbsoluteStep } from "@/lib/smoothStepPath";
import { formatProbability } from "@/utils/format";

import { InlineEdit } from "./InlineEdit";
import { WarningCircle } from "./WarningCircle";

/**
 * @see https://reactflow.dev/learn/customization/edge-labels
 */
export function CustomEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
}: EdgeProps<AppEdge>) {
  const { label } = data ?? {};

  const { updateEdgeData, balanceEdgeProbability } = useTreeStore.getState();

  // Use computed probability instead of stored probability
  const computedProbability = useTreeStore((state) =>
    selectComputedProbability(state, id),
  );
  const isZeroProbability = useTreeStore(
    (state) => selectPathProbability(state, target) === 0,
  );

  // QUESTION: best significant digits for users? precision vs usability tradeoff?
  const significantDigits = 6;
  const shouldWarn = useTreeStore((state) =>
    selectShouldShowProbabilityWarning(state, id, significantDigits),
  );

  const hasDecisionNodeSource = useTreeStore((state) =>
    selectHasDecisionNodeSource(state, id),
  );

  // NOTE: Responsive design! No toolbar for below medium size screens, so always showEVs
  const showEVs = useShowEVs();
  const { withoutProbabilityIds, labelSize, isStatic } = useTreeCanvas();

  // NOTE: assumes the edge is always left to right
  // NOTE: short, unless the vertical segment would cross the value of a
  // terminal node, see getLongStepSourceIds. Always short in a static view,
  // like SubTreeView, where the nodes are not where they are in the tree, so
  // nothing is in the way.
  const isLongStepInTree = useTreeStore((state) =>
    selectIsLongStepSource(state, source),
  );
  const isLongStep = isLongStepInTree && !isStatic;
  const stepPositionPx = getStepPx(isLongStep, labelSize);
  const [edgePath, labelX, labelY, , offsetY] =
    getSmoothStepPathWithAbsoluteStep({
      sourceX,
      sourceY,
      sourcePosition: Position.Right,
      targetX,
      targetY,
      targetPosition: Position.Left,
      stepPositionPx,
      borderRadius: 20, // increase from default of 5
    });
  // HACK: Adjust the default label position when at stepPosition > 0 from the
  // vertical segment to the horizontal. When the edge is not left-to-right,
  // which should never happen, simply revert.
  // TODO: contribute this upstream to xyflow
  const isLeftToRight = sourceX < targetX;
  const midPointX = (targetX - sourceX) / 2;
  const adjY = isLeftToRight ? (labelY > sourceY ? offsetY : -offsetY) : 0;
  // Adjust X position to keep labels on horizontal segment
  // With absolute step positioning, we can use stepPositionPx directly
  const adjX = isLeftToRight ? Math.min(midPointX, stepPositionPx / 2) : 0;
  const translateX = labelX + adjX;

  // Simplified transforms now that we use absolute positioning
  const transformProb = `translate(-50%, -50%) translate(${translateX}px, ${labelY + adjY}px)`;
  const transformLabel = `translate(-50%, -100%) translate(${translateX}px, ${labelY + adjY}px)`;

  // NOTE: as wide as the segment after the elbow, which the label is centered
  // on, less a margin on each side, so that it does not touch the vertical
  // segment, which is at the long step for some nodes. 30px min to fit the
  // "???" placeholder. No wider than getMaxLabelPx, so that a long label
  // wraps on a long edge too.
  const labelWidth = Math.max(
    30,
    Math.min(
      getMaxLabelPx(labelSize),
      targetX - sourceX - stepPositionPx - 2 * LABEL_MARGIN_PX,
    ),
  );

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        // NOTE Tailwind: use ! to override inline/preceding stroke
        className={`${selected ? "stroke-blue-500!" : "stroke-slate-400!"} ${showEVs && isZeroProbability ? "opacity-50" : ""}`}
        style={{
          strokeLinecap: "round",
          strokeWidth: 3,
        }}
      />
      <EdgeLabelRenderer>
        <div className="nopan leading-tight">
          <div
            style={{
              transform: transformLabel,
              pointerEvents: "all",
              maxWidth: `${labelWidth}px`,
            }}
            className={`absolute -top-0.5 z-10 text-center ${showEVs && isZeroProbability ? "opacity-50" : ""}`}
          >
            <InlineEdit
              value={label}
              onCommit={(value) => updateEdgeData(id, { label: value })}
              displayFormatter={() => label || "???"}
              placeholder="???"
              multiline={true}
              // NOTE: never more than 3 lines, however long the label, see
              // widenColumnsForLabels in layout.ts, which makes room for 2
              isClamped={true}
              inputStyle={{ width: `${labelWidth}px` }}
              displayStyle={{ width: `${labelWidth}px` }}
            />
          </div>
          <div
            style={{
              transform: transformProb,
              pointerEvents: "all",
            }}
            className={`absolute top-4 z-10 text-center ${showEVs && isZeroProbability ? "opacity-50" : ""} ${withoutProbabilityIds.has(id) ? "hidden" : ""}`}
          >
            {hasDecisionNodeSource ? (
              showEVs && (
                <div
                  className="rounded py-0.5 italic dark:hover:bg-gray-700"
                  style={{ width: `${labelWidth}px` }}
                >
                  {formatProbability(computedProbability, 0, "???", "")}
                </div>
              )
            ) : (
              <div className="py-0.5" style={{ width: `${labelWidth}px` }}>
                <InlineEdit
                  value={data?.probabilityExpr}
                  onCommit={(value) => {
                    // QUESTION: should the right-side input work the same way?
                    updateEdgeData(id, {
                      probabilityExpr: convertProbabilityInputToDecimal(value),
                    });
                  }}
                  displayFormatter={() =>
                    formatProbability(computedProbability, 0, "??%", "")
                  }
                  placeholder="??%"
                  inputClassName="px-px py-0.5 text-center"
                  inputStyle={{ width: `${labelWidth}px` }}
                  displayStyle={{ width: `${labelWidth}px` }}
                >
                  {shouldWarn ? (
                    <WarningCircle
                      // NOTE: it doesn't always fix in one click: if the sum of
                      // other probabilities is >1, clicking this only sets it
                      // to 0%, need to click on another edge to fully balance.
                      tooltip="Incomplete probabilities. Click to fix."
                      onClick={(event) => {
                        event.stopPropagation();
                        balanceEdgeProbability(id, significantDigits);
                      }}
                    />
                  ) : null}
                </InlineEdit>
              </div>
            )}
          </div>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

/**
 * Simple arrow edge for note nodes that doesn't participate in tree logic.
 * Uses a straight path and arrow marker.
 */
function ArrowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  selected,
  style,
  sourcePosition,
}: EdgeProps<AppEdge>) {
  // HACK: offset to make it look like edge is continuation of NoteNode border
  const offsetY =
    sourcePosition == Position.Top
      ? 4
      : sourcePosition == Position.Bottom
        ? -4
        : 0;
  const offsetX =
    sourcePosition == Position.Left
      ? 4
      : sourcePosition == Position.Right
        ? -4
        : 0;
  // NOTE: getSimpleBezierPath will not point the arrow head as well
  const [edgePath] = getStraightPath({
    sourceX: sourceX + offsetX,
    sourceY: sourceY + offsetY,
    targetX,
    targetY,
  });

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      className={`${selected ? "stroke-blue-500!" : "stroke-gray-400!"}`}
      style={{
        strokeWidth: 2,
        // NOTE: strokeDasharray should match the border of the NoteNode
        strokeDasharray: "6,4",
        transition: style?.transition,
      }}
      markerEnd={selected ? "url(#arrow-selected)" : "url(#arrow)"}
    />
  );
}

export const edgeTypes = {
  // TODO: rename CustomEdge to BranchEdge or something
  custom: CustomEdge,
  arrow: ArrowEdge,
};
