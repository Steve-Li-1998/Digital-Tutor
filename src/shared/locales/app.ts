import type { Dictionary } from '../i18n'

// The app's frame: the welcome page, the top bar, the PDF column with its thumbnails, and the notices.

export const en: Dictionary = {
  // Welcome page and top bar
  '打开一份 PDF 课件，AI 会逐页为你讲解。': 'Open a PDF and the AI explains it to you page by page.',
  '正在打开…': 'Opening…',
  '打开 PDF 课件': 'Open PDF',
  打开课件: 'Open PDF',
  设置: 'Settings',
  新窗口: 'New window',
  '再开一个窗口（Ctrl+N）': 'Open another window (Ctrl+N)',
  '新窗口（Ctrl+N）：再开一个窗口，打开另一份课件': 'New window (Ctrl+N): open another window for another PDF',
  缩略图栏的宽度: 'Width of the thumbnail column',
  讲解栏的宽度: 'Width of the explanation column',
  '{label}（拖动调整，双击恢复默认）': '{label} (drag to resize, double-click to reset)',

  // Notices
  '这份讲解由更新版本的 Digital Tutor 写成。为避免损坏，目前为只读；更新应用后可以继续。':
    'These explanations were written by a newer version of Digital Tutor. To avoid damage they are read-only for now; update the app to go on.',
  '这份讲解是旧版本的格式，目前为只读。转换成新格式后可以继续；转换前的文件会保留在课件记录目录的 old 文件夹里，旧版本的 Digital Tutor 不能再打开转换后的文件。':
    'These explanations are in the format of an earlier version and are read-only for now. Once converted to the new format they can be continued; the file as it was is kept in the folder "old" beside the records of the slides, and earlier versions of Digital Tutor can no longer open the converted file.',
  '有 {count} 页还没有概述，可以在转换时一起补上，也可以之后再补（每页一次请求）。补概述用的模型可以在下方更换。': ' {count} pages have no summary yet. They can be written while converting, or later (one request per page). The model that writes them can be changed below.',
  '转换并用 {model} 补齐概述': 'Convert and write summaries with {model}',
  '这份讲解的格式太旧，无法转换，只能查看。': 'The format of these explanations is too old to be converted: they can only be viewed.',
  转换: 'Convert',
  '这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，这组配置现在不能用了。在它恢复之前，问答只能按关键词查找。':
    'The questions and answers of these slides were indexed with the embedding model {model} of the profile “{profile}”, which can no longer be used. Until it can, they are searched by keywords only.',
  '用现在的嵌入模型再建一套索引': 'Make another index with the embedding model chosen now',
  '这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，设置里现在选的是“{chosenProfile}”的 {chosenModel}。要用现在选的模型再建一套吗？建好之前和不建的话，都继续用原来的那一套。':
    'The questions and answers of these slides were indexed with the embedding model {model} of the profile “{profile}”; the settings now name {chosenModel} of “{chosenProfile}”. Make another index with the model chosen now? Until it is there, and if you make none, the index they have goes on being used.',
  再建一套: 'Make another',
  继续用原来的: 'Keep the one they have',
  '转换没有成功，文件没有改动：{message}': 'The conversion did not work, and the file has not been changed: {message}',
  '课件文件在生成讲解之后被修改过，已有讲解可能与当前内容不符。目前为只读。':
    'The PDF was changed after its explanations were written, so they may no longer match it. It is read-only for now.',
  重新生成: 'Regenerate',
  '当前这组 API 配置没有可用的密钥，或密钥无效。': 'The current API profile has no usable key, or its key is invalid.',
  打开设置: 'Open settings',
  '讲解生成已暂停：{error}': 'Generation has stopped: {error}',
  '只读模式，无法提问': 'Read-only: questions cannot be asked',
  '正在回答，可以先写下一个问题…': 'Answering… You can write the next question',
  '正在讲解这一页，可以先写问题…': 'Explaining this page… You can write a question',
  '这一页的讲解生成后才能提问': 'Questions can be asked once this page has been explained',
  '补齐前面页面的概述后才能提问': 'Questions can be asked once the pages before this one have their summaries',
  '概述没有补齐：{error}': 'The summaries could not be written: {error}',
  '第 {p} 页渲染失败：{msg}': 'Page {p} could not be rendered: {msg}',
  '笔记没有保存：{message}': 'The notes were not saved: {message}',
  '笔记在别处被修改过，已载入文件里的最新内容。你刚才的改动没有保存，点撤销可以找回。':
    'The notes were changed elsewhere, and what is in the file now has been loaded. Your latest change was not saved; Undo brings it back.',

  // Questions before something is done
  '接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。继续的话，模型将读不到这些思考；讲解和回答的正文不受影响，这个选择会记在课件的记录里。':
    'The API refused this request: the thinking already in the conversation was written with a different system prompt, with different tools, or after different messages. If you continue, the model can no longer read that thinking; the text of the explanations and answers is not affected, and this choice is noted in the record of the slides.',
  不带之前的思考继续: 'Continue without the earlier thinking',
  '将为整份课件重新生成讲解。原有的讲解和问答会改名保留为备份文件。继续吗？':
    'Explanations will be generated anew for the whole PDF. The existing explanations and answers are kept as a renamed backup file. Continue?',

  // PDF column
  隐藏页面缩略图: 'Hide page thumbnails',
  显示页面缩略图: 'Show page thumbnails',
  隐藏讲解栏: 'Hide the explanation column',
  显示讲解栏: 'Show the explanation column',
  '解析这份课件的版面：之后可以选中画出来的文字，也可以翻译。课件会上传到 MinerU 的服务器': 'Analyse the layout of these slides: text that is only drawn can then be selected, and the slides translated. The PDF is uploaded to MinerU’s servers',
  '解析这份课件的版面：先在设置里填写 MinerU 令牌': 'Analyse the layout of these slides: enter a MinerU token in the settings first',
  '用本机的 MinerU 服务解析这份课件的版面：之后可以翻译': 'Analyse the layout of these slides with your own MinerU service: they can then be translated',
  '正在把课件交给本机的 MinerU 服务…': 'Handing the PDF to your own MinerU service…',
  '正在启动本机的 MinerU 服务…': 'Starting your own MinerU service…',
  'MinerU 正在解析…': 'MinerU is analysing…',
  只显示一页: 'Show one page',
  原文和译文并排显示: 'Show original and translation side by side',
  '左边是原文，右边是译文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Original on the left, translation on the right (Ctrl+click a block to switch only that one)',
  取消解析: 'Cancel the analysis',
  '正在把课件上传到 MinerU…': 'Uploading the PDF to MinerU…',
  '已上传，等待 MinerU 开始解析…': 'Uploaded; waiting for MinerU to begin…',
  'MinerU 正在解析：{done} / {total} 页': 'MinerU is analysing: {done} of {total} pages',
  '正在取回解析结果…': 'Fetching the result…',
  这一页没有需要翻译的文字: 'There is no text to translate on this page',
  '正在翻译这一页…': 'Translating this page…',
  翻译这一页: 'Translate this page',
  '显示原文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Show the original (Ctrl+click a block to switch only that one)',
  '显示译文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Show the translation (Ctrl+click a block to switch only that one)',
  '翻译没有完成：{error}': 'The translation was not finished: {error}',
  '第 {page} 页：{error}': 'Page {page}: {error}',
  '翻译全部（还有 {count} 页）': 'Translate all ({count} pages left)',
  '正在翻译全部：{done} / {total} 页': 'Translating all: {done} / {total} pages',
  '停止翻译全部': 'Stop translating all',
  关闭提示: 'Dismiss',
  '接口拒绝了之前的思考内容，需要你确认后才能继续': 'The API refused the earlier thinking: it takes your confirmation to go on',
  '回答没有完成：{error}': 'The answer was not finished: {error}',
  'AI 想修改笔记，等待你批准': 'The AI wants to change the notes and waits for your approval',
  全部讲解已生成完: 'All explanations are written',
  页面缩略图: 'Page thumbnails',
  上一页: 'Previous page',
  下一页: 'Next page',
  页码: 'Page number',
  缩小: 'Zoom out',
  放大: 'Zoom in',
  '第 {page} 页，共 {numPages} 页': 'Page {page} of {numPages}',
  '第 {page} 页，{label}': 'Page {page}, {label}',
  已讲解: 'explained',
  讲解生成中: 'explanation in progress',
  概述生成中: 'summary in progress',
  等待生成: 'waiting',
  跳过: 'skipped',
  '{label}（按住 Shift 选一段）': '{label} (hold Shift for a range)',

  // A failure to start
  '程序启动失败：': 'The app failed to start:',
  '预加载脚本没有加载（window.tutor 不存在），界面无法与主进程通信。':
    'The preload script was not loaded (window.tutor does not exist), so the interface cannot talk to the main process.',
}

