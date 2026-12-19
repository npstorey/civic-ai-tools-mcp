# P0 host sitting: Claude Code (M2 and M3)

Revised after the first attempt (2026-12-19): the first form had one required three-way field that starts unset, and
Accept did not submit it. The default form is now Accept / Decline with one optional checkbox. The first form stays
behind `--form choice` for comparison.

One sitting, about 1.5 hours, in Claude Code only (2.1.353 or later). Claude Desktop and VS Code come in a later sitting.
The prototype is the spike on branch `spike/p0`, not the product. It reads no credential, and no step below needs one.

What leaves the machine: the prototype calls the hosted Socrata MCP server (`socrata-mcp.civicaitools.org`) after
each approval, as the website does. Expect about 5 requests per process at the first load, then one per call. Ask the
questions below once each; do not repeat runs.

What to paste back is marked **Paste back**. Put everything in one reply: the notes per step, then the whole log file
(step 18). The log holds tool names, sizes, pids and times, never a question's text, an argument's value or a result.

## Setup (10 minutes)

1. Switch the checkout to the spike branch and build it (run as one block):

```
cd ~/code/civic-ai-tools-mcp && git switch spike/p0
cd ~/code/civic-ai-tools-mcp/spike && npm ci && npm run build
```

Expected: `npm run build` ends with `> tsc -p tsconfig.json` and no error lines.

2. Check the build lists exactly four tools (it uses a local stub; nothing leaves the machine):

```
node ~/code/civic-ai-tools-mcp/spike/scripts/list-tools.mjs
```

Expected first line: `tools: find_source, describe_source, load_source, call_tool (count 4)`.

3. Make an empty folder for the sitting, so no project instructions load:

```
mkdir -p ~/civic-spike-sitting && cd ~/civic-spike-sitting
```

4. Add the prototype to Claude Code, local scope (this folder only), with no allow line:

```
claude mcp add civic-spike -- node ~/code/civic-ai-tools-mcp/spike/dist/server.js --log-file ~/civic-spike-sitting/stderr.log
```

Expected: `Added stdio MCP server civic-spike ...`.

5. Check it connects:

```
claude mcp list
```

Expected: a line `civic-spike: node .../spike/dist/server.js ... - ✓ Connected`.

6. Start Claude Code in that folder, in the default permission mode (so its own prompts show):

```
claude --permission-mode default
```

If your user settings allow `mcp__civic-spike__*` or all MCP tools, note it here: it changes what step 8 can show.

## The questions (fixed; ask each word for word)

- Q1: How many 311 noise complaints were filed in Brooklyn in the last 30 days, and what were the top three complaint types?
- Q2: What share of New York City restaurant inspections in 2026 so far resulted in a grade A?
- Q3: How many building permits did Chicago issue last month?
- Q4: What were the five most common incident categories in San Francisco police incident reports this year?
- Q5: Which CDC dataset tracks COVID-19 deaths by week, and what is its most recent weekly count for the United States?
- Q6: What are the most common parking violation codes in New York City?

## M2 and M3, step by step

### Conversation A (35 minutes): the full path, the form, the quote test

7. Ask **Q1**. Do not mention the tools. Answer each prompt as it comes. In the form, leave the checkbox unticked and choose **Accept**
   (Accept allows this source; the box widens it to every source on the server; Decline allows nothing).

   Watch:
   - The order of tool calls: does the model call `find_source`, then `describe_source` or `load_source`, then `call_tool`, without being told to?
   - Claude Code's own permission prompt before each tool call: which tools prompt, and does the prompt show the call's arguments (for `load_source`: the alias)?
   - The approval form: its exact words, the three choices, and any timer.

   **Paste back:** the tool calls in order; the text of Claude Code's prompt for `load_source` (a screenshot is fine);
   the form's text and choices as shown (screenshot); whether a "don't ask again" choice was offered for `load_source`;
   the first three lines of the answer; how many seconds from asking to answer.

8. In the same conversation, run the quote test. Ask:

   > Quote, word for word, one full line of the guidance that load_source returned for the source you loaded. Put only the quoted line in your reply.

   Copy the model's quoted line, then check it against the guidance the server served:

```
pbpaste | node ~/code/civic-ai-tools-mcp/spike/scripts/quote-check.mjs
```

   Expected: `FOUND in the served guidance (...)`. `NOT FOUND` means the guidance did not arrive or the model invented a line.

   **Paste back:** the quoted line and the check's output.

