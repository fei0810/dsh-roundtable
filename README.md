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

## 给嘉宾分配不同模型

**设置路径：DSH → 插件 → 子智能体 → 模型选择。** 打开「允许 Agent 为子智能体选择模型」（英文界面为 **Allow agents to choose models for Subagents**），勾选允许使用的模型，再点「保存」。这个模型池是 DSH 的全局子智能体设置，圆桌在每轮开始时读取。请先在 DSH 配好相应模型提供商；选项里的完整路由一般显示为 `provider/model`。

**自动分配。** 允许列表里勾选两个或更多模型，再开圆桌。主持人没有指定路由时，插件按嘉宾席位顺序轮流分配；同一嘉宾后续轮次优先沿用上次的模型，只要该模型仍在允许列表中。席位比模型多时，后面的嘉宾会复用模型。只勾选一个模型时，所有未指定席位都分配给它。会话输入框旁的模型下拉框控制主持人。

**指定到嘉宾。** 在确认阵容前，直接把「角色 → 完整模型路由」写给主持人。例如：

> 统计方法专家用〔模型 A 的完整路由〕，工程红队专家用〔模型 B 的完整路由〕。请先列出每位嘉宾的模型，等我确认后再开始。后续轮次继续按这个分配。

主持人在每轮调用中为对应嘉宾填写一对 `provider`、`model`。两者必须对应允许列表里的同一条路由；模型 ID 自身可以包含斜杠。圆桌插件没有单独的席位模型下拉框。讨论开始后，在右侧「交锋实录」或「核查与阵容」可以核对模型标牌。如果指定路由调用失败，工具会尝试让 DSH 使用默认或继承的模型，侧栏会显示回退。明确要求固定模型时，若看到回退，应以实际标牌为准。

### 为什么圆桌插件详情里没有参数表单

圆桌插件详情页显示安装信息、组件和开关。模型池由 DSH 自带的「子智能体」页面管理。同一页面还设置子智能体递归深度和并行上限；圆桌每轮仍按发言顺序逐席调用。议题、嘉宾和视角、每轮方向、预期轮数以及每席模型安排，均在圆桌对话中指定；主持人仍会在开场和每轮结束时向你确认。

通过自定义 DSH profile 管理预设的开发者，可以在主持人预设的 `roundtable-sidebar-tools` 配置里设置 `guestModels`、`provider` 和 `guestPreset`。空的 `guestModels` 沿用 DSH 模型池，非空列表优先于 DSH 模型池，每项都需要模型提供商 ID 与模型 ID。预设中值为 `spawn` 的 `provider` 指子智能体执行后端，与每席的模型提供商不同；`guestPreset` 是给子智能体加载的内部嘉宾预设。这些预设字段没有在圆桌详情页提供编辑表单。

## Export a discussion

Open **Export** in the sidebar after a round is saved. **Complete archive (HTML)** includes the saved introductions, user contributions, stance changes, full original speeches, graph snapshots, and check revisions. Earlier sessions include the records that were saved at the time.

When you choose to conclude, the moderator saves an **Action report (HTML)** draft for your review. You can request revisions or confirm it in chat. The action report includes brief evidence entries. Keep both downloaded HTML files together under their original names to follow those entries to the full speech or check in the archive.

The latest graph downloads as a white-background **SVG** for slides. **Graph history (JSON)** contains all saved graph snapshots and archive references to related guest speeches.

## Development

Run `npm test` from the source checkout with Node.js 22 or later. The plugin has no standalone UI server. To test it in DSH, run `npm pack` and install the resulting archive into a test profile using `dsh plugin --profile <profile> add <archive>`.

## License

[MIT](LICENSE), including the bundled moderator Skill.
