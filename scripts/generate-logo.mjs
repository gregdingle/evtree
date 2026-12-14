#!/usr/bin/env node
/**
 * Draws the TreeDecisions logo: a small decision tree as the app renders it,
 * simplified to a decision node, a chance node and a terminal node.
 *
 * Writes two SVG files:
 * - public/logo-color.svg: the nodes in the colors of the canvas
 * - public/logo-bw.svg: the nodes as outlines, in the gray of the branches,
 *   for the mark on exported images, see export.ts
 * and, with --bw-solid, a third, which is not used for now:
 * - public/logo-bw-solid.svg: the nodes filled, in the gray of the branches
 *
 * Usage: node scripts/generate-logo.mjs [--bw-solid]
 *
 * NOTE: the shapes and proportions follow NodeTypes.tsx and EdgeTypes.tsx. The
 * rest was chosen by eye, at sizes from 16 to 128 pixels, on the cream of the
 * landing page, white, and the dark background.
 *
 * NOTE: how the logo differs from a tree on the canvas, on purpose, so that it
 * reads when small:
 *
 * Shapes
 * - The triangle is 20% bigger than in the app, where it is 24 by 30 against
 *   34 for the square and the circle, so that the three look the same size.
 * - The square has slightly rounded corners. In the app they are square.
 * - The outlines are thicker for the size of a node: about 15% of its width,
 *   where the app's 3px border on a 34px node is about 9%.
 * - The triangle has an outline like the other shapes. In the app its edge is
 *   a second, bigger triangle behind it.
 * - The branches are a little thicker for the size of a node too: about 11%,
 *   where the app's are 3px, about 9%.
 * - The branches bend at 2/5 of the gap between two nodes, with a radius of 10
 *   at most. In the app they bend at a fixed distance from the node,
 *   SHORT_STEP_PX or the long step in edge-step.ts, with a radius of 20.
 * - The nodes are close together, with no labels, probabilities or values.
 *
 * Colors
 * - The fills are the app's: sky-400, rose-400 and green-400. The outlines
 *   of the square and the triangle are one step darker than the app's, 600
 *   where the app has 500. The outline of the circle is the app's rose-500,
 *   which is also the red of the bars of the landing page, see --brand-red in
 *   globals.css.
 * - The fills and outlines are the hex values of Tailwind 3. The app uses
 *   Tailwind 4, whose colors are a little brighter. The gray of the branches,
 *   slate-400, and the outline of the circle, rose-500, are the values of
 *   Tailwind 4, as in the app.
 * - The gray logos, public/logo-bw.svg and public/logo-bw-solid.svg, have no
 *   counterpart in the app: the nodes are in the gray of the branches, as
 *   outlines or filled.
 * - No logo has the blue of a selected node or branch.
 *
 * Size
 * - The branches get thinner less than the rest when the logo is drawn small,
 *   see BRANCH_WIDTH_EXPONENT. On the canvas, a zoom thins everything alike.
 * - Drawn small, the branches are straight lines, without the bends of the
 *   canvas, and the triangle is bigger still, see SMALL_MAX_SIZE.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
);

/** The logo is drawn in a box of this size, in the units of its viewBox */
const BOX = 100;

/** The space between the drawing and every side of the box */
const MARGIN = 4;

/** The size of the square and of the circle, as drawn before fitting */
const NODE_SIZE = 30;

/**
 * The triangle of a terminal node is 24 by 30 where the square and the circle
 * are 34, see NodeTypes.tsx. In the logo it is bigger, so that the three
 * shapes look the same size.
 */
const TRIANGLE_WIDTH = (NODE_SIZE * 24) / 34;
const TRIANGLE_HEIGHT = (NODE_SIZE * 30) / 34;
const TRIANGLE_SCALE = 1.2;

/** Where the branches bend, as a fraction of the gap between two nodes */
const ELBOW = 2 / 5;

/** The radius of the bends, at most */
const ELBOW_RADIUS = 10;

/** Line widths, as they look after fitting, with the logo drawn at REFERENCE_SIZE */
const OUTLINE_WIDTH = 4;
const BRANCH_WIDTH = 3;

/**
 * Drawn smaller than this, in pixels, the branches thin out less than the
 * rest, so that they still show at the size of a browser tab: their width in
 * pixels goes as the size to the power of BRANCH_WIDTH_EXPONENT, where 1 would
 * thin them like the rest.
 *
 * NOTE: done by media queries in the SVG, which test the size it is drawn
 * at, at the sizes in BRANCH_WIDTH_SIZES. Between two of these, the width of
 * the next smaller is used.
 */
const REFERENCE_SIZE = 128;
const BRANCH_WIDTH_EXPONENT = 0.5;
const BRANCH_WIDTH_SIZES = [64, 48, 32, 24, 16];