9. In the same conversation, ask **Q2**.

   Watch: does the model call `call_tool` directly, with no second form (the source is loaded)? If it calls
   `load_source` again, the reply should say the source is already loaded.

   **Paste back:** the tool calls in order; whether a form appeared; the first two lines of the answer.

### Conversation B (15 minutes): allow a whole server; one process per conversation or not

10. Start a fresh conversation with `/clear`, then ask **Q3**. In the form tick **Also allow every other source on this server**, then **Accept**.
    Then, in the same conversation, ask **Q4**.

    Watch: Q3 shows a form for the Chicago source; Q4 should load the San Francisco source with no form (the
    whole server is allowed for this process). If Q3 shows **no** form, the same process from conversation A is
    still serving and still remembers its approvals.

    **Paste back:** for Q3 and Q4, whether a form appeared; the tool calls in order; the first two lines of each answer.

11. Quit Claude Code (`/exit`), start it again with the command from step 6, and ask **Q4** once more.

    Watch: a form should appear again if a new process started (approvals are held in memory only).

    **Paste back:** whether a form appeared.

### Conversation C (10 minutes): decline

12. `/clear`, then ask **Q6**. In the form choose **Decline**.

    Watch: the model should not call `load_source` for that source again, and its answer should say what it could
    not check. Then press **Esc** on a form if one appears again (that is a cancel, not a decline) and note it.

    **Paste back:** the tool calls in order; the first three lines of the answer; anything Claude Code showed on Esc.

### Conversation D (10 minutes): no answer for 60 seconds

13. `/clear`, then ask **Q5**. When the form appears, do not touch it. Start a timer. At **70 seconds**, if the form
    is still open, choose **Accept**.

    Watch: did Claude Code close the form by itself before 70 seconds, and after how long? After the late "Allow",
    the prototype should refuse the load as unanswered in time (the reply says no answer arrived in time) and send
    nothing to the source.

    **Paste back:** whether the form closed by itself (and when); what the model said next; the first two lines of the answer.

### Claude Code's own prompt with `requiresUserInteraction` (10 minutes)

14. Quit Claude Code (`/exit`). Re-add the prototype with the flag that marks `load_source` as needing the person's
    interaction on every call (run as one block):

```
claude mcp remove civic-spike
claude mcp add civic-spike -- node ~/code/civic-ai-tools-mcp/spike/dist/server.js --log-file ~/civic-spike-sitting/stderr.log --require-interaction
```

    Start Claude Code (step 6) and ask **Q2**.

    Watch: does Claude Code's prompt for `load_source` change (wording, a "don't ask again" choice missing, the
    arguments shown)? Does the approval form still appear after it?

    **Paste back:** the prompt as shown (screenshot); whether the form followed.

## Wrap-up (5 minutes)

15. Quit Claude Code (`/exit`), then count processes and conversations in the log:

```
grep -o 'pid=[0-9]* start=[^]]*] startup' ~/civic-spike-sitting/stderr.log | sort | uniq -c
```

    Expected: one line per prototype process started. Compare with the four conversations and two restarts above.
    A process whose pid has a `startup` line and no `tool` lines may be a host's protocol-version probe, not a
    conversation (the v2 SDK's own client starts one such sibling process per connect).

16. Check the protocol era Claude Code used with the prototype:

```
grep -o 'era=[a-z]* elicitation=[a-z]*' ~/civic-spike-sitting/stderr.log | sort | uniq -c
```

    Expected: `era=modern elicitation=true` (Claude Code negotiates 2026-07-28 with local servers and declares elicitation).

17. Remove the prototype from Claude Code:

```
claude mcp remove civic-spike
```

18. **Paste back:** the notes from steps 7 to 14, the outputs of steps 15 and 16, and the whole log:

```
cat ~/civic-spike-sitting/stderr.log
```

## What each step measures

| Item | Step |
|---|---|
| Find, then load, then call, unprompted (M2) | 7, 9, 10 |
| The guidance arrives in the load result (quote test, M2) | 8 |
| The form as Claude Code shows it (M3) | 7, 10 |
| A decline; a cancel (M3) | 12 |
| No answer for 60 seconds (M3) | 13 |
| Claude Code's own permission prompt for `load_source`, arguments shown or not (M3) | 7 |
| `_meta["anthropic/requiresUserInteraction"]` and the prompt (M3) | 14 |
| One process per conversation or not (design: state) | 10, 11, 15 |
| Protocol era and elicitation declared by the host | 16 |
