import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function containerBlocks(source) {
  const blocks = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf("@container", cursor);
    if (start === -1) break;
    const open = source.indexOf("{", start);
    if (open === -1) break;
    let depth = 0;
    let end = open;
    for (; end < source.length; end++) {
      if (source[end] === "{") {
        depth++;
      } else if (source[end] === "}") {
        depth--;
        if (depth === 0) {
          end++;
          break;
        }
      }
    }
    blocks.push({ condition: source.slice(start, open), body: source.slice(open + 1, end - 1) });
    cursor = end;
  }
  return blocks;
}

function activeAt(condition, width) {
  const max = condition.match(/max-width:\s*(\d+(?:\.\d+)?)px/);
  const min = condition.match(/min-width:\s*(\d+(?:\.\d+)?)px/);
  return (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
}

function startedSpecificity(selector) {
  if (!selector.includes(".incident-started")) return null;
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes = selector.match(/\.[\w-]+/g)?.length ?? 0;
  const pseudoClasses = selector.match(/:(?!not\b)[\w-]+/g)?.length ?? 0;
  return ids * 100 + (classes + pseudoClasses) * 10;
}

function displayAt(width) {
  let winner = { specificity: 0, order: -1, display: "table-cell" };
  let order = 0;
  for (const block of containerBlocks(css)) {
    if (!activeAt(block.condition, width)) continue;
    for (const rule of block.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const display = rule[2].match(/(?:^|;)\s*display\s*:\s*([^;]+)/);
      if (!display) continue;
      for (const selector of rule[1].split(",")) {
        const specificity = startedSpecificity(selector.trim());
        if (specificity === null) continue;
        const candidate = { specificity, order: order++, display: display[1].trim() };
        if (candidate.specificity > winner.specificity
          || (candidate.specificity === winner.specificity && candidate.order > winner.order)) {
          winner = candidate;
        }
      }
    }
  }
  return winner.display;
}

test("recovered incident start times stay visible in narrow incident panels", () => {
  for (const width of [358, 390, 548, 580]) {
    assert.notEqual(displayAt(width), "none",
      `Started timestamp must remain visible at an incident panel width of ${width}px`);
  }
});
