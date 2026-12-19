# P0 spike report: the one-MCP server's four tools, measured

Phase P0 of the one-MCP sprint (anchor: npstorey/civic-ai-tools#375). Run 2026-12-19, 19:50Z to 20:25Z, on one macOS
machine (Node 24.22.1, npm 11.19.1). The prototype and its raw output live on the throwaway branch `spike/p0`
(`spike/`); only this report merges. Agent: IMPL ONE-MCP-P0 (Opus 5.5 at high).

## The limit of this report: one host

**M2 and M3 are measured in Claude Code only.** The sitting ran on 2026-12-19 from
`spike/sitting/claude-code-checklist.md` on `spike/p0`.
Claude Desktop and VS Code come in a later sitting (proposal below). Nothing in this report measures them. These
assumptions in the anchor need them and stay **not measured**:

- Claude Desktop declares no elicitation for a local server (finding 6, one report of 2026-09-22), so there the
  configuration line is the only approval.
- VS Code with Copilot shows the form (since extension 0.29), and which protocol era it opens a local server with.
- What each of those hosts' own permission prompt shows for `load_source`, and whether "always allow" covers every source.
- Whether either keeps one server process per conversation.
- Each host's handling of a 32 KB tool result (the load result's size, M1).
- AC9's three-host live answer.

## Base, re-read at the start of the phase

| What | Read |
|---|---|
| Router | npm `@typedstandards/civic-typed-router` `latest` = 0.13.1; installed exactly, integrity `sha512-5ci3EP1o…` |
| Inventory | copy of hub `inventory/civic-inventory.json` at `72331f2a`, schema `civic-inventory/4`, version `2026-12-10.2`, 100 entries; router `canonicalJson` + `sha256Hex` = `46c80c9a71c58559b4f390b5894f20f259155614bcb8d0f3e71345db30017934`, equal to the router's `CIVIC_INVENTORY.hash` |
| SDK | `@modelcontextprotocol/server`, `/client` and `/core` 2.6.0 (`latest`), pinned exactly |
| Socrata server | npm `socrata-mcp-server` `latest` = 0.9.2; the hosted server reports `socrata-mcp-server` 0.9.2 (M1) |
| Callable entries | 93: the Socrata server and 92 packs (computed from the inventory by the prototype) |

## The prototype

`spike/` (its own `package.json`, not the P1 scaffold), about 500 lines of TypeScript and 300 of scripts. A stdio
MCP server on SDK v2 (`serveStdio`, one factory for both protocol eras) with four fixed tools:

- `find_source` and `describe_source`: router search (`searchSources`, space = the 93 callable ids) and entry facts. Marked read-only. Contact nothing.
- `load_source`: the approval, then a v2 client connects to the Socrata server (2025-era handshake), checks the
  pack's `basePins` with `checkBasePins`, fetches `prompts/get skill-guidance`, and returns plain prose first
  (what was loaded, the portal rule, the run line, the guidance), then the tools' names, then their schemas as JSON.
  Not read-only.
- `call_tool`: `resolveCalledName`, refuses a source not loaded, fills an omitted `portal` (and a pinned
  `dataset_id`), refuses another portal, `domain` or dataset, calls the server, cuts a result over 50,000 characters by rows. Not read-only.

Approval: an `--allow <alias>` or `--allow server:socrata` line; otherwise, if the client declares elicitation, a
form with three choices (allow this source, allow every source on this server, do not allow), written once in the
`input_required` form and served to 2025-era clients by the SDK's legacy shim. The `requestState` carries the
question's issue time under an HMAC with a per-process key; an answer after 60 seconds counts as no answer.
Settings: `--server` (default `https://socrata-mcp.civicaitools.org`, the address in the hub's `data/mcp-servers.json`,
with `/mcp` appended as the website does), `--require-interaction` (sets `_meta["anthropic/requiresUserInteraction"]`
on `load_source`), `--legacy-elicit-direct` (M3a case 4c3), `--log-file`. The client names itself
(`clientInfo` `civic-ai-tools-mcp-spike` and a matching `User-Agent`). Logs go to stderr only: event names, sizes,
pid and process start.

## M1: the v2 client against the hosted Socrata server

Run through the prototype itself over stdio, with `--allow data_cityofnewyork_us` so no form was needed: one load,
one pack call with `portal` omitted. Raw output (`spike/raw/m1.txt`, complete; the script trimmed the long parts where marked):