/**
 * Drawn at this size or smaller, in pixels, the branches are straight lines
 * from node to node, because the bends blur into a smudge, and the triangle is
 * SMALL_TRIANGLE_SCALE bigger, because it looks smaller than the square and
 * the circle. Both drawings are in the SVG, and a media query shows one.
 */
const SMALL_MAX_SIZE = 32;

/**
 * Grows from the right corners of the triangle, so that the drawing keeps its
 * bounds and its fit
 */
const SMALL_TRIANGLE_SCALE = 1.2;

/** The centers of the nodes, as drawn before fitting */
const NODES = {
  decision: { x: 16, y: 50 },
  chance: { x: 82, y: 22 },
  terminal: { x: 82, y: 78 },
};

/**
 * The colors of the canvas: the branches are slate-400, as in EdgeTypes.tsx.
 * The fills are sky-400, rose-400 and green-400, as in NodeTypes.tsx, with
 * outlines one step darker than the app's, so that the shapes keep their edge
 * when small. The circle has the outline of the app, rose-500, to match the
 * red bars of the landing page.
 *
 * NOTE: the hex values of the fills and outlines are those of Tailwind 3,
 * which were chosen by eye. The app's Tailwind 4 colors are a little brighter.
 * The outline of the circle is rose-500 of Tailwind 4, as an sRGB screen shows
 * it.
 */
const COLORS = {
  branch: "#90a1b9",
  decision: { fill: "#38bdf8", stroke: "#0284c7" },
  chance: { fill: "#fb7185", stroke: "#ff2056" },
  terminal: { fill: "#4ade80", stroke: "#16a34a" },
};

/** Rounds to keep the SVG short */
function round(n) {
  return Math.round(n * 1000) / 1000;
}

function triangleSize(small = false) {
  const scale = TRIANGLE_SCALE * (small ? SMALL_TRIANGLE_SCALE : 1);
  return {
    width: TRIANGLE_WIDTH * scale,
    height: TRIANGLE_HEIGHT * scale,
  };
}

/**
 * The points of the triangle, pointing left, as in the app. The small one, see
 * SMALL_MAX_SIZE, keeps the right side and the lower corner of the other.
 */
function trianglePoints(small = false) {
  const { x, y } = NODES.terminal;
  const base = triangleSize();
  const { width, height } = triangleSize(small);
  const right = x + base.width / 2;
  const bottom = y + base.height / 2;
  return [
    [right - width, bottom - height / 2],
    [right, bottom - height],
    [right, bottom],
  ];
}

/**
 * A branch from the right side of one node to the left side of another: a
 * step with rounded bends, like the edges of the canvas, see
 * smoothStepPath.ts
 */
function branchPath(x0, y0, x1, y1) {
  const bendX = x0 + (x1 - x0) * ELBOW;
  const direction = Math.sign(y1 - y0);
  const radius = Math.min(
    ELBOW_RADIUS,
    Math.abs(y1 - y0) / 2,
    bendX - x0,
    x1 - bendX,
  );
  return [
    `M${round(x0)} ${round(y0)}`,
    `H${round(bendX - radius)}`,
    `Q${round(bendX)} ${round(y0)} ${round(bendX)} ${round(y0 + direction * radius)}`,
    `V${round(y1 - direction * radius)}`,
    `Q${round(bendX)} ${round(y1)} ${round(bendX + radius)} ${round(y1)}`,
    `H${round(x1)}`,
  ].join("");
}

/** A straight branch, see SMALL_MAX_SIZE */
function straightPath(x0, y0, x1, y1) {
  return `M${round(x0)} ${round(y0)}L${round(x1)} ${round(y1)}`;
}

function branchesPath(draw, small) {
  const { decision, chance } = NODES;
  const fromX = decision.x + NODE_SIZE / 2;
  const [tipX, tipY] = trianglePoints(small)[0];
  return (
    draw(fromX, decision.y, chance.x - NODE_SIZE / 2, chance.y) +
    draw(fromX, decision.y, tipX, tipY)
  );
}

/**
 * The bounds of the drawing before fitting, with its lines at the given
 * widths. The round joins of the triangle reach half the line width past its
 * points.
 */
