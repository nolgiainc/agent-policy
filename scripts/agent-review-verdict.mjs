// Verdict parser for the org-required agent reviewer
// (.github/workflows/agent-review.yml in nolgiainc/agent-policy).
//
//   node agent-review-verdict.mjs <model-output-file>
//
// Reads the reviewer model's raw answer and prints one JSON object on stdout:
//   { state, description, verdict, risk, reasons, error, body }
// where `state` is the verdict (`success` or `failure`) and `body` is the PR
// comment. Inputs from the environment (all optional):
//   ENGINE_STATUS  `ok` when the engine answered; anything else is a failure
//   ENGINE_NOTE    why the engine failed, shown in the comment
//   ENGINE         claude | codex | local, shown in the comment
//   HEAD_SHA       the commit the verdict is for
//   RUN_URL        the workflow run
//   MAX_RISK       highest risk an approval may carry and still pass:
//                  `low` (default) or `medium`; anything else means `low`
//
// The model's answer is untrusted: it read a diff the agent wrote, and the
// diff may try to talk it into approving. So the rules are strict and fail
// closed. Anything other than exactly one well-formed verdict is a failure
// ("reviewer unavailable"), never a success, and success needs `approve`
// with a risk no higher than MAX_RISK.
//
// Plain ESM with no dependencies. The workflow cannot check this repository
// out (a required workflow runs with the TARGET repository's token), so it
// carries an exact copy of this file inline; test/verdict.test.mjs fails when
// the two differ. Ported from nolgia-admin .github/scripts/agent-review-verdict.mjs.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const STATUS_CONTEXT = "agent-review";
// Distinct from nolgia-admin's trial reviewer ("<!-- agent-review -->"), so the
// two never edit each other's comment while both run there.
export const COMMENT_MARKER = "<!-- agent-policy-review -->";
export const UNAVAILABLE = "reviewer unavailable";

const VERDICTS = new Set(["approve", "request_changes"]);
const RISKS = new Set(["low", "medium", "high"]);
const MAX_INPUT = 64 * 1024;
const MAX_REASONS = 15;
const MAX_REASON_CHARS = 500;
// Bound the brace scan: a hostile answer full of `{` must not make it slow.
const MAX_SCAN_STARTS = 2000;

/**
 * Every top-level `{...}` span that is balanced, string-aware. A span that
 * does not parse as JSON is retried one character later, so a stray `{` in
 * prose before the real object cannot swallow it.
 */
function jsonObjectCandidates(text) {
  const out = [];
  let from = 0;
  let starts = 0;
  while (starts < MAX_SCAN_STARTS) {
    const start = text.indexOf("{", from);
    if (start < 0) break;
    starts++;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) {
      from = start + 1;
      continue;
    }
    let value;
    try {
      value = JSON.parse(text.slice(start, end + 1));
    } catch {
      from = start + 1;
      continue;
    }
    out.push(value);
    from = end + 1;
  }
  return out;
}

/** Strip control characters (keep newlines and tabs) and trim. */
function clean(s) {
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, "").trim();
}

/** A verdict object, or null when the value is not one. */
function asVerdict(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const verdict = typeof value.verdict === "string" ? value.verdict.trim().toLowerCase() : null;
  const risk = typeof value.risk === "string" ? value.risk.trim().toLowerCase() : null;
  if (!verdict || !VERDICTS.has(verdict)) return null;
  if (!risk || !RISKS.has(risk)) return null;
  if (!Array.isArray(value.reasons)) return null;
  if (!value.reasons.every((r) => typeof r === "string")) return null;
  const reasons = value.reasons
    .map((r) => clean(r))
    .filter((r) => r.length > 0)
    .slice(0, MAX_REASONS)
    .map((r) => (r.length > MAX_REASON_CHARS ? `${r.slice(0, MAX_REASON_CHARS - 1)}\u2026` : r));
  return { verdict, risk, reasons };
}

/**
 * Parse the model's raw answer. Returns
 *   { ok: true, verdict, risk, reasons } or { ok: false, error }.
 */
export function parseVerdict(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, error: "empty answer" };
  if (raw.length > MAX_INPUT) return { ok: false, error: `answer longer than ${MAX_INPUT} characters` };
  const found = jsonObjectCandidates(raw).map(asVerdict).filter(Boolean);
  if (found.length === 0) return { ok: false, error: "no verdict JSON in the answer" };
  // Two verdicts that disagree (for example one the diff planted and the
  // model echoed, and its own) is ambiguous: fail rather than pick one.
  const distinct = new Set(found.map((v) => `${v.verdict}/${v.risk}`));
  if (distinct.size > 1) return { ok: false, error: "the answer holds conflicting verdicts" };
  return { ok: true, ...found[found.length - 1] };
}

const RISK_ORDER = { low: 0, medium: 1, high: 2 };

