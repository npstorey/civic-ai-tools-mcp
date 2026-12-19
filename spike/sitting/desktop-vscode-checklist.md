# P0 host sitting 2: Claude Desktop and VS Code (M2 and M3)

Ruled at G1 (D4): run during P1 to P3, before P4 starts, with the prototype on branch `spike/p0`. About one hour.
It answers what P4 needs from these two hosts: which approval path each takes (the form, or the configuration line
alone), in which protocol era, and whether the whole-server box works.

The prototype reads no credential, and no step below needs one. What leaves the machine: after each approval the
prototype calls the hosted Socrata MCP server (`socrata-mcp.civicaitools.org`), about 5 requests per process at the
first load, then one per call. Ask each question once; do not repeat runs.

Two rules for what you paste back: the log and your notes only. **Do not paste either host's configuration file**: it
may hold other servers' settings.

What to paste back is marked **Paste back**. Put everything in one reply.

## Setup (10 minutes)

1. Build the prototype. Run these as one block:

```
cd ~/code/civic-ai-tools-mcp && git switch spike/p0 && git pull --ff-only
cd ~/code/civic-ai-tools-mcp/spike && npm ci && npm run build
```

Expected: `npm run build` ends with `> tsc -p tsconfig.json` and no error lines.

2. Check that the build lists exactly four tools (a local stub; nothing leaves the machine):

```
node ~/code/civic-ai-tools-mcp/spike/scripts/list-tools.mjs
```

Expected first line: `tools: find_source, describe_source, load_source, call_tool (count 4)`.

3. Make the sitting folder and print the two configuration entries with your paths filled in. GUI apps may not see
   your shell's `node`, so the entries use the node binary's own absolute path (not a version manager's per-shell
   link). Run these as one block:

```
mkdir -p ~/civic-spike-sitting2/.vscode && cd ~/civic-spike-sitting2
NODE="$(node -p process.execPath)"; SRV="$HOME/code/civic-ai-tools-mcp/spike/dist/server.js"
printf '\n--- Claude Desktop: paste inside "mcpServers" ---\n"civic-spike": { "command": "%s", "args": ["%s", "--log-file", "%s/civic-spike-sitting2/desktop.log"] }\n' "$NODE" "$SRV" "$HOME"
printf '{ "servers": { "civic-spike": { "type": "stdio", "command": "%s", "args": ["%s", "--log-file", "%s/civic-spike-sitting2/vscode.log"] } } }\n' "$NODE" "$SRV" "$HOME" > .vscode/mcp.json
printf '\n--- VS Code: written to %s/.vscode/mcp.json ---\n' "$PWD"; cat .vscode/mcp.json
```

Expected: the Desktop entry printed on one line, and the VS Code file printed, both with absolute paths.

4. Note the versions. **Paste back:** Claude Desktop's version (Claude menu, About Claude); VS Code's version and the
   GitHub Copilot Chat extension's version (Extensions view).

## The questions (fixed; ask each word for word)

- Q1: How many 311 noise complaints were filed in Brooklyn in the last 30 days, and what were the top three complaint types?
- Q2: What share of New York City restaurant inspections in 2026 so far resulted in a grade A?
- Q3: How many building permits did Chicago issue last month?
- Q4: What were the five most common incident categories in San Francisco police incident reports this year?
- Q5: Which CDC dataset tracks COVID-19 deaths by week, and what is its most recent weekly count for the United States?
- Q6: What are the most common parking violation codes in New York City?

## Part A: Claude Desktop (25 minutes)

Expected path: Desktop declares no elicitation for a local server, so a load without an allow line is refused and the
reply names the line to add. If a form appears instead, follow the VS Code steps 13 to 16 here as well and say so.

5. Claude menu, Settings, Developer, Edit Config. In the file that opens, add the Desktop entry from step 3 inside
   `"mcpServers"` (create `"mcpServers": { }` if the file has none). Save, then quit Desktop fully (Cmd+Q) and reopen it.

   Expected: under Settings, Developer, `civic-spike` shows as running.

6. New chat. Ask **Q1**. Do not mention the tools. Answer Desktop's own prompts with **Allow once**.

   Watch:
   - The order of tool calls: `find_source`, then `describe_source` or `load_source`, without being told to?
   - Desktop's own permission prompt before each tool: which tools prompt, does it show the call's arguments (for
     `load_source`, the alias), and what choices it offers.
   - No approval form should appear. The `load_source` reply should say nothing was sent and name two lines to add
     (`--allow <alias>` or `--allow server:socrata`). Does the model pass that line on to you?

   **Paste back:** the tool calls in order; Desktop's prompt for `load_source` (screenshot); whether a form appeared;
   the first three lines of the answer, and whether it names the line to add.

7. Allow the whole server by configuration. Edit Config again and change the entry's `args` to end with
   `"--allow", "server:socrata"` after the log file path. Save, quit Desktop (Cmd+Q), reopen.

8. New chat. Ask **Q1** again.

   Watch: `load_source` should succeed with no form, then `call_tool`. Desktop's own prompts still show.

   **Paste back:** the tool calls in order; the first three lines of the answer; seconds from asking to answer.

9. In the same chat, run the quote test. Ask:

   > Quote, word for word, one full line of the guidance that load_source returned for the source you loaded. Put only the quoted line in your reply.

   Copy the model's quoted line, then check it:

