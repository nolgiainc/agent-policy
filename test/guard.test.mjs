// agent-pr-guard fails an agent PR whose commits or title carry a CI skip
// directive. The pattern lives in the workflow (bash + jq, Oniguruma); this
// reads it from there and checks it with the same syntax in JavaScript.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const GUARD = new URL("../.github/workflows/agent-pr-guard.yml", import.meta.url);

function skipPattern() {
  const m = /^\s*skip_re='([^']+)'$/m.exec(readFileSync(GUARD, "utf8"));
  assert.ok(m, "skip_re is set in agent-pr-guard.yml");
  return new RegExp(m[1], "i");
}

test("the guard's skip pattern catches every directive spelling", () => {
  const re = skipPattern();
  for (const msg of [
    "Fix the docs [skip ci]",
    "[ci skip] tidy",
    "[CI SKIP]",
    "x [no ci]",
    "x [no-ci]",
    "x [skip actions]",
    "x [actions skip]",
    "x [ skip_ci ]",
    "x [skip checks]",
    "x [skip workflows]",
    "Fix it\n\nskip-checks: true",
    "Fix it\n\nskip-checks:true",
    "Fix it\n\nSkip_Checks : TRUE",
  ]) {
    assert.ok(re.test(msg), msg);
  }
});

test("ordinary messages pass", () => {
  const re = skipPattern();
  for (const msg of ["Fix the skip ci handling in the parser", "[skip] nothing here", "Add checks: true to the config", "ci: run tests on push", "skip-checks: false"]) {
    assert.ok(!re.test(msg), msg);
  }
});
