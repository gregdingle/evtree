/// <reference types="jest" />
import type { Content, FunctionCall } from "firebase/ai";

import { ChatEdit, useChatStore } from "@/hooks/use-chat-store";
import { useTreeStore } from "@/hooks/use-tree-store";

import {
  ChatModel,
  MAX_TOOL_ROUNDS,
  acceptChatEdit,
  buildChatContents,
  buildChatSystemInstruction,
  getChatIntro,
  getContentDomainText,
  rejectChatEdit,
  sendChatMessage,
} from "./ai-chat";
import {
  SOURCE_SEARCH,
  convertAIStructureToDecisionTree,
  convertDecisionTreeToAIRows,
} from "./ai-convert";
import { AINode } from "./ai-schemas";
import { ChatSearch, SearchModel } from "./chat-search";
import { selectCurrentTree, selectUndoableState } from "./selectors";

// TODO: a set of conversations to run against the AI itself, which these
// tests do not call: one for each line of "When to edit" in chat-prompt.md,
// and for each way of working, on the reference trees, several times each.
// Score whether the calls are sound, stay with what was asked, and ask first
// when they should. It needs a way to call the AI outside of a browser with
// App Check.

jest.mock("nanoid", () => {
  let nextId = 0;
  return { nanoid: () => `id-${++nextId}` };
});

const row = (
  id: string,
  parentId: string | null,
  label: string | null,
  probability: number | null,
  fields: Partial<AINode> = {},
): AINode => ({
  id,
  parentId,
  label,
  quote: null,
  reason: label && `Because ${label.toLowerCase()}`,
  probability,
  question: null,
  value: null,
  cost: null,
  ...fields,
});

const nodes: AINode[] = [
  row("n1", null, null, null, { question: "Is the motion granted?" }),
  row("n2", "n1", "Denied", 0.7, { question: "How much is awarded?" }),
  row("n3", "n2", "High", 0.5, { value: 4000000 }),
  row("n4", "n2", "Low", 0.5, { value: 1000000 }),
  row("n5", "n1", "Granted", 0.3, { value: 0 }),
];

interface Round {
  text?: string[];
  calls?: Pick<FunctionCall, "name" | "args">[];
  fail?: string;
}

/** A model that plays back rounds, and records what it was sent */
function fakeModel(rounds: Round[]) {
  const requests: Content[][] = [];
  const model = {
    generateContentStream: async (request: { contents: Content[] }) => {
      requests.push(JSON.parse(JSON.stringify(request.contents)));
      const round = rounds[requests.length - 1] ?? {};
      if (round.fail) {
        throw new Error(round.fail);
      }
      const calls = (round.calls ?? []).map((call, index) => ({
        ...call,
        id: `call-${requests.length}-${index}`,
      }));
      return {
        stream: (async function* () {
          for (const text of round.text ?? []) {
            yield { text: () => text };
          }
        })(),
        response: Promise.resolve({
          functionCalls: () => (calls.length ? calls : undefined),
          candidates: [
            {
              content: {
                role: "model",
                parts: calls.map((functionCall) => ({
                  type: "functionCall",
                  functionCall,
                  thoughtSignature: "signature",
                })),
              },
            },
          ],
        }),
      };
    },
  } as unknown as ChatModel;
  return { model, requests };
}

let treeId: string;
const getTree = () => selectCurrentTree(useTreeStore.getState())!;
const getChat = () => useChatStore.getState().chats[treeId]!;
const getRows = () => convertDecisionTreeToAIRows(getTree(), getChat().aliases);
const getProbabilities = () =>
  Object.fromEntries(getRows().map((row) => [row.id, row.probability]));
const getReply = () => getChat().messages.at(-1)!;
const getText = (content: Content | undefined) =>
  content?.parts.map((part) => ("text" in part ? part.text : "")).join("");
const send = (
  rounds: Round[],
  text = "Hello",
  signal?: AbortSignal,
  searchModel?: SearchModel,
) => {
  const { model, requests } = fakeModel(rounds);
  const texts: string[] = [];
  const edits: ChatEdit[] = [];
  const searches: ChatSearch[] = [];
  return sendChatMessage({
    treeId,
    text,
    model,
    searchModel,
    signal,
    onText: (text) => texts.push(text),
    onEdit: (edit) => edits.push(edit),
    onSearch: (search) => searches.push(search),
  }).then(() => ({ requests, texts, edits, searches }));
};

