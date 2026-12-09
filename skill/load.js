/** Read the bundled skill file: single-line `name`/`description` frontmatter plus the body. */
import { readFileSync } from 'node:fs'

export function loadSkill() {
  const raw = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match === null) throw new Error('roundtable: skill/SKILL.md has no frontmatter')
  const field = (key) => {
    const line = new RegExp(`^${key}:[ \\t]*(.+)$`, 'mu').exec(match[1])
    if (line === null) throw new Error(`roundtable: skill/SKILL.md frontmatter has no ${key}`)
    return line[1].trim()
  }
  return { name: field('name'), description: field('description'), content: raw.slice(match[0].length).trim() }
}