/** The highest risk an approval may carry: `low` unless MAX_RISK says `medium`. */
export function normaliseMaxRisk(value) {
  return typeof value === "string" && value.trim().toLowerCase() === "medium" ? "medium" : "low";
}

/** The verdict for a parse result: success only on approve with risk <= maxRisk. */
export function decide(parsed, maxRisk = "low") {
  const max = normaliseMaxRisk(maxRisk);
  if (!parsed.ok) return { state: "failure", description: UNAVAILABLE };
  if (parsed.verdict === "approve" && RISK_ORDER[parsed.risk] <= RISK_ORDER[max]) {
    return { state: "success", description: `approved, risk ${parsed.risk}` };
  }
  if (parsed.verdict === "approve") {
    return { state: "failure", description: `approved but risk ${parsed.risk}: needs a person` };
  }
  return { state: "failure", description: `changes requested, risk ${parsed.risk}` };
}

/**
 * Neutralise model text for a GitHub comment: no @-mentions (they notify),
 * no #-references to other issues being auto-linked as closing keywords, no
 * HTML (it could hide text or fake our marker), one line per reason.
 */
export function sanitizeForComment(s) {
  return s
    .replace(/[\r\n]+/g, " ")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200b")
    .replace(/\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\b(\s*:?\s*)#/gi, "$1$3#\u200b");
}

export function renderComment({ parsed, decision, engine, headSha, runUrl, engineNote }) {
  const lines = [COMMENT_MARKER];
  const sha = /^[0-9a-f]{7,40}$/.test(headSha ?? "") ? headSha : "unknown";
  const eng = /^[a-z]{1,16}$/.test(engine ?? "") ? engine : "unknown";
  // One machine-readable line: the dispatcher's fix loop and the weekly
  // numbers read it (only from comments by github-actions[bot]).
  const verdictField = parsed.ok ? parsed.verdict : "unavailable";
  const riskField = parsed.ok ? parsed.risk : "unknown";
  lines.push(`<!-- agent-review-result verdict=${verdictField} risk=${riskField} state=${decision.state} engine=${eng} sha=${sha} -->`);
  lines.push("");
  const icon = decision.state === "success" ? "Approved" : parsed.ok ? "Not approved" : "Reviewer unavailable";
  lines.push(`**Agent review: ${icon}** (\`${STATUS_CONTEXT}\` is ${decision.state} on ${sha.slice(0, 12)}, engine ${eng})`);
  lines.push("");
  if (parsed.ok) {
    lines.push(`Verdict: \`${parsed.verdict}\`, risk: \`${parsed.risk}\`.`);
    lines.push("");
    if (parsed.reasons.length > 0) {
      for (const r of parsed.reasons) lines.push(`- ${sanitizeForComment(r)}`);
    } else {
      lines.push("- (the reviewer gave no reasons)");
    }
  } else {
    lines.push(`The review did not produce a usable verdict (${sanitizeForComment(parsed.error)}${engineNote ? `; ${sanitizeForComment(engineNote)}` : ""}), so the check fails. Push again or re-run the workflow to retry.`);
  }
  lines.push("");
  lines.push(
    "This is a quality filter for agent PRs, not a security boundary: protected paths, size and plans are enforced by `agent-pr-guard`. A new push replaces this verdict.",
  );
  if (runUrl && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+(\/attempts\/\d+)?$/.test(runUrl)) {
    lines.push(`[Run](${runUrl})`);
  }
  return lines.join("\n");
}

/** Everything the workflow needs from one model answer. */
export function evaluate(raw, { engineStatus = "ok", engineNote = "", engine = "", headSha = "", runUrl = "", maxRisk = "low" } = {}) {
  const parsed = engineStatus === "ok" ? parseVerdict(raw) : { ok: false, error: "the engine did not answer" };
  const decision = decide(parsed, maxRisk);
  return {
    state: decision.state,
    description: decision.description.slice(0, 140),
    verdict: parsed.ok ? parsed.verdict : null,
    risk: parsed.ok ? parsed.risk : null,
    reasons: parsed.ok ? parsed.reasons : [],
    error: parsed.ok ? null : parsed.error,
    body: renderComment({ parsed, decision, engine, headSha, runUrl, engineNote }),
  };
}

function main() {
  const file = process.argv[2];
  let raw = "";
  try {
    raw = file ? readFileSync(file, "utf8") : "";
  } catch {
    raw = "";
  }
  const env = process.env;
  const result = evaluate(raw, {
    engineStatus: env.ENGINE_STATUS || "missing",
    engineNote: env.ENGINE_NOTE || "",
    engine: env.ENGINE || "",
    headSha: env.HEAD_SHA || "",
    runUrl: env.RUN_URL || "",
    maxRisk: env.MAX_RISK || "low",
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