/**
 * A model that searches, and finds one page of each of the domains for each
 * question, see chat-search.test.ts for what a search makes of that
 */
function fakeSearchModel(domains: string[], fail?: () => void) {
  const questions: string[] = [];
  const model = {
    generateContent: async (request: { contents: Content[] }) => {
      const part = request.contents[0]!.parts[0]!;
      questions.push("text" in part ? (part.text ?? "") : "");
      fail?.();
      return {
        response: {
          text: () => "Ten percent a year.",
          candidates: [
            {
              groundingMetadata: {
                groundingChunks: domains.map((domain) => ({
                  web: { uri: `https://redirect.example/${domain}`, domain },
                })),
                searchEntryPoint: { renderedContent: "<div>Suggestions</div>" },
              },
            },
          ],
        },
      };
    },
  } as unknown as SearchModel;
  return { model, questions };
}

const searchLaw = (question = "What is the rate of interest?") => ({
  name: "search_law",
  args: { question, jurisdiction: "California" },
});

const setReason = (sourceId: string) => ({
  name: "set_branch_text",
  args: { id: "n5", reason: "At ten percent.", sourceId, askFirst: false },
});

const getReason = () =>
  Object.values(getTree().edges).find((edge) => edge.data?.label === "Granted")!
    .data!.description;

const setProbabilities = (askFirst: boolean, granted = 0.4) => ({
  name: "set_probabilities",
  args: {
    nodeId: "n1",
    branches: [
      { id: "n2", probability: 1 - granted },
      { id: "n5", probability: granted },
    ],
    askFirst,
  },
});

beforeEach(() => {
  useChatStore.setState({ chats: {} });
  const tree = convertAIStructureToDecisionTree(
    {
      currency: "USD",
      summary: "Summary.",
      issues: [],
      nodes,
      openQuestions: [],
    },
    "Tree",
    undefined,
    "legal",
  );
  treeId = useTreeStore.getState().loadTree(tree, false);
  useTreeStore.getState().arrange();
  useTreeStore.temporal.getState().clear();
});

describe("buildChatSystemInstruction", () => {
  test("should put the prompts first and the case description last", () => {
    const instruction = buildChatSystemInstruction("CHAT", "METHOD", {
      issues: ["Is the motion granted? Yes or no"],
      openQuestions: ["The description does not name the court."],
      source: { text: "The buyer sued." },
    });
    const places = [
      "CHAT",
      "<method>\nMETHOD\n</method>",
      "<issues>\n1. Is the motion granted? Yes or no\n</issues>",
      "<open_questions>\n1. The description does not name the court.\n</open_questions>",
      "<case_description>\nThe buyer sued.\n</case_description>",
    ].map((part) => instruction.indexOf(part));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBe(0);
  });

  test("should say so when there is no case description", () => {
    const instruction = buildChatSystemInstruction("CHAT", "METHOD", undefined);
    expect(instruction).toContain("There is no case description");
    expect(instruction).not.toContain("<issues>");
  });

  test("should name the text a description for a general tree", () => {
    const instruction = buildChatSystemInstruction(
      "CHAT",
      "METHOD",
      { source: { text: "The council needs software." } },
      "general",
    );
    expect(instruction).toContain("# The description\n\n<case_description>");
    expect(instruction).not.toContain("case description");
    expect(
      buildChatSystemInstruction("CHAT", "METHOD", undefined, "general"),
    ).toContain("There is no description for this tree.");
  });
});

describe("getContentDomainText", () => {
  const tree = () => selectCurrentTree(useTreeStore.getState())!;

  test("should tell from the message, the tree and its rows", () => {
    const text = getContentDomainText(
      tree(),
      [{ role: "user", text: "An earlier message" }],
      "Is this a good idea?",
    )!;
    expect(text.indexOf("Is this a good idea?")).toBe(0);
    expect(text).toContain("An earlier message");
    expect(text).toContain("Tree");
    // NOTE: the questions and labels of the rows
    expect(text).toContain("Is the motion granted?");
    expect(text).toContain("Denied");
  });

  test("should say nothing from too little", () => {
    const empty = useTreeStore.getState().createTree("New", "");
    expect(
      getContentDomainText(useTreeStore.getState().trees[empty]!, [], "hi"),
    ).toBeNull();
  });
});

