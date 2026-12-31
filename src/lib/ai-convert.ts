import { groupBy, sumBy } from "es-toolkit";

import { AINode, AITree } from "./ai-schemas";
import type { ContentDomain } from "./content-domain";
import { AppEdge, createEdge } from "./edge";
import { normalizeExpression, safeEvalExpr } from "./expectedValue";
import {
  getNodeToIncomingEdgeMap,
  getParentToChildNodeMap,
  getRootNodeIds,
} from "./maps";
import { AppNode, createNode } from "./node";
import { DecisionTree, createTree } from "./tree";

// NOTE: this is apart from ai.ts so that it can be tested without Firebase

type AIChildren = Record<string, AINode[]>;

/**
 * Returns the expected size of the amounts that a node leads to, ignoring
 * their sign and any costs.
 */
function getExpectedSize(aiNode: AINode, children: AIChildren): number {
  const childNodes = children[aiNode.id];
  if (!childNodes) {
    return Math.abs(aiNode.value ?? 0);
  }
  // NOTE: the options of a decision node have no probability. The largest
  // option stands for the decision, as the best one does in its expected
  // value.
  if (aiNode.decision) {
    return Math.max(
      ...childNodes.map((child) => getExpectedSize(child, children)),
    );
  }
  return sumBy(
    childNodes,
    (child) => (child.probability ?? 0) * getExpectedSize(child, children),
  );
}

/**
 * Returns the place of each node among the branches of its parent, from the
 * top, with the branch that leads to the largest amounts first.
 *
 * NOTE: Why order the branches at all? The human-crafted trees that we use for
 * reference follow a convention: the case of the plaintiff runs along the top.
 * At each issue, the outcome that keeps the claim alive comes first, the
 * outcome that ends the case for the defendant comes last, and awards go from
 * high to low. That holds whichever side the tree is written for. In a tree
 * for the defendant, the top path is still the plaintiff winning, with the
 * largest payment at the top.
 *
 * The AI does not follow the convention by itself. Of three trees that it
 * generated from the descriptions of reference trees, one came out in the
 * order of its reference tree, one fully reversed, with the defense verdict
 * and the lowest award first, and one mixed.
 *
 * Ordering by size, ignoring sign, gives the convention without knowing which
 * side the tree is for: a branch that continues to an award comes before one
 * that ends at nothing, and a higher award before a lower one. All 60 chance
 * nodes of the Hapless Harvest, component supply, patent infringement and
 * product liability reference trees are in this order, and 26 of the 33 chance
 * nodes of the three generated trees were.
 *
 * Where the rule falls short:
 * - Branches of the same size stay in the order of the AI, such as two ways to
 *   the same award.
 * - A branch that ends in a loss for the party of the tree, such as its fees
 *   when it loses, counts by the size of the loss. It comes first if that is
 *   more than the other branches are expected to win.
 * - Not every human-crafted tree agrees. The age discrimination reference
 *   trees are as their source drew them, with single damages before double,
 *   the lower fees before the higher, and a ruling for the defendant before
 *   one for the plaintiff. The reference trees are not held to this order.
 *
 * The alternative is to ask for the order in step 1 of generate-prompt.md, for example
 * "list the outcome that keeps the claim of the plaintiff alive first, and
 * awards from high to low". That states the convention itself, where the size
 * is only a stand-in for it, and it could order branches of the same size. But
 * it adds to the prompt, cannot be tested, and the AI already applies the
 * rules of the prompt about its nodes unevenly. It could be tried on top of
 * this, since the order of the AI is kept between branches of the same size.
 */
function getBranchPlaces(children: AIChildren): Record<string, number> {
  const places: Record<string, number> = {};
  Object.values(children).forEach((childNodes) => {
    const sizes = new Map(
      childNodes.map((child) => [child, getExpectedSize(child, children)]),
    );
    // NOTE: the sort is stable, so that the order of the AI is kept between
    // branches of the same size
    [...childNodes]
      .sort((a, b) => sizes.get(b)! - sizes.get(a)!)
      .forEach((child, place) => {
        places[child.id] = place;
      });
  });
  return places;
}

