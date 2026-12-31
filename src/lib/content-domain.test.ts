import { getContentDomain, getContentDomainForAI } from "./content-domain";
import type { DecisionTree } from "./tree";

describe("getContentDomain", () => {
  test("should be undefined for a tree that is not detected yet", () => {
    expect(getContentDomain({})).toBeUndefined();
    expect(getContentDomain(undefined)).toBeUndefined();
  });

  test("should give what the tree keeps", () => {
    expect(getContentDomain({ contentDomain: "legal" })).toBe("legal");
    expect(getContentDomain({ contentDomain: "general" })).toBe("general");
  });

  test("should not take a value that it does not know, as from a file", () => {
    const tree = { contentDomain: "medical" } as unknown as DecisionTree;
    expect(getContentDomain(tree)).toBeUndefined();
  });
});

describe("getContentDomainForAI", () => {
  test("should take a tree that is not detected as general", () => {
    expect(getContentDomainForAI({})).toBe("general");
    expect(getContentDomainForAI({ contentDomain: "legal" })).toBe("legal");
  });
});
