# Roundtable @熊言熊语

[简体中文](README.md) · **English** · [Official website](https://kaopubear.top/dsh-roundtable/)

Select the Roundtable preset in DeepSeek Harness or Bohrium. The sidebar offers four independent AI seats for manuscript revision, anomaly triage and target diligence. Supply material or a constraint. The form starts with external retrieval off. No-search requests still use the configured host model. Edit a draft before confirming its version and exporting the worksheet.

## Install or update

### DeepSeek Harness (DSH) via npm

Run the command for your DSH client to install Roundtable 0.12.1 from [npm](https://www.npmjs.com/package/@insightpaper/dsh-roundtable-sidebar).

**DSH Desktop**. Open the app once to initialize its profile. Quit it completely, run the command in a terminal, then reopen the app.

```sh
dsh plugin --profile desktop add @insightpaper/dsh-roundtable-sidebar@0.12.1
```

**DSH Web**. Run this command on the machine that hosts DSH, then restart the web service.

```sh
dsh plugin --profile web add @insightpaper/dsh-roundtable-sidebar@0.12.1
```

Check that **圆桌讨论 @熊言熊语** is enabled in Plugins. Start a new session and select it from the mode menu.

### Bohrium (玻尔科学空间) via GitHub

[Download Roundtable 0.12.1 for Bohrium](https://github.com/fei0810/dsh-roundtable/releases/download/v0.12.1/roundtable-bohrium-0.12.1.tgz)

In Agent Plaza (智能体广场), open Plugins (插件), choose Add plugin (添加插件) and select Install local plugin (安装本地插件). Import the downloaded `.tgz` file and enable the plugin. To update an existing copy, choose 覆盖安装. If prompted, restart Brain when your tasks have finished. Select **圆桌讨论 @熊言熊语** in Agent Plaza to start a discussion.

## Discussion and report review

In Bohrium, guests inherit the session model. To change a seat, choose a built-in model before the first round, send the proposed change and approve the roster. After the first execution board you may approve up to four further rounds in the current turn. Send the prefilled command to proceed. Interruption requires fresh approval. Exploratory discussions remain interactive. Drafts use a 300 second writer limit and show the reason for any fallback. Confirm the current version via the report view. DSH retains the native Goal components and question cards. Both hosts have independent `writerTimeoutMs` (300000) and `guestTimeoutMs` (180000) defaults. Only the latest draft can be approved.

Scientific templates cover rebuttal review, anomaly triage and target diligence. Omit `seats` to distribute a source excerpt to the full panel. Otherwise specify a nonempty list of valid seat IDs. This controls raw prompt distribution only. Moderator context, local history and subsequent debate may contain related conclusions. Public worksheets hide local source paths. Mark pivotal evidence with `decisionCritical` and document missing evidence as unverified.

## What Makes This Different

Typical "multi-agent roundtable" prompts run one model under a few generic titles, let personas invent background claims, agree politely in parallel monologues, and dump long summaries into chat. This plugin works differently across three stages:

### 1. Choosing the right panelists: web-search casting & multi-model seats
- **Choosing the panel**. Where permitted, search can guide panel selection. Scientific templates have four predefined review roles and can operate on the supplied material alone.
- **Assign different models to different seats**: Different seats can run on different models (such as DeepSeek, Claude, or GPT) configured in DSH, surfacing genuine reasoning differences instead of one model talking to itself.

### 2. Running deep discussions: direct clashes, user steering & live source checks
- **You steer the discussion at any point**: Confirm or swap panelists before Round 1; between rounds, lean toward a side, drop a counterexample, or redirect the next question from the sidebar. Even during multi-round auto-advance, any message you send in the chat window is passed verbatim to every panelist before the next round starts.
- **No empty politeness; track who shifted where**: Panelists must engage specific claims and name where mechanisms diverge. The sidebar Overview plots per-panelist stance shifts across rounds.
- **Evidence scope**. When permitted, the moderator checks pivotal claims. The report distinguishes supplied material, abstracts and public sources. Trial registration alone cannot establish outcomes.

### 3. Reading outcomes: a clean chat window & a DeepResearch report
- **Chat window for steering, sidebar for full depth**: The chat window stays uncluttered with compact progress and summary cards, while full speeches, relationship graphs, source checks, and closing reports live in the sidebar.
- **DeepResearch reports crediting every participant**: Instead of a brief chat recap, wrap-up compiles a multi-section DeepResearch report with executive synthesis, theme-by-theme analysis, comparative evidence tables, numbered verified bibliography, and an explicit contributor list naming every participating panelist (plus your steering role). Every key takeaway links back to exact speeches and sources, and exports cleanly to standalone HTML or Markdown.

## Exploratory vs. Execution Discussions

The moderator selects the workflow that best fits your question, and you can switch it in the opening confirmation card:

- **Exploratory discussions**: Built for scientific mechanisms, conceptual debates, or competing approaches. Pauses after every round so you can pick the next focus, supply a counterexample, or wrap up into an **Insight report** covering shared agreements, underlying reasons and assumptions, deciding tests, and unexplored questions.
- **Execution discussions**: Built for experimental plans, engineering designs, release criteria, and concrete decisions. After Round 1, you can approve multi-round auto-advance in the confirmation card so the remaining planned rounds run automatically and produce a draft **Action report** (recommendation, action steps, potential risks and limitations, prerequisites and stop conditions, shared agreements, open disagreements, and next validation steps). Any note you send mid-run is delivered verbatim to the panelists before the next round starts.

## Sidebar & Exports

Switch across three views at the top of the sidebar:

- **Overview**: Summarizes active focuses, per-panelist position shifts across rounds, agreed points, unexplored questions, verified sources, and a shortcut button to open the **Relationship graph**.
- **Transcript**: Displays each round's prompt, your interjections, panelist backgrounds, and full speeches, with filters by round, speaker, or key points only.
- **Report**: Defaults to the **Full research** reader (with panelist attribution, multi-section synthesis, comparison tables, and verified bibliography) alongside a **Key takeaways** toggle for item-by-item provenance and inline revision prompts.

From the top-right menu in the sidebar, export five standalone files: **Complete archive (HTML)**, **Insight / Action report (HTML)**, **Research report (Markdown)**, white-background **Relationship graph (SVG)**, and **Graph data (JSON)**. Keep both HTML files in the same folder so citations in the report jump directly to the matching entry in the complete archive.

## Assigning Different Models to Panelists

By default, panelists inherit the active session model. To let contrasting model families debate directly:

1. In DSH, open **Plugins → Subagent → Model Selection**.
2. Enable **Allow agents to choose models for Subagents**, select the models to allow, and click **Save**.
3. Start a new roundtable session. The opening card shows each seat's planned model, and you can reassign individual seats before Round 1 begins.

Each guest turn has a 180-second timeout by default; if an assigned model times out or is unavailable, that turn retries once on the session model so the round completes cleanly.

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
