# Contributing to civic-ai-tools-mcp

This repository is one of the Civic AI Tools repositories. The project-wide policy on commits, signing and merging is
in the hub's [CONTRIBUTING.md](https://github.com/npstorey/civic-ai-tools/blob/main/CONTRIBUTING.md); this file states
what applies here. Issues for this package are welcome on this repository; anything about the inventory's contents
belongs on the hub.

## Build and test

Node 22 or later.

```
npm ci
npm run build
npm test
```

These are the commands the `ci` check runs; `CLAUDE.md`'s Commands table lists them with their healthy output.

## Commits and merges

- **Sign off every commit: required.** Commit with `git commit -s`. The `Signed-off-by` line is a Developer
  Certificate of Origin 1.1 sign-off (see the hub's
  [IPR.md](https://github.com/npstorey/civic-ai-tools/blob/main/IPR.md)), and its email must equal the commit's
  author email. A required `DCO` check enforces it. If you forget, `git rebase --signoff main` adds it to every commit
  on your branch.
- **Sign your commits: encouraged, not required.**
- **Atomic commits.** Each commit is one coherent change that builds and passes the tests on its own. Squash
  work-in-progress commits locally before you ask for review.
- **Merge commits only, never squash or rebase,** so your commits land on `main` as the objects you made. To read
  `main` one entry per pull request, use `git log --first-parent`.
- **How a pull request merges.** The `ci` and `DCO` checks pass; a reviewer's GO names the head commit's full SHA;
  the maintainer merges with `gh pr merge <n> --merge --match-head-commit <full SHA>`.

## Dependencies and the inventory

- Pin every dependency to an exact version and commit `package-lock.json`.
- `inventory/civic-inventory.json` and its `.sha256` sidecar are copied unchanged from a hub tag
  `civic-inventory/<version>`. Do not edit them; a new inventory version is its own pull request.
- Write no count of inventory entries into code or text; derive it from the file.

## If you use Claude Code

`CLAUDE.md` is the instruction file. `.claude/agents/impl.md` defines the agent that implements one phase of a gated
sprint. Both are ordinary Markdown: read them before you trust them, as with any code you clone.

## Licence

MIT; see [LICENSE](LICENSE).
