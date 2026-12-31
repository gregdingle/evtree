import type { DecisionTree } from "./tree";

/**
 * What a tree is about, which decides how the AI works on it: "legal" for a
 * lawsuit or other legal proceeding, with the prompts that were tuned for
 * lawyers and a search of sources of law, or "general" for any other
 * decision, with prompts in general terms and a plain search of the web.
 *
 * NOTE: named contentDomain, and never a bare "domain", because domain means
 * the domain of a website in the search, see chat-search.ts and
 * legal-sources.ts.
 *
 * NOTE: detected by the AI, from what the tree is generated from or from the
 * tree itself, see classifyContentDomain in ai.ts. A tree that is made by hand
 * has none until the first message of its chat with AI.
 *
 * TODO: let the user see and change whether a tree is legal, in the
 * properties of the tree, see TreeProperties.tsx, for when the detection is
 * wrong. For now it is automatic only.
 *
 * TODO: a search of official sources for other domains than law, like
 * medicine, finance or regulation, or a search of official sources in
 * general, in place of the plain search of the web of general trees, see
 * GENERAL_SEARCH_TOOL_NAME in chat-search.ts. The list of sites of law is in
 * legal-sources.ts.
 */
export type ContentDomain = "legal" | "general";

export const CONTENT_DOMAINS: readonly ContentDomain[] = ["legal", "general"];

/** Returns what a tree is about, or undefined if it is not detected yet */
export function getContentDomain(
  tree: Pick<DecisionTree, "contentDomain"> | undefined,
): ContentDomain | undefined {
  const contentDomain = tree?.contentDomain;
  return contentDomain && CONTENT_DOMAINS.includes(contentDomain)
    ? contentDomain
    : undefined;
}

/**
 * Returns what the AI is to take a tree to be about: general until it is
 * detected, because the general prompts make no assumption that a tree is
 * legal.
 */
export function getContentDomainForAI(
  tree: Pick<DecisionTree, "contentDomain"> | undefined,
): ContentDomain {
  return getContentDomain(tree) ?? "general";
}

/**
 * The words of the app that differ by what a tree is about. A tree that is
 * not detected yet is shown the general words.
 */
export const CONTENT_DOMAIN_TEXT = {
  legal: {
    sourceName: "case description",
    emptyTreePlaceholder: "Describe your case to generate a tree",
  },
  general: {
    sourceName: "description",
    emptyTreePlaceholder: "Describe your situation to generate a tree",
  },
} as const satisfies Record<ContentDomain, Record<string, string>>;
