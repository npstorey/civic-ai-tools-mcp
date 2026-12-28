# civic-ai-tools-mcp

One MCP server that you add to Claude Code once. Through it, Claude Code searches the civic-ai-tools **inventory** of
civic data sources, reads what a source is and who runs it, loads a source after you approve it, and calls that
source's tools.

## What it reaches

The inventory is the machine-readable list of sources that the civic-ai-tools router loads; this package carries a copy
of it. The inventory lists 100 entries. This server can call 94 of them:

- the Socrata MCP server, and the 92 portal packs over it, each pack fixed to one Socrata portal (and, for some, one
  dataset in it);
- the CKAN MCP server. CKAN is software that many governments use for their open data portals; Boston's is one. Each
  call names the portal it reads. The server at the default address reads only the portals its operator lists.

The inventory's other 6 entries are not callable in this version, and the search does not return them. The servers in the
civic-ai-tools directory, a separate list that is not part of the inventory, are not reached by this server.

Four tools, always the same four:

- `find_source`: searches the inventory's callable entries and returns up to ten, each with its alias and one line.
  Also searches the carried list of CKAN portals and returns up to five, each with its address. Contacts no source.
- `describe_source`: an entry's facts from the inventory: what it covers, where it runs, who receives a call's
  arguments and what each states about logging. Contacts no source.
- `load_source`: asks you first, then loads the source: its guidance and its tools' schemas.
- `call_tool`: calls one tool of a loaded source.

## Install in Claude Code

The package is on npm. Either of these lines adds it. The first asks you before each source is loaded; the second
allows every source on the Socrata MCP server, so they load without the form (the CKAN server still asks):

```
claude mcp add civic-ai-tools -- npx -y civic-ai-tools-mcp
```

```
claude mcp add civic-ai-tools -- npx -y civic-ai-tools-mcp --allow server:socrata
```

It also runs from a local build. Node 22 or later. In a clone of this repository:

```
npm ci
npm run build
claude mcp add civic-ai-tools -- node "$PWD"/dist/server.js
```

Add `--allow server:socrata` at the end of that last line to allow the Socrata sources, and `--allow ckan` to allow the
CKAN server. `claude mcp add` adds the server for the current project; put `--scope user` before the name to add it for
every project.

### Who receives a query

- **Nothing is sent before an approval.** `find_source` and `describe_source` read only the inventory file and the
  portal list this package carries. `load_source` sends nothing until you accept its form, or until an `--allow` line in
  this server's arguments allows the source. A decline, a closed form or no answer within 60 seconds sends nothing.
- **After an approval of a Socrata source,** a query goes to the Socrata MCP server at `socrata-mcp.civicaitools.org`
  (the default address), which sends it on to the Socrata portal the query names; a portal pack's queries go only to its
  one portal.
- **After an approval of the CKAN server,** a query goes to the CKAN MCP server at `ckan-mcp.civicaitools.org` (the
  default address), which sends it on to the CKAN portal the query names. The server at that address reads only the
  portals its operator lists, and refuses a call that names any other. For dati.gov.it, opendata.swiss and govdata.de,
  it reads the portal at the address of that portal's API. A portal may redirect a call, at most five times, and only to
  a portal on the same list. The CKAN MCP server at another address decides which portals it reads. One approval covers
  every portal the server reads, until the app is closed.
- **Each server is contacted only for its own sources,** and only at the address set. This package follows no redirect.
  An approval of one server does not cover the other.
- **What each states about logging:** the inventory states no logging facts for either server or for the portals; it
  leaves them to each operator's own statement. This release carries both operators' statements: the Socrata MCP
  server's ([HOSTED.md](https://github.com/npstorey/socrata-mcp-server/blob/393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6/HOSTED.md),
  read 2026-12-21) and the CKAN MCP server's
  ([HOSTED.md](https://github.com/npstorey/ckan-mcp-server/blob/9d488e5a4ede2b19a8f8cd6622b4627194647dea/HOSTED.md),
  read 2026-12-26). For a default address, the approval form quotes what the page says of the server's logs, with the date
  it was read and the page. For a server set with `--server` or `--ckan-server`, the form does not.
- **What leaves your machine, and what the logs hold:** see [docs/privacy.md](docs/privacy.md). In short: the requests
  name this package and its version, no credential is read, the server writes no file, and its logs on stderr hold
  names, sizes and counts, never a question's text, an argument's value or a result's rows.

### Settings

Each goes after the command, as in the install lines above:

- `--allow <alias>` loads that source without the form; `--allow server:<alias>` does so for every source on that
  server. Repeatable. A value the inventory does not hold is refused at startup.
- `--server <address>`: a Socrata MCP server of your own, in place of the default address.
- `--ckan-server <address>`: a CKAN MCP server of your own, in place of the default address. It is used only if it has the
  tools and arguments this package offers.
- `--inventory <path>`: an inventory file of your own, in place of the one this package carries.
- `--router <path>`: another build of the civic-ai-tools router, in place of the pinned one.

A setting that is not the release's default is marked in the startup line on stderr and in every `describe_source` and
`load_source` result.

## CKAN portals

- A call names its portal by address. `find_source` finds the address: it searches a list of 1,809 CKAN portals that
  this package carries, dated 2026-10-12, and sends nothing. Every portal on it was on the list of the CKAN server's
  operator when this release was made. A listed portal may not answer. With `--ckan-server`, the server at the address
  you set decides which portals it reads.
- The list comes from the civic-ai-tools website's portal directory, which is built from two public registries:
  datenoio/dataportals-registry (data by Dateno (Common Data Index), licensed CC BY 4.0) and dataportals.org (Open Data
  Commons Public Domain Dedication and License). The list is a changed selection of that data; `portals/ATTRIBUTION.txt`
  gives the credit and says what was changed.
- The tool that runs SQL takes one SELECT or WITH statement, with no INSERT, UPDATE, DELETE, MERGE or INTO outside
  quotes. A call with any other SQL is not sent.
  A column or table named insert, update, delete, merge or into is written in double quotes.
- One argument of the CKAN server, `check_source_portal`, is not offered: it makes a call read a second portal. A call
  that carries it is not sent.

## No signed record

Answers through this server carry no signed record yet. Answers on the civic-ai-tools website carry one.

## Clients

Tested in Claude Code, and documented here for Claude Code only.

## Licence

MIT; see [LICENSE](LICENSE).