describe("getChatIntro", () => {
  test("should count where the reasons of a tree come from", () => {
    const source = { text: "The motion is likely to be denied." };
    const tree = convertAIStructureToDecisionTree(
      {
        currency: null,
        summary: "",
        issues: [],
        openQuestions: [],
        nodes: nodes.map((node) => ({
          ...node,
          value: node.value === null ? null : node.value / 4000000,
          quote:
            node.id === "n2"
              ? "likely to be denied"
              : node.id === "n3"
                ? "a high award"
                : null,
        })),
      },
      "Tree",
      source,
      "legal",
    );
    expect(getChatIntro(tree)).toEqual({
      nodes: 5,
      quoted: 1,
      suggested: 2,
      notFound: 1,
      hasPlaceholderAmounts: true,
    });
    expect(getChatIntro(getTree())).toEqual({
      nodes: 5,
      quoted: 0,
      suggested: 0,
      notFound: 0,
      hasPlaceholderAmounts: false,
    });
  });
});

describe("buildChatContents", () => {
  const edit = (status: ChatEdit["status"]): ChatEdit => ({
    id: status,
    call: { name: "set_probabilities", args: {} },
    sentence: `Probabilities ${status}.`,
    status,
  });

  test("should give the tree with the latest message only", async () => {
    await send([{ text: ["First reply."] }], "First");
    const { requests } = await send([{ text: ["Second reply."] }], "Second");
    const contents = requests[0]!;

    expect(contents.map((content) => content.role)).toEqual([
      "user",
      "model",
      "user",
    ]);
    expect(getText(contents[0])).toBe("First");
    expect(getText(contents[1])).toBe("First reply.");
    expect(getText(contents[2])).toMatch(
      /^<tree_description>\nTree\n\nSummary\.\n<\/tree_description>\n\n<tree>\n\[\{"id":"n1"/,
    );
    expect(getText(contents[2])).toMatch(/<\/tree>\n\nSecond$/);
    // The ids of the nodes themselves are not sent
    expect(getText(contents[2])).not.toContain(Object.keys(getTree().nodes)[0]);
  });

  test("should say what became of the edits of a reply, with the next message", () => {
    const contents = buildChatContents(
      [
        { id: "1", role: "user", text: "First", createdAt: "" },
        {
          id: "2",
          role: "ai",
          text: "",
          edits: [edit("done"), edit("rejected"), edit("waiting")],
          createdAt: "",
        },
        { id: "3", role: "user", text: "Second", createdAt: "" },
      ],
      getTree(),
      {},
    );
    expect(getText(contents[1])).toBe("(No text.)");
    expect(getText(contents[2])).toContain(
      "<earlier_edits>\n- Made: Probabilities done.\n- Rejected by the user, and not made: Probabilities rejected.\n- Waiting for the user to accept or reject: Probabilities waiting.\n</earlier_edits>",
    );
  });

  test("should start with a message of the user", () => {
    const contents = buildChatContents(
      [
        { id: "1", role: "ai", text: "Reply", createdAt: "" },
        { id: "2", role: "user", text: "Question", createdAt: "" },
      ],
      getTree(),
      {},
    );
    expect(contents.map((content) => content.role)).toEqual(["user"]);
  });

  test("should say what is selected, and where else its issue is decided", async () => {
    const tree = getTree();
    const high = Object.values(tree.edges).find(
      (edge) => edge.data?.label === "High",
    )!;
    useTreeStore.getState().selectEdge(high.id);
    const { requests } = await send([{ text: ["Reply."] }]);
    expect(getText(requests[0]![0])).toContain(
      '<selection>\nThe branch "High" (row n3) of "How much is awarded?" (row n2). It is reached by: Denied › High.\n</selection>',
    );

    useTreeStore.getState().selectNode(high.source);
    useTreeStore
      .getState()
      .updateNodeData(
        Object.values(getTree().nodes).find(
          (node) => node.data.description === "Is the motion granted?",
        )!.id,
        { description: "How much is awarded?" },
      );
    const second = await send([{ text: ["Reply."] }]);
    expect(getText(second.requests[0]!.at(-1))).toContain(
      'The node "How much is awarded?" (row n2). It is reached by: Denied. The same issue is also decided at row n1.',
    );
  });
});

describe("sendChatMessage", () => {
  test("should add the message and a reply of text", async () => {
    const before = selectUndoableState(useTreeStore.getState());
    const { texts, edits } = await send(
      [{ text: ["Because ", "of the standard."] }],
      "Why 30%?",
    );
    expect(getChat().messages).toMatchObject([
      { role: "user", text: "Why 30%?" },
      { role: "ai", text: "Because of the standard." },
    ]);
    expect(getReply().edits).toBeUndefined();
    expect(texts).toEqual(["Because ", "Because of the standard."]);
    expect(edits).toEqual([]);
    expect(selectUndoableState(useTreeStore.getState())).toEqual(before);
  });

  test("should make an edit that the user asked for, and tell the AI", async () => {
    const { requests, edits } = await send(
      [{ calls: [setProbabilities(false)] }, { text: ["As you say."] }],
      "Set granted to 40%.",
    );
    expect(getProbabilities()).toMatchObject({ n2: 0.6, n5: 0.4 });
    expect(getReply()).toMatchObject({
      text: "As you say.",
      edits: [
        {
          status: "done",
          sentence:
            'Probabilities of "Is the motion granted?": Denied 70% → 60%, Granted 30% → 40%.',
          note: "Expected value $1.8M → $1.5M",
        },
      ],
    });
    expect(edits).toHaveLength(1);

    // The second request has the call as it came, and its result
    const [call, result] = requests[1]!.slice(-2);
    expect(call).toMatchObject({
      role: "model",
      parts: [{ thoughtSignature: "signature" }],
    });
    expect(result).toEqual({
      role: "user",
      parts: [
        {
          type: "functionResponse",
          functionResponse: {
            name: "set_probabilities",
            id: "call-1-0",
            response: { result: "Made. Expected value $1.8M → $1.5M" },
          },
        },
      ],
    });

    // One undo step
    useTreeStore.temporal.getState().undo();
    expect(getProbabilities()).toMatchObject({ n2: 0.7, n5: 0.3 });
  });

  test("should hold an edit that the user did not ask for", async () => {
    const { requests } = await send(
      [{ calls: [setProbabilities(true)] }, { text: ["The other side says…"] }],
      "Argue the other side.",
    );
    expect(getProbabilities()).toMatchObject({ n2: 0.7, n5: 0.3 });
    expect(getReply().edits).toMatchObject([{ status: "waiting" }]);
    expect(getReply().edits![0]!.note).toBeUndefined();
    expect(JSON.stringify(requests[1]!.at(-1))).toContain("Not made yet");
  });

  test("should hold an edit of a tool that always asks", async () => {
    await send([
      {
        calls: [
          {
            name: "delete_branch",
            args: {
              id: "n4",
              branches: [{ id: "n3", probability: 1 }],
              askFirst: false,
            },
          },
        ],
      },
    ]);
    expect(getRows()).toHaveLength(5);
    expect(getReply().edits).toMatchObject([{ status: "waiting" }]);
  });

  test("should tell the AI what is wrong with a call, for it to correct", async () => {
    const { requests } = await send([
      { calls: [setProbabilities(false, 1.4)] },
      { calls: [setProbabilities(false, 0.4)] },
      { text: ["Done."] },
    ]);
    expect(JSON.stringify(requests[1]!.at(-1))).toContain('"error"');
    expect(getProbabilities()).toMatchObject({ n2: 0.6, n5: 0.4 });
    // Only the call that was sound is in the chat
    expect(getReply().edits).toHaveLength(1);
  });

  test("should give a new node a short id for the next call", async () => {
    await send([
      {
        calls: [
          {
            name: "add_branch",
            args: {
              parentId: "n2",
              label: "Mid",
              reason: "A compromise verdict.",
              probability: 0.2,
              value: 2000000,
              branches: [
                { id: "n3", probability: 0.4 },
                { id: "n4", probability: 0.4 },
              ],
              askFirst: false,
            },
          },
        ],
      },
      {
        calls: [
          {
            name: "set_node_fields",
            args: { id: "n6", value: 2500000, askFirst: false },
          },
        ],
      },
    ]);
    expect(getRows().find((row) => row.id === "n6")).toMatchObject({
      label: "Mid",
      value: 2500000,
      // NOTE: without a case description, a reason has no footnote
      reason: "A compromise verdict.",
    });
    expect(getReply().edits).toMatchObject([
      { status: "done" },
      { status: "done", sentence: 'Value of "Mid": $2M → $2.5M.' },
    ]);
  });

  describe("with a search", () => {
    beforeEach(() => {
      jest.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    test("should search for the AI, and give it what was found", async () => {
      const search = fakeSearchModel(["blog.example.com", "courts.ca.gov"]);
      const { requests, searches } = await send(
        [{ calls: [searchLaw()] }, { text: ["Ten percent."] }],
        "Look up the rate of interest.",
        undefined,
        search.model,
      );
      // Only the question and the jurisdiction went to the search
      expect(search.questions).toEqual([
        "Jurisdiction: California\nQuestion: What is the rate of interest?",
      ]);
      const told = JSON.stringify(requests[1]!.at(-1));
      expect(told).toContain("Ten percent a year.");
      expect(told).toContain('"id":"s2","domain":"courts.ca.gov"');
      expect(told).toContain('"citable":false');
      // The chat is told when a search starts and when it ends
      expect(searches.map((s) => s.status)).toEqual(["searching", "found"]);
      expect(getReply()).toMatchObject({
        text: "Ten percent.",
        searches: [
          {
            status: "found",
            question: "What is the rate of interest?",
            jurisdiction: "California",
            sources: [
              { id: "s2", domain: "courts.ca.gov", kind: "primary" },
              { id: "s1", domain: "blog.example.com", kind: "other" },
            ],
          },
        ],
      });
      expect(getReply().edits).toBeUndefined();
    });

    test("should let a reason rest on a source of law of the search, and not on another page", async () => {
      const search = fakeSearchModel(["blog.example.com", "courts.ca.gov"]);
      const { requests } = await send(
        [
          { calls: [searchLaw()] },
          { calls: [setReason("s1")] },
          { calls: [setReason("s2")] },
          { text: ["Done."] },
        ],
        "Look it up and put it in the reason.",
        undefined,
        search.model,
      );
      expect(JSON.stringify(requests[2]!.at(-1))).toContain("blog.example.com");
      expect(getReason()).toBe(
        `At ten percent.\n\n${SOURCE_SEARCH} courts.ca.gov`,
      );
      expect(getReply().edits).toMatchObject([
        {
          status: "done",
          sentence:
            'Reason for "Granted": At ten percent. Source: courts.ca.gov.',
        },
      ]);
    });

    test("should know the sources of an earlier search in a later turn, and number new ones on", async () => {
      const search = fakeSearchModel(["courts.ca.gov"]);
      await send(
        [{ calls: [searchLaw()] }, { text: ["Ten percent."] }],
        "Look it up.",
        undefined,
        search.model,
      );
      const { requests } = await send(
        [{ calls: [setReason("s1"), searchLaw("And after judgment?")] }],
        "Put it in the reason, and look up the rate after judgment.",
        undefined,
        search.model,
      );
      expect(getText(requests[0]!.at(-1))).toContain(
        '<earlier_searches>\n- Searched for "What is the rate of interest?" (California): Ten percent a year. Sources: s1 courts.ca.gov (primary).\n</earlier_searches>',
      );
      expect(getReason()).toBe(
        `At ten percent.\n\n${SOURCE_SEARCH} courts.ca.gov`,
      );
      expect(getReply().searches![0]!.sources).toMatchObject([{ id: "s2" }]);
    });

    test("should accept an edit that waited and that rests on a search", async () => {
      const search = fakeSearchModel(["courts.ca.gov"]);
      await send(
        [
          { calls: [searchLaw()] },
          {
            calls: [
              {
                ...setReason("s1"),
                args: { ...setReason("s1").args, askFirst: true },
              },
            ],
          },
          { text: ["I suggest a new reason."] },
        ],
        "Look it up.",
        undefined,
        search.model,
      );
      expect(getReason()).toBe("Because granted");
      acceptChatEdit(treeId, getReply().edits![0]!);
      expect(getReply().edits).toMatchObject([{ status: "accepted" }]);
      expect(getReason()).toBe(
        `At ten percent.\n\n${SOURCE_SEARCH} courts.ca.gov`,
      );
    });

    test("should stop the AI at the limit of searches for a message", async () => {
      const search = fakeSearchModel(["courts.ca.gov"]);
      const { requests } = await send(
        [
          {
            calls: [searchLaw("One?"), searchLaw("Two?"), searchLaw("Three?")],
          },
          { text: ["Two of three."] },
        ],
        "Look up three things.",
        undefined,
        search.model,
      );
      expect(search.questions).toHaveLength(2);
      expect(getReply().searches).toHaveLength(2);
      expect(JSON.stringify(requests[1]!.at(-1))).toContain("Only 2 searches");
    });

    test.each([
      ["without a model that searches", undefined, "not available"],
      [
        "with arguments that are wrong",
        fakeSearchModel([]).model,
        "jurisdiction",
      ],
    ])(
      "should tell the AI that it cannot search %s",
      async (name, model, told) => {
        const call = name.startsWith("with arguments")
          ? { name: "search_law", args: { question: "What?" } }
          : searchLaw();
        const { requests } = await send(
          [{ calls: [call] }, { text: ["I could not search."] }],
          "Look it up.",
          undefined,
          model,
        );
        expect(JSON.stringify(requests[1]!.at(-1))).toContain(told);
        expect(getReply().searches).toBeUndefined();
        expect(getReply().text).toBe("I could not search.");
      },
    );

    test("should go on after a search that failed, or that found nothing", async () => {
      const failing = fakeSearchModel([], () => {
        throw new Error("quota");
      });
      await send(
        [{ calls: [searchLaw()] }, { text: ["The search failed."] }],
        "Look it up.",
        undefined,
        failing.model,
      );
      expect(getReply()).toMatchObject({
        text: "The search failed.",
        searches: [{ status: "failed", sources: [] }],
      });
      expect(getReply().error).toBeUndefined();

      const { requests } = await send(
        [{ calls: [searchLaw()] }, { text: ["Nothing was found."] }],
        "Again.",
        undefined,
        fakeSearchModel([]).model,
      );
      expect(JSON.stringify(requests[1]!.at(-1))).toContain("found nothing");
      expect(getReply().searches).toMatchObject([{ status: "nothing" }]);
    });

    test("should end the turn when a search is stopped", async () => {
      const abortController = new AbortController();
      const stopping = fakeSearchModel(["courts.ca.gov"], () => {
        abortController.abort();
        throw new Error("aborted");
      });
      const { searches } = await send(
        [{ calls: [searchLaw()] }, { text: ["Never said."] }],
        "Look it up.",
        abortController.signal,
        stopping.model,
      );
      expect(searches.map((s) => s.status)).toEqual(["searching"]);
      expect(getReply()).toMatchObject({ role: "ai", text: "" });
      expect(getReply().error).toBeUndefined();
      expect(getReply().searches).toBeUndefined();
    });
  });

  test("should stop after the limit of rounds of calls", async () => {
    const rounds = Array.from({ length: 10 }, (_, index) => ({
      calls: [setProbabilities(false, 0.1 + index / 100)],
    }));
    const { requests } = await send(rounds);
    expect(requests).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(getReply().edits).toHaveLength(MAX_TOOL_ROUNDS);
  });

  test("should keep the edits that were made when the AI then fails", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    await send([{ calls: [setProbabilities(false)] }, { fail: "503" }]);
    expect(getProbabilities()).toMatchObject({ n5: 0.4 });
    expect(getReply()).toMatchObject({
      role: "ai",
      text: "",
      error: "503",
      edits: [{ status: "done" }],
    });
    error.mockRestore();
  });

  test("should add a reply without an error when the user stops it", async () => {
    const controller = new AbortController();
    controller.abort();
    await send([{ fail: "AbortError" }], "Hello", controller.signal);
    expect(getReply()).toMatchObject({ role: "ai", text: "" });
    expect(getReply().error).toBeUndefined();
  });

  test("should do nothing for a tree that is not open", async () => {
    const other = useTreeStore.getState().createTree("Other");
    expect(useTreeStore.getState().currentTreeId).toBe(other);
    await send([{ text: ["Reply."] }]);
    expect(useChatStore.getState().chats[treeId]).toBeUndefined();
  });
});

describe("accepting and rejecting an edit", () => {
  const hold = async () => {
    await send([{ calls: [setProbabilities(true)] }]);
    return getReply().edits![0]!;
  };

  test("should make an accepted edit as the AI wrote it", async () => {
    acceptChatEdit(treeId, await hold());
    expect(getProbabilities()).toMatchObject({ n2: 0.6, n5: 0.4 });
    expect(getReply().edits![0]).toMatchObject({
      status: "accepted",
      note: "Expected value $1.8M → $1.5M",
    });
  });

  test("should not make a rejected edit", async () => {
    rejectChatEdit(treeId, await hold());
    expect(getProbabilities()).toMatchObject({ n2: 0.7, n5: 0.3 });
    expect(getReply().edits![0]).toMatchObject({ status: "rejected" });
  });

  test("should say why an accepted edit no longer fits the tree", async () => {
    const edit = await hold();
    const granted = Object.values(getTree().edges).find(
      (edge) => edge.data?.label === "Granted",
    )!;
    useTreeStore.getState().deleteSubTree(granted.target);

    acceptChatEdit(treeId, edit);
    expect(getProbabilities()).toMatchObject({ n2: 0.7 });
    expect(getReply().edits![0]).toMatchObject({
      status: "failed",
      note: expect.stringContaining("n5 is not a branch of n1"),
    });
  });

  test("should tell the AI what the user chose, with the next message", async () => {
    rejectChatEdit(treeId, await hold());
    const { requests } = await send([{ text: ["Understood."] }], "No.");
    expect(getText(requests[0]!.at(-1))).toContain(
      "- Rejected by the user, and not made: Probabilities of",
    );
  });
});

describe("generating a tree in the chat", () => {
  const caseDescription = `The buyer sued the seller for a roof that leaks. ${"The roof was fixed twice and leaks still. ".repeat(10)}`;
  const generated = {
    currency: "USD" as const,
    summary: "A roof that leaks.",
    issues: ["Is the seller liable? Yes or no"],
    nodes,
    openQuestions: ["Which court?", "How much?", "When?", "Who?"],
  };
  const generateTree = jest.fn(async () => generated);
  const generate = { name: "generate_tree", args: {} };

  const sendGenerate = (
    rounds: Round[],
    text = caseDescription,
    signal?: AbortSignal,
    generate: typeof generateTree = generateTree,
  ) => {
    const { model, requests } = fakeModel(rounds);
    const generations: { status: string }[] = [];
    return sendChatMessage({
      treeId,
      text,
      model,
      generateTree: generate,
      onGeneration: (generation) => generations.push(generation),
      signal,
    }).then(() => ({ requests, generations }));
  };

  beforeEach(() => {
    generateTree.mockClear();
    useChatStore.setState({ chats: {} });
    treeId = useTreeStore.getState().createTree("Empty", "");
    // NOTE: as the chat keeps it before the message is sent, after the AI
    // told that the case is legal, see Chat.tsx
    useTreeStore.getState().setContentDomain(treeId, "legal");
    useTreeStore.temporal.getState().clear();
  });

  test("should fill an empty tree, and keep what Create keeps", async () => {
    const { requests, generations } = await sendGenerate([
      { calls: [generate] },
      { text: ["Done."] },
    ]);
    expect(generateTree).toHaveBeenCalledWith(
      caseDescription.trim(),
      "legal",
      expect.any(Function),
      undefined,
    );
    expect(getRows()).toHaveLength(nodes.length);
    expect(getTree().contentDomain).toBe("legal");
    expect(getTree().currency).toBe("USD");
    expect(getTree().description).toContain("A roof that leaks.");
    expect(getChat().source?.text).toBe(caseDescription.trim());
    expect(getChat().issues).toEqual(generated.issues);
    // NOTE: at most three, as the Create dialog keeps
    expect(getChat().openQuestions).toHaveLength(3);
    expect(generations.map((g) => g.status)).toEqual(["running", "done"]);
    expect(getReply().generation).toMatchObject({
      status: "done",
      nodes: nodes.length,
    });
    // NOTE: the turn ends with the tree, without a reply of the AI
    expect(requests).toHaveLength(1);
  });

  test("should keep the message as it was typed, and not send it again", async () => {
    await sendGenerate([{ calls: [generate] }, { text: ["Done."] }]);
    const message = getChat().messages[0]!;
    expect(message.isCaseDescription).toBe(true);
    expect(message.text).toBe(caseDescription);
    const contents = buildChatContents(
      getChat().messages,
      getTree(),
      getChat().aliases,
    );
    expect(getText(contents[0])).not.toContain("leaks still");
    expect(getText(contents[0])).toContain("Part of the case description");
  });

  test("should generate from every message of the user, as typed", async () => {
    const { model } = fakeModel([{ text: ["Which side is the tree for?"] }]);
    await sendChatMessage({ treeId, text: caseDescription, model });
    await sendGenerate(
      [{ calls: [generate] }, { text: ["Done."] }],
      "Defense.",
    );
    // NOTE: with the question of the AI, which an answer needs to be read
    expect(generateTree).toHaveBeenCalledWith(
      `${caseDescription.trim()}\n\nBefore the tree was built, the user was asked:\nWhich side is the tree for?\n\nThe user answered:\nDefense.`,
      "legal",
      expect.any(Function),
      undefined,
    );
    // NOTE: without it, so that a quote is only found in words of the user
    expect(getChat().source?.text).toBe(
      `${caseDescription.trim()}\n\nDefense.`,
    );
    const users = getChat().messages.filter((m) => m.role === "user");
    expect(users.map((m) => m.isCaseDescription)).toEqual([true, true]);
    expect(users[1]!.text).toBe("Defense.");
  });

  test("should generate from the description of the tree too", async () => {
    useTreeStore
      .getState()
      .updateTreeData({ description: caseDescription.trim() });
    await sendGenerate(
      [{ calls: [generate] }, { text: ["Done."] }],
      "Generate the tree from the description.",
    );
    const text = `${caseDescription.trim()}\n\nGenerate the tree from the description.`;
    expect(generateTree).toHaveBeenCalledWith(
      text,
      "legal",
      expect.any(Function),
      undefined,
    );
    expect(getChat().source?.text).toBe(text);
    // NOTE: the description of the tree stays as the user wrote it
    expect(getTree().description).toBe(caseDescription.trim());
  });

  test("should generate a tree that is not detected as general", async () => {
    // NOTE: a new tree, which has none until the AI tells
    treeId = useTreeStore.getState().createTree("Empty", "");
    await sendGenerate([{ calls: [generate] }, { text: ["Done."] }]);
    expect(generateTree).toHaveBeenCalledWith(
      caseDescription.trim(),
      "general",
      expect.any(Function),
      undefined,
    );
    expect(getTree().contentDomain).toBe("general");
    const contents = buildChatContents(
      getChat().messages,
      getTree(),
      getChat().aliases,
    );
    expect(getText(contents[0])).toContain("(Part of the description,");
  });

  test("should take the fill back with one undo", async () => {
    await sendGenerate([{ calls: [generate] }, { text: ["Done."] }]);
    useTreeStore.temporal.getState().undo();
    expect(getRows()).toHaveLength(0);
  });

  test("should refuse a tree that has nodes", async () => {
    await sendGenerate([{ calls: [generate] }]);
    const { requests } = await sendGenerate([{ calls: [generate] }, {}]);
    expect(generateTree).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(requests[1]!.at(-1))).toContain(
      "The tree has nodes already",
    );
    expect(getRows()).toHaveLength(nodes.length);
  });

  test("should refuse a message too short to be a case description", async () => {
    const { requests } = await sendGenerate(
      [{ calls: [generate] }, {}],
      "Make me a tree.",
    );
    expect(generateTree).not.toHaveBeenCalled();
    expect(JSON.stringify(requests[1]!.at(-1))).toContain("too short");
    expect(getReply().generation?.status).toBe("failed");
  });

  test("should generate only once in a turn", async () => {
    const { requests } = await sendGenerate([
      { calls: [generate, generate] },
      {},
    ]);
    expect(generateTree).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
  });

  test("should tell the AI when the generation fails, and change nothing", async () => {
    const failing = jest.fn(async () => {
      throw new Error("Overloaded");
    });
    const { requests } = await sendGenerate(
      [{ calls: [generate] }, {}],
      caseDescription,
      undefined,
      failing,
    );
    expect(JSON.stringify(requests[1]!.at(-1))).toContain(
      "The generation failed",
    );
    expect(getRows()).toHaveLength(0);
    expect(getChat().source).toBeUndefined();
    expect(getReply().generation?.status).toBe("failed");
  });

  test("should change nothing when the user stops it", async () => {
    const controller = new AbortController();
    const stopping = jest.fn(async () => {
      controller.abort();
      throw new Error("Aborted");
    });
    await sendGenerate(
      [{ calls: [generate] }],
      caseDescription,
      controller.signal,
      stopping,
    );
    expect(getRows()).toHaveLength(0);
    expect(getReply().generation?.status).toBe("stopped");
    expect(getReply().error).toBeUndefined();
  });

  test("should say that it cannot without a way to generate", async () => {
    const { model, requests } = fakeModel([{ calls: [generate] }, {}]);
    await sendChatMessage({ treeId, text: caseDescription, model });
    expect(JSON.stringify(requests[1]!.at(-1))).toContain("not available");
  });
});
