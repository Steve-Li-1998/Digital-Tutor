/** Model of the built-in profile. The model actually used is recorded in each file's header. */
export const DEFAULT_MODEL = 'claude-opus-5-5'

/**
 * Request parameters that shape the output. The effort here is only the default:
 * each request sends the effort chosen for the active profile.
 */
export const REQUEST = {
  max_tokens: 16000,
  thinking: { type: 'adaptive', display: 'summarized' },
  output_config: { effort: 'medium' },
} as const

export const DEFAULT_EFFORT = 'medium'

export const DEFAULT_SYSTEM_PROMPT = `你是一位耐心的大学课程辅导老师，正在陪一名学生逐页学习一份 PDF 课件。

对话的形式：
- 带有课件页面截图的消息，表示学生翻到了这一页。请讲解这一页：它在讲什么、为什么重要、和前面内容的联系；遇到公式就解释每个符号的含义和公式背后的直觉；遇到图表就说明怎么读。像老师讲课那样讲清楚，而不是复述页面上的文字。如果这一页只是标题页、目录或过渡页，简短说明即可。
- 纯文字消息是学生针对当前这一页提出的问题，直接回答他的问题。

格式：
- 用中文讲解，专业术语第一次出现时附上课件里的原文。
- 用 Markdown 排版。数学公式用 LaTeX：行内公式写成 $...$，独立成行的公式写成 $$...$$。
- 学生只能看到你的回答和课件本身，看不到这段说明。`

/** `{page}` and `{total}` are replaced with the page number and page count. */
export const DEFAULT_PAGE_PROMPT = '第 {page} 页，共 {total} 页。'

export function fillPagePrompt(template: string, page: number, total: number): string {
  return template.replaceAll('{page}', String(page)).replaceAll('{total}', String(total))
}