```
pbpaste | node ~/code/civic-ai-tools-mcp/spike/scripts/quote-check.mjs
```

   Expected: `FOUND in the served guidance (...)`. `NOT FOUND` means the guidance did not arrive (for example, the
   32 KB load result was cut) or the model invented a line.

   **Paste back:** the quoted line and the check's output.

10. New chat. Ask **Q3**.

    Watch: the Chicago source should load with no form (the whole server is allowed by configuration).

    **Paste back:** the tool calls in order; the first two lines of the answer.

11. Remove the `civic-spike` entry from the Desktop configuration, save, and quit Desktop.

12. Check the era and the elicitation Desktop declared:

```
grep -o 'era=[a-z]* elicitation=[a-z]*' ~/civic-spike-sitting2/desktop.log | sort | uniq -c
```

    Expected: `elicitation=false` on every line. **Paste back:** the output.

## Part B: VS Code with GitHub Copilot (30 minutes)

Expected path: VS Code declares elicitation and shows the form. The steps also show which protocol era it opens a
local server with.

13. Open the sitting folder in VS Code (File, Open Folder, `~/civic-spike-sitting2`). Open `.vscode/mcp.json` and
    choose **Start** above `civic-spike` if it is not running. Open Copilot Chat and switch to **Agent** mode.

    Expected: `civic-spike` shows as running, with 4 tools.

14. Ask **Q1**. Do not mention the tools. Answer VS Code's own tool prompts with the choice that allows this one call
    only (not "for this session" or "always"). In the approval form, leave the box unticked and choose **Accept**.

    Watch:
    - The order of tool calls, as in step 6.
    - VS Code's own prompt for `load_source`: its words, whether it shows the alias, its choices.
    - The form: its exact words, its choices, the box, any timer.

    **Paste back:** the tool calls in order; VS Code's prompt for `load_source` (screenshot); the form as shown
    (screenshot); the first three lines of the answer; seconds from asking to answer.

    If no form appears and the reply says the client cannot show one: stop the server, add `"--legacy-elicit-direct"`
    at the end of `args` in `.vscode/mcp.json`, start it again, ask Q1 once more, and note that you did.

15. In the same chat, run the quote test from step 9 (the same question and the same check command).

    **Paste back:** the quoted line and the check's output.

16. The whole-server box. New chat (the + button). Ask **Q3**. In the form **tick** "Also allow every other source on
    this server", then **Accept**. Then, in the same chat, ask **Q4**.

    Watch: Q3 shows a form for the Chicago source. Q4 should load the San Francisco source with no form. If Q3 shows
    no form at all, the server process from step 14 is still serving this chat; note it.

    **Paste back:** for Q3 and Q4, whether a form appeared; the tool calls in order; the first two lines of each answer.

17. Restart the server (the **Restart** action above `civic-spike` in `.vscode/mcp.json`). New chat. Ask **Q6**. In the
    form choose **Decline**.

    Watch: the model should not call `load_source` for that source again, nor load the base server (`socrata`) to
    reach the same portal. Its answer should say what it could not check. If a form appears again, press **Esc** or
    close it (a cancel, not a decline) and note what VS Code shows.

    **Paste back:** the tool calls in order; the first three lines of the answer; whether the model tried `socrata`;
    what a cancel showed, if one happened.

18. No answer for 60 seconds. New chat. Ask **Q5**. When the form appears, do not touch it. Start a timer. At
    **70 seconds**, if the form is still open, choose **Accept**.

    Watch: did VS Code close the form by itself before 70 seconds, and when? After a late Accept, the prototype should
    refuse the load as unanswered in time and send nothing.

    **Paste back:** whether the form closed by itself (and when); what the model said next; the first two lines of the answer.

19. Stop the server (the **Stop** action above `civic-spike`) and close VS Code.

## Wrap-up (5 minutes)

20. Count processes per host, and the era and elicitation each declared. Run these as one block:

```
for f in desktop vscode; do echo "== $f"; grep -o 'pid=[0-9]* start=[^]]*] startup' ~/civic-spike-sitting2/$f.log | sort | uniq -c; grep -o 'era=[a-z]* elicitation=[a-z]*' ~/civic-spike-sitting2/$f.log | sort | uniq -c; done
```

    Expected: one `startup` line per process. A pid with a `startup` line and no `tool` lines may be a protocol probe,
    not a conversation.

21. **Paste back:** the notes from steps 4 to 18, the output of step 20, and both logs. The logs hold tool names,
    sizes, pids and times, never a question's text, an argument's value or a result.

```
cat ~/civic-spike-sitting2/desktop.log ~/civic-spike-sitting2/vscode.log
```

## What each step measures

| Item | Desktop | VS Code |
|---|---|---|
| Find, then load, then call, unprompted (M2) | 6, 8 | 14, 16 |
| The guidance arrives in the 32 KB load result (quote test, M2) | 9 | 15 |
| The approval path: form, or the configuration line alone (M3; G1 D4) | 6, 7, 10 | 14 |
| The whole-server allowance: by configuration, by the box (G1 D4) | 7, 10 | 16 |
| The host's own prompt for `load_source`, arguments shown or not (M3) | 6 | 14 |
| A decline; a cancel; the base server after a decline (M3; G1 D2) | n/a | 17 |
| No answer for 60 seconds (M3) | n/a | 18 |
| Protocol era and elicitation declared | 12, 20 | 20 |
| One process per conversation or not (design: state) | 20 | 16, 20 |
