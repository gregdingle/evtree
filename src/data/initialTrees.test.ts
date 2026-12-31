import { sortBy } from "es-toolkit";
import { values } from "es-toolkit/compat";

import { computeNetExpectedValues } from "@/lib/selectors";

import initialTrees from "./initialTrees";

describe("initialTrees", () => {
  test("should list the Hello World tree first and the software tree second", () => {
    // NOTE: the same order as the list of trees in LeftSidePanel
    const trees = sortBy(values(initialTrees), ["updatedAt"]).reverse();
    expect(trees).toHaveLength(5);
    expect(trees[0]!.name).toBe("Hello World Tree");
    expect(trees[1]!.name).toBe("City Software Demo Tree");
  });

  test("should mark every tree with what it is about", () => {
    const domains = values(initialTrees).map((tree) => [
      tree.name,
      tree.contentDomain,
    ]);
    expect(domains).toEqual(
      values(initialTrees).map((tree) => [
        tree.name,
        tree.name === "City Software Demo Tree" ? "general" : "legal",
      ]),
    );
  });

  test("should value buying the software above outsourcing it", () => {
    const tree = values(initialTrees).find(
      (tree) => tree.contentDomain === "general",
    )!;
    const { nodeValues } = computeNetExpectedValues(tree);
    // NOTE: 0.7 × 300,000 − 120,000 and 0.5 × 300,000 − 80,000, as in the
    // SilverDecisions example that the tree is adapted from
    expect(nodeValues?.["buy"]).toBeCloseTo(90_000);
    expect(nodeValues?.["build"]).toBeCloseTo(70_000);
    expect(nodeValues?.["decision"]).toBeCloseTo(90_000);
  });
});