/**
 * The footnotes of a reason, in the words of what the tree is about: "case
 * description" for a legal tree, and "description" for others, see
 * content-domain.ts.
 *
 * NOTE: they are written into the tree, so a tree keeps the words that it was
 * made with, and splitReasonSource knows the footnotes of both.
 */
export const SOURCE_FOOTNOTES = {
  legal: {
    description: "From the case description:",
    notFound: "Quoted by AI, but not found in the case description:",
    ai: "Suggested by AI, not in the case description.",
  },
  general: {
    description: "From the description:",
    notFound: "Quoted by AI, but not found in the description:",
    ai: "Suggested by AI, not in the description.",
  },
} as const satisfies Record<
  ContentDomain,
  Record<"description" | "notFound" | "ai", string>
>;

export const SOURCE_DESCRIPTION = SOURCE_FOOTNOTES.legal.description;
export const SOURCE_NOT_FOUND = SOURCE_FOOTNOTES.legal.notFound;
export const SOURCE_AI = SOURCE_FOOTNOTES.legal.ai;
// NOTE: followed by the domain of the site, like "law.cornell.edu". "Not
// checked", because only the site is known, by the list in legal-sources.ts,
// and not that the page says what the reason says.
export const SOURCE_SEARCH = "Found by AI in a web search, not checked:";

/**
 * Returns the words of a text for finding a quote in, with a space before
 * and after each, and without the differences that do not matter: case,
 * punctuation, line breaks and other spacing.
 *
 * NOTE: the AI does not copy punctuation exactly: it changes quotation marks
 * and dashes, drops a comma, writes "[t]he" for "The", and joins a word that
 * is hyphenated at the end of a line of a PDF. So only the words are
 * compared, and a hyphen inside of a word is left out, with any line break
 * after it. The words themselves have to be the same, because one word, like
 * "not", can change what a quote says.
 */
function getQuoteWords(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[\u2010\u2011-]\s*|[[\]]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return ` ${words} `;
}

/**
 * How much text may be skipped inside of a quote, and how few words of a
 * quote count as found on their own, see findQuotePart
 */
const MAX_QUOTE_GAP = 300;
const MIN_QUOTE_WORDS = 3;
const MAX_QUOTE_PIECES = 3;

/**
 * Returns where a part of a quote ends in the text, searching on from a place,
 * or -1 if it is not there.
 *
 * NOTE: the part does not have to be in one piece. The AI quotes across what
 * a reader skips, like a page number and a header where a sentence runs on to
 * the next page of a PDF, or a footnote mark. So the part may be in a few
 * pieces that are close together, each of a few words or more, which a made-up
 * quote is unlikely to be.
 */
function findQuotePart(part: string, text: string, from: number): number {
  const words = part.split(" ");
  let wordIndex = 0;
  for (let piece = 0; wordIndex < words.length; piece++) {
    if (piece === MAX_QUOTE_PIECES) {
      return -1;
    }
    const minLength = Math.min(MIN_QUOTE_WORDS, words.length - wordIndex);
    let found = -1;
    let length = words.length - wordIndex;
    // NOTE: the longest run of words that is in the text
    for (; length >= minLength; length--) {
      // NOTE: with a space at both ends, to find whole words
      const run = ` ${words.slice(wordIndex, wordIndex + length).join(" ")} `;
      const index = text.indexOf(run, from);
      if (index !== -1 && (piece === 0 || index - from <= MAX_QUOTE_GAP)) {
        // NOTE: on from the space after the run, which the next run starts with
        found = index + run.length - 1;
        break;
      }
    }
    if (found === -1) {
      return -1;
    }
    from = found;
    wordIndex += length;
  }
  return from;
}

/**
 * Returns whether a quote is in the text that the AI was given. A quote may
 * leave out words with an ellipsis, and then every part has to be in the text.
 *
 * NOTE: the parts may be in any order. The AI joined two real passages with
 * an ellipsis the other way around from the text. An ellipsis can skip any
 * amount of text as it is, so the order of the parts added little.
 */
