# What leaves the machine

`civic-ai-tools-mcp` runs on your machine as a process that Claude Code starts. This page says what that process
sends, to whom and when, and what it writes in its logs. Each claim names the file that holds it.

The file paths this page names are in the package's source repository, at the tag of this release:
[npstorey/civic-ai-tools-mcp](https://github.com/npstorey/civic-ai-tools-mcp). The package from npm carries the built
files, not the sources or the tests.

## Who receives a request

The process sends requests to two addresses, each only for its own sources, and contacts no other:

- **The Socrata MCP server.** By default that is `https://socrata-mcp.civicaitools.org/mcp`; the `--server` setting names
  another (`src/settings.ts`). It sends each query on to the Socrata portal the query names, or, for a portal pack, to
  the pack's one portal.
- **The CKAN MCP server.** By default that is `https://ckan-mcp.civicaitools.org/mcp`; the `--ckan-server` setting names
  another (`src/settings.ts`). It sends each query on to the CKAN portal the query names. The server at the default
  address reads only the portals its operator lists, and refuses a call that names any other. For dati.gov.it,
  opendata.swiss and govdata.de, it reads the portal at the address of that portal's API. A portal may redirect a call,
  at most five times, and only to a portal on the same list. The CKAN MCP server at another address decides which
  portals it reads (`src/describe.ts`).

What holds for both:

- An address given with `--server` or `--ckan-server` must be `https`, or `http` to this machine only, and may carry no
  user name or password (`src/settings.ts`).
- A request goes only to the address set. The process follows no redirect, and refuses a request for any other address
  before it is sent (`src/client.ts`, `test/client-redirect.test.ts`).
- Which server a source's requests go to is decided in `src/catalog.ts`. `test/ckan.test.ts` runs both servers as local
  stubs and finds at each only its own sources' requests.
- Every request is made in `src/client.ts`, the one module that makes requests. `test/scaffold.test.ts` fails if any
  other file in `src/` makes a request or imports a network module.
- What the inventory states about each receiver's logging is shown by `describe_source` and on the approval form
  (`src/describe.ts`, `src/approval.ts`). For both servers and the portals, the inventory states no logging facts
  and leaves them to each operator's own statement. This release carries both operators' statements in
  `src/statement.ts`: the Socrata MCP server's ([HOSTED.md](https://github.com/npstorey/socrata-mcp-server/blob/393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6/HOSTED.md), read 2026-12-21)
  and the CKAN MCP server's ([HOSTED.md](https://github.com/npstorey/ckan-mcp-server/blob/9d488e5a4ede2b19a8f8cd6622b4627194647dea/HOSTED.md), read 2026-12-26).
  For a default address, the form quotes what the page says of the server's logs, with the date it was read and the
  page; for a server set with `--server` or `--ckan-server`, it does not.

## When a request is sent

- **Starting the server sends nothing.** The connection to each server opens at the first call that needs it, never
  at startup (`src/server.ts`, `src/client.ts`).
- **`find_source` and `describe_source` send nothing.** They read two files the package carries: the inventory, and a
  list of CKAN portals. The words of a search are compared with those files on this machine (`src/find.ts`,
  `src/portals.ts`, `src/describe.ts`). `test/outbound.test.ts` counts zero outbound requests across a session of them.
- **`load_source` sends nothing before an approval.** The approval is either your answer on the form (Accept) or an
  `--allow` line in this server's arguments in your MCP configuration (`src/approval.ts`). A decline, a closed form,
  or no answer within 60 seconds sends nothing. `test/load.test.ts` records zero requests in each of those cases.
- **After an approval, `load_source` sends the requests that load the source** (`src/load.ts`, `src/client.ts`): on the
  first load from a server, the handshake (`initialize` and its notice) and the server's tool list (`tools/list`). The
  Socrata server's is checked against the pins in the inventory (`src/call.ts`), and the CKAN server's against the tools
  and arguments this package offers (`src/ckan-check.ts`). For a Socrata source, one request for its guidance follows,
  the server's `skill-guidance` prompt with `modality: "local"`; the CKAN server's guidance is in this package, and no
  request is made for it. The alias you asked for is not sent; a pack's portal is applied on this machine, not sent with
  the guidance request.
- **`call_tool` sends the arguments of a call to a loaded source's tool** to that source's server, which sends the query
  on to the portal (`src/call.ts`). For a portal pack, the pack's portal (and dataset) are filled in when a call leaves
  them out, and a call naming another portal or dataset is refused before anything is sent (`src/pack-filter.ts`). A
  call to a source that is not loaded is refused before anything is sent. So is a call to the CKAN server that carries
  the argument `check_source_portal`, which makes it read a second portal, or SQL that is not one SELECT or WITH
  statement (`src/ckan.ts`, `src/ckan-sql.ts`).
- **When the process ends,** the client sends each server that gave it a session one request that ends it
  (`src/client.ts`, `endSessionOnExit`). If a call is still in flight then, the MCP client library first sends a
  notice that the call is cancelled (`notifications/cancelled`), which carries that request's id and the reason
  `Closing`, and none of the call's arguments.

## What each request carries

- **This package's name and version,** in the handshake's `clientInfo` and in every request's `User-Agent` header
  (`src/client.ts`).
- **No credential.** This version reads no key, token or password, from a file, the environment or the command line
  (`src/settings.ts`).
- **The query you or the model wrote, only in a `call_tool` call.** The words given to `find_source`, the alias given
  to `describe_source` or `load_source`, and the approval form's words stay on this machine (`src/find.ts`,
  `src/describe.ts`, `src/approval.ts`).

## What stays on this machine

- **The server writes no file.** What it holds (the sources approved and loaded, and the key that signs the form's
  state) lives in memory for the life of the process and is gone when Claude Code ends it (`src/state.ts`,
  `src/approval.ts`). `test/census.test.ts` runs a session with a fresh home, temporary and working folder and finds
  no file written.
- **What a tool returns goes to Claude Code,** over the process's standard output, which handles it as it handles any
  tool result (`src/server.ts`).

## What the logs hold

The process writes its logs to standard error (stderr) only, one line per event, and to no file (`src/log.ts`). Every
field of a log line after its event name is a number or a yes/no value, or a name from a fixed list; the line types
in `src/log.ts` allow nothing else.

- **The startup line:** the inventory's id, version and canonical hash, the router's version, the two servers'
  addresses, each marked when it is not the release's default, and what `--allow` allows (`src/log.ts`, `logStartup`).
- **A tool line per call:** the tool's name, its outcome from a fixed list, byte sizes, counts and time
  (`src/log.ts`, `logTool`, `logLoad`, `logCall`, `logApproval`).
- **A request line per request to a server:** which of the two servers it went to, its HTTP method, its JSON-RPC method
  name from a fixed list, its number among the requests to that server in the run, its HTTP status and its time
  (`src/log.ts`, `logUpstream`).
- **The request count, when the process ends:** the total of requests sent to both servers in the run, and the
  count per JSON-RPC method name (`src/log.ts`, `logRequestTotals`; written by `src/client.ts`, `endSessionOnExit`).
- **Never** a question's text, an argument's value, an alias asked for, the form's words, or a result's rows.
  `test/census.test.ts` places a distinct string in a question, an argument and a result, and finds it in no log line
  and no file.

Claude Code's documentation ("Debug your configuration", under "Check MCP servers") says that with
`claude --debug=mcp`, an MCP server's stderr is in Claude Code's debug log at `~/.claude/debug/<session-id>.txt`. That
file is Claude Code's, not this server's.