```
# M1 run at 2026-12-19T20:08:12.622Z (node v24.22.1)
## prototype tools/list: find_source, describe_source, load_source, call_tool

## load_source data_cityofnewyork_us: 1157 ms end to end, 32002 bytes
--- load result, head (trimmed at 12 lines) ---
Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now callable through call_tool, by the full names listed below.
This source reads one portal, data.cityofnewyork.us; call_tool fills the portal in when a call omits it and refuses a call that names another.
Cite results by the dataset ID on data.cityofnewyork.us (for NYC Open Data Portal).
No signed record is written for answers through this server.
Inventory civic 2026-12-10.2 (canonical hash 46c80c9a71c58559b4f390b5894f20f259155614bcb8d0f3e71345db30017934); router 0.13.1; Socrata server https://socrata-mcp.civicaitools.org (default).

GUIDANCE for data_cityofnewyork_us, from the Socrata server (read it before calling):
# Socrata MCP Companion Skill — Base Guidance

Universal guidance for querying Socrata open data portals through the Socrata MCP Server.

## Purpose
--- guidance, first 15 lines (trimmed) ---
GUIDANCE for data_cityofnewyork_us, from the Socrata server (read it before calling):
# Socrata MCP Companion Skill — Base Guidance

Universal guidance for querying Socrata open data portals through the Socrata MCP Server.

## Purpose

This skill provides specialized guidance for:
- **Multi-Domain Support**: NYC, Chicago, SF, Seattle, LA, and other Socrata portals
- **Intelligent Query Assessment**: Complexity evaluation before executing large queries
- **Anti-Hallucination Protocols**: Strict adherence to actual query results
- **Domain-Specific Workarounds**: Handling limitations across different Socrata implementations

## Critical Requirements

--- tools section (schemas trimmed at 300 chars each) ---
TOOLS you can now call through call_tool:
- data_cityofnewyork_us__get_data
- data_cityofnewyork_us__fetch
TOOL SCHEMAS (JSON, one per tool):
data_cityofnewyork_us__get_data:
{"name":"data_cityofnewyork_us__get_data","description":"Unified Socrata open data access tool for data.cityofnewyork.us, the one Socrata portal this instance serves. Supports multiple operation types:\n- catalog: Search data.cityofnewyork.us's catalog for datasets matching a query\n- metadata: Get  …[trimmed]

data_cityofnewyork_us__fetch:
{"name":"data_cityofnewyork_us__fetch","description":"Retrieve a dataset's full metadata, or a single record, by its identifier: dataset:data.cityofnewyork.us:<dataset_id> for a dataset, record:data.cityofnewyork.us:<dataset_id>:<row_id> for one row.\n\nWHICH TOOL TO USE: this returns metadata and c …[trimmed]

## call_tool data_cityofnewyork_us__get_data, arguments as sent by the model (portal omitted): {"type":"query","dataset_id":"43nn-pn8j","select":"camis,dba,boro,grade","limit":3}
793 ms end to end, isError=false, 1468 bytes
--- call result (trimmed at 1500 chars) ---
{
  "data": [
    {
      "camis": "50128516",
      "dba": "MCDONALD'S",
      "boro": "Queens",
      ":id": "row-xkbq_yamg.s9ib",
      ":version": "rv-5i2k.k2cv_9dgu",
      ":created_at": "2026-12-18T23:02:32.362Z",
      ":updated_at": "2026-12-18T23:05:12.948Z",
      ":@computed_region_f5dn_yrer": "63",
      ":@computed_region_yeji_bk3q": "3",
      ":@computed_region_sbqj_enih": "63",
      ":@computed_region_92fq_4b7q": "47"
    },
    {
      "camis": "50147456",
      "dba": "OSU-R.E GRILL",
      "boro": "Bronx",
      "grade": "C",
      ":id": "row-6uz4-bjx7-a5sz",
      ":version": "rv-jkii~vca3.zchf",
      ":created_at": "2026-12-18T23:02:32.362Z",
      ":updated_at": "2026-12-18T23:05:12.948Z",
      ":@computed_region_f5dn_yrer": "59",
      ":@computed_region_yeji_bk3q": "5",
      ":@computed_region_sbqj_enih": "32",
      ":@computed_region_92fq_4b7q": "2"
    },
    {
      "camis": "41417857",
      "dba": "SUBWAY",
      "boro": "Staten Island",
      "grade": "A",
      ":id": "row-7529-wb8m~ba3j",
      ":version": "rv-ijwk-ihsc_ihqr",
      ":created_at": "2026-12-18T23:02:32.362Z",
      ":updated_at": "2026-12-18T23:05:12.948Z",
      ":@computed_region_f5dn_yrer": "30",
      ":@computed_region_yeji_bk3q": "1",
      ":@computed_region_sbqj_enih": "75",
      ":@computed_region_92fq_4b7q": "14"
    }
  ],
  "is_sample": true,
  "returned_rows": 3,
  "total_rows": 295672,
  "has_more": true,
  "next_offset": 3
}

## prototype tools/list after load and call identical: true

## prototype stderr (complete)
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] startup inventory=civic@2026-12-10.2 hash=46c80c9a71c58559b4f390b5894f20f259155614bcb8d0f3e71345db30017934 router=0.13.1 server=https://socrata-mcp.civicaitools.org serverMark=default allow=data_cityofnewyork_us requireInteraction=false approvalMs=60000 node=v24.22.1
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] connection-instance conn=1
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] tool conn=1 tool=load_source argBytes=33 era=modern elicitation=false round=first
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=1 at=2026-12-19T20:08:13.670Z method=POST rpc=initialize status=200 ms=512
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=2 at=2026-12-19T20:08:13.902Z method=POST rpc=notifications/initialized status=202 ms=228
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=3 at=2026-12-19T20:08:14.024Z method=GET rpc=- status=200 ms=121
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=4 at=2026-12-19T20:08:14.076Z method=POST rpc=tools/list status=200 ms=173
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-connected protocol=2025-11-25 serverInfo={"name":"socrata-mcp-server","version":"0.9.2"} capabilities=["experimental","logging","prompts","resources","tools"] tools=["get_data","search","fetch"] pinCheck={"ok":true,"pin":0} handshakeMs=809 toolsListMs=176
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=5 at=2026-12-19T20:08:14.226Z method=POST rpc=prompts/get status=200 ms=146
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-guidance prompt=skill-guidance messages=1 bytes=26858 guidanceMs=164
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] load-done conn=1 alias=data_cityofnewyork_us resultBytes=32002 ms=1152
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] tool conn=1 tool=call_tool name=data_cityofnewyork_us__get_data argBytes=83
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] pack-fill conn=1 alias=data_cityofnewyork_us filled=portal
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] upstream-http n=6 at=2026-12-19T20:08:14.381Z method=POST rpc=tools/call status=200 ms=132
[civic-mcp-spike pid=20258 start=2026-12-19T20:08:13.055Z] call-done conn=1 alias=data_cityofnewyork_us upstream=get_data resultBytes=1468 sentBytes=1468 ms=792 isError=false

## requests to the hosted server in this run: 6
## wall time 4424 ms
```

