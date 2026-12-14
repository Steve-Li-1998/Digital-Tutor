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
  '保存后生效。提示词里的 {language} 会换成这种语言的名字，所以默认情况下模型也用它来讲解；想让讲解固定用另一种语言，把提示词里的 {language} 直接改成那种语言。':
    'Takes effect when saved. {language} in the prompts becomes the name of this language, so by default the model explains in it too. To have explanations in another language whatever the interface is in, write that language into the prompts in place of {language}.',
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
  '保存后生效。提示词里的 {language} 会换成这种语言的名字，所以默认情况下模型也用它来讲解；想让讲解固定用另一种语言，把提示词里的 {language} 直接改成那种语言。':
    'Wird beim Speichern wirksam. {language} in den Prompts wird durch den Namen dieser Sprache ersetzt, das Modell erklärt also standardmäßig ebenfalls in ihr. Sollen die Erklärungen unabhängig von der Oberfläche in einer anderen Sprache erscheinen, schreiben Sie diese Sprache anstelle von {language} direkt in die Prompts.',
}
