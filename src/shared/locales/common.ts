import type { Dictionary } from '../i18n'

// Texts used in more than one place.

export const en: Dictionary = {
  取消: 'Cancel',
  保存: 'Save',
  设置: 'Settings',
  复制: 'Copy',
  已复制: 'Copied',
  重试: 'Retry',
  界面语言: 'Interface language',
  跟随系统: 'Same as the system',
  '保存后生效。讲解用哪种语言在下面单独选择。': 'Takes effect when saved. The language of the explanations is chosen below.',
  讲解语言: 'Explanation language',
  跟随界面语言: 'Same as the interface',
  '其他…': 'Other…',
  '语言的名字，例如 日本語': 'Name of the language, e.g. 日本語',
  '保存后对之后的请求生效，已经生成的讲解不会改变。提示词里的 {language} 会换成这种语言的名字；课件也翻译成这种语言。':
    'Takes effect for the requests after saving; explanations already written stay as they are. {language} in the prompts becomes the name of this language. Pages are translated into it too.',
}

export const de: Dictionary = {
  取消: 'Abbrechen',
  保存: 'Speichern',
  设置: 'Einstellungen',
  复制: 'Kopieren',
  已复制: 'Kopiert',
  重试: 'Erneut versuchen',
  界面语言: 'Sprache der Oberfläche',
  跟随系统: 'Wie das System',
  '保存后生效。讲解用哪种语言在下面单独选择。': 'Wird beim Speichern wirksam. Die Sprache der Erklärungen wird darunter gewählt.',
  讲解语言: 'Sprache der Erklärungen',
  跟随界面语言: 'Wie die Oberfläche',
  '其他…': 'Andere…',
  '语言的名字，例如 日本語': 'Name der Sprache, z. B. 日本語',
  '保存后对之后的请求生效，已经生成的讲解不会改变。提示词里的 {language} 会换成这种语言的名字；课件也翻译成这种语言。':
    'Gilt ab dem Speichern für die folgenden Anfragen; bereits geschriebene Erklärungen bleiben, wie sie sind. {language} in den Prompts wird durch den Namen dieser Sprache ersetzt. Auch Seiten werden in sie übersetzt.',
}
