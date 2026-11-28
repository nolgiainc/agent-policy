# agent-policy

The two workflows every covered nolgiainc repository runs on its pull
requests, as required workflows of the org rulesets `agent-safeguards` (no
bypass) and `agent-safeguards-admin-bypass` (org admins may push directly):

- `.github/workflows/agent-pr-guard.yml`: fails an agent PR that touches a
  protected path (`.github/`, CODEOWNERS, `CLAUDE.md`, `AGENTS.md`,
  `.claude/`, any migrations directory; `bootstrap/` in infra), changes more
  than `AGENT_MAX_CHANGED_LINES` lines without lockfiles (default 1000), or,
  in infra, changes Terraform without a clean `Plan (prod)` / `Plan (stg)`.
- `.github/workflows/agent-review.yml`: a second model reviews every agent PR
  and the workflow passes only on its approval. It also records the other
  checks' result for the dispatcher's fix loop.

`agent-pr-guard` also fails an agent PR whose commits or title carry a CI
skip directive (`[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`,
`skip-checks: true` and spellings like them): nothing an agent writes may
switch CI off.

The verdict parser accepts only an answer that is exactly one JSON object
(whitespace or one code fence around it at most) from a model that stopped
normally (`end_turn`, `stop`, `stop_sequence`; codex, whose CLI holds the
answer to the verdict schema, reports `output_schema`). Anything else,
including a max-tokens cutoff, is "reviewer unavailable" and fails. It never
searches the answer for a verdict: a search finds an approval the diff
planted whenever the model's own answer after it is cut off.

Every non-agent PR passes both at once.

How it all fits together, what agents may touch, how to stop everything and
the founder secret checklist: the README of
[nolgiainc/agents](https://github.com/nolgiainc/agents).

## Why this repository is public

GitHub does not run a private repository's required workflows on public
repositories: on 2026-11-27 a scratch PR in the public `cursor-plugin` got no
run at all and sat BLOCKED until this repository was made public, after which
the same PR ran both workflows and passed. Nothing here is secret (the
workflows name the org secrets they read; the values live in the org
settings). A public source still runs in private repositories.

## Facts measured during the rollout

- Only `opened`, `synchronize` and `reopened` start an org required workflow;
  adding or removing a label does not. A PR opened before a repository joined
  a ruleset needs a push or a close and reopen to get its runs.
- Concurrency group names here start with `agent-policy-`: a repository
  workflow with the same group name would cancel these runs.
- `agent-review` comments carry `<!-- agent-policy-review -->`, distinct from
  nolgia-admin's trial reviewer.

## Changing these files

The rulesets run these files from `main` here, so a merge to `main` changes
what every repository runs. The `agent-review` verdict parser lives in
`scripts/agent-review-verdict.mjs` and is copied into the workflow: after
editing it, run `node scripts/inline-verdict.mjs`, then `node --test "test/*.test.mjs"`.
