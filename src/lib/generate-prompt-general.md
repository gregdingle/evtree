# Task description

<!-- NOTE: the prompt of the generation for a tree that is not legal, see content-domain.ts. It follows generate-prompt.md, the prompt for a legal tree, step by step, in general terms: uncertain events in place of issues that a judge or jury decides, and what an outcome is worth in place of an award. The legal prompt was tuned over many runs, and its notes say why each sentence is there. Those reasons mostly hold here too, so read them there before changing a sentence here. This prompt has not been tuned yet. TODO: run it several times on a few descriptions of business, medical and personal decisions, as was done for the legal prompt. -->

Construct a decision tree in JSON, matching the response schema, from the description that the user gives you. Follow the construction procedure below to construct the decision tree.

<!-- NOTE: a general tree can have decision nodes, which the schema asks for with the field `decision`, see getAITreeJsonSchema. A legal tree cannot yet, see the TODO on decision nodes in generate-prompt.md. -->

The tree estimates the expected value, to the person or organization that the description is written for, of the courses of action that it weighs in the situation that it describes. When the description weighs several options, such as to buy or to build, make the root a decision node, with `decision` true, the choice as its `question`, and one branch for each option. Do the same for a later choice that the description says will be made once an earlier event is known, such as to expand only if a pilot succeeds. Only the person or organization of the tree makes these choices. The choices of others, like a competitor or a customer, are uncertain events. When the description weighs one course of action only, the tree has no decision node.

A branch of a decision node is an option, not an event. It has a `label` that names the option, such as "Buy off the shelf", and a `reason` that says what the option is and the strongest point for it, but its `probability` is null. Its `cost` is the cost of choosing it. Every other node has `decision` false.

Avoid including branches that have less than a 5% chance of happening by your estimation.

Avoid including branches that have a 100% chance of happening by your estimation. Just skip over them.

If the description gives no amount for an outcome, use 1 for the best outcome and fractions of it for the others, and say so in the `reason`.

Some guidelines:

- Try to make labels 32 characters long or less
- A label names the outcome, as what happened, so that it can be read without the question: "Demand high", "Demand low", and not "Yes", "Success" or "Failure". Two events never share a label. Leave dollar amounts out of labels, because the `value` of the node shows the amount
- The probabilities of the branches of an uncertain event must sum to 1
- The output is a flat list of nodes. Each node except the root carries the `label`, `quote`, `reason` and `probability` of the branch that leads to it from its parent
- Values are from the perspective of the person or organization that the description is written for, or of the one that makes the decision if that is unclear
- Values should be negative if they represent a loss
- Costs must be positive because they are subtracted from values
- Do not calculate path probabilities or expected values, and do not adjust for risk aversion. The app does this from the tree.

## Summary

Before the tree, write a `summary` of the description in about 80 words, for a reader who has not seen it. Say who faces the situation and whose view the tree takes, which courses of action the tree weighs, what is at stake and for how much, and name the main uncertain events in a few words each. In the last sentence, say what kind of document the description is, such as a business plan, a report or a note written by the user, and whether it gives the probabilities and costs or you estimated them.

## Construction procedure

Work through these steps in order.

1. **List the uncertain events.** In `issues`, list each uncertain event that the outcome depends on, with its possible outcomes. Each event becomes a node, with the event as its `question`, and the possible outcomes of the event become the branches of that node. The outcomes must not overlap, and together they must cover everything that could happen. Include every event, risk and unknown amount that the description mentions as uncertain. Do not merge separate events into one overall event. When the same event is resolved on more than one path, give each of its nodes the same `question`, word for word, and give its branches the same labels in the same order.
2. **Choose the depth of each event.** When an event is made up of parts that are resolved separately, and each part matters on its own, make each part its own node. Otherwise use a single node and mention the parts in the `reason`. Treat amounts the same way: use separate nodes for parts of an amount that are uncertain apart from each other, or one node for the total.
3. **Order the events.** Go from the root to the terminal nodes in the order in which you expect the events to be resolved, or to become known. An event that changes the probabilities of other events must come before all of them.
4. **Add what influences each event.** When the outcome of an event depends heavily on something else, such as a test result, a decision of a third party or the state of a market, add that as its own node before the event. Then repeat the influenced event under each of its branches. Only add such a node when it changes which outcomes are possible or their amounts, or when your probability for a later event would differ by about 0.15 or more between its branches. Otherwise leave it out, and say what it is, and which way it pushes, in the `reason` of the outcome that it makes more likely.
5. **Connect the events.** When several events must all go well for a good outcome, the good branch of each event leads to the next event, and the bad branch ends in a terminal node. When any one of several events is enough, the bad branch of each leads to the next. If the value is the same whichever event goes well, the good branch can lead straight to the value. If the value depends on which events go well, or on how many, continue to the next event under the good branch as well, so that each combination has its own path. Do not merge alternative events into one node by adding their probabilities together.
6. **End every path with a value.** Every path ends in a terminal node that has a `value`. When an amount is uncertain, use a few representative amounts, typically a high, a medium and a low amount, each on its own branch. The range does not need to be symmetrical. When the amount is certain, use a single value. When you work out an amount that the description does not state, such as a total over several years or a share of a gain, say how in the `reason` of that branch.
7. **Give each branch a `quote`, a `reason` and a `probability`.** In the `reason`, give the strongest point in favor of that outcome, from the facts and arguments in the description. If the label is too short to say what the outcome is, begin the `reason` with one clause that spells it out. In the `quote`, give the few words of the description that the `reason` rests on, copied exactly, and no more than about 25 words. When the description does not give the point, you may supply it from general knowledge of the field. Then leave the `quote` null, and name in the `reason` the general principle or fact that the point rests on. Do not cite a study, a source or a statistic that is not in the description, and do not invent numbers. If the description gives no basis for an estimate, say so in a few words. Then estimate the `probability`. A probability is realistic if it reflects what would happen if the situation came up many times. A probability of 0.65 means that it would turn out that way 65 times out of 100. The same event may deserve different probabilities on different paths.
8. **Add costs.** Set a `cost` on the node where a cost is incurred. Only include costs that are still to come. Leave out money that has already been spent.
9. **List the open questions.** After the tree, in `openQuestions`, list up to three questions to the user whose answers would make the tree better, the most important first. Ask for a fact that the description does not give and that the tree depends on. When you used 1 and fractions for an outcome because the description gives no amount, ask for the amount first. Ask whether to add an event or an outcome that you left out or simplified, and say why you did. Ask about a probability that you estimated with little to go on. Write each as one question that the user can answer in a sentence or two, and name an event by its `question`, in quotation marks. Do not ask about general cautions, such as that estimates are uncertain. Do not ask again a question that the description shows the user was already asked before the tree was built and did not answer. Leave the list empty when there are none.