Read from it:

| Item | Result |
|---|---|
| Handshake era and version | 2025-era `initialize`; negotiated `2025-11-25` |
| serverInfo | `socrata-mcp-server` 0.9.2; capabilities `experimental, logging, prompts, resources, tools` |
| `tools/list` against the pack's `basePins` | `get_data, search, fetch`; `checkBasePins` → `{"ok":true,"pin":0}` |
| Pack call, portal omitted | the prototype filled `portal` (`pack-fill … filled=portal`); `get_data` answered 3 rows of 295,672 |
| Guidance fetch | `prompts/get skill-guidance`: 1 message, 26,858 bytes; first line `# Socrata MCP Companion Skill — Base Guidance` |
| Timings | handshake 809 ms (initialize 512 ms, initialized 228 ms); `tools/list` 176 ms; guidance 164 ms; load end to end 1,157 ms; pack call 792 ms end to end (793 ms at the driver) |
| Load result size | 32,002 bytes (guidance 26,858; two tool schemas) |

Per-request `ms` in the `upstream-http` lines is time to response headers; the call's time is the end-to-end figure.

**Requests to the hosted server in the whole phase: 6**, all in this one run, 2026-12-19T20:08:13.670Z to
20:08:14.381Z: `initialize`, `notifications/initialized`, one GET (the client's notification stream), `tools/list`,
`prompts/get`, `tools/call`. Every other run used the local stub or an unreachable address. Budget was 20.

## M3a: approval without a host, scripted

The v2 SDK client drives the built prototype over real stdio. The Socrata side is a recording stub on 127.0.0.1
(`spike/scripts/stub-socrata.mjs`) that replays the hosted server's `tools/list` and guidance captured in M1, so the
pins check passes, and counts every request. Raw output (`spike/raw/m3a.txt`; the prototype's stderr blocks are cut
here and lines over 250 characters trimmed, both marked; the raw file has them in full):

```
# M3a run at 2026-12-19T20:12:25.478Z (node v24.22.1); approval bound 60 s

[prototype stderr cut]

=== Case 1: 2026-07-28 client, declares elicitation, accepts "allow this source" ===
client era: modern; client declares elicitation: true; elapsed 549 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=input_required inputRequests={"approve":{"method":"elicitation/create","mode":"form"}}
  client->server request#1 tools/call name=load_source inputResponses={"approve":{"action":"accept","content":{"decision":"allow-source"}}} requestState=<present>
  server->client response#1 resultType=complete content="Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now…"
outcome text: Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now callable through call_tool, by the full names listed below.
recording transport (stub Socrata server) outbound requests: 5 [initialize, notifications/initialized, -, tools/list, prompts/get]  expected: > 0 after the accept, 0 before
[prototype stderr cut]

=== Case 2: 2025-era client, declares elicitation, accepts "allow this source" ===
client era: legacy; client declares elicitation: true; elapsed 279 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 initialize protocolVersion=2025-11-25 capabilities={"elicitation":{"form":{}}}
  server->client response#0 protocolVersion=2025-11-25
  client->server request#1 tools/call name=load_source
  server->client request#0 elicitation/create mode=form message="The AI has asked to use NYC Open Data Portal. Nothing has been sent to it yet.\nIf you allow it, the AI's queries go to the Socrata MCP server at 127.0.0.1:59167, which sends them on to …[trimmed]
  client->server response#0 action=accept content={"decision":"allow-source"}
  server->client response#1 content="Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now…"
outcome text: Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now callable through call_tool, by the full names listed below.
recording transport (stub Socrata server) outbound requests: 5 [initialize, notifications/initialized, -, tools/list, prompts/get]  expected: > 0 after the accept, 0 before
[prototype stderr cut]

=== Case 3: 2026-07-28 client, declares no elicitation ===
client era: modern; client declares elicitation: false; elapsed 432 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=complete content="data_cityofnewyork_us was not loaded, and nothing was sent to it: this…"
outcome text: data_cityofnewyork_us was not loaded, and nothing was sent to it: this client cannot show an approval form, and the person's configuration does not allow this source. To allow it, the person adds one of these arguments to this server's  …[trimmed]
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 3b: 2025-era client, declares no elicitation ===
client era: legacy; client declares elicitation: false; elapsed 209 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 initialize protocolVersion=2025-11-25 capabilities={}
  server->client response#0 protocolVersion=2025-11-25
  client->server request#1 tools/call name=load_source
  server->client response#1 content="data_cityofnewyork_us was not loaded, and nothing was sent to it: this…"
outcome text: data_cityofnewyork_us was not loaded, and nothing was sent to it: this client cannot show an approval form, and the person's configuration does not allow this source. To allow it, the person adds one of these arguments to this server's  …[trimmed]
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4a: 2026-07-28 client, declines ===
client era: modern; client declares elicitation: true; elapsed 416 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=input_required inputRequests={"approve":{"method":"elicitation/create","mode":"form"}}
  client->server request#1 tools/call name=load_source inputResponses={"approve":{"action":"decline"}} requestState=<present>
  server->client response#1 resultType=complete content="data_cityofnewyork_us is unavailable for this question, so nothing was…"
outcome text: data_cityofnewyork_us is unavailable for this question, so nothing was loaded. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4a2: 2026-07-28 client, accepts with "Do not allow" ===
client era: modern; client declares elicitation: true; elapsed 413 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=input_required inputRequests={"approve":{"method":"elicitation/create","mode":"form"}}
  client->server request#1 tools/call name=load_source inputResponses={"approve":{"action":"accept","content":{"decision":"deny"}}} requestState=<present>
  server->client response#1 resultType=complete content="data_cityofnewyork_us is unavailable for this question, so nothing was…"
outcome text: data_cityofnewyork_us is unavailable for this question, so nothing was loaded. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4b: 2026-07-28 client, cancels ===
client era: modern; client declares elicitation: true; elapsed 421 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=input_required inputRequests={"approve":{"method":"elicitation/create","mode":"form"}}
  client->server request#1 tools/call name=load_source inputResponses={"approve":{"action":"cancel"}} requestState=<present>
  server->client response#1 resultType=complete content="data_cityofnewyork_us is unavailable for this question, because no ans…"
outcome text: data_cityofnewyork_us is unavailable for this question, because no answer about it arrived in time or the reader could not be asked. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4b2: 2025-era client, declines ===
client era: legacy; client declares elicitation: true; elapsed 210 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 initialize protocolVersion=2025-11-25 capabilities={"elicitation":{"form":{}}}
  server->client response#0 protocolVersion=2025-11-25
  client->server request#1 tools/call name=load_source
  server->client request#0 elicitation/create mode=form message="The AI has asked to use NYC Open Data Portal. Nothing has been sent to it yet.\nIf you allow it, the AI's queries go to the Socrata MCP server at 127.0.0.1:59176, which sends them on to …[trimmed]
  client->server response#0 action=decline content=undefined
  server->client response#1 content="data_cityofnewyork_us is unavailable for this question, so nothing was…"
outcome text: data_cityofnewyork_us is unavailable for this question, so nothing was loaded. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4c: 2026-07-28 client, answers "allow" only after 61 s ===
client era: modern; client declares elicitation: true; elapsed 61436 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=input_required inputRequests={"approve":{"method":"elicitation/create","mode":"form"}}
  client->server request#1 tools/call name=load_source inputResponses={"approve":{"action":"accept","content":{"decision":"allow-source"}}} requestState=<present>
  server->client response#1 resultType=complete content="data_cityofnewyork_us is unavailable for this question, because no ans…"
outcome text: data_cityofnewyork_us is unavailable for this question, because no answer about it arrived in time or the reader could not be asked. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4c2: 2025-era client, never answers (held 90 s) ===
client era: legacy; client declares elicitation: true; elapsed 60226 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 initialize protocolVersion=2025-11-25 capabilities={"elicitation":{"form":{}}}
  server->client response#0 protocolVersion=2025-11-25
  client->server request#1 tools/call name=load_source
  server->client request#0 elicitation/create mode=form message="The AI has asked to use NYC Open Data Portal. Nothing has been sent to it yet.\nIf you allow it, the AI's queries go to the Socrata MCP server at 127.0.0.1:59199, which sends them on to …[trimmed]
  server->client notification notifications/cancelled
  server->client response#1 content="Fulfilling input required by 'tools/call' failed: Request timed out…" isError
outcome text (isError): Fulfilling input required by 'tools/call' failed: Request timed out
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 4c3: 2025-era client, never answers (held 90 s), prototype run with --legacy-elicit-direct (its own elicitInput, 60 s bound, in place of the shim) ===
client era: legacy; client declares elicitation: true; elapsed 60169 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 initialize protocolVersion=2025-11-25 capabilities={"elicitation":{"form":{}}}
  server->client response#0 protocolVersion=2025-11-25
  client->server request#1 tools/call name=load_source
  server->client request#0 elicitation/create mode=form message="The AI has asked to use NYC Open Data Portal. Nothing has been sent to it yet.\nIf you allow it, the AI's queries go to the Socrata MCP server at 127.0.0.1:59234, which sends them on to …[trimmed]
  server->client notification notifications/cancelled
  server->client response#1 content="data_cityofnewyork_us is unavailable for this question, because no ans…"
outcome text: data_cityofnewyork_us is unavailable for this question, because no answer about it arrived in time or the reader could not be asked. Do not call load_source for it again. In your answer, say what could not be checked without it.
recording transport (stub Socrata server) outbound requests: 0  expected: 0
[prototype stderr cut]

=== Case 5: --allow line, 2026-07-28 client with no elicitation ===
client era: modern; client declares elicitation: false; elapsed 424 ms
wire (prototype stdio, tools/list and initialized notification omitted):
  client->server request#0 tools/call name=load_source
  server->client response#0 resultType=complete content="Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now…"
outcome text: Loaded data_cityofnewyork_us (NYC Open Data Portal). Its tools are now callable through call_tool, by the full names listed below.
recording transport (stub Socrata server) outbound requests: 5 [initialize, notifications/initialized, -, tools/list, prompts/get]  expected: > 0 (loaded by configuration)
[prototype stderr cut]
```

The full reply in cases 3 and 3b (no elicitation, no allow line):

> data_cityofnewyork_us was not loaded, and nothing was sent to it: this client cannot show an approval form, and the
> person's configuration does not allow this source. To allow it, the person adds one of these arguments to this
> server's entry in their MCP configuration and restarts the client: "--allow data_cityofnewyork_us" (this source only)
> or "--allow server:socrata" (every source on the Socrata server). Tell the person this, and in your answer say what
> could not be checked without it.

| Case | Client | Outcome | Stub requests |
|---|---|---|---|
| 1 | 2026-07-28, elicitation | `input_required` with an `elicitation/create` form; the retry carries the accept; loaded | 0 before the accept, 5 after |
| 2 | 2025-era, elicitation | the shim sent a live `elicitation/create` during the call; loaded | 0 before, 5 after |
| 3, 3b | either era, no elicitation | no form sent; the reply names the exact `--allow` lines | 0 |
| 4a, 4a2, 4b2 | decline, or accept with "Do not allow" | the declined text | 0 |
| 4b | cancel | the no-answer text | 0 |
| 4c | 2026-07-28, "allow" after 61 s | the no-answer text (the signed issue time was past 60 s) | 0 |
| 4c2 | 2025-era, no answer (shim) | after 60 s the shim cancelled the form and returned **an SDK error**, `Fulfilling input required by 'tools/call' failed: Request timed out` (isError), not the outcome text | 0 |
| 4c3 | 2025-era, no answer (`--legacy-elicit-direct`) | after 60 s, the no-answer text | 0 |
| 5 | `--allow` line, no elicitation | loaded with no form | 5 |

In each loaded case the stderr in the raw file shows every upstream request after the `approval-answer` line.

## M4: cold `npx` start

`npm pack` of the prototype, then `npx --package=<tarball>` with an empty npm cache per run in a scratch directory,
driven by the v2 client until it has a `tools/list` answer. Raw output (`spike/raw/m4.txt`, complete):

```
# M4 run at 2026-12-19T20:23:53.322Z (node v24.22.1, npm 11.19.1, darwin arm64)
tarball: civic-ai-tools-mcp-spike-0.0.0-spike.0.tgz, 36990 bytes packed, 354518 bytes unpacked, 6 files
tarball files: dist/catalog.js, dist/log.js, dist/server.js, dist/socrata-client.js, inventory/civic-inventory.json, package.json

run 1 (empty cache /private/tmp/claude-501/s/142160438918/scratchpad/p0/m4/run1/npm-cache):
  seconds from spawn to first answer (connect): 1.71
  seconds from spawn to tools/list answer: 2.41  tools: find_source, describe_source, load_source, call_tool
  installed tree (cache/_npx): 32473088 bytes on disk, 2007 files
  whole npm cache dir after run (installed tree + download cache): 45445120 bytes on disk

run 2 (empty cache /private/tmp/claude-501/s/142160438918/scratchpad/p0/m4/run2/npm-cache):
  seconds from spawn to first answer (connect): 1.70
  seconds from spawn to tools/list answer: 2.53  tools: find_source, describe_source, load_source, call_tool
  installed tree (cache/_npx): 32473088 bytes on disk, 2007 files
  whole npm cache dir after run (installed tree + download cache): 45445120 bytes on disk

warm start (run 1's cache reused): 1.82 s to tools/list answer
```

Installed tree by package (run 1, KB on disk): `@modelcontextprotocol/server` 8,748; `/client` 8,264; `zod` 8,252;
`@opentelemetry/api` 2,648; `/core` 1,696; the router 772; `jose` 416; the prototype 364; the rest under 200 each.
The SDK and its `zod` are 29 of the 32.5 MB. The seconds depend on this machine's network to the registry.

## M2 and M3 in Claude Code: the sitting

Run by the owner on 2026-12-19, 20:49Z to 21:21Z, in Claude Code 2.1.353, from the checklist
`spike/sitting/claude-code-checklist.md`. The prototype's whole log is `spike/raw/sitting-claude-code.log` on `spike/p0`.
It holds names, sizes, pids and times, never a question's text, an argument's value or a result.

**The first attempt stalled, and the form was changed.** The first form had one required field ("Your choice": allow
this source, allow every source, do not allow), and it starts unset. Claude Code showed it as `Your choice*: ▸ not
set`, and Accept with the field unset did not submit: no retry reached the server. Esc later reached it as
`action=cancel` and returned the no-answer text. The form was then changed to Accept (this source), Decline
(nothing), and one optional checkbox, default unticked, that widens the approval to every source on the server. No
field is required. The first form stays behind `--form choice`. Scripted cases 6a to 6d (`spike/raw/m3a-cases6.txt`)
show the new form's four answers.

| Item | Measured in Claude Code |
|---|---|
| Protocol era and capability | `2026-07-28` with elicitation declared on every call: 19 of 19 `tool` lines read `era=modern elicitation=true` |
| Find, load, call, unprompted (M2) | Yes, in all six questions: `find_source`, then `load_source`, then `call_tool`. `describe_source` was never called. Six questions answered with figures and their dataset IDs; one call failed when the portal took longer than its 30 s answer limit on a heavy query, and the model narrowed the query and went on |
| The guidance arrives (quote test, M2) | Yes. The model quoted "- Tool calls per response: Keep to 5 or fewer tool calls. If a query would require more, simplify or break it into follow-up questions." The served line is the same words with Markdown bold (`**…**`). The strict check (`quote-check.mjs`) compares bytes and reports NOT FOUND; with the bold removed the line is found |
| The form (M3) | Shown as the server wrote it: the message, the checkbox with its description, Accept and Decline. No timer shown |
| Allow one source | Accept loaded the source: 5 upstream requests after the answer, about 1 s. Nothing was sent before |
| Allow the whole server | **Not exercised live**: the box was not ticked in step 10. Scripted only (case 6b) |
| Decline (M3) | Nothing sent; the declined text. The model did not ask for that alias again, but asked for the base server (`socrata`) next, which showed a second form (declined too). See flags |
| Cancel (Esc) | Reached the server as `action=cancel`; the no-answer text |
| No answer for 60 s (M3) | Claude Code kept the form open past 60 s; it did not close it. Accept at 70 s arrived with `late=true`; the server returned the no-answer text and sent nothing. The model's answer said the source could not be checked |
| Claude Code's own prompt (M3) | Shown before each MCP tool call, with the tool's description and **the call's arguments** (the query, the alias, and `call_tool`'s name and whole arguments object). It offers Yes, "Yes, and don't ask again" (that tool, that folder), and No. After "don't ask again" the tool no longer prompts |
| `requiresUserInteraction` (M3) | With `_meta["anthropic/requiresUserInteraction"]` on `load_source`, Claude Code prompted although the folder's allow rule covered the tool, and offered only Yes and No. The approval form followed |
| One process per conversation (design: state) | **No: one process per Claude Code session.** `/clear` starts a new conversation in the same process (pid 47875 served steps 7 to 10; pid 88868 served steps 11 to 13). Approvals and the upstream connection carry across `/clear`: a load after `/clear` reused the connection (`load-done ms=1`). `/exit` and a restart start a new process, which asks again (step 11). One more process (pid 25492) started and served no tool, most likely `claude mcp list` checking the connection |
| Load result size | 31.5 to 32 KB per load; no sign of truncation (the quote test passed) |

