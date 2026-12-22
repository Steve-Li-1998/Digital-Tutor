import { describe, expect, it } from 'vitest'
import { appendTo, applyPatch } from './notesPatch'

const NOTES = `# 雅可比

## 几何雅可比
按关节轴一列一列拼出来。
- 待补充

## 解析雅可比
对 q 求导。
- 待补充
`
const apply = (notes: string, ...lines: string[]): string => applyPatch(notes, lines.join('\n')).text

describe('applyPatch', () => {
  it('changes, deletes and inserts in several places at once', () => {
    expect(apply(NOTES, '@@', ' ## 几何雅可比', '-按关节轴一列一列拼出来。', '+按关节轴的位置拼出来。', '@@', ' 对 q 求导。', '-- 待补充', '+- 两种结果相同', '+- 列数等于关节数')).toBe(
      NOTES.replace('一列一列', '的位置').replace('对 q 求导。\n- 待补充', '对 q 求导。\n- 两种结果相同\n- 列数等于关节数'),
    )
  })
  it('refuses a place that is not there, or there more than once, and says which change it is', () => {
    expect(() => apply(NOTES, '@@', '-对 q 求导。', '+x', '@@', '-没有这行', '+x')).toThrow('Change 2: these lines are not in the notes')
    expect(() => apply(NOTES, '@@', '-- 待补充', '+x')).toThrow('occur 2 times')
  })
  it('looks only in the section that is named', () => {
    const changed = NOTES.replace('对 q 求导。\n- 待补充', '对 q 求导。\n- 完成')
    for (const heading of ['## 解析雅可比', '解析雅可比', '## 解析雅可比 @@']) expect(apply(NOTES, `@@ ${heading}`, '-- 待补充', '+- 完成')).toBe(changed)
    // The section of a heading holds the ones below it.
    expect(() => apply(NOTES, '@@ # 雅可比', '-- 待补充', '+x')).toThrow('occur 2 times')
    expect(() => apply(NOTES, '@@ 没有', '-- 待补充', '+x')).toThrow('have no heading')
    expect(() => apply('# 甲\na\n# 甲\nb\n', '@@ 甲', '-a', '+x')).toThrow('the heading “甲” occurs 2 times')
  })
  it('does not take a comment in a code block for a heading', () => {
    expect(apply('# 甲\n```\n# 注释\n```\na\n', '@@ 甲', '-a', '+b')).toBe('# 甲\n```\n# 注释\n```\nb\n')
    expect(() => apply('# 甲\n```\n# 注释\n```\na\n', '@@ 注释', '-a', '+b')).toThrow('have no heading')
  })
  it('finds every place in the notes as they are, whatever the order of the changes', () => {
    expect(apply('甲\n乙\n丙\n', '@@', '-丙', '+乙', '@@', '-甲', '+丙')).toBe('丙\n乙\n乙\n')
  })
  it('refuses changes that overlap, but lets them share lines that stay', () => {
    expect(() => apply('甲\n乙\n丙\n', '@@', ' 甲', '-乙', '@@', ' 乙', '+x')).toThrow('overlap')
    expect(() => apply('甲\n乙\n丙\n', '@@', ' 甲', '+x', '@@', ' 甲', '+y')).toThrow('overlap')
    expect(apply('甲\n乙\n丙\n', '@@', '-甲', '+x', ' 乙', '@@', ' 乙', '-丙', '+y')).toBe('x\n乙\ny\n')
  })
  it('does not mind spaces at the end of a line or the kind of line break, and keeps the ones there are', () => {
    expect(apply('甲  \r\n乙\r\n', '@@', ' 甲', '-乙', '+丙')).toBe('甲  \r\n丙\r\n')
    expect(apply('甲\n乙', '@@', ' 乙', '+丙')).toBe('甲\n乙\n丙\n')
    expect(apply('甲\n\n乙\n', '@@', ' 甲', '', '-乙', '+丙', '')).toBe('甲\n\n丙\n')
  })
  it('takes the frames models know from other tools', () => {
    expect(apply('甲\n', '*** Begin Patch', '*** Update File: a.notes.md', '@@', '-甲', '+乙', '*** End Patch')).toBe('乙\n')
    expect(apply('甲\n', '--- a.md', '+++ b.md', '@@ -1,1 +1,1 @@', '-甲', '+乙')).toBe('乙\n')
  })
  it('explains what is wrong with a patch', () => {
    expect(() => apply('甲\n', '')).toThrow('No patch was given')
    expect(() => apply('甲\n', '@@', '甲', '+乙')).toThrow('Line 2')
    expect(() => apply('甲\n', '@@', ' 甲')).toThrow('has no - or + line')
    expect(() => apply('甲\n', '@@', '+乙')).toThrow('has none of the lines')
    expect(() => apply('甲\n', '@@', '-甲', '+甲')).toThrow('changes nothing')
    expect(() => apply('', '@@', '-甲', '+乙')).toThrow('append')
  })
  it('gives the changed places back as they read now', () => {
    const notes = Array.from({ length: 12 }, (_, i) => `${i}\n`).join('')
    expect(applyPatch(notes, '@@\n-2\n+二\n+貳\n@@\n-10\n').places).toBe('0\n1\n二\n貳\n3\n4\n……\n8\n9\n11')
    expect(applyPatch(notes, '@@\n-2\n+二\n@@\n-5\n+五').places).toBe('0\n1\n二\n3\n4\n五\n6\n7')
  })
  it('shows each change with the lines around it and the heading above', () => {
    expect(applyPatch('# 一\na\nb\nc\nd\ne\nf\n', '@@\n-d\n+D').change).toEqual({
      action: 'edit',
      hunks: [{ heading: '一', lines: [[' ', 'b'], [' ', 'c'], ['-', 'd'], ['+', 'D'], [' ', 'e'], [' ', 'f']].map(([op, text]) => ({ op, text })) }],
    })
  })
})

describe('appendTo', () => {
  it('adds a block of its own at the end', () => {
    expect(appendTo('', ' 第一条 ').text).toBe('第一条\n')
    expect(appendTo('# 标题\n\n旧内容\n\n\n', '新内容').text).toBe('# 标题\n\n旧内容\n\n新内容\n')
    expect(() => appendTo('x', '  ')).toThrow('empty')
  })
})
