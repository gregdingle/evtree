"use client";

import { useEffect, useRef, useState } from "react";

import { useReactFlow } from "@xyflow/react";
import { isEqual } from "es-toolkit";
import { values } from "es-toolkit/compat";

import { ChatEdit, selectChat, useChatStore } from "@/hooks/use-chat-store";
import { useTreeStore } from "@/hooks/use-tree-store";
import {
  classifyContentDomain,
  generateDecisionTree,
  getChatModel,
  getSearchModel,
} from "@/lib/ai";
import {
  ChatIntro,
  acceptChatEdit,
  getChatIntro,
  getContentDomainText,
  rejectChatEdit,
  sendChatMessage,
} from "@/lib/ai-chat";
import { ARRANGE_FADE_MS } from "@/lib/animate";
import type { ChatGeneration } from "@/lib/chat-generate";
import type { ChatSearch } from "@/lib/chat-search";
import {
  CONTENT_DOMAIN_TEXT,
  ContentDomain,
  getContentDomain,
  getContentDomainForAI,
} from "@/lib/content-domain";
import { firebaseApp } from "@/lib/firebase";
import { selectCurrentTree } from "@/lib/selectors";

import { ChatMessage } from "./ChatMessage";

// NOTE: used by "Clear chat", which is commented out below
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const linkButton =
  "bluelink cursor-pointer font-semibold disabled:cursor-not-allowed disabled:opacity-50";

const emptyIntro: ChatIntro = {
  nodes: 0,
  quoted: 0,
  suggested: 0,
  notFound: 0,
  hasPlaceholderAmounts: false,
};

/** What the user has selected on the canvas, to say what a message is about */
function selectSelectionName(
  state: Parameters<typeof selectCurrentTree>[0],
): string | null {
  const tree = selectCurrentTree(state);
  const edges = values(tree?.edges).filter(
    (edge) => edge.selected && edge.type !== "arrow",
  );
  const nodes = values(tree?.nodes).filter(
    (node) => node.selected && node.type !== "note" && node.type !== "ghost",
  );
  if (edges.length + nodes.length !== 1) {
    return null;
  }
  return edges[0]
    ? `Branch “${edges[0].data?.label || "no label"}”`
    : `“${nodes[0]!.data.description || nodes[0]!.type}”`;
}

/**
 * Returns the prompts that the chat suggests as buttons: what a user is most
 * likely to want next, from the selection and from where the reasons of the
 * tree come from.
 *
 * NOTE: the first two are the names of the ways of working in
 * chat-prompt.md, or chat-prompt-general.md for a tree that is not legal,
 * which say how the AI is to go about each. The names differ where the legal
 * one assumes two sides, see content-domain.ts.
 */
function getSuggestions(
  contentDomain: ContentDomain,
  intro: ChatIntro,
  hasSelection: boolean,
  hasSource: boolean,
  // NOTE: used by a suggestion that is in the TODO below
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isGenerated: boolean,
): string[] {
  const isLegal = contentDomain === "legal";
  return [
    hasSelection &&
      (isLegal ? "Argue the other side." : "Argue against this outcome."),
    // NOTE: the one suggestion that searches the web, see chat-search.ts
    hasSelection && "Look up the rule or standard for this.",
    hasSelection &&
      hasSource &&
      `What does the ${CONTENT_DOMAIN_TEXT[contentDomain].sourceName} say about this?`,
    // NOTE: "Make an issue consistent." was shown for a selection too, and
    // removed. It compares the rows that have the same question, so it had
    // nothing to do for a question that is on one path only, and "issue" is
    // a legal word. Its way of working in the chat prompts is still there.
    // TODO: play with suggestions for when nothing is selected. Removed for
    // now, with what each was shown for:
    // - "Review the points suggested by AI.", when some reasons have the
    //   footnote "Suggested by AI" (intro.suggested). The way of working of
    //   that name in chat-prompt.md is still there. The name is vague: what
    //   it reviews are reasons that have no quote.
    // - "Check the quotes that were not found in the case description.",
    //   when some quotes were not found (intro.notFound)
    // - "The amounts are placeholders. Ask me for the amount of the claim,
    //   then set the values.", when the amounts are placeholders
    //   (intro.hasPlaceholderAmounts). The open questions ask for the
    //   amount now, see step 9 of generate-prompt.md.
    // - "What did you leave out of the tree, and why?", for a generated tree
    //   (isGenerated). The open questions cover some of it.
  ].filter((suggestion) => typeof suggestion === "string");
}

