# Changelog

All notable changes to this package are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). A release's heading is the version in square brackets, an em dash and the
date, `## [0.1.0] — 2026-12-21`; `scripts/publish.mjs` checks that form.

## [0.3.0] — 2026-12-28

### Added

- `find_source` also searches a list of CKAN portals that this package carries, by name, owner and place, and returns up
  to five, each with its address (#24). The search runs on this machine and sends nothing. The list is made from the
  portals of the civic-ai-tools website's list that the CKAN server's operator allows, and states its date and its
  sources; `portals/ATTRIBUTION.txt` credits the data it comes from.
- The check at startup of that list: its hash must be the one its `.sha256` sidecar states, and its date and addresses
  must be readable, or the server does not start (#24).

### Changed

- The answer to loading the CKAN source, and its description, say how to find a place's portal. They said that this
  server has no list of CKAN portals (#24).
- The router moves to `@typedstandards/civic-typed-router` 0.14.0 (#24). The vendored civic inventory stays at version
  `2026-12-20.1`. What a person reads is the same, apart from the router's version in the provenance line.

### Fixed

- "The Socrata server could not be reached" is not said of a server whose answer had headers too large for this machine
  to read (#25). The sentence says that the server answered and this machine rejected the answer, and whether the call
  was sent.

## [0.2.0] — 2026-12-26

### Added

- The hosted CKAN server's operator's statement, on the approval form for the default address: what the server logs, the
  page and the date it was read (#13).
- CKAN portals, through the CKAN MCP server (#13). `find_source` returns the inventory's CKAN entry; `load_source` asks
  once for the server, until the app is closed, and says which portals a call can reach. A call names its portal by
  address, and the server at the default address reads only the portals its operator lists.
- The `--ckan-server <address>` setting, for a CKAN MCP server of a person's own. Requests to the two servers do not mix,
  and the provenance line names both addresses.
- A check of the CKAN server before any call: its name, its seven tools, and that each takes the arguments this package
  offers. A server that has more passes; one that takes less is refused, and the sentence names the tool and the argument.
- Two limits on a CKAN call, each refused unsent: the argument `check_source_portal`, which reads a second portal, and
  SQL that is not one SELECT or WITH statement, or that holds INSERT, UPDATE, DELETE, MERGE or INTO outside quotes.
- A long CKAN answer in JSON is cut by whole rows, and a sentence says how many were kept.

### Changed

- A request goes only to the address set for its server. A redirect is not followed, and has its own sentence.
- A request's log line ends with the server it went to, and the request total at the end of a run covers both servers.
- The router moves to `@typedstandards/civic-typed-router` 0.13.2 and the vendored civic inventory to version
  `2026-12-20.1` (hub tag `civic-inventory/2026-12-20.1`), together (#13). The one entry that changed is not callable
  through this server.

### Fixed

- "The Socrata server could not be reached" is not said of a server whose answer could not be read as HTTP (#19). The
  sentence says that something answered at the address, and whether the call was sent.
- "The Socrata server could not be reached" is not said of a server whose answer ended with no message for the request
  (HTTP 202, an event stream that ends without one, another request's id), or whose connection closed before its answer
  was complete (#17). Each has its own sentence, which says whether the call was sent. An answer that ended with no
  message ends the call at once, not after the MCP SDK's own timeout.

## [0.1.1] — 2026-12-22

### Fixed

- A pack fixed to one dataset holds a `query` call's SoQL to that dataset (#10): a statement in `query`, or a `select`,
  `where`, `group`, `having` or `order` clause, that names another dataset, or that holds an `@` and cannot be read one
  way, is refused unsent with the pack's existing refusal.
- "The Socrata server refused the call" is said only of a refusal the server sent (#11). An error the MCP SDK makes on
  this machine has its own sentence: one when the server answered and the answer was rejected here, one when the call
  was not sent.
- A call in flight when the connection closes says that it was sent, that no answer came back and that it was not sent
  again (#12). A call not yet sent when closing begins is not sent, and keeps its sentence.
- "The Socrata server could not be reached" is not said of a server that answered with something this machine could not
  use: a result that does not match its method, a JSON body that is not a JSON-RPC message, or another content type
  (#15). The sentence says that the server answered, and whether the call was sent.

## [0.1.0] — 2026-12-21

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
  filled when omitted and a call outside them refused, and a result over 50,000 characters cut by rows with the kept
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
- The hosted server's operator statement, shown on the form for that host with its address and the date it was read:
  the opening sentence of the "What it logs" section of its page (HOSTED.md in the Socrata MCP server's repository,
  pinned to a commit), read 2026-12-21. A form for a server set with `--server` names the host and what the inventory
  states, and nothing more.
- The README, for a person installing the server in Claude Code: the four tools, the inventory and its counts derived
  from the vendored file, the sentence that the directory's servers are not reached, two install lines (bare, and with
  `--allow server:socrata`) and the from-source form, beside who receives a query, the settings, and that answers carry
  no signed record yet. A test holds its counts to the derived ones, its install lines and its words.
- `docs/privacy.md`: what leaves the machine, to whom and when, and what the logs hold, each claim naming the file that
  holds it; a test fails if a file it names does not exist. It says near the top that those files are in the source
  repository at the release's tag.
- The run's request count on stderr when the process ends: the total of requests sent to the Socrata server and the
  count per JSON-RPC method name, names and numbers only.
- The check at startup of the inventory file this package carries: its canonical hash must be the one its `.sha256`
  sidecar states. A mismatch, or a sidecar that cannot be read, refuses to start with one line on stderr, and sends
  nothing. An inventory file set with `--inventory` is not checked against the package's sidecar; it is marked.
- `scripts/publish.mjs`, the release script the owner runs from a detached worktree at the release's merge commit:
  `--merged <sha>`, with `--dry-run` or `--readback-only`, and `--wait-seconds <n>` (600 by default). It publishes
  nothing, and prints one line naming the failed check, unless the tree is clean, HEAD is the merged commit, the
  registry read succeeds (a 404 is not on npm; any other answer that is not a package document stops the run), the
  CHANGELOG opens with the version's heading dated today, `npm whoami` passes, the install, a clean build and the
  tests pass, and the pack lists exactly the package's files. A version already on npm is read back, never published
  again. After the publish it waits for the registry and reads back the version, the bin, the dependencies and the
  integrity against the local pack; a wait that ends first exits 2 and says to re-run with `--readback-only`. Every
  registry read bypasses caches. Last, it runs the published package (under `--dry-run`, the local pack) from a clean
  temporary directory: the four tools and an unmarked startup line. It reads no credential.
- The tarball's file list: `package.json`, the built `dist/` files, the inventory file and its sidecar, and the four
  documents, exactly; a test runs `npm pack` on the built tree and compares, and the release script uses the same list.
- Tests: the run's provenance line in every `describe_source` and `load_source` result, loaded and not, with the
  release's defaults and with each of `--server`, `--inventory` and `--router` alone and all three together.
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
- A portal pack sends a fetch identifier only in a form the Socrata server reads on the pack's portal, and only as
  written: `dataset:<portal>:<dataset id>`, `record:<portal>:<dataset id>:<row id>`, or a bare dataset id, which is
  sent as `dataset:<portal>:<dataset id>`. Surrounding spaces are removed. Any other identifier is refused unsent,
  with a sentence naming the three forms.
- A pack that reads one dataset sends `get_data` only with type `metadata`, `query` or `metrics`. A catalog search,
  which covers the whole portal, is refused unsent, with a sentence naming the base server's catalog search; any
  other type is refused unsent.
- A call the Socrata server refuses with a JSON-RPC error gives the model the server's message: control characters
  made spaces, cut at 300 characters, never logged; the call is not sent again.
- When the Socrata server's guidance cannot be read, the load result names the guidance it carries as the router's
  built-in guidance, in its heading and in a pack's guidance opening.
- Every `describe_source` and `load_source` result ends with the run's provenance line, as its own paragraph:
  the outcomes that load nothing, and the approval form in both eras.
- `find_source` reads an entry's first sentence as the approval form does: an abbreviation such as "U.S." ends no
  sentence.
- A result is said to be cut only when rows were dropped. A JSON result with rows that fits once written with less
  spacing keeps every row, with a sentence saying so. `call_tool`'s description names both cuts: by rows for JSON
  with rows, by characters for any other text.
- `docs/privacy.md` names the cancel notice the MCP client library sends for a call still in flight when the process
  ends: that request's id and a reason, and none of the call's arguments.
- Tests: the canary census also runs in the 2026-07-28 era and on a call that fails (HTTP status 500, and a refusal
  whose message holds the canary); the scaffold test reads every Node network, name-resolution and process module, the
  WebSocket and EventSource globals and every use of `fetch`; the README's and `docs/privacy.md`'s result count and
  form bound are held to the code.