Requests to the hosted server during the sitting: 34 (18, 8 and 8 across three processes), from the owner's machine.

## The anchor's assumptions, against these measurements

| Assumption (anchor) | Result |
|---|---|
| The hosted Socrata server speaks the 2025-era handshake (finding 5) | **Confirmed**: `2025-11-25` |
| The pack's pins hold against the live server (design: the client) | **Confirmed**: pin 0 matches name, version and the three tool hashes |
| An omitted `portal` is filled and the call works (finding 4, AC4) | **Confirmed** against the live server (M1). A call naming another portal, and a call to a source not loaded, are refused with 0 requests (stub, `spike/raw/list-tools.txt`) |
| Guidance is fetched from the server after approval (finding 4) | **Confirmed**: one `prompts/get` after the approval, 26,858 bytes. **New**: the served text is the web overlay and tells the model to query any portal with `get_data`; inside a pack that call is refused. See flags |
| SDK v2 turns an `input_required` handler into a live `elicitation/create` for a 2025-era client (finding 5, agent's figure) | **Confirmed** (case 2) |
| A decline, a cancel and 60 s of silence send nothing (design, AC3) | **Confirmed** in every case: 0 requests |
| …and each returns the website's outcome text (design, AC3) | **Confirmed** for decline and cancel in both eras and for 60 s on 2026-07-28. **Overturned** for 60 s on a 2025-era client through the SDK shim: it returns the SDK's own timeout error. The server's own `elicitInput` with a 60 s bound returns the outcome text (case 4c3) |
| "No answer in 60 seconds" as a server rule (design) | **Corrected**: on 2026-07-28 the host holds the form and the server sees only the retry. The server can refuse an answer older than 60 s (signed issue time, case 4c); it cannot end the wait itself |
| A host without the form gets the exact line to add (D2, AC7) | **Confirmed** in both eras (cases 3, 3b); the line then loads with no form (case 5) |
| Four fixed tools, unchanged by loads and calls and across connections (AC1) | **Confirmed** for the prototype, both eras (`spike/raw/list-tools.txt`) |
| The client names itself (D1 condition 4) | **Confirmed** at the stub (`spike/raw/list-tools.txt`): `clientInfo` and `User-Agent` both `civic-ai-tools-mcp-spike/0.0.0-spike.0` |
| Cold start and size (not measured in the anchor; research A: v2 server 8.6 MB + client 8.2 MB) | **Measured**: 2.4 to 2.5 s cold to a tool list, 1.8 s warm; 32.5 MB and 2,007 files installed; package figures agree with research A |
| Claude Code negotiates 2026-07-28 with local servers and shows the form (finding 6) | **Confirmed**: `2026-07-28`, elicitation declared, the form shown. **New**: a form with a required field that starts unset cannot be submitted with Accept; the form now has no required field |
| One process per conversation (design: state) | **Overturned** in Claude Code: one process per session; approvals carry across `/clear`. See flags |
| Claude Code's prompt shows the arguments (could not measure) | **Confirmed**: the arguments are shown; `requiresUserInteraction` makes the prompt appear despite an allow rule, with no "don't ask again" |

The website's local checkout read for the pack filter is at `d040fb7`, ahead of the anchor's `ec114fe8`; the filter's
rules read there (fill `portal` and a pinned `dataset_id`; refuse another `portal`, `domain`, dataset, or a `fetch`
id outside the pack's pattern) are what the prototype copies.

## Requirement: the hosted server's request rate

For D1's condition 2. The hosted Socrata server holds each outside caller, counted by network address, to:

| Limit | Number |
|---|---|
| MCP requests per minute, per caller | 60 |
| of which `tools/call`, per minute, per caller | 30 |
| MCP requests per day, per caller | 1,500 |
| Requests in flight at once, per caller | 4 |

Over a limit, the server answers HTTP 429 with `Retry-After` and a JSON-RPC error whose message states the limit in
words, so the package can pass a plain sentence to the model. The published statement (condition 1) states the
same numbers. The website's own traffic is outside these per-caller limits.

Basis:

- **Measured (M1):** a first load costs 5 requests (handshake 2, the client's notification stream 1, `tools/list`,
  `prompts/get`) and about 1.2 s; a small pack call costs 1 request and about 0.8 s.
- **A heavy question** is one load and about ten calls: 15 requests within a minute. 60 per minute is four times
  that. 30 `tools/call` per minute holds a model that calls back to back (about 75 a minute at 0.8 s each) to one call every two seconds.
- **A day:** 1,500 requests is 100 heavy questions, well above one person's use.
- **The per-call budget** (`src/utils/call-budget.ts`): 40 s per call, 30 s per portal request. A slow call holds
  a request open for up to 40 s, so a limit on requests in flight, beside the per-minute one, bounds one caller's
  share of the instance.
- **The instance** (anchor finding 7, `render.yaml:32`): one service of 1 CPU and 2 GB.

Not settled here, for the owner's dashboard read: the ceiling for all outside callers together (it needs the
instance's present CPU, memory and request volume), and the daily number against the bandwidth the workspace plan
includes (5 or 25 GB a month, plan not read). M1's 3-row answer was 1,468 bytes and one guidance fetch 26,858
bytes; at 1,500 requests a day of 10 KB each, one caller at the limit would move about 15 MB a day.

## Proposal: the Claude Desktop and VS Code sitting

Run it **with this prototype after G1 and before P4 starts** (during P1 to P3), about one hour, as a second checklist
page shaped like the Claude Code one. Reason: P4 builds the approval, and the two hosts decide its paths (Desktop:
likely no form, so the configuration line alone; VS Code: the form, in which era). An overturned assumption is
cheaper before P4's code than after. **At the latest, before G2**, since G2 approves the approval texts as people
will see them. AC9's live three-host answer stays in P5 or P6 as planned.

## Flags for later phases

- **P4, guidance for a pack.** The server's `skill-guidance` is its web overlay ("Applies to: HTTP-connected web
  clients"). After the router's renaming it tells the model to call `data_cityofnewyork_us__get_data` with other
  portals, which the pack refuses. The router's own in-loop composition for a pack (`aliasedInLoopSystemPrompt`) gave
  2,155 bytes and fetched no prompt in a quick try. P4 composes a pack's guidance the way the website does for a
  locked portal, and re-runs the quote test on it. A candidate card for G1 if the owner wants the guidance's content ruled.
- **P4, the 60-second rule per era.** 2026-07-28: sign the issue time into `requestState` (the SDK requires
  integrity protection for state that affects a decision) and treat a late answer as no answer. 2025-era: do not
  rely on the shim's timeout, or map its error to the outcome text.
- **P4, cancel.** The website has no cancel; the prototype gives a cancel the no-answer text. The owner's texts at G2.
- **P3, the client's connection.** The client ends its connection to the Socrata server when the process exits and
  opens only the streams it uses (the v2 client opened a notification stream after the handshake in M1).
- **P3, timing.** HTTP response headers arrive in about 130 ms; the call's time is in the streamed body. Measure end to end.
- **P2, search words.** `find_source` searches entry descriptions; "nyc restaurant inspections" found the Socrata
  server, the NYC portal and City Record. Dataset-level words find portals, not datasets; the tool text says so.
- **P2, publisher.** Packs carry no `publisher` field; `describe_source` points to the description instead.
- **P1.** Pin TypeScript deliberately (`npm install typescript` gave 7.1.2). The spike tarball holds no README or
  licence (AC10 lists them).
- **Hosts and probes.** The v2 client on stdio started a short-lived sibling process before connecting, even with a
  pinned version. A host built on it shows two pids per connection; the sitting's checklist says how to tell them apart.
- **Load result size.** 32 KB per load. No truncation seen in Claude Code; the later sitting checks the other hosts.
- **P4 / G1 card, approval scope.** In Claude Code an approval lasts for the session, across `/clear`, not for one
  question. The outcome texts say "for this question". Either the words name the real scope, or the server ties an
  approval to something narrower; the server cannot see where a conversation starts.
- **P4 / G1 card, a decline and the base server.** After a pack was declined, the model asked for the base server
  (`socrata`), which reaches the same portal. Choices: a decline of a pack also covers its base for the session, or
  the base server is not offered for loading where its packs cover the portals, or the declined text names both.
- **P4, the form.** No required field that starts unset. Accept means this source; widening is an optional box. The
  later sitting exercises the box live in all three hosts.
- **P5, the quote test.** Compare with Markdown removed, or ask for a quote of plain text.
