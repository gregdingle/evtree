import { omit } from "es-toolkit";
import { nanoid } from "nanoid";
import z from "zod";

import type { ChatMessage } from "@/hooks/use-chat-store";

import {
  AISource,
  convertAIStructureToDecisionTree,
  convertDecisionTreeToAIRows,
  getAIRowAliases,
} from "./ai-convert";
import { AITree } from "./ai-schemas";
import type { ContentDomain } from "./content-domain";
import { DecisionTree } from "./tree";

/**
 * The tool of the chat with AI that generates a tree from a case description
 * that the user pasted in the chat, with the same generation as "Generate
 * with AI" of the Create dialog, see CreateDialog.tsx.
 *
 * NOTE: only for a tree with no nodes yet, so that a chat stays about one
 * tree. The rows that earlier messages name would not be in a tree that was
 * generated again.
 *
 * NOTE: the text that the tree is generated from is what the user wrote in
 * the chat, as it was typed, and not an argument that the AI writes. The AI
 * would shorten or reword it, and then the quotes of the reasons, which are
 * checked against the case description that is kept, would not be found in
 * it. It is the description of the tree and all the messages of the user,
 * see getCaseDescription, because which of them is the case description
 * cannot be told: it can be written in the description of a blank tree in
 * the Create dialog, it can be pasted in parts, and the AI can ask about the
 * case before it generates, such as which side the tree is for.
 *
 * NOTE: not one of the tools of chat-tools.ts, which each make an edit that
 * can wait for the user to accept it. A generation takes about a minute and a
 * half, and runs in the turn, like a search, see chat-search.ts. It only fills
 * a tree that is empty, which undo takes back.
 *
 * TODO: let the chat generate a tree again from the case description that
 * it keeps, see the TODO on the cache of generateDecisionTree in ai.ts.
 *
 * TODO: ask first, because a generation is slow, costs a request of the
 * model that generates trees, and can be a mistake, like for a description
 * that was pasted to ask a question about. The AI would answer with a card,
 * "Generate a tree from this case description? (about 1.5 minutes)", and
 * Generate would start a new turn that generates, from the message marked as
 * the case description, so that the turn has its progress, Stop, and a reply
 * of the AI on the tree. Without asking only when the user plainly asked for
 * a tree, as with askFirst of the tools in chat-tools.ts. Not done now,
 * because a held edit is made outside of a turn, at once, by acceptChatEdit
 * in ai-chat.ts, which a generation of a minute and a half does not fit.
 *
 * TODO: consider letting the chat generate into a new tree when the current
 * tree is not empty, as Create does, in place of refusing. Not by replacing
 * the current tree: its conversation would then be about a tree that is gone,
 * and undo would bring back the tree but not what the chat kept, which is
 * not in the undo history. The new tree gets its own chat, with the case
 * description, issues and open questions, and the current tree and its chat
 * stay as they are. The user needs a way over to the new tree and its chat,
 * like a "See new tree" link on the line of the generation in ChatMessage.tsx
 * that makes it the current tree, with the chat tab open on it.
 */

/** A generation of a tree by the chat, and what came of it */
export interface ChatGeneration {
  id: string;
  /**
   * - running: not back yet
   * - done: the tree was filled
   * - failed: the generation failed, or the call did not fit
   * - stopped: by the user
   */
  status: "running" | "done" | "failed" | "stopped";
  /** What the generation is doing, like "Identifying the claims" */
  progress?: string;
  /** The number of nodes of the tree that was made */
  nodes?: number;
  /** What the AI that generated the tree was unsure of, see generate-prompt.md */
  openQuestions?: string[];
  /** Why it failed */
  error?: string;
}

export const GENERATE_TOOL_NAME = "generate_tree";

/**
 * The shortest message that a tree is generated from, in characters.
 *
 * NOTE: a guard against a call on a message that is a request and not a
 * case description, like "make me a tree". The general information of
 * Hapless Harvest is about 1,600.
 */
export const MIN_CASE_DESCRIPTION_LENGTH = 200;

/** At most this many open questions are kept, as the prompt asks */
export const MAX_OPEN_QUESTIONS = 3;

// NOTE: no arguments, because the text is what the user wrote, see above
const generateArgs = z.object({});

/** The generation as a function declaration for the AI of the chat */
export const chatGenerateDeclaration = {
  name: GENERATE_TOOL_NAME,
  description:
    "Generates the whole tree from what the user wrote, when the tree has no nodes and the user gave a description of the case or situation. The description of the tree and all messages of the user are used as they are, including answers to your questions. Takes about a minute and a half.",
  parameters: omit(z.toJSONSchema(generateArgs), ["$schema"]),
};

/** What generates a tree, generateDecisionTree in ai.ts, which a test fakes */
export type GenerateTree = (
  text: string,
  contentDomain: ContentDomain,
  onProgress?: (progress: { status?: string; nodes?: number }) => void,
  signal?: AbortSignal,
) => Promise<AITree>;

/** What a generation fills a tree with, and keeps for the chat */
export interface ChatGenerationStore {
  /** Makes the edit as one update of the tree, and so one undo step */
  editCurrentTree: (edit: (tree: DecisionTree) => void, type: string) => void;
  keep: (source: AISource, issues: string[], openQuestions: string[]) => void;
}

