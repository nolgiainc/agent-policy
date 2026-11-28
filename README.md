# agent-policy

The two workflows every nolgiainc repository runs on its pull requests, as
required workflows of the org rulesets `agent-safeguards` and
`agent-safeguards-admin-bypass`:

- `.github/workflows/agent-pr-guard.yml`: fails an agent PR that touches a
  protected path (`.github/`, CODEOWNERS, `CLAUDE.md`, `AGENTS.md`,
  `.claude/`, any migrations directory; `bootstrap/` in infra), changes more
  than `AGENT_MAX_CHANGED_LINES` lines without lockfiles (default 1000), or,
  in infra, changes Terraform without a clean `Plan (prod)` / `Plan (stg)`.
- `.github/workflows/agent-review.yml`: a second model reviews every agent PR
  and the workflow passes only on its approval. It also records the other
  checks' result for the dispatcher's fix loop.

Every non-agent PR passes both at once.

How it all fits together, what agents may touch, how to stop everything and
the founder secret checklist: the README of
[nolgiainc/agents](https://github.com/nolgiainc/agents).

## Changing these files

The rulesets run these files from `main` here, so a merge to `main` changes
what every repository runs. The `agent-review` verdict parser lives in
`scripts/agent-review-verdict.mjs` and is copied into the workflow: after
editing it, run `node scripts/inline-verdict.mjs`, then `node --test "test/*.test.mjs"`.
