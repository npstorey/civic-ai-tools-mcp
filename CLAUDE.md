# CLAUDE.md

`civic-ai-tools-mcp`: one MCP server a person adds to their own AI client. Through four fixed tools (find, describe,
load, call) the client searches the civic-ai-tools inventory of civic data sources, reads what a source is and who runs
it, loads a source after the person approves it, and calls that source's tools. One TypeScript package at the root,
ESM, MIT. It stands on the published router `@typedstandards/civic-typed-router` and an inventory file vendored from the
hub repository, [`npstorey/civic-ai-tools`](https://github.com/npstorey/civic-ai-tools). The build is planned and
gated on the hub's issue [#375](https://github.com/npstorey/civic-ai-tools/issues/375); `docs/spike-report.md` holds the
measurements it rests on.

## Boundaries

**This repository is public.** Strategic and relationship context (named external stakeholders, prospective
collaborators, private plans, named individuals' opinions) never lands here. Use neutral phrasing ("an external
stakeholder") in code, comments, commits, pull requests and docs. State requirements, not gaps: write what the server
must do, never an open weakness of a running service.

**Never push to `main`,** and never bypass a git hook or the pre-push sensitivity guard. The guard scans the added
lines of each outgoing commit, not the net diff, so a fix commit on top never clears it: rebuild the branch history.

**Secret hygiene.** Never load-and-print a credentials store, not even through a redaction filter. Two reads are
permitted: a field-scoped read by key **name** (`grep '^VAR_NAME='`, `jq` over non-secret fields), or a command the
tool itself exposes. Version 1 reads no credential. A later credential reaches a process by stdin or the environment,
never by a command-line argument.

## Commands

| Command | Healthy output |
|---|---|
| `npm ci` | exit 0. The package and audit counts move with the lockfile |
| `npm run build` | the two `tsc -p` echoes (the package to `dist/`, the tests to `dist-test/`) and nothing after them, exit 0 |
| `npm test` | `ℹ fail 0` (`node --test` over the built tests). The pass total rises as tests are added; `fail 0` is the gate |

`.github/workflows/ci.yml` runs exactly these commands, in this order, in its one job, `ci` (a required check; the
job keeps that name). `test/commands.test.ts` fails when this table and the workflow differ. No cell pins a count.
The workflow reads no secret: never add a `secrets.` reference. Run `npm ci` before believing a red test.

## Rules

- **`git commit -s` on every commit.** The `Signed-off-by` email must equal the commit's author email exactly; a
  required `DCO` check matches them literally.
- **Merge commits only.** Squash and rebase merges are disabled; a branch lands on `main` as its commits were made.
  Shape the branch into commits that each build before review.
- **Two keys for every merge.** A pull request merges only with the program seat's GO, posted on the anchor issue and
  bound to the head commit's full SHA, and then the owner's merge, made with
  `gh pr merge <n> --merge --match-head-commit <full SHA>` so that a push after the GO cannot merge unread.
- **Exact pins.** Every dependency in `package.json` is an exact version (`test/scaffold.test.ts` holds it), and
  `package-lock.json` is committed. TypeScript is pinned deliberately; a bump is its own change with its reason.
- **Counts are derived, never typed.** Every count of inventory entries in code and in the package's words is computed
  from the vendored file. `test/scaffold.test.ts` refuses the current counts as literals in `src/`.
- **The inventory is vendored, byte-equal to a hub tag.** `inventory/civic-inventory.json` and its `.sha256` sidecar
  come from the hub tag `civic-inventory/<version>` unchanged; a new version arrives as its own pull request that
  replaces both files, the stated hash in `test/inventory.test.ts`, `test/provenance.test.ts` and
  `test/provenance-matrix.test.ts`, the golden files under `test/golden/`, and the counts in `README.md`, which are
  written as text and held to the derived ones by `test/readme.test.ts`. Never edit the file by hand.
- **The list of CKAN portals is generated, from two stated commits.** `scripts/ckan-portals.mjs` writes
  `portals/ckan-portals.json` and its `.sha256` sidecar from the website's portal list, on the website's `main`, and the
  CKAN operator's list of hosts and map of portals, on that repository's `pin`; its `--check` compares them with the
  commits the file states. Every release refreshes the list with the script: `--check-sources` says whether a source file
  has changed since those commits, and `--check-addresses` reads the portals' API addresses, once each, and writes
  `scripts/ckan-api-addresses.json`, the ones that answered, the only ones the list carries in place of a portal's own. A
  person runs that; the tests, CI and the server never contact a portal. With the list go the golden files, the count and
  date in `README.md` and the tests, and the commit in `portals/ATTRIBUTION.txt`. `scripts/publish.mjs` refuses a release
  whose list is not what the script gives, or whose source files have changed. Never edit either file by hand. The data
  is under CC BY 4.0: the attribution ships with the list.
- **Network code lives only in `src/client.ts`.** It alone imports the MCP client package
  (`@modelcontextprotocol/client`) and makes requests, with one client for each of the two configured servers, Socrata's
  and CKAN's, and each contacted only for its own sources; the rest of `src/` imports the MCP server package and no
  other. `test/scaffold.test.ts` holds that line, `test/outbound.test.ts` counts zero outbound requests across a session
  of the tools that contact nothing, and every test that sends a request sends it to a local stub on 127.0.0.1
  (`test/stub.ts`).
