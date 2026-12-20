# Changelog

All notable changes to this package are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- The package scaffold: TypeScript (strict, ESM, NodeNext) built from `src/` to `dist/`, exact dependency pins, and
  a `ci` workflow that runs `npm ci`, the build and the tests.
- The civic inventory vendored at version `2026-12-10.2` (hub tag `civic-inventory/2026-12-10.2`) with its `.sha256`
  sidecar, and a test that its canonical hash is the stated one.
- `loadInventory`: the vendored file's canonical hash, the router's manifest and router built over it, and version 1's
  callable entries with their count, derived from the file.
- The stdio server, the package's bin `civic-ai-tools-mcp`, on `@modelcontextprotocol/server` 2.6.0, with two tools
  that contact no source: `find_source`, the router's search over the callable entries, and `describe_source`, an
  entry's facts from the inventory. Both are annotated read-only and closed-world.
- The run's provenance line, on stderr at startup and at the end of every `describe_source` result: the inventory's
  id, version and canonical hash and the router's version, each marked when it is not the release's default.
- The `--inventory <path>` setting, for an inventory file of a person's own.
- Logs on stderr with tool names, sizes and counts only; the client's requests add their method, status code and time.
- The client to the Socrata server (`src/client.ts`), on `@modelcontextprotocol/client` 2.6.0 over Streamable HTTP
  with the 2025-era handshake: one connection per process, opened at the first call that needs it; only each
  request's own response stream; at most 4 requests in flight; a 45 s limit per request; no automatic retry; a 429
  answered with a plain sentence; the session ended at the server when the process ends or the client closes. Its
  clientInfo and User-Agent name this package and its version.
- The pins check at first contact: a server whose name, version or tool schemas differ from a source's pins gets no
  call, and the refusal names the difference.
- call_tool's work, for the tool that a later change registers: the exposed name `<alias>__<tool>` resolved through the
  router's map, a call to a source not loaded refused with a line naming `load_source`, a pack's portal (and dataset)
  filled when omitted (a bare dataset id in a fetch becomes `dataset:<portal>:<id>`) and a call outside them refused, and a result over 50,000 characters cut by rows with the kept
  count stated.
- The `--server <address>` and `--router <path>` settings. The provenance line names the Socrata server's address,
  and marks each of the inventory, router and server when it is not the release's default.
- `scripts/live-call.mjs`: one call through the client, at most 8 requests, each printed with its status and time.
- `load_source` and `call_tool`, making the four tools; the tool list is the same before and after a load or a call,
  and on every connection. Both are annotated open-world and not destructive.
- The approval before any request to a source: a short form naming the source, the first sentence of its
  description, where its queries go and who receives them, with Accept (this source) and Decline, and one optional box,
  unticked by default, that widens an Accept to every source on the same server; no field is required. An approval
  lasts until the app is closed. On the 2026-07-28 era the form is an `input_required` result with a signed
  `requestState` carrying its issue time; an answer with a state that fails to verify, names another source, was
  answered before, or is more than 60 s old counts as no answer. On the 2025 era the server asks within the call and
  waits at most 60 s itself. Decline, cancel and no answer each send nothing and return their own text.
- The `--allow <alias>` and `--allow server:<alias>` settings, repeatable: what they name loads without the form.
  A value the inventory does not hold is refused at startup, and the startup line names what is allowed. A client
  without form elicitation loads only what they allow; otherwise the result names the exact line to add.
- The load result: what was loaded and how it was approved, a pack's portal rule, the citation, the provenance line,
  the source's guidance from the Socrata server, then the tools' full names and their schemas. The guidance is the
  server's `skill-guidance` prompt in its local variant (`modality: "local"`): its base guidance with the overlay for
  local clients, not the web overlay. A pack's guidance is composed as for a run locked to its one portal, naming the
  pack's own tools.
- A slot for the hosted server's operator statement, shown on the form for that host with its address and the date
  it was read; empty in this release, so the form names the host and what the inventory states.
- The README, for a person installing the server in Claude Code: the four tools, the inventory and its counts derived
  from the vendored file, the sentence that the directory's servers are not reached, two install lines (bare, and with
  `--allow server:socrata`) and the from-source form, beside who receives a query, the settings, and that answers carry
  no signed record yet. A test holds its counts to the derived ones, its install lines and its words.
- `docs/privacy.md`: what leaves the machine, to whom and when, and what the logs hold, each claim naming the file that
  holds it; a test fails if a file it names does not exist.
- The run's request count on stderr when the process ends: the total of requests sent to the Socrata server and the
  count per JSON-RPC method name, names and numbers only.
- Tests: the tool words as a client reads them (the inventory, derived counts, the directory sentence), and a canary
  census: a string placed in a question, arguments and a result appears in no stderr line and no file written during a
  session through the built server, approved by `--allow` and by the form.

### Changed

- Node 22 or later.
- A pack's portal rule in the load result names its one portal, and its one dataset for a pack that reads one; what a
  call that leaves them out is given; and that a call naming another portal or another dataset is refused and not
  sent. The pack guidance's opening names the dataset too.
- The load result's no-record sentence says answers through this server carry no signed record yet, and the
  civic-ai-tools website's answers do.
