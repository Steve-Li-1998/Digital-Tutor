import type { Dictionary } from '../i18n'

// Texts of the column beside the PDF: explanations, questions and answers, notes, the model switch.

export const en: Dictionary = {
  // The header: tabs and how far generation got.
  右侧显示的内容: 'Content of the side panel',
  '第 {page} 页': 'Page {page}',
  放回输入框修改: 'Put back in the box to edit',
  取消这个问题: 'Cancel this question',
  '排队，轮到时自动发送': 'Queue: sent once the answer is done',
  笔记: 'Notes',
  '正在讲第 {page} 页': 'Explaining page {page}',
  '生成概述中 · ': 'Summarising · ',
  '本页后暂停 · ': 'Pausing after page · ',
  '本段后暂停 · ': 'Pausing after segment · ',
  '未开始 · ': 'Not started · ',
  '已暂停 · ': 'Paused · ',
  '已中断 · ': 'Interrupted · ',
  '讲解生成中 · ': 'Generating · ',
  '已完成 {n} / {total}': '{n} / {total} done',
  开始生成讲解: 'Start generating explanations',
  继续生成讲解: 'Resume generating explanations',
  '不在本段结束时暂停，继续生成': 'Keep generating instead of pausing at the end of this segment',
  开始: 'Start',
  继续: 'Resume',
  暂停生成讲解: 'Pause generating explanations',
  讲完当前这一页后暂停: 'Pause once the current page is finished',
  暂停: 'Pause',
  更多暂停方式: 'More ways to pause',
  '剩下的页不满一段，讲完就结束，不需要概述。':
    'The remaining pages do not fill a segment: generation ends with them, and no summary is needed.',
  '讲到第 {page} 页并生成概述后暂停': 'Pause after page {page} and the summary',
  生成本段概述后暂停: 'Pause after the summary of this segment',
  '本段结束时暂停。之后再继续不需要重新发送这一段，隔多久都不多花钱。':
    'Pauses at the end of this segment. Resuming later does not send the segment again, so it costs nothing extra however long you wait.',

  // The explanation of a page, or what stands in its place.
  '正在为{pages}生成概述，这一页的讲解排在它之后…':
    'Writing the summary of {pages}; the explanation of this page comes after it…',
  '正在讲完当前那一页，之后暂停。这一页还没有讲解。':
    'Finishing the page being written, then pausing. This page has no explanation yet.',
  '讲解还没有开始生成。': 'Generation of the explanations has not started yet.',
  '讲解生成已暂停，这一页还没有讲解。': 'Generation is paused; this page has no explanation yet.',
  '讲解生成已中断，这一页还没有讲解。': 'Generation was interrupted; this page has no explanation yet.',
  开始生成: 'Start generating',
  继续生成: 'Resume generating',
  '这一页的讲解已移除。': 'The explanation of this page was removed.',
  重新讲解这一页: 'Explain this page again',
  '这一页已跳过，没有讲解。': 'This page was skipped and has no explanation.',
  讲解这一页: 'Explain this page',
  '生成讲解时会跳过这一页。': 'Generation will skip this page.',
  取消跳过: 'Do not skip',
  跳过这一页: 'Skip this page',
  移除讲解: 'Remove explanation',
  移除这一页: 'Remove this page',
  '连同这一页的问答。之后可以在这一页重新讲解。': 'With the questions asked on it. The page can be explained again later.',
  移除这一页及之后的所有页: 'Remove this page and all after it',
  '连同这些页的问答。继续生成时从这一页开始。': 'With the questions asked on them. Generating resumes from this page.',
  '这一页的讲解还没有生成。': 'The explanation of this page has not been generated yet.',
  '前面还有 {n} 页在排队，会按顺序自动生成。':
    '{n} pages before it are still queued; they are generated automatically, in order.',
  '前面还有 1 页在排队，会按顺序自动生成。':
    '1 page before it is still queued; pages are generated automatically, in order.',
  '马上开始。': 'Starting in a moment.',

  // Questions and answers.
  这一页的问答: 'Questions and answers on this page',
  重新生成这个回答: 'Regenerate this answer',
  修改问题: 'Edit question',
  取消: 'Cancel',
  重新提问: 'Ask again',
  删除这个问题: 'Delete this question',
  删除这个版本的回答: 'Delete this version of the answer',
  '“{text}”': '“{text}”',
  移除这段引用: 'Remove this quote',
  上一个版本: 'Previous version',
  下一个版本: 'Next version',
  '第 {index} 个版本，共 {count} 个': 'Version {index} of {count}',
  复制: 'Copy',
  已复制: 'Copied',

  // What a reply used and cost.
  这条回复的用量: 'Usage of this reply',
  输入: 'Input',
  其中缓存读取: 'of which read from cache',
  其中缓存写入: 'of which written to cache',
  输出: 'Output',
  请求次数: 'Requests',
  '费用（估算）': 'Cost (estimated)',
  费用: 'Cost',
  未知: 'Unknown',
  '接口返回的实际费用，单位以接口为准（OpenRouter 用的是它的 credits）。':
    'The actual cost as reported by the endpoint, in the endpoint’s own unit (OpenRouter counts in its credits).',
  '不认识这个模型的价格，无法估算。': 'The price of this model is not known, so the cost cannot be estimated.',
  '接口没有返回费用，这是按 Anthropic 官方标价估算的，单位为 token 和美元；中转接口的实际扣费可能不同。':
    'The endpoint did not report a cost. This is an estimate from Anthropic’s list prices, in tokens and US dollars; what a relay endpoint actually charges may differ.',

  // What the model did with its tools.
  '查看了第 {page} 页': 'Looked at page {page}',
  '查看了第 {pages} 页': 'Looked at pages {pages}',
  '、': ', ',
  查询了当前时间: 'Checked the current time',
  读取了笔记: 'Read the notes',
  修改了笔记: 'Changed the notes',
  笔记没有修改: 'The notes were not changed',
  批准笔记的修改: 'Approve a change to the notes',
  'AI 想在笔记末尾添加内容': 'The AI wants to add to the end of the notes',
  'AI 想修改笔记': 'The AI wants to change the notes',
  '第 {page} 页的回答': 'Answer on page {page}',
  '想说明怎么改，先在下面发送，再点拒绝。': 'To say what you want instead, send it below first, then decline.',
  拒绝: 'Decline',
  批准: 'Approve',
  '搜索了“{query}”': 'Searched for “{query}”',
  '读取了 {host}': 'Read {host}',
  '正在思考…': 'Thinking…',
  思考过程: 'Thinking',
  '由 {model} 生成': 'Generated by {model}',

  // The question box.
  '就第 {page} 页提问，可以粘贴图片…': 'Ask about page {page}; images can be pasted…',
  展开: 'Show',
  收起: 'Hide',
  提问: 'Ask',
  停止回答: 'Stop answering',
  '停止回答（已输出的内容会保留）': 'Stop answering (what has been written so far is kept)',
  回答已中断: 'Answer stopped',
  '已达到长度上限，内容不完整': 'Reached the length limit; the text is incomplete',
  '回答已中断：{message}': 'Answer broken off: {message}',
  发送: 'Send',

  // The configuration and model switch.
  选择配置和模型: 'Choose profile and model',
  配置: 'Profile',
  模型: 'Model',
  '可以直接输入模型名，按回车使用': 'You can type a model name and press Enter to use it',
  从列表选择模型: 'Choose a model from the list',
  没有匹配的模型: 'No model matches',
  没能获取模型列表: 'Could not fetch the model list',
  '正在获取模型列表…': 'Fetching the model list…',
  重新获取模型列表: 'Fetch the model list again',
  模型列表: 'Model list',
  思考强度: 'Reasoning effort',
  指定思考强度: 'Set a reasoning effort',
  '关闭后不指定思考强度，由模型使用自己的默认值':
    'When off, no reasoning effort is set and the model uses its own default',
  默认: 'Default',
  '按回车使用“{model}”。': 'Press Enter to use “{model}”.',
  '没能获取模型列表：{message} 可以手动填写模型名。':
    'Could not fetch the model list: {message} You can type the model name by hand.',
  '换模型后，已有的讲解和问答保持不变，之后生成的内容由新模型接着写。':
    'After a change of model, the explanations and answers already there stay as they are; what is generated from then on is written by the new model.',
  未选模型: 'No model selected',

  // The bar over selected text.
  对选中的文字提问: 'Ask about the selected text',
  '针对这段说点什么（可留空）': 'Say something about this passage (optional)',
  对这段文字的备注: 'Remark on this passage',
  加入消息: 'Add to message',
  '加入消息（Enter）：可以再选别的段落，一起提问':
    'Add to message (Enter): you can select further passages and ask about them together',
  直接发送: 'Send now',
  '直接发送（Ctrl+Enter）': 'Send now (Ctrl+Enter)',
  对选中的文字: 'For the selected text',

  // Notes.
  撤销: 'Undo',
  重做: 'Redo',
  笔记的显示方式: 'How the notes are shown',
  预览: 'Preview',
  编辑: 'Edit',
  插入一个跳到当前页的链接: 'Insert a link that jumps to the current page',
  '链接到第 {page} 页': 'Link to page {page}',
  '插入一个网页链接；选中文字后点击会把它变成链接':
    'Insert a web link; with text selected, clicking turns that text into the link',
  网页链接: 'Web link',
  链接文字: 'link text',
  '用 Markdown 写笔记，公式用 $...$ 和 $$...$$，[第 3 页](#page=3) 是跳到课件第 3 页的链接。也可以在提问框里让 AI 把内容记到笔记里。':
    'Write notes in Markdown, with formulas as $...$ and $$...$$; [Page 3](#page=3) is a link that jumps to page 3 of the document. You can also ask the AI in the question box to write things into the notes.',
  笔记内容: 'Text of the notes',
  '还没有笔记。': 'No notes yet.',
  '点“编辑”自己写，或者在下面的提问框里让 AI 帮你记，例如“把这一页的要点记到笔记里”。':
    'Click “Edit” to write them yourself, or ask the AI in the question box below to take notes for you, for example “Write the key points of this page into the notes”.',

  // The prompt-cache clock.
  '这里上次的请求从缓存读取 {read} tokens，写入 {write}，共 {total}。':
    'The last request from here read {read} tokens from the cache and wrote {write}, {total} in all.',
  '提示词缓存已开启，当前模型在这一页的位置还没有缓存。':
    'Prompt caching is on; the model in use has nothing cached at this page yet.',
  '缓存有效，约 {time}后过期。{tokens}': 'The cache is alive and expires in about {time}. {tokens}',
  '缓存已过期，下次请求会把前面的内容按原价重新计费一次。{tokens}':
    'The cache has expired: the next request is charged the full price once more for everything before it. {tokens}',
  '{minutes} 分 {seconds} 秒': '{minutes} min {seconds} s',
  '{days} 天 {hours} 小时': '{days}d {hours}h',
  '{hours} 小时 {minutes} 分': '{hours}h {minutes}m',
  '{minutes} 分': '{minutes}m',
  '提示词缓存可能已过期（已空闲 {time}）。': 'Prompt cache may have expired (idle {time}).',
  '提示词缓存可能已过期（已空闲 {time}），下次需要重新写入约 {tokens} tokens。':
    'Prompt cache may have expired (idle {time}); the next request has to write about {tokens} tokens again.',
  '{seconds} 秒': '{seconds} s',

  // Images, links, code and diagrams.
  '查看图片 {n}': 'View image {n}',
  '移除图片 {n}': 'Remove image {n}',
  移除图片: 'Remove image',
  图片: 'Image',
  '跳到第 {page} 页': 'Go to page {page}',
  复制代码: 'Copy code',
  图表: 'Diagram',
  '这段 Mermaid 图表的语法有误，无法绘制，以上是它的源码。':
    'This Mermaid diagram has a syntax error and cannot be drawn; above is its source.',
  '这段 SVG 有错误，无法显示，以上是它的源码。': 'This SVG has an error and cannot be shown; above is its source.',
  '交互演示': 'Interactive demo',
  '重新运行': 'Run again',
  '显示演示': 'Show demo',
  '查看源码': 'View source',
}