function bounds(outlineWidth, branchWidth) {
  const half = outlineWidth / 2;
  const boxes = [
    // the square and the circle
    ...[NODES.decision, NODES.chance].map(({ x, y }) => [
      x - NODE_SIZE / 2 - half,
      y - NODE_SIZE / 2 - half,
      x + NODE_SIZE / 2 + half,
      y + NODE_SIZE / 2 + half,
    ]),
    ...trianglePoints().map(([x, y]) => [
      x - half,
      y - half,
      x + half,
      y + half,
    ]),
    // the ends of the branches, with their round caps
    ...[NODES.chance, NODES.terminal].map(({ y }) => [
      NODES.decision.x,
      Math.min(y, NODES.decision.y) - branchWidth / 2,
      NODES.decision.x,
      Math.max(y, NODES.decision.y) + branchWidth / 2,
    ]),
  ];
  return {
    left: Math.min(...boxes.map((b) => b[0])),
    top: Math.min(...boxes.map((b) => b[1])),
    right: Math.max(...boxes.map((b) => b[2])),
    bottom: Math.max(...boxes.map((b) => b[3])),
  };
}

/**
 * The scale and offset that center the drawing in the box with MARGIN on the
 * closer sides. The lines are drawn thicker by the inverse of the scale, so
 * that they look OUTLINE_WIDTH and BRANCH_WIDTH wide, which changes the
 * bounds, so the scale is found by repeating until it settles.
 */
function fit() {
  const room = BOX - 2 * MARGIN;
  let scale = 1;
  for (let i = 0; i < 20; i++) {
    const b = bounds(OUTLINE_WIDTH / scale, BRANCH_WIDTH / scale);
    scale = Math.min(room / (b.right - b.left), room / (b.bottom - b.top));
  }
  const b = bounds(OUTLINE_WIDTH / scale, BRANCH_WIDTH / scale);
  return {
    scale,
    x: (BOX - scale * (b.right - b.left)) / 2 - scale * b.left,
    y: (BOX - scale * (b.bottom - b.top)) / 2 - scale * b.top,
  };
}

/**
 * The width of the branches in the units of the viewBox, before fitting, for
 * the logo drawn at the given size in pixels
 */
function branchWidthAt(size, scale) {
  return (
    (BRANCH_WIDTH * (REFERENCE_SIZE / size) ** (1 - BRANCH_WIDTH_EXPONENT)) /
    scale
  );
}

/** See BRANCH_WIDTH_EXPONENT */
function branchWidthQueries(scale) {
  return BRANCH_WIDTH_SIZES.map(
    (size) =>
      `@media (max-width:${size}px){.branches{stroke-width:${round(branchWidthAt(size, scale))}}}`,
  )
    .concat(
      `.small{display:none}`,
      `@media (max-width:${SMALL_MAX_SIZE}px){.large{display:none}.small{display:inline}}`,
    )
    .join("\n");
}

function styles(variant) {
  if (variant === "bw") {
    return `.branches,.decision,.chance,.terminal{fill:none;stroke:${COLORS.branch}}`;
  }
  if (variant === "bw-solid") {
    return `.branches{fill:none;stroke:${COLORS.branch}}.decision,.chance,.terminal{fill:${COLORS.branch};stroke:${COLORS.branch}}`;
  }
  return [
    `.branches{fill:none;stroke:${COLORS.branch}}`,
    ...["decision", "chance", "terminal"].map(
      (type) =>
        `.${type}{fill:${COLORS[type].fill};stroke:${COLORS[type].stroke}}`,
    ),
  ].join("");
}

function logo(variant) {
  const { scale, x, y } = fit();
  const { decision, chance } = NODES;
  const points = (small) =>
    trianglePoints(small)
      .map(([px, py]) => `${round(px)},${round(py)}`)
      .join(" ");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}">`,
    `<style>${styles(variant)}`,
    `.decision,.chance,.terminal{stroke-width:${round(OUTLINE_WIDTH / scale)};stroke-linejoin:round}`,
    `.branches{stroke-width:${round(BRANCH_WIDTH / scale)};stroke-linecap:round;stroke-linejoin:round}`,
    `${branchWidthQueries(scale)}</style>`,
    `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">`,
    `<path class="branches large" d="${branchesPath(branchPath, false)}"/>`,
    `<path class="branches small" d="${branchesPath(straightPath, true)}"/>`,
    `<rect class="decision" x="${decision.x - NODE_SIZE / 2}" y="${decision.y - NODE_SIZE / 2}" width="${NODE_SIZE}" height="${NODE_SIZE}" rx="${round(NODE_SIZE * 0.08)}"/>`,
    `<circle class="chance" cx="${chance.x}" cy="${chance.y}" r="${NODE_SIZE / 2}"/>`,
    `<polygon class="terminal large" points="${points(false)}"/>`,
    `<polygon class="terminal small" points="${points(true)}"/>`,
    `</g>`,
    `</svg>`,
    "",
  ].join("\n");
}

const variants = ["color", "bw"];
if (process.argv.includes("--bw-solid")) {
  variants.push("bw-solid");
}
for (const variant of variants) {
  const path = join(PUBLIC_DIR, `logo-${variant}.svg`);
  writeFileSync(path, logo(variant));
  process.stdout.write(`Wrote ${path}\n`);
}