/**
 * The chat with AI about the current tree, see ai-chat.ts.
 *
 * NOTE: a tree can be generated from here, into an empty tree, from a case
 * description that the user pastes, see chat-generate.ts.
 *
 * TODO: let the user ask the AI to clarify before a tree is generated, such
 * as which side the tree is for, the court, and the amount of the claim.
 */
export function Chat() {
  const treeId = useTreeStore((state) => state.currentTreeId);
  const chat = useChatStore((state) => selectChat(state, treeId));
  // NOTE: with deep isEqual, so that the chat does not render again on every
  // change to the tree, like each frame of a drag
  const intro = useTreeStore((state) => {
    const tree = selectCurrentTree(state);
    return tree ? getChatIntro(tree) : emptyIntro;
  }, isEqual);
  const selectionName = useTreeStore(selectSelectionName);
  // NOTE: undefined until the AI has told what the tree is about, see
  // content-domain.ts. The chat is shown in general words meanwhile.
  const contentDomain = useTreeStore((state) =>
    getContentDomain(selectCurrentTree(state)),
  );
  const { fitView } = useReactFlow();

  const [input, setInput] = useState("");
  // The reply that is coming in, which is not in the store until it is whole
  const [pending, setPending] = useState<{
    text: string;
    edits: ChatEdit[];
    searches: ChatSearch[];
    generation?: ChatGeneration;
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const messages = chat?.messages ?? [];
  const messageCount = messages.length;
  const pendingText = pending?.text;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messageCount, pendingText]);

  if (!treeId) {
    return null;
  }
  if (!firebaseApp) {
    return <p className="text-gray-500">The AI is not available.</p>;
  }

  const send = async (text: string) => {
    text = text.trim();
    if (!text || pending) {
      return;
    }
    setFailure(null);
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    setInput("");
    setPending({ text: "", edits: [], searches: [] });
    try {
      // NOTE: a tree that is not detected yet is asked about first, which
      // picks the prompts and the search of the chat, see content-domain.ts.
      // Once known, it is kept with the tree, and not asked again. If the AI
      // cannot tell, or there is too little to tell from, the chat goes on as
      // general for this message.
      const tree = useTreeStore.getState().trees[treeId];
      if (tree && !getContentDomain(tree)) {
        const domainText = getContentDomainText(tree, messages, text);
        const detected = domainText
          ? await classifyContentDomain(domainText)
          : null;
        if (abortController.signal.aborted) {
          return;
        }
        if (detected) {
          useTreeStore.getState().setContentDomain(treeId, detected);
        }
      }
      const turnContentDomain = getContentDomainForAI(
        useTreeStore.getState().trees[treeId],
      );
      let model;
      let searchModel;
      try {
        model = getChatModel(chat, turnContentDomain);
        searchModel = getSearchModel(turnContentDomain);
      } catch (error) {
        setInput(text);
        setFailure(error instanceof Error ? error.message : String(error));
        return;
      }
      await sendChatMessage({
        treeId,
        text,
        model,
        searchModel,
        generateTree: generateDecisionTree,
        signal: abortController.signal,
        onText: (text) => setPending((p) => p && { ...p, text }),
        onEdit: (edit) =>
          setPending((p) => p && { ...p, edits: [...p.edits, edit] }),
        // NOTE: called when a search starts and again when it ends
        onSearch: (search) =>
          setPending(
            (p) =>
              p && {
                ...p,
                searches: [
                  ...p.searches.filter((s) => s.id !== search.id),
                  search,
                ],
              },
          ),
        onGeneration: (generation) => {
          setPending((p) => p && { ...p, generation });
          if (generation.status === "done") {
            // NOTE: arranged and fitted as the Create dialog does, after the
            // new nodes are on the canvas and measured, see CreateDialog.tsx
            setTimeout(() => {
              useTreeStore.getState().arrange();
              setTimeout(() => fitView(), ARRANGE_FADE_MS + 100);
            }, 100);
          }
        },
      });
    } finally {
      setPending(null);
    }
  };

  const handleRetry = () => {
    // NOTE: the message that got no reply is taken out and sent again, so
    // that it is not in the conversation twice
    const question = messages.at(-2);
    if (question?.role === "user") {
      useChatStore.getState().deleteMessagesFrom(treeId, question.id);
      send(question.text);
    }
  };

  const suggestions = getSuggestions(
    contentDomain ?? "general",
    intro,
    selectionName !== null,
    chat?.source !== undefined,
    // NOTE: the open questions answer the last suggestion already
    chat?.issues !== undefined && !chat.openQuestions?.length,
  );
  const last = messages.at(-1);

  return (
    <div className="flex min-h-0 flex-1 flex-col text-base select-none">
      {/* TODO: find a better place for "Clear chat". It has a row of its own
      at the top of the panel, which takes room from the messages for a link
      that is seldom used.
      <div className="mb-2 flex justify-end text-sm">
        <button
          onClick={() => useChatStore.getState().clearMessages(treeId)}
          disabled={messageCount === 0 || pending !== null}
          className={linkButton}
        >
          Clear chat
        </button>
      </div>
       */}

      {/* Messages, which scroll */}
      <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1">
        {/* NOTE: this first message is written by the app from the tree, and
        not by the AI, see getChatIntro. Nothing is sent to the AI until the
        user sends a message.
        TODO: consider an intro text of some kind here, maybe link to data security policy */}
        {/* NOTE: a generated tree opens its chat with the questions that the AI
        had when it built the tree: what it was unsure of or left out, see step 9
        of generate-prompt.md. The user answers them by typing. They stay at the top of
        the conversation, as its start.
        TODO: the conventional select-text-to-ask: select some text of the
        chat, like an open question, and a button by the selection quotes it
        into the next message, to answer or ask about. */}
        {/* NOTE: not for a tree that was generated in the chat, whose reply
        shows the open questions, see ChatMessage.tsx */}
        {chat?.openQuestions &&
          chat.openQuestions.length > 0 &&
          !messages.some((message) => message.generation) && (
            <div className="mr-2 py-1">
              <p>Open questions from generating this tree:</p>
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                {chat.openQuestions.map((question) => (
                  <li key={question} className="wrap-anywhere select-text">
                    {question}
                  </li>
                ))}
              </ol>
            </div>
          )}

        {messages.map((message, index) => (
          <ChatMessage
            key={message.id}
            message={message}
            onAccept={
              pending ? undefined : (edit) => acceptChatEdit(treeId, edit)
            }
            onReject={
              pending ? undefined : (edit) => rejectChatEdit(treeId, edit)
            }
            onRetry={
              // NOTE: only for the latest reply, and not if it made edits,
              // which sending again could make twice
              index === messageCount - 1 &&
              !message.edits &&
              !message.generation &&
              !pending
                ? handleRetry
                : undefined
            }
          />
        ))}
        {pending &&
          (pending.text ||
          pending.edits.length > 0 ||
          pending.searches.length > 0 ||
          pending.generation ? (
            <ChatMessage message={{ role: "ai", ...pending }} />
          ) : (
            <p className="text-gray-500">Thinking…</p>
          ))}
        {failure && <p className="text-red-700 dark:text-red-400">{failure}</p>}
        <div ref={endRef} />
      </div>

      {!pending && !input && last?.error === undefined && (
        <div className="mt-2 flex flex-wrap gap-1">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              onClick={() => send(suggestion)}
              className="cursor-pointer rounded-md border border-gray-300 px-2 py-1 text-left text-sm hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
            >
              {suggestion}
            </button>
          ))}
        </div>
      )}

      <div className="mt-2">
        {selectionName && (
          <div className="mb-1 truncate text-sm text-gray-500">
            About: {selectionName}
          </div>
        )}
        <div className="flex items-end space-x-2">
          <textarea
            value={input}
            onInput={(event) => setInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              // NOTE: Enter sends, and Shift+Enter is a new line, as in other
              // chats. Not while composing, as with a Japanese keyboard.
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                send(input);
              }
            }}
            placeholder={
              // NOTE: not while a tree is being generated, when the tree is
              // still empty
              intro.nodes === 0 && pending?.generation === undefined
                ? CONTENT_DOMAIN_TEXT[contentDomain ?? "general"]
                    .emptyTreePlaceholder
                : "Ask about your tree"
            }
            rows={2}
            spellCheck={false}
            className="field-sizing-content max-h-40 min-h-14 min-w-0 flex-1 rounded-md border p-1"
          />
          {pending ? (
            <button
              onClick={() => abortControllerRef.current?.abort()}
              className="rounded-md bg-gray-500 px-3 py-1 text-base font-semibold text-white hover:bg-gray-600"
            >
              Stop
            </button>
          ) : (
            <button
              onClick={() => send(input)}
              disabled={!input.trim()}
              className="rounded-md bg-blue-500 px-3 py-1 text-base font-semibold text-white hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-gray-300 dark:bg-blue-600 dark:hover:bg-blue-700 dark:disabled:bg-gray-700 dark:disabled:text-gray-400"
            >
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