export const de: Dictionary = {
  // The header: tabs and how far generation got.
  右侧显示的内容: 'Inhalt der Seitenleiste',
  '第 {page} 页': 'Seite {page}',
  放回输入框修改: 'Zum Bearbeiten zurück ins Feld',
  取消这个问题: 'Diese Frage verwerfen',
  '排队，轮到时自动发送': 'Einreihen: wird nach der laufenden Antwort gesendet',
  笔记: 'Notizen',
  '正在讲第 {page} 页': 'Seite {page} wird erklärt',
  '生成概述中 · ': 'Zusammenfassung · ',
  '本页后暂停 · ': 'Pause nach Seite · ',
  '本段后暂停 · ': 'Pause nach Abschnitt · ',
  '未开始 · ': 'Nicht begonnen · ',
  '已暂停 · ': 'Pausiert · ',
  '已中断 · ': 'Unterbrochen · ',
  '讲解生成中 · ': 'Wird erstellt · ',
  '已完成 {n} / {total}': '{n} / {total} fertig',
  开始生成讲解: 'Erstellung der Erklärungen starten',
  继续生成讲解: 'Erstellung der Erklärungen fortsetzen',
  '不在本段结束时暂停，继续生成': 'Am Ende dieses Abschnitts nicht pausieren, sondern weiter erstellen',
  开始: 'Starten',
  继续: 'Fortsetzen',
  暂停生成讲解: 'Erstellung der Erklärungen pausieren',
  讲完当前这一页后暂停: 'Pausieren, sobald die aktuelle Seite fertig erklärt ist',
  暂停: 'Pause',
  更多暂停方式: 'Weitere Möglichkeiten zu pausieren',
  '剩下的页不满一段，讲完就结束，不需要概述。':
    'Die restlichen Seiten füllen keinen Abschnitt mehr: Mit ihnen endet die Erstellung, eine Zusammenfassung ist nicht nötig.',
  '讲到第 {page} 页并生成概述后暂停': 'Nach Seite {page} und der Zusammenfassung pausieren',
  生成本段概述后暂停: 'Nach der Zusammenfassung dieses Abschnitts pausieren',
  '本段结束时暂停。之后再继续不需要重新发送这一段，隔多久都不多花钱。':
    'Pausiert am Ende dieses Abschnitts. Beim späteren Fortsetzen muss der Abschnitt nicht erneut gesendet werden; es entstehen keine Mehrkosten, egal wie lange Sie warten.',

  // The explanation of a page, or what stands in its place.
  '正在为{pages}生成概述，这一页的讲解排在它之后…':
    'Zusammenfassung für {pages} wird erstellt; die Erklärung dieser Seite folgt danach …',
  '正在讲完当前那一页，之后暂停。这一页还没有讲解。':
    'Die laufende Seite wird noch fertig erklärt, danach wird pausiert. Für diese Seite gibt es noch keine Erklärung.',
  '讲解还没有开始生成。': 'Die Erstellung der Erklärungen hat noch nicht begonnen.',
  '讲解生成已暂停，这一页还没有讲解。':
    'Die Erstellung ist pausiert; für diese Seite gibt es noch keine Erklärung.',
  '讲解生成已中断，这一页还没有讲解。':
    'Die Erstellung wurde unterbrochen; für diese Seite gibt es noch keine Erklärung.',
  开始生成: 'Erstellung starten',
  继续生成: 'Erstellung fortsetzen',
  '这一页的讲解已移除。': 'Die Erklärung dieser Seite wurde entfernt.',
  重新讲解这一页: 'Diese Seite erneut erklären',
  '这一页已跳过，没有讲解。': 'Diese Seite wurde übersprungen und hat keine Erklärung.',
  讲解这一页: 'Diese Seite erklären',
  '生成讲解时会跳过这一页。': 'Diese Seite wird bei der Erstellung übersprungen.',
  取消跳过: 'Nicht überspringen',
  跳过这一页: 'Diese Seite überspringen',
  移除讲解: 'Erklärung entfernen',
  移除这一页: 'Diese Seite entfernen',
  '连同这一页的问答。之后可以在这一页重新讲解。': 'Mitsamt den Fragen dazu. Die Seite kann später erneut erklärt werden.',
  移除这一页及之后的所有页: 'Diese und alle folgenden Seiten entfernen',
  '连同这些页的问答。继续生成时从这一页开始。': 'Mitsamt den Fragen dazu. Die Erstellung geht ab dieser Seite weiter.',
  '这一页的讲解还没有生成。': 'Die Erklärung dieser Seite wurde noch nicht erstellt.',
  '前面还有 {n} 页在排队，会按顺序自动生成。':
    '{n} Seiten davor stehen noch in der Warteschlange; sie werden automatisch der Reihe nach erstellt.',
  '前面还有 1 页在排队，会按顺序自动生成。':
    '1 Seite davor steht noch in der Warteschlange; die Seiten werden automatisch der Reihe nach erstellt.',
  '马上开始。': 'Es geht gleich los.',

  // Questions and answers.
  这一页的问答: 'Fragen und Antworten zu dieser Seite',
  重新生成这个回答: 'Diese Antwort neu erstellen',
  修改问题: 'Frage bearbeiten',
  取消: 'Abbrechen',
  重新提问: 'Erneut fragen',
  删除这个问题: 'Diese Frage löschen',
  删除这个版本的回答: 'Diese Version der Antwort löschen',
  '“{text}”': '„{text}“',
  移除这段引用: 'Dieses Zitat entfernen',
  上一个版本: 'Vorherige Version',
  下一个版本: 'Nächste Version',
  '第 {index} 个版本，共 {count} 个': 'Version {index} von {count}',
  复制: 'Kopieren',
  已复制: 'Kopiert',

  // What a reply used and cost.
  这条回复的用量: 'Verbrauch dieser Antwort',
  输入: 'Eingabe',
  其中缓存读取: 'davon aus dem Cache gelesen',
  其中缓存写入: 'davon in den Cache geschrieben',
  输出: 'Ausgabe',
  请求次数: 'Anfragen',
  '费用（估算）': 'Kosten (geschätzt)',
  费用: 'Kosten',
  未知: 'Unbekannt',
  '接口返回的实际费用，单位以接口为准（OpenRouter 用的是它的 credits）。':
    'Die vom Endpunkt gemeldeten tatsächlichen Kosten, in der Einheit des Endpunkts (OpenRouter rechnet in seinen Credits).',
  '不认识这个模型的价格，无法估算。':
    'Der Preis dieses Modells ist nicht bekannt, eine Schätzung ist daher nicht möglich.',
  '接口没有返回费用，这是按 Anthropic 官方标价估算的，单位为 token 和美元；中转接口的实际扣费可能不同。':
    'Der Endpunkt hat keine Kosten gemeldet. Dies ist eine Schätzung nach den Listenpreisen von Anthropic, in Tokens und US-Dollar; was ein Relay-Endpunkt tatsächlich berechnet, kann davon abweichen.',

  // What the model did with its tools.
  '查看了第 {page} 页': 'Seite {page} angesehen',
  '查看了第 {pages} 页': 'Seiten {pages} angesehen',
  '、': ', ',
  查询了当前时间: 'Aktuelle Uhrzeit abgefragt',
  读取了笔记: 'Notizen gelesen',
  修改了笔记: 'Notizen geändert',
  笔记没有修改: 'Notizen nicht geändert',
  批准笔记的修改: 'Änderung der Notizen genehmigen',
  'AI 想在笔记末尾添加内容': 'Die KI möchte etwas an die Notizen anhängen',
  'AI 想修改笔记': 'Die KI möchte die Notizen ändern',
  '第 {page} 页的回答': 'Antwort auf Seite {page}',
  '想说明怎么改，先在下面发送，再点拒绝。': 'Was anders sein soll, erst unten senden, dann ablehnen.',
  拒绝: 'Ablehnen',
  批准: 'Genehmigen',
  '搜索了“{query}”': 'Nach „{query}“ gesucht',
  '读取了 {host}': '{host} gelesen',
  '正在思考…': 'Denkt nach …',
  思考过程: 'Gedankengang',
  '由 {model} 生成': 'Erstellt von {model}',

  // The question box.
  '就第 {page} 页提问，可以粘贴图片…': 'Frage zu Seite {page}, Bilder einfügbar …',
  展开: 'Anzeigen',
  收起: 'Ausblenden',
  提问: 'Fragen',
  停止回答: 'Antwort stoppen',
  '停止回答（已输出的内容会保留）': 'Antwort stoppen (bereits Ausgegebenes bleibt erhalten)',
  回答已中断: 'Antwort abgebrochen',
  '已达到长度上限，内容不完整': 'Längengrenze erreicht, der Text ist unvollständig',
  '回答已中断：{message}': 'Antwort abgebrochen: {message}',
  发送: 'Senden',

  // The configuration and model switch.
  选择配置和模型: 'Profil und Modell wählen',
  配置: 'Profil',
  模型: 'Modell',
  '可以直接输入模型名，按回车使用':
    'Sie können einen Modellnamen direkt eingeben und mit der Eingabetaste übernehmen',
  从列表选择模型: 'Modell aus der Liste wählen',
  没有匹配的模型: 'Kein passendes Modell',
  没能获取模型列表: 'Modellliste konnte nicht abgerufen werden',
  '正在获取模型列表…': 'Modellliste wird abgerufen …',
  重新获取模型列表: 'Modellliste erneut abrufen',
  模型列表: 'Modellliste',
  思考强度: 'Denkaufwand',
  指定思考强度: 'Denkaufwand festlegen',
  '关闭后不指定思考强度，由模型使用自己的默认值':
    'Wenn deaktiviert, wird kein Denkaufwand festgelegt und das Modell verwendet seinen eigenen Standardwert',
  默认: 'Standard',
  '按回车使用“{model}”。': 'Eingabetaste drücken, um „{model}“ zu verwenden.',
  '没能获取模型列表：{message} 可以手动填写模型名。':
    'Modellliste konnte nicht abgerufen werden: {message} Sie können den Modellnamen von Hand eingeben.',
  '换模型后，已有的讲解和问答保持不变，之后生成的内容由新模型接着写。':
    'Nach einem Modellwechsel bleiben die vorhandenen Erklärungen und Antworten unverändert; alles Weitere schreibt das neue Modell.',
  未选模型: 'Kein Modell gewählt',

  // The bar over selected text.
  对选中的文字提问: 'Frage zum markierten Text',
  '针对这段说点什么（可留空）': 'Anmerkung zu dieser Stelle (optional)',
  对这段文字的备注: 'Anmerkung zu dieser Textstelle',
  加入消息: 'Zur Nachricht hinzufügen',
  '加入消息（Enter）：可以再选别的段落，一起提问':
    'Zur Nachricht hinzufügen (Enter): Sie können weitere Stellen markieren und gemeinsam dazu fragen',
  直接发送: 'Sofort senden',
  '直接发送（Ctrl+Enter）': 'Sofort senden (Strg+Enter)',
  对选中的文字: 'Für den markierten Text',

  // Notes.
  撤销: 'Rückgängig',
  重做: 'Wiederholen',
  笔记的显示方式: 'Darstellung der Notizen',
  预览: 'Vorschau',
  编辑: 'Bearbeiten',
  插入一个跳到当前页的链接: 'Link einfügen, der zur aktuellen Seite springt',
  '链接到第 {page} 页': 'Link zu Seite {page}',
  '插入一个网页链接；选中文字后点击会把它变成链接':
    'Weblink einfügen; ist Text markiert, wird dieser beim Klicken zum Link',
  网页链接: 'Weblink',
  链接文字: 'Linktext',
  '用 Markdown 写笔记，公式用 $...$ 和 $$...$$，[第 3 页](#page=3) 是跳到课件第 3 页的链接。也可以在提问框里让 AI 把内容记到笔记里。':
    'Notizen in Markdown schreiben, Formeln mit $...$ und $$...$$; [Seite 3](#page=3) ist ein Link zu Seite 3 des Dokuments. Sie können die KI auch im Fragefeld bitten, Inhalte in die Notizen zu schreiben.',
  笔记内容: 'Text der Notizen',
  '还没有笔记。': 'Noch keine Notizen.',
  '点“编辑”自己写，或者在下面的提问框里让 AI 帮你记，例如“把这一页的要点记到笔记里”。':
    'Klicken Sie auf „Bearbeiten“, um selbst zu schreiben, oder bitten Sie die KI unten im Fragefeld, für Sie mitzuschreiben, zum Beispiel: „Schreib die Kernpunkte dieser Seite in die Notizen“.',

  // The prompt-cache clock.
  '这里上次的请求从缓存读取 {read} tokens，写入 {write}，共 {total}。':
    'Die letzte Anfrage von hier hat {read} Tokens aus dem Cache gelesen und {write} geschrieben, zusammen {total}.',
  '提示词缓存已开启，当前模型在这一页的位置还没有缓存。':
    'Prompt-Caching ist aktiv; das verwendete Modell hat an dieser Seite noch nichts zwischengespeichert.',
  '缓存有效，约 {time}后过期。{tokens}': 'Der Cache ist gültig und läuft in etwa {time} ab. {tokens}',
  '缓存已过期，下次请求会把前面的内容按原价重新计费一次。{tokens}':
    'Der Cache ist abgelaufen: Bei der nächsten Anfrage wird der bisherige Inhalt einmal erneut zum vollen Preis berechnet. {tokens}',
  '{minutes} 分 {seconds} 秒': '{minutes} Min. {seconds} Sek.',
  '{days} 天 {hours} 小时': '{days} T. {hours} Std.',
  '{hours} 小时 {minutes} 分': '{hours} Std. {minutes} Min.',
  '{minutes} 分': '{minutes} Min.',
  '提示词缓存可能已过期（已空闲 {time}）。': 'Der Prompt-Cache ist möglicherweise abgelaufen (seit {time} ungenutzt).',
  '提示词缓存可能已过期（已空闲 {time}），下次需要重新写入约 {tokens} tokens。':
    'Der Prompt-Cache ist möglicherweise abgelaufen (seit {time} ungenutzt); die nächste Anfrage muss etwa {tokens} Tokens neu schreiben.',
  '{seconds} 秒': '{seconds} Sek.',

  // Images, links, code and diagrams.
  '查看图片 {n}': 'Bild {n} ansehen',
  '移除图片 {n}': 'Bild {n} entfernen',
  移除图片: 'Bild entfernen',
  图片: 'Bild',
  '跳到第 {page} 页': 'Zu Seite {page} springen',
  复制代码: 'Code kopieren',
  图表: 'Diagramm',
  '这段 Mermaid 图表的语法有误，无法绘制，以上是它的源码。':
    'Dieses Mermaid-Diagramm enthält einen Syntaxfehler und kann nicht gezeichnet werden; oben steht sein Quelltext.',
  '这段 SVG 有错误，无法显示，以上是它的源码。':
    'Dieses SVG enthält einen Fehler und kann nicht angezeigt werden; oben steht sein Quelltext.',
  '交互演示': 'Interaktive Demo',
  '重新运行': 'Neu starten',
  '显示演示': 'Demo anzeigen',
  '查看源码': 'Quelltext anzeigen',
}
