# Roundtable @熊言熊语

[简体中文](README.md) · **English** · [Official website](https://kaopubear.top/dsh-roundtable/)

Select the Roundtable preset in DeepSeek Harness or Bohrium. The sidebar offers four independent AI seats for manuscript revision, anomaly triage and target diligence. Supply material or a constraint. The form starts with external retrieval off. No-search requests still use the configured host model. Edit a draft before confirming its version and exporting the worksheet.

## Install or update

### DeepSeek Harness (DSH) via npm

Run the command for your DSH client to install Roundtable 0.13.0 from [npm](https://www.npmjs.com/package/@insightpaper/dsh-roundtable-sidebar).

**DSH Desktop**. Open the app once to initialize its profile. Quit it completely, run the command in a terminal, then reopen the app.

```sh
dsh plugin --profile desktop add @insightpaper/dsh-roundtable-sidebar@0.13.0
```

**DSH Web**. Run this command on the machine that hosts DSH, then restart the web service.

```sh
dsh plugin --profile web add @insightpaper/dsh-roundtable-sidebar@0.13.0
```

Check that **圆桌讨论 @熊言熊语** is enabled in Plugins. Start a new session and select it from the mode menu.

### Bohrium (玻尔科学空间) via GitHub

[Download Roundtable 0.13.0 for Bohrium](https://github.com/fei0810/dsh-roundtable/releases/download/v0.13.0/roundtable-bohrium-0.13.0.tgz)

In Agent Plaza (智能体广场), open Plugins (插件), choose Add plugin (添加插件) and select Install local plugin (安装本地插件). Import the downloaded `.tgz` file and enable the plugin. To update an existing copy, choose 覆盖安装. If prompted, restart Brain when your tasks have finished. Select **圆桌讨论 @熊言熊语** in Agent Plaza to start a discussion.

## Participate from the sidebar

On hosts that expose a sender for the current session, write a comment under the table, check the preview and select **Send**. Choose one seat for a follow-up or two for a debate. The host queues the message. Check the transcript to see when the moderator addressed it.

Review the outgoing text in the sidebar before submitting a scenario, taking a side, authorizing rounds or confirming a draft. For an edit, add your instructions. For approval, check the version. A direct send leaves the chat draft and its attachments alone. Choose **Fill into chat** to add attachments or edit there. Where session delivery is unavailable, fill or copy the text and send it from chat. Check the conversation before retrying an unconfirmed send.

Version 0.13.0 adds direct delivery on supported hosts. On older versions, send the message from chat.

Bohrium guests inherit the session model. Before the first round, choose a permitted model for a seat and confirm the updated roster. After the first execution round, approve up to four more rounds in the current turn. An interruption requires fresh approval. DSH retains native questions and Goal plans. Exploratory discussions pause after each round.

## Review and confirm

The moderator can compile a report from referenced paragraphs. If a separate writer is needed, the default time limit is 300 seconds. A fallback draft states the reason and allows a writer retry. Confirming the latest version reuses its content. Both hosts support `writerTimeoutMs` and `guestTimeoutMs`, with defaults of 300000 and 180000 milliseconds.

Scientific templates cover rebuttal review, anomaly triage and target diligence. Omit `seats` to distribute a source excerpt to the full panel. Otherwise specify a nonempty list of valid seat IDs. This controls raw prompt distribution only. Moderator context, local history and subsequent debate may contain related conclusions. Public worksheets hide local source paths. Mark pivotal evidence with `decisionCritical` and document missing evidence as unverified.

## What Makes This Different

When search is permitted, the moderator can find representative perspectives for an open discussion. Scientific scenarios use four functional AI roles. Each sees the supplied material assigned to it and works independently in the first round. Simulated panelists do not speak for real people.

Exploratory discussions identify competing explanations and evidence that could resolve them. Execution discussions produce recommendations with constraints and stopping conditions. Bring in a counterexample, ask a panelist to reconsider or preserve a minority view. The report distinguishes checks of supplied material, abstracts and external sources.

## Sidebar & Exports

**Overview** shows open issues, position changes and evidence. **Transcript** lets you filter statements by round or speaker. **Report** links key points to their sources and lets you request changes.

In the sidebar menu, **Export full report (.html)** saves the report, statements and checks in one file. Citations work offline. Check the included discussion before sharing. Once a draft exists, **Export research dossier (.md)** includes the scientific worksheet when applicable. Before the draft, a worksheet with data can be exported separately. When a graph is available, export it as SVG or JSON.

## Assigning Different Models to Panelists

By default, panelists inherit the active session model. To let contrasting model families debate directly:

1. In DSH, open **Plugins → Subagent → Model Selection**.
2. Enable **Allow agents to choose models for Subagents**, select the models to allow, and click **Save**.
3. Start a new roundtable session. The opening card shows each seat's planned model, and you can reassign individual seats before Round 1 begins.

Guest turns have a default limit of 180 seconds. A failed assignment can retry once on the session model. Check the transcript for actual routing and failures.

### Why there is no settings form on the plugin page

Guest model permissions are managed centrally in DSH's Subagent settings, while question type, panelist roster, round direction, and auto-advance plans are confirmed directly inside each conversation.

## Local Development (Contributors Only)

<details>
<summary>Build and test a local checkout</summary>

Clone the repository and run these commands from its root. The `locale/` directory contains translated strings and `src/client/` contains browser components.

```sh
npm run build
npm run check:client
npm test
```

To test local changes in DSH Desktop, either link your checkout directly or pack a tarball:

```sh
# Option 1: Link workspace checkout for rapid iteration
dsh plugin --profile desktop add link:$(pwd)

# Option 2: Test the packed release tarball (replace <tarball> with the filename printed by npm pack)
npm pack
dsh plugin --profile desktop add ./<tarball>.tgz
```

</details>

## Author & Copyright

- Developer: **@熊言熊语**
- WeChat: `kaopu_bear` (feel free to reach out for feedback, suggestions, or collaboration)
- Copyright & License: © 2026 熊言熊语. Released under the [MIT License](LICENSE).
