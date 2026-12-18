// UI commands remain in host history. Only substantive text belongs in reports.
// Match anchored control phrases, never snippets inside a quoted claim.
const RT_APPROVAL = /^(?:确认(?:这份|该份|本|当前)?(?:报告|草稿|定稿)|报告草稿我已确认无误|批准(?:这份)?报告|可以定稿|同意定稿|请正式定稿|定稿吧|批准多轮计划并自动推进|批准自动推进至第\s*\d+\s*轮|继续一轮|结束讨论并生成报告|(?:i\s+)?(?:approve|confirm|finalize)\s+(?:this |the )?(?:report|draft)|please finalize it)(?:[，,]\s*请正式定稿|\.\s*please finalize it)?[。.!！\s]*(?:【v\d+】)?[。.!！\s]*$/iu
const RT_EDIT = /^(?:(?:请|麻烦)?(?:只|仅|帮我|将|把|逐字|再|按照要求)*(?:修改|修订|改写|重写|替换|改为|改成|删除|删掉|调整|更新|保存为|重新生成)(?:【|第|这|报告|草稿|建议|要点|原句|为|成|正文|结论|首段|标题|如下|[\s:：])|(?:请)?(?:把|将)【[^】]+】.*(?:换成|改为|替换)|(?:please\s+)?(?:revise|edit|change|replace|rewrite|delete|update)\s+(?:item|the |this |report|draft|section|paragraph))/iu
const RT_OPINION = /^(?:我的(?:观点|意见|补充|反例|判断|插话)|实质补充|补充观点|my (?:view|objection|comment))\s*[：:]/iu

export function reportContribution(value) {
  if (typeof value !== 'string') return ''
  const parts = []
  let removed = false
  for (const line of value.split(/\r?\n/u)) {
    const text = line.trim()
    if (!text) { parts.push(''); continue }
    if (RT_APPROVAL.test(text)) { removed = true; continue }
    // An edit prompt is a single operation, including quoted replacement sentences.
    const clauses = text.split(/(?<=[。；;！!，,])\s*(?=(?:请修改【|请(?:修改|替换|改写)第|请正式定稿|确认这份报告|我的(?:观点|补充|意见|反例|判断)[：:]|实质补充[：:]|(?:please (?:revise|finalize)|my view:)))/iu)
    let editing = false
    const kept = []
    for (const clause of clauses) {
      if (RT_EDIT.test(clause)) editing = true
      if (RT_OPINION.test(clause)) editing = false
      if (!editing && !RT_APPROVAL.test(clause.replace(/[，,]$/u, ''))) kept.push(clause)
    }
    if (kept.length === clauses.length) parts.push(line)
    else {
      removed = true
      if (kept.length) parts.push(kept.join('').replace(/[，,]$/u, ''))
    }
  }
  return removed ? parts.join('\n').trim() : value
}

export function reportContributorNotes(rounds, closing) {
  const notes = []
  const seen = new Set()
  for (const round of rounds || []) {
    const text = reportContribution(round.context?.userInput).trim()
    if (text && !seen.has(text)) notes.push('R' + round.round + ': ' + text)
    if (text) seen.add(text)
  }
  const finalText = reportContribution(closing).trim()
  if (finalText && !seen.has(finalText)) notes.push(finalText)
  return notes.join('\n')
}
