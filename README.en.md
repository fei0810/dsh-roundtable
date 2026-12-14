# Roundtable @熊言熊语

[简体中文](README.md) · **English** · [Official website](https://kaopubear.top/dsh-roundtable/)

Search the web first to recruit the right panelists for your question, then run a moderated multi-round discussion in DeepSeek Harness (DSH). Keep the chat window concise for steering and counterexamples while the sidebar organizes active focuses, full transcripts, verified sources, and a publication-grade DeepResearch report crediting all contributors.

## What Makes This Different

Typical "multi-agent roundtable" prompts run one model under a few generic titles, let personas invent background claims, agree politely in parallel monologues, and dump long summaries into chat. This plugin works differently across three stages:

### 1. Choosing the right panelists: web-search casting & multi-model seats
- **Search first before casting**: Before proposing the opening panel, the moderator runs a live web search on your topic to find representative researchers, schools of thought, or practitioners and compiles their actual works and criteria into verifiable panelist dossiers.
- **Assign different models to different seats**: Different seats can run on different models (such as DeepSeek, Claude, or GPT) configured in DSH, surfacing genuine reasoning differences instead of one model talking to itself.

### 2. Running deep discussions: direct clashes, user steering & live source checks
- **You steer the discussion at any point**: Confirm or swap panelists before Round 1; between rounds, lean toward a side, drop a counterexample, or redirect the next question from the sidebar. Even during multi-round auto-advance, any message you send in the chat window is passed verbatim to every panelist before the next round starts.
- **No empty politeness; track who shifted where**: Panelists must engage specific claims and name where mechanisms diverge. The sidebar Overview plots per-panelist stance shifts across rounds.
- **Live web verification every round**: Key empirical claims are searched each round before archiving. Only claims backed by retrieved URLs, DOIs, PMIDs, or arXiv IDs are marked Verified; unverified points stay explicitly labeled instead of leaning on model memory.

### 3. Reading outcomes: a clean chat window & a DeepResearch report
- **Chat window for steering, sidebar for full depth**: The chat window stays uncluttered with compact progress and summary cards, while full speeches, relationship graphs, source checks, and closing reports live in the sidebar.
- **DeepResearch reports crediting every participant**: Instead of a brief chat recap, wrap-up compiles a multi-section DeepResearch report with executive synthesis, theme-by-theme analysis, comparative evidence tables, numbered verified bibliography, and an explicit contributor list naming every participating panelist (plus your steering role). Every key takeaway links back to exact speeches and sources, and exports cleanly to standalone HTML or Markdown.

## Installation & Quick Start (For Users)

> Published on the public npm registry (`@insightpaper/dsh-roundtable-sidebar`). **You do not need to clone this repository or set up a local development environment just to use the plugin.** Compatible with DSH `0.2.3-alpha.2`, `0.3.0-rc.1`, and later.

### Option A: Install from npm in one command (Recommended)

For **DSH Desktop**:

```sh
dsh plugin --profile desktop add @insightpaper/dsh-roundtable-sidebar
```

For **DSH Web**:

```sh
dsh plugin --profile web add @insightpaper/dsh-roundtable-sidebar
```

### Option B: Install inside DSH Desktop UI

1. Open DeepSeek Harness Desktop and go to **Plugins**.
2. Enter the npm package name `@insightpaper/dsh-roundtable-sidebar` in the install/add plugin field and confirm.

### Enable & Start a Discussion

1. Make sure **圆桌讨论 @熊言熊语** is enabled in Plugins, then **restart DSH Desktop**.
2. Start a new session and choose **圆桌讨论 @熊言熊语** from the mode selector above the input box.
3. Enter your question in the chat window to begin. To upgrade later, run `dsh plugin --profile desktop add @insightpaper/dsh-roundtable-sidebar@latest` and restart.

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

Regular users can install directly from npm as shown above. If you are modifying the plugin itself, clone this repository and run build/tests from the repository root (`locale/` holds localized UI copy, and `src/client/` holds browser components):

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

## Author & Copyright

- Developer: **@熊言熊语**
- WeChat: `kaopu_bear` (feel free to reach out for feedback, suggestions, or collaboration)
- Copyright & License: © 2026 熊言熊语. Released under the [MIT License](LICENSE).