export function isQuoteInText(quote: string, text: string): boolean {
  const textWords = getQuoteWords(text);
  const parts = quote
    .split(/\.{3,}|\u2026/)
    .map((part) => getQuoteWords(part).trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return false;
  }
  return parts.every((part) => findQuotePart(part, textWords, 0) !== -1);
}

/**
 * Returns the reason of a branch with a footnote that says where its point
 * comes from: a quote from the description that the AI was given, or else the
 * AI itself, from general legal knowledge.
 *
 * A reason is the only place where the AI argues, so the reader needs to know
 * which arguments are from the document and which the AI supplied. That
 * matters most for a description that is written by one side, like a
 * mediation statement, which does not say what the other side will argue.
 *
 * NOTE: the AI gives the quote, and it is checked here against the text that
 * the AI was given, because an AI can also make up a quote. A label written by
 * the AI itself, like "Suggested by AI", could not be checked.
 *
 * NOTE: the footnote is part of the description of the branch, and not a
 * field of its own, so nothing else had to change: the side panel, the Issues
 * page, export and share links all show a description.
 *
 * TODO: as text, the footnote can be edited away, and the Issues page cannot
 * mark or filter the reasons that the AI supplied without matching on these
 * words. If that is wanted, keep the source of a reason as a field of the
 * branch, see AppEdge. The chat with AI has to take the footnote back off to
 * give the AI the reason that it wrote, see splitReasonSource.
 *
 * @param searchDomain - The site that the point comes from, for a reason of
 * the chat with AI that rests on a search, see chat-search.ts
 * @param contentDomain - What the tree is about, for the words of the
 * footnote, see SOURCE_FOOTNOTES
 */
export function getReasonWithSource(
  reason: string | null | undefined,
  quote: string | null | undefined,
  sourceText: string | undefined,
  searchDomain?: string,
  contentDomain: ContentDomain = "legal",
): string {
  const footnotes = SOURCE_FOOTNOTES[contentDomain];
  reason = reason || "";
  if (reason && searchDomain) {
    return `${reason}\n\n${SOURCE_SEARCH} ${searchDomain}`;
  }
  // NOTE: without the text that the AI was given, there is nothing to check
  // a quote against
  if (!reason || sourceText === undefined) {
    return reason;
  }
  quote = quote?.trim().replace(/^["\u201c]+|["\u201d]+$/g, "");
  if (!quote) {
    return `${reason}\n\n${footnotes.ai}`;
  }
  return isQuoteInText(quote, sourceText)
    ? `${reason}\n\n${footnotes.description} "${quote}"`
    : `${reason}\n\n${footnotes.notFound} "${quote}"`;
}

/**
 * Where the point of a reason comes from, by its footnote, see
 * getReasonWithSource: the case description, a quote that was not found in
 * it, the AI, or a search of the web by the AI. Null for a reason without a
 * footnote, like one that a user wrote.
 */
export type ReasonSource = "description" | "notFound" | "ai" | "search" | null;

/**
 * Takes the footnote of getReasonWithSource back off the description of a
 * branch, to give the AI the reason and the quote as it wrote them.
 *
 * TODO: this matches on the words of the footnote, so it breaks when a user
 * edits them. It would not be needed if the source of a reason were a field
 * of the branch, see the TODO at getReasonWithSource.
 */
