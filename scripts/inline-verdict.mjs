// Copies scripts/agent-review-verdict.mjs into the heredoc in
// .github/workflows/agent-review.yml (the `report` job). A required workflow
// runs with the target repository's token and cannot check this repository
// out, so the parser has to live inside the workflow file.
//
//   node scripts/inline-verdict.mjs           rewrite the workflow
//   node scripts/inline-verdict.mjs --check   exit 1 if it is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const WORKFLOW = join(root, ".github/workflows/agent-review.yml");
export const PARSER = join(root, "scripts/agent-review-verdict.mjs");
const OPEN = "<<'VERDICT_EOF'";
const CLOSE = "VERDICT_EOF";

/** The workflow text with the heredoc body replaced by `parser`. */
export function inline(workflow, parser) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((l) => l.includes(OPEN));
  if (start < 0) throw new Error(`no ${OPEN} line in the workflow`);
  const end = lines.findIndex((l, i) => i > start && l.trim() === CLOSE);
  if (end < 0) throw new Error(`no closing ${CLOSE} line in the workflow`);
  const indent = lines[end].match(/^ */)[0];
  const body = parser.replace(/\n$/, "").split("\n").map((l) => (l === "" ? "" : indent + l));
  if (body.some((l) => l.trim() === CLOSE)) throw new Error(`the parser contains a ${CLOSE} line`);
  if (parser.includes("\t")) throw new Error("the parser contains a tab; YAML block scalars cannot hold one safely");
  return [...lines.slice(0, start + 1), ...body, ...lines.slice(end)].join("\n");
}

/** The heredoc body as the shell will write it (indentation removed). */
export function extract(workflow) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((l) => l.includes(OPEN));
  const end = lines.findIndex((l, i) => i > start && l.trim() === CLOSE);
  const indent = lines[end].match(/^ */)[0];
  return `${lines
    .slice(start + 1, end)
    .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()))
    .join("\n")}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const workflow = readFileSync(WORKFLOW, "utf8");
  const parser = readFileSync(PARSER, "utf8");
  const next = inline(workflow, parser);
  if (process.argv.includes("--check")) {
    if (next !== workflow) {
      console.error("agent-review.yml is out of date: run node scripts/inline-verdict.mjs");
      process.exit(1);
    }
    console.log("agent-review.yml carries the current parser.");
  } else {
    writeFileSync(WORKFLOW, next);
    console.log("Inlined the parser into agent-review.yml.");
  }
}