/**
 * Returns the case description that a tree is generated from: what the user
 * wrote, as it was typed, in order. First the description of the tree, and
 * then each message of the user in the chat. And the ids of those messages,
 * to mark, see markCaseDescription.
 *
 * Also returns the input of the generation, which is the same with what the
 * AI of the chat asked before each answer of the user. The AI asks about
 * what a case description leaves open before it generates, see
 * chat-prompt.md, and an answer like "Defense." says little without its
 * question.
 *
 * NOTE: the questions are in the input only, and not in the text, which is
 * kept as the case description. The quotes of the reasons are checked against
 * that, see getReasonWithSource in ai-convert.ts, so a quote is only found
 * in what the user wrote, and never in what the AI wrote.
 *
 * NOTE: the description of the tree may be only a label, like the name of
 * the case, which does no harm to a generation.
 */
export function getCaseDescription(
  treeDescription: string | undefined,
  messages: Pick<ChatMessage, "id" | "role" | "text">[],
): { text: string; input: string; messageIds: string[] } {
  const users = messages.filter(
    (message) => message.role === "user" && message.text.trim(),
  );
  const join = (texts: string[]) =>
    texts
      .map((text) => text.trim())
      .filter(Boolean)
      .join("\n\n");
  return {
    text: join([treeDescription ?? "", ...users.map((m) => m.text)]),
    input: join([
      treeDescription ?? "",
      ...messages.flatMap((message, index) => {
        if (message.role !== "user" || !message.text.trim()) {
          return [];
        }
        const asked = messages[index - 1];
        return asked?.role === "ai" && asked.text.trim()
          ? [
              `Before the tree was built, the user was asked:\n${asked.text.trim()}`,
              `The user answered:\n${message.text.trim()}`,
            ]
          : [message.text];
      }),
    ]),
    messageIds: users.map((message) => message.id),
  };
}

/** Returns what is wrong with generating a tree here, or null */
export function checkChatGeneration(
  tree: DecisionTree,
  text: string,
): string | null {
  if (convertDecisionTreeToAIRows(tree, getAIRowAliases(tree)).length > 0) {
    return "The tree has nodes already. A tree is generated only into an empty tree. Tell the user to use Create for a new tree.";
  }
  if (text.trim().length < MIN_CASE_DESCRIPTION_LENGTH) {
    return "What the user wrote, in the description of the tree and in the chat, is too short to be a description of the case or situation. Ask the user to paste or write one.";
  }
  return null;
}

/** Returns a generation that has just started, to show while it runs */
export function startChatGeneration(): ChatGeneration {
  return { id: nanoid(12), status: "running" };
}

/**
 * Generates a tree from a case description, fills the tree with it, and
 * keeps the case description, the issues and the open questions for the
 * chat, as the Create dialog does. Returns the generation with what came of
 * it, and what to tell the AI of the chat.
 *
 * @param description - The text that is kept as the case description, and
 * the input that the tree is generated from, see getCaseDescription
 * @param contentDomain - What the tree is about, which picks the prompt of the
 * generation and is kept with the tree, see content-domain.ts
 *
 * Nothing is thrown, except when the generation is stopped by the signal.
 *
 * NOTE: the tree is arranged and fitted to the view by the chat, as the
 * Create dialog does, because that waits for the new nodes to be measured.
 */
export async function runChatGeneration(
  generateTree: GenerateTree,
  store: ChatGenerationStore,
  tree: DecisionTree,
  { text, input }: { text: string; input: string },
  contentDomain: ContentDomain,
  generation: ChatGeneration,
  onProgress?: (generation: ChatGeneration) => void,
  signal?: AbortSignal,
): Promise<{ generation: ChatGeneration; response: Record<string, unknown> }> {
  const problem = checkChatGeneration(tree, text);
  if (problem) {
    return {
      generation: { ...generation, status: "failed", error: problem },
      response: { error: problem },
    };
  }
  const source = { text: text.trim() };
  let aiTree: AITree;
  try {
    aiTree = await generateTree(
      input.trim(),
      contentDomain,
      ({ status, nodes }) =>
        onProgress?.({
          ...generation,
          progress: nodes ? `Writing ${nodes} nodes` : status,
        }),
      signal,
    );
  } catch (caught) {
    if (signal?.aborted) {
      throw caught;
    }
    console.error("[EVTree] AI chat generation failed", caught);
    return {
      generation: {
        ...generation,
        status: "failed",
        error: "The generation failed.",
      },
      response: { error: "The generation failed. Tell the user." },
    };
  }

  const generated = convertAIStructureToDecisionTree(
    aiTree,
    tree.name,
    source,
    contentDomain,
  );
  const openQuestions = aiTree.openQuestions.slice(0, MAX_OPEN_QUESTIONS);
  store.editCurrentTree((draft) => {
    // NOTE: added to what is there, which can only be notes and arrows
    Object.assign(draft.nodes, generated.nodes);
    Object.assign(draft.edges, generated.edges);
    draft.description ||= generated.description;
    draft.currency ??= generated.currency;
    draft.rounding ??= generated.rounding;
    draft.contentDomain = contentDomain;
  }, `chat:${GENERATE_TOOL_NAME}`);
  store.keep(source, aiTree.issues, openQuestions);

  const nodes = Object.keys(generated.nodes).length;
  return {
    generation: { ...generation, status: "done", nodes, openQuestions },
    // NOTE: not sent, because the turn ends with the tree, see
    // runGeneration in ai-chat.ts
    response: {},
  };
}