export const de: Dictionary = {
  // Welcome page and top bar
  '打开一份 PDF 课件，AI 会逐页为你讲解。': 'Öffnen Sie ein PDF, und die KI erklärt es Ihnen Seite für Seite.',
  '正在打开…': 'Wird geöffnet…',
  '打开 PDF 课件': 'PDF öffnen',
  打开课件: 'PDF öffnen',
  设置: 'Einstellungen',
  新窗口: 'Neues Fenster',
  '再开一个窗口（Ctrl+N）': 'Weiteres Fenster öffnen (Strg+N)',
  '新窗口（Ctrl+N）：再开一个窗口，打开另一份课件': 'Neues Fenster (Strg+N): weiteres Fenster für ein anderes PDF öffnen',
  缩略图栏的宽度: 'Breite der Miniaturansichten',
  讲解栏的宽度: 'Breite der Erklärungsspalte',
  '{label}（拖动调整，双击恢复默认）': '{label} (ziehen zum Anpassen, Doppelklick setzt zurück)',

  // Notices
  '这份讲解由更新版本的 Digital Tutor 写成。为避免损坏，目前为只读；更新应用后可以继续。':
    'Diese Erklärungen stammen aus einer neueren Version von Digital Tutor. Damit nichts beschädigt wird, sind sie vorerst schreibgeschützt; nach einem Update der App geht es weiter.',
  '这份讲解是旧版本的格式，目前为只读。转换成新格式后可以继续；转换前的文件会保留在课件记录目录的 old 文件夹里，旧版本的 Digital Tutor 不能再打开转换后的文件。':
    'Diese Erklärungen haben das Format einer früheren Version und sind vorerst schreibgeschützt. Nach der Umwandlung in das neue Format können sie fortgesetzt werden; die Datei im bisherigen Zustand bleibt im Ordner „old“ bei den Aufzeichnungen zu den Folien erhalten, und frühere Versionen von Digital Tutor können die umgewandelte Datei nicht mehr öffnen.',
  '有 {count} 页还没有概述，可以在转换时一起补上，也可以之后再补（每页一次请求）。补概述用的模型可以在下方更换。': ' {count} Seiten haben noch keine Zusammenfassung. Sie können bei der Umwandlung geschrieben werden oder später (eine Anfrage pro Seite). Das Modell dafür lässt sich unten wechseln.',
  '转换并用 {model} 补齐概述': 'Umwandeln und Zusammenfassungen mit {model} schreiben',
  '这份讲解的格式太旧，无法转换，只能查看。': 'Das Format dieser Erklärungen ist zu alt, um umgewandelt zu werden: Sie können nur angezeigt werden.',
  转换: 'Umwandeln',
  '这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，这组配置现在不能用了。在它恢复之前，问答只能按关键词查找。':
    'Die Fragen und Antworten zu diesen Folien wurden mit dem Embedding-Modell {model} des Profils „{profile}“ indexiert, das nicht mehr verwendet werden kann. Bis es wieder geht, wird in ihnen nur nach Stichwörtern gesucht.',
  '用现在的嵌入模型再建一套索引': 'Mit dem jetzt gewählten Embedding-Modell einen weiteren Index anlegen',
  '这份课件的问答是用配置“{profile}”的嵌入模型 {model} 建立索引的，设置里现在选的是“{chosenProfile}”的 {chosenModel}。要用现在选的模型再建一套吗？建好之前和不建的话，都继续用原来的那一套。':
    'Die Fragen und Antworten zu diesen Folien wurden mit dem Embedding-Modell {model} des Profils „{profile}“ indexiert; in den Einstellungen ist jetzt {chosenModel} von „{chosenProfile}“ gewählt. Einen weiteren Index mit dem jetzt gewählten Modell anlegen? Bis er fertig ist, und wenn Sie keinen anlegen, wird weiter der bisherige verwendet.',
  再建一套: 'Weiteren anlegen',
  继续用原来的: 'Den bisherigen behalten',
  '转换没有成功，文件没有改动：{message}': 'Die Umwandlung ist nicht gelungen, die Datei wurde nicht verändert: {message}',
  '课件文件在生成讲解之后被修改过，已有讲解可能与当前内容不符。目前为只读。':
    'Das PDF wurde geändert, nachdem die Erklärungen erstellt wurden; sie passen möglicherweise nicht mehr dazu. Es ist vorerst schreibgeschützt.',
  重新生成: 'Neu erstellen',
  '当前这组 API 配置没有可用的密钥，或密钥无效。': 'Das aktuelle API-Profil hat keinen verwendbaren API-Schlüssel, oder der Schlüssel ist ungültig.',
  打开设置: 'Einstellungen öffnen',
  '讲解生成已暂停：{error}': 'Die Erstellung wurde angehalten: {error}',
  '只读模式，无法提问': 'Schreibgeschützt: keine Fragen möglich',
  '正在回答，可以先写下一个问题…': 'Antwort läuft… Die nächste Frage kann schon geschrieben werden',
  '正在讲解这一页，可以先写问题…': 'Seite wird erklärt… Eine Frage kann schon geschrieben werden',
  '这一页的讲解生成后才能提问': 'Fragen sind möglich, sobald diese Seite erklärt ist',
  '补齐前面页面的概述后才能提问': 'Fragen sind möglich, sobald die Seiten davor ihre Zusammenfassungen haben',
  '概述没有补齐：{error}': 'Die Zusammenfassungen konnten nicht geschrieben werden: {error}',
  '第 {p} 页渲染失败：{msg}': 'Seite {p} konnte nicht dargestellt werden: {msg}',
  '笔记没有保存：{message}': 'Die Notizen wurden nicht gespeichert: {message}',
  '笔记在别处被修改过，已载入文件里的最新内容。你刚才的改动没有保存，点撤销可以找回。':
    'Die Notizen wurden an anderer Stelle geändert; der aktuelle Inhalt der Datei wurde geladen. Ihre letzte Änderung wurde nicht gespeichert; mit „Rückgängig“ holen Sie sie zurück.',

  // Questions before something is done
  '接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。继续的话，模型将读不到这些思考；讲解和回答的正文不受影响，这个选择会记在课件的记录里。':
    'Die API hat diese Anfrage abgelehnt: Die Überlegungen, die bereits im Gespräch stehen, wurden mit einem anderen Systemprompt, mit anderen Werkzeugen oder nach anderen Nachrichten geschrieben. Wenn Sie fortfahren, kann das Modell diese Überlegungen nicht mehr lesen; der Text der Erklärungen und Antworten bleibt unberührt, und diese Entscheidung wird in den Aufzeichnungen zu den Folien vermerkt.',
  不带之前的思考继续: 'Ohne die bisherigen Überlegungen fortfahren',
  '将为整份课件重新生成讲解。原有的讲解和问答会改名保留为备份文件。继续吗？':
    'Die Erklärungen werden für das gesamte PDF neu erstellt. Die bisherigen Erklärungen und Antworten bleiben als umbenannte Sicherungsdatei erhalten. Möchten Sie fortfahren?',

  // PDF column
  隐藏页面缩略图: 'Miniaturansichten ausblenden',
  显示页面缩略图: 'Miniaturansichten einblenden',
  隐藏讲解栏: 'Erklärungsspalte ausblenden',
  显示讲解栏: 'Erklärungsspalte einblenden',
  '解析这份课件的版面：之后可以选中画出来的文字，也可以翻译。课件会上传到 MinerU 的服务器': 'Layout dieser Folien analysieren: Danach lässt sich nur gezeichneter Text markieren, und die Folien lassen sich übersetzen. Das PDF wird auf die Server von MinerU hochgeladen',
  '解析这份课件的版面：先在设置里填写 MinerU 令牌': 'Layout dieser Folien analysieren: zuerst in den Einstellungen ein MinerU-Token eintragen',
  '用本机的 MinerU 服务解析这份课件的版面：之后可以翻译': 'Layout dieser Folien mit Ihrem eigenen MinerU-Dienst analysieren: Danach lassen sie sich übersetzen',
  '正在把课件交给本机的 MinerU 服务…': 'Das PDF wird an Ihren eigenen MinerU-Dienst übergeben …',
  '正在启动本机的 MinerU 服务…': 'Ihr eigener MinerU-Dienst wird gestartet…',
  'MinerU 正在解析…': 'MinerU analysiert …',
  只显示一页: 'Eine Seite anzeigen',
  原文和译文并排显示: 'Original und Übersetzung nebeneinander anzeigen',
  '左边是原文，右边是译文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Links das Original, rechts die Übersetzung (Strg+Klick auf einen Block schaltet nur diesen um)',
  取消解析: 'Analyse abbrechen',
  '正在把课件上传到 MinerU…': 'Das PDF wird zu MinerU hochgeladen …',
  '已上传，等待 MinerU 开始解析…': 'Hochgeladen; warte auf den Beginn der Analyse …',
  'MinerU 正在解析：{done} / {total} 页': 'MinerU analysiert: {done} von {total} Seiten',
  '正在取回解析结果…': 'Das Ergebnis wird abgerufen …',
  这一页没有需要翻译的文字: 'Auf dieser Seite gibt es keinen Text zu übersetzen',
  '正在翻译这一页…': 'Diese Seite wird übersetzt …',
  翻译这一页: 'Diese Seite übersetzen',
  '显示原文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Original anzeigen (Strg+Klick auf einen Block schaltet nur diesen um)',
  '显示译文（按住 Ctrl 点击某一段，可以只切换那一段）': 'Übersetzung anzeigen (Strg+Klick auf einen Block schaltet nur diesen um)',
  '翻译没有完成：{error}': 'Die Übersetzung wurde nicht fertig: {error}',
  '第 {page} 页：{error}': 'Seite {page}: {error}',
  '翻译全部（还有 {count} 页）': 'Alle übersetzen (noch {count} Seiten)',
  '正在翻译全部：{done} / {total} 页': 'Alle werden übersetzt: {done} / {total} Seiten',
  '停止翻译全部': 'Übersetzen aller Seiten anhalten',
  关闭提示: 'Hinweis schließen',
  '接口拒绝了之前的思考内容，需要你确认后才能继续': 'Die API hat die früheren Überlegungen abgelehnt: Zum Fortfahren ist Ihre Bestätigung nötig',
  '回答没有完成：{error}': 'Die Antwort wurde nicht fertig: {error}',
  'AI 想修改笔记，等待你批准': 'Die KI möchte die Notizen ändern und wartet auf Ihre Zustimmung',
  全部讲解已生成完: 'Alle Erklärungen sind geschrieben',
  页面缩略图: 'Miniaturansichten der Seiten',
  上一页: 'Vorherige Seite',
  下一页: 'Nächste Seite',
  页码: 'Seitenzahl',
  缩小: 'Verkleinern',
  放大: 'Vergrößern',
  '第 {page} 页，共 {numPages} 页': 'Seite {page} von {numPages}',
  '第 {page} 页，{label}': 'Seite {page}, {label}',
  已讲解: 'erklärt',
  讲解生成中: 'Erklärung wird erstellt',
  概述生成中: 'Zusammenfassung wird erstellt',
  等待生成: 'wartet auf Erstellung',
  跳过: 'wird übersprungen',
  '{label}（按住 Shift 选一段）': '{label} (Umschalttaste für einen Bereich)',

  // A failure to start
  '程序启动失败：': 'Das Programm konnte nicht gestartet werden:',
  '预加载脚本没有加载（window.tutor 不存在），界面无法与主进程通信。':
    'Das Preload-Skript wurde nicht geladen (window.tutor existiert nicht); die Oberfläche kann nicht mit dem Hauptprozess kommunizieren.',
}