export function splitReasonSource(description: string | undefined): {
  reason: string;
  quote: string | null;
  source: ReasonSource;
  /** The site that a search found the point on */
  searchDomain?: string;
} {
  const text = description ?? "";
  const index = text.lastIndexOf("\n\n");
  const footnote = index === -1 ? "" : text.slice(index + 2);
  const reason = text.slice(0, Math.max(index, 0));
  const footnotes = Object.values(SOURCE_FOOTNOTES);
  if (footnotes.some((footnoteText) => footnote === footnoteText.ai)) {
    return { reason, quote: null, source: "ai" };
  }
  if (footnote.startsWith(`${SOURCE_SEARCH} `)) {
    return {
      reason,
      quote: null,
      source: "search",
      searchDomain: footnote.slice(SOURCE_SEARCH.length + 1),
    };
  }
  for (const [prefix, source] of footnotes.flatMap(
    (footnoteText) =>
      [
        [footnoteText.description, "description"],
        [footnoteText.notFound, "notFound"],
      ] as const,
  )) {
    const match = footnote.startsWith(`${prefix} "`) && footnote.endsWith('"');
    if (match) {
      return {
        reason,
        quote: footnote.slice(prefix.length + 2, -1),
        source,
      };
    }
  }
  return { reason: text, quote: null, source: null };
}

/**
 * What the AI made a tree from: the text that it was given, and the name of
 * the file that the text was extracted from, if any
 */
export interface AISource {
  text: string;
  fileName?: string;
}

/**
 * Returns the description of a tree from AI: the summary that the AI wrote
 * of the text that it was given, and a line that says what the text was.
 *
 * NOTE: the line is written here, and not by the AI, so that it is accurate.
 *
 * NOTE: the text itself is not kept with the tree, only named. The description
 * was once the first 1,000 characters of the text, which said little about a
 * long document. Keeping all of it would put a confidential document, like a
 * mediation statement, in the storage of the browser, and in every share link
 * and export of the tree.
 *
 * TODO: consider keeping the text with the tree after all, as a field of its
 * own, if the user asks for it. With the text, the quotes of the AI could be
 * checked again later, see getReasonWithSource, and the tree could be
 * generated again.
 */
export function getAITreeDescription(
  aiTree: AITree,
  source?: AISource,
  date = new Date(),
): string {
  const summary = aiTree.summary.trim();
  if (!source) {
    return summary;
  }
  const words = source.text.trim().split(/\s+/).length;
  const from = source.fileName ?? "pasted text";
  const on = date.toLocaleDateString(undefined, { dateStyle: "medium" });
  const reference = `Generated by AI on ${on} from ${from} (${words.toLocaleString()} words).`;
  return summary ? `${summary}\n\n${reference}` : reference;
}

/**
 * Converts the AI-generated flat list of nodes to DecisionTree format. Each
 * AI node becomes a node, and an edge from its parent if it has one.
 * The tree takes the currency that the AI inferred, and rounding to match.
 *
 * @param source - What the AI was given. With it, the description of the tree
 * says what it was made from, see getAITreeDescription, and every reason gets
 * a footnote, from checking its quote against the text, see
 * getReasonWithSource.
 * @param contentDomain - What the tree is about, which the tree keeps, see
 * content-domain.ts
 */
