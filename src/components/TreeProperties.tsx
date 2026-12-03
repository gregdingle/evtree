import { keys, toPairs } from "es-toolkit/compat";

import { CURRENCIES, CurrencyCode } from "@/lib/currency";
import { DEFAULT_LABEL_SIZE, LabelSize } from "@/lib/label-size";
import { ROUNDING, RoundingCode } from "@/lib/rounding";
import { DecisionTree, DecisionTreeUpdatableProperties } from "@/lib/tree";

import { PropertyInput } from "./PropertyInput";
import { VariablesInput } from "./VariablesInput";

export function TreeProperties({
  currentTree,
  updateTreeData,
}: {
  currentTree: DecisionTree | undefined;
  updateTreeData: (treeData: DecisionTreeUpdatableProperties) => void;
}) {
  return currentTree ? (
    <div className="mb-8">
      <PropertyInput
        label="Name"
        value={currentTree.name}
        onChange={(value) => updateTreeData({ name: value })}
        placeholder="Enter tree name"
      />
      <PropertyInput
        label="Description"
        optional
        textarea
        // NOTE: the description of a tree from AI is long, and there is much
        // below it in the panel, so it stays at its min height and scrolls
        fixedHeight
        value={currentTree.description}
        onChange={(value) => updateTreeData({ description: value })}
        placeholder="Enter tree description"
      />
      <hr className="my-6 border-gray-500" />
      <PropertyInput
        label="Currency"
        info={`Determines the symbol that will \nbe used to label amounts`}
        select
        value={currentTree.currency ?? CURRENCIES[""].code}
        onChange={(value) =>
          updateTreeData({ currency: value as CurrencyCode })
        }
        options={toPairs(CURRENCIES).map(([code, data]) => ({
          value: code,
          label: `${data.symbol} ${data.code} - ${data.name}`,
        }))}
      />
      {/* QUESTION: have a 'probabilities' setting for formating as decimal or percentage? */}
      <PropertyInput
        label="Rounding"
        info={`Determines how amounts will be \nrounded for display on the tree`}
        select
        value={currentTree.rounding ?? ROUNDING[""].code}
        onChange={(value) =>
          updateTreeData({ rounding: value as RoundingCode })
        }
        options={toPairs(ROUNDING).map(([code, data]) => ({
          value: code,
          label: `${data.name} ${data.scale ? " → " + keys(data.scale).join(", ") : ""}`,
        }))}
      />
      {/* TODO: instead of a tree setting, consider switching this display on "calculate".
        see proof-of-concept in git stash  */}
      <PropertyInput
        label="Display at Terminal"
        info={`Determines if outcome or net value will \nshow next to each terminal node`}
        select
        value={currentTree.terminalValueDisplay ?? "net"}
        onChange={(value) =>
          updateTreeData({ terminalValueDisplay: value as "outcome" | "net" })
        }
        options={[
          { value: "net", label: "Net Value" },
          { value: "outcome", label: "Outcome Value" },
        ]}
      />
      <PropertyInput
        label="Label Size"
        info={`Determines the size of the text \non the tree`}
        select
        value={currentTree.labelSize ?? DEFAULT_LABEL_SIZE}
        onChange={(value) => updateTreeData({ labelSize: value as LabelSize })}
        options={[
          { value: "small", label: "Small" },
          { value: "large", label: "Large" },
        ]}
      />
      <hr className="my-6 border-gray-500" />
      <VariablesInput
        scope="value"
        // QUESTION: add 'See docs for more info on forumlas' when docs are done?
        info={`Creates variables that may be \nused in formulas for outcome values`}
      />
      <VariablesInput
        scope="cost"
        info={`Creates variables that may be \nused in formulas for node costs`}
      />
      <VariablesInput
        scope="probability"
        info={`Creates variables that may be \nused in formulas for branch \nprobabilities`}
      />
    </div>
  ) : (
    <p className="">No tree selected</p>
  );
}
