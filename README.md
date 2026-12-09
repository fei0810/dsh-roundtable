# InsightPaper圆桌讨论

A roundtable plugin for DeepSeek Harness. The moderator confirms the agenda and panel with you, runs a round through separate guest agents, and pauses after each round for your input. The sidebar holds the full transcripts, stance changes, knowledge graphs, and fact checks.

## Install

Requires DeepSeek Harness `>=0.2.2-rc.3`. For a Web profile:

```sh
dsh plugin --profile web add @insightpaper/dsh-roundtable-sidebar
```

For the Desktop profile, run `dsh plugin --profile desktop add @insightpaper/dsh-roundtable-sidebar` and restart DSH. Choose **InsightPaper圆桌讨论** as the Agent preset in a new session. Enable the DSH Subagent plugin to assign guest models.

## Components in DSH

| Entry ID | Role |
| --- | --- |
| `roundtable-sidebar` | Supplies the sidebar, live transcript, saved graphs and checks, and exports. |
| `preset-roundtable-sidebar` | Moderator preset. Choose **InsightPaper圆桌讨论** when starting a session. The moderator confirms the roster and agenda with the user, calls the guests, and prepares the closing report. |
| `preset-roundtable-sidebar-guest` | Internal guest preset. The moderator automatically starts a subagent for each speaker turn. All guest seats share this preset, and model assignment comes from the roundtable tool. |

DSH lists both presets under its generic **Agent 预设定义** title in plugin settings. Use their entry IDs to tell them apart there.

## Export a discussion

Open **Export** in the sidebar after a round is saved. **Complete archive (HTML)** includes the saved introductions, user contributions, stance changes, full original speeches, graph snapshots, and check revisions. Earlier sessions include the records that were saved at the time.

When you choose to conclude, the moderator saves an **Action report (HTML)** draft for your review. You can request revisions or confirm it in chat. The action report includes brief evidence entries. Keep both downloaded HTML files together under their original names to follow those entries to the full speech or check in the archive.

The latest graph downloads as a white-background **SVG** for slides. **Graph history (JSON)** contains all saved graph snapshots and archive references to related guest speeches.

## Development

Run `npm test` from the source checkout with Node.js 22 or later. The plugin has no standalone UI server. To test it in DSH, run `npm pack` and install the resulting archive into a test profile using `dsh plugin --profile <profile> add <archive>`.

## License

[MIT](LICENSE), including the bundled moderator Skill.