export function convertAIStructureToDecisionTree(
  aiTree: AITree,
  name: string,
  source: AISource | undefined,
  contentDomain: ContentDomain,
): DecisionTree {
  const sourceText = source?.text;
  const description = getAITreeDescription(aiTree, source);
  const children: AIChildren = groupBy(
    aiTree.nodes.filter((aiNode) => aiNode.parentId !== null),
    (aiNode) => aiNode.parentId!,
  );
  const branchPlaces = getBranchPlaces(children);
  // NOTE: a decision node only in a general tree, as asked for by its schema,
  // see getAITreeJsonSchema. A legal tree has none yet, see the TODO on
  // decision nodes in generate-prompt.md.
  const isDecision = (aiNode: AINode | undefined) =>
    contentDomain === "general" && aiNode?.decision === true;
  const byId = Object.fromEntries(aiTree.nodes.map((n) => [n.id, n]));

  // NOTE: nodes get new ids, so keep a map from the ids that the AI gave them
  const nodeIds: Record<string, string> = {};
  const nodes: Record<string, AppNode> = {};
  aiTree.nodes.forEach((aiNode) => {
    // Determine node type: a decision node where the AI said so, and
    // otherwise by whether it has child nodes
    // TODO: a node with one child is made a decision node, as a node that
    // decides nothing. Consider a chance node, or leaving the node out.
    const childCount = children[aiNode.id]?.length ?? 0;
    let nodeType: "decision" | "chance" | "terminal";
    if (childCount === 0) {
      nodeType = "terminal";
    } else if (isDecision(aiNode)) {
      nodeType = "decision";
    } else if (childCount === 1) {
      nodeType = "decision";
    } else {
      nodeType = "chance";
    }

    // NOTE: positions are replaced by the auto-arrange after, which keeps the
    // branches of a node in the order of their vertical positions, see
    // getLayoutedElementsD3. So the vertical position is only the place of the
    // node among the branches of its parent.
    const position = { x: 0, y: branchPlaces[aiNode.id] ?? 0 };
    const appNode = createNode(position, nodeType, false, {
      // NOTE: the description of a node is the question that it decides
      description: aiNode.question ?? "",
      // NOTE: convert to string which will be converted back to number internally
      // TODO: when the description mentions an amount but doesn't give it, have
      // the AI infer a named variable instead of guessing a number or leaving it
      // null, both for outcome values and for costs. Variables should come only
      // from mentions in the text, like "trial fees" or "lost profits": no
      // mention, no variable needed. For example "lostProfits * 0.5" or
      // "trialFees", with the variables added to the tree's variables so the
      // user can fill them in. Needs the AI schema, prompt and this
      // conversion to support expressions.
      valueExpr: aiNode.value?.toString() || undefined,
      costExpr: aiNode.cost?.toString() || undefined,
    });
    nodes[appNode.id] = appNode;
    nodeIds[aiNode.id] = appNode.id;
  });

  // NOTE: edges are created after all the nodes, so that the order of the AI
  // nodes doesn't matter
  const edges: Record<string, AppEdge> = {};
  aiTree.nodes.forEach((aiNode) => {
    if (aiNode.parentId === null) {
      return;
    }
    const edge = createEdge(
      nodeIds[aiNode.parentId]!,
      nodeIds[aiNode.id]!,
      false,
      {
        label: aiNode.label || "",
        // NOTE: convert to string which will be converted back to number internally.
        // An option of a decision node has no probability.
        probabilityExpr: isDecision(byId[aiNode.parentId])
          ? undefined
          : aiNode.probability?.toString() || undefined,
        description: getReasonWithSource(
          aiNode.reason,
          aiNode.quote,
          sourceText,
          undefined,
          contentDomain,
        ),
      },
    );
    edges[edge.id] = edge;
  });

  return {
    ...createTree(name, description, nodes, edges),
    contentDomain,
    currency: aiTree.currency ?? undefined,
    // NOTE: rounding is a convention of the country more than of the case, so
    // it follows from the currency: "bn" for pounds, and "B" otherwise
    rounding: aiTree.currency === "GBP" ? "UK" : "US",
  };
}

/**
 * A row of a tree for the chat with AI: a node together with the branch that
 * leads to it, as the AI wrote them when it generated a tree, see AINode.
 *
 * A probability, value or cost is a string where a user entered an
 * expression that uses a variable, like "claim * 0.5". The AI can read
 * it, and a tool of the chat does not overwrite it, see chat-tools.ts.
 */
export type AIRow = Omit<AINode, "probability" | "value" | "cost"> & {
  probability: number | string | null;
  value: number | string | null;
  cost: number | string | null;
  /**
   * The site that the point of the reason was found on by a search of the
   * chat with AI, in place of a quote
   */
  searchSource?: string;
};

/** The short id of a row for each node id of a tree, see getAIRowAliases */
export type AIRowAliases = Record<string, string>;

/**
 * Returns the short ids of the rows of a tree, like "n1", by node id. Nodes
 * that already have one keep it, and new nodes get the next number.
 *
 * NOTE: why not the ids of the nodes themselves? They are 12 random
 * characters each, which costs tokens in every message and which an AI can
 * miscopy. Short ids are also what the AI wrote when it generated a tree.
 * They have to stay the same for the life of a chat, because earlier turns of
 * the conversation name them. An id is never used again after its node is
 * deleted, for the same reason.
 */
export function getAIRowAliases(
  tree: DecisionTree,
  aliases: AIRowAliases = {},
): AIRowAliases {
  const result = { ...aliases };
  let next =
    Math.max(
      0,
      ...Object.values(aliases).map((alias) => Number(alias.slice(1))),
    ) + 1;
  getRowNodeIds(tree).forEach((nodeId) => {
    result[nodeId] ??= `n${next++}`;
  });
  return result;
}

/**
 * Returns the ids of the nodes of a tree in the order of its rows: each root
 * and what is under it, with the branches of a node from top to bottom as on
 * the canvas.
 *
 * NOTE: notes, ghost nodes and arrows are not part of the tree
 */
function getRowNodeIds(tree: DecisionTree): string[] {
  const childIds = getParentToChildNodeMap(tree.edges);
  const nodeIds: string[] = [];
  const visit = (nodeId: string) => {
    // NOTE: a canvas can hold edges that do not make a tree, and a row must
    // not be listed twice
    if (!tree.nodes[nodeId] || nodeIds.includes(nodeId)) {
      return;
    }
    nodeIds.push(nodeId);
    [...(childIds[nodeId] ?? [])]
      .filter((childId) => tree.nodes[childId])
      .sort((a, b) => tree.nodes[a]!.position.y - tree.nodes[b]!.position.y)
      .forEach(visit);
  };
  getRootNodeIds(tree.nodes, tree.edges).forEach(visit);
  return nodeIds;
}

/**
 * Returns an expression as a number if it works out to one by itself, like
 * "25%" or "2/3", as it is if it needs a variable, and null if it is empty.
 */
function getRowAmount(expression: string | undefined): number | string | null {
  if (!normalizeExpression(expression)) {
    return null;
  }
  // NOTE: without variables, so an expression that uses one does not work out
  return safeEvalExpr(expression, {}, null) ?? expression!.trim();
}

/**
 * Converts a tree to rows for the chat with AI, the reverse of
 * convertAIStructureToDecisionTree. The rows are in the format that the AI
 * wrote when it generated a tree, so that the prompt of the generation
 * describes them too, and one id names both a node and the branch to it.
 *
 * @param aliases - The short id of each node, from getAIRowAliases. A node
 * without one is left out.
 */
export function convertDecisionTreeToAIRows(
  tree: DecisionTree,
  aliases: AIRowAliases,
): AIRow[] {
  const incomingEdgeIds = getNodeToIncomingEdgeMap(tree.edges);
  const hasChildren = getParentToChildNodeMap(tree.edges);
  return getRowNodeIds(tree)
    .filter((nodeId) => aliases[nodeId])
    .map((nodeId) => {
      const node = tree.nodes[nodeId]!;
      const edge = tree.edges[incomingEdgeIds[nodeId] ?? ""];
      const { reason, quote, searchDomain } = splitReasonSource(
        edge?.data?.description,
      );
      return {
        id: aliases[nodeId]!,
        parentId: edge ? (aliases[edge.source] ?? null) : null,
        label: edge ? (edge.data?.label ?? "") : null,
        quote,
        ...(searchDomain && { searchSource: searchDomain }),
        reason: edge ? reason : null,
        probability: edge ? getRowAmount(edge.data?.probabilityExpr) : null,
        // NOTE: the description of a node is the question that it decides. A
        // terminal node has none, and what a user wrote there is not sent.
        question: hasChildren[nodeId]?.length
          ? node.data.description || null
          : null,
        // NOTE: so that the AI of the chat knows a choice from an event, and
        // why its branches have no probability. A decision node with one
        // branch chooses nothing, see convertAIStructureToDecisionTree.
        ...(node.type === "decision" &&
          (hasChildren[nodeId]?.length ?? 0) > 1 && { decision: true }),
        value: getRowAmount(node.data.valueExpr),
        cost: getRowAmount(node.data.costExpr),
      };
    });
}
