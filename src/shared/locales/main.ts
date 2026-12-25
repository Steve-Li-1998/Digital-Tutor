import type { Dictionary } from '../i18n'

// What the main process says to the reader: why a request failed, why settings cannot be saved. What it
// says to the model is not here: that is not translated.

export const en: Dictionary = {
  // Requests to an API
  '{message}：{detail}': '{message}: {detail}',
  已取消: 'Cancelled',
  '接口拒绝了这个密钥（401）': 'The API rejected this key (401)',
  '密钥有效，但没有权限（403）': 'The key is valid but lacks permission (403)',
  '接口返回 404，通常是模型名或接口地址不对': 'The API returned 404, usually because the model name or the API address is wrong',
  '请求过于频繁或额度不足（429）': 'Too many requests, or the quota is used up (429)',
  '网络连接失败，请检查网络和接口地址后重试。': 'Could not connect. Check the network and the API address, then try again.',
  '接口错误 {status}': 'API error {status}',
  '接口报告这次生成失败，没有说明原因。': 'The API reported that this generation failed, without giving a reason.',
  '接口返回了错误。': 'The API returned an error.',
  '接口的回复没有正常结束。': 'The API’s reply did not end properly.',
  '一次最多附 10 张图片。': 'At most 10 images can be attached at a time.',
  '有一张图片的格式不受支持。': 'One of the images is in a format that is not supported.',

  // Models
  '这组配置还没有选模型，接口也没有列出任何模型。请在提问框下方的模型选择器里填写模型名。':
    'No model has been chosen for this profile, and the API listed none. Enter a model name in the model picker below the question box.',
  '这组配置还没有选模型，也没能从接口获取模型列表（{detail}）。请在提问框下方的模型选择器里填写模型名。':
    'No model has been chosen for this profile, and the list of models could not be fetched from the API ({detail}). Enter a model name in the model picker below the question box.',
  '找不到这组配置。': 'This profile could not be found.',
  '完整 URL 只指向对话接口，无法从它获取模型列表，请手动填写模型。':
    'A full URL only points to the chat endpoint, so the list of models cannot be fetched from it. Enter the model by hand.',

  // Windows and PDFs
  '还没有打开课件。': 'No PDF is open yet.',
  '没有找到这个窗口。': 'This window could not be found.',
  '打开 PDF 课件': 'Open PDF',
  '这份课件已经在另一个窗口打开，已切换到那个窗口。': 'This PDF is already open in another window, which has been brought to the front.',

  // Explanations and questions
  '这份讲解是只读的。': 'These explanations are read-only.',
  '设置里还没有选嵌入模型。': 'No embedding model is chosen in the settings yet.',
  '笔记太长了，无法保存。': 'The notes are too long to be saved.',
  '没能写入课件的向量：{detail}': 'The vectors of these slides could not be written: {detail}',
  '讲解已经到了这一页或它后面，不能再改是否跳过。': 'Generation has reached this page or gone past it; whether it is skipped can no longer be changed.',
  '正在生成中。': 'Generation is in progress.',
  '第 {from} 页': 'page {from}',
  '前面 {count} 页': '{count} earlier pages',
  '模型没有写出第 {page} 页的概述。': 'The model wrote no summary of page {page}.',
  '前面页面的概述没有补齐：{error}': 'The summaries of the pages before this one could not be written: {error}',
  '应生成第 {expected} 页，收到的是第 {page} 页。': 'Page {expected} was due, but page {page} was received.',
  '找不到这个回答。': 'This answer could not be found.',
  '找不到这个问题。': 'This question could not be found.',
  '找不到这条消息。': 'This message could not be found.',
  '上一个问题还在回答中。': 'The previous question is still being answered.',
  '这一页的讲解还没有生成。': 'The explanation of this page has not been generated yet.',
  '模型拒绝了这次请求，没有保存任何内容。': 'The model refused this request. Nothing was saved.',
  '没能写入课件的记录文件：{detail}': 'The record file of this PDF could not be written: {detail}',
  '模型拒绝了这次请求。': 'The model refused this request.',
  '模型连续使用工具的次数过多，已停止。': 'The model used its tools too many times in a row and was stopped.',
  '模型连续查看页面的次数过多，已停止，没有保存任何内容。':
    'The model used its tools too many times in a row and was stopped. Nothing was saved.',
  '接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。':
    'The API refused this request: the thinking already in the conversation was written with a different system prompt, with different tools, or after different messages.',
  '没有需要处理的请求。': 'There is no request to deal with.',

  // Saving the settings
  未命名: 'Unnamed',
  '至少需要一组 API 配置。': 'At least one API profile is needed.',
  '配置“{label}”的标识重复或为空。': 'The ID of profile “{label}” is empty or used twice.',
  '每组配置都需要一个名称。': 'Every profile needs a name.',
  '配置“{label}”的接口类型暂未支持。': 'The API type of profile “{label}” is not supported yet.',
  '配置“{label}”选择了完整 URL，但没有填写地址。': 'Profile “{label}” is set to a full URL, but no address is entered.',
  '配置“{label}”的地址不是有效的 http(s) 网址。': 'The address of profile “{label}” is not a valid http(s) URL.',
  '请选择一组正在使用的配置。': 'Choose the profile to use.',
  '翻译提示词不能为空。': 'The translation prompt must not be empty.',
  '翻译用的那组配置还没有选模型。请在设置的“课件翻译”里填写模型名。':
    'The profile chosen for translating has no model yet. Enter a model name under “Translating the slides” in the settings.',
  '本机 MinerU 服务的地址要以 http:// 或 https:// 开头。': 'The address of your own MinerU service has to begin with http:// or https://.',
  '连不上本机的 MinerU 服务（{url}）。请确认它已经启动，地址也没有填错。': 'Your own MinerU service ({url}) cannot be reached. Make sure it is running and the address is right.',
  '这台电脑上没有 uv，应用也无法替你下载。请先安装 uv（https://docs.astral.sh/uv/），再来安装 MinerU。': 'This computer has no uv, and the app cannot download it for you. Install uv (https://docs.astral.sh/uv/) first, then install MinerU.',
  '下载 uv 失败：{detail}': 'Downloading uv failed: {detail}',
  '安装 MinerU 时 {step} 失败：{detail}': 'Installing MinerU failed at {step}: {detail}',
  '已取消。': 'Cancelled.',
  '在 {folder} 里没有找到 MinerU，无法替你启动服务。请先安装，或者在设置里改成它所在的文件夹。': 'No MinerU was found in {folder}, so the service cannot be started for you. Install it first, or set its folder in the settings.',
  '本机的 MinerU 服务没有启动起来：{detail}': 'Your own MinerU service did not start: {detail}',
  '没有任何输出': 'it said nothing',
  '只能替你启动这台电脑上的 MinerU 服务（地址要是 http://127.0.0.1:端口）。': 'Only a MinerU service on this computer can be started for you (the address has to be http://127.0.0.1:port).',
  '解析结果有 {found} 页，这份课件有 {pages} 页，不是同一份文件。': 'The analysis has {found} pages and this PDF has {pages}: they are not the same file.',
  '还没有这份课件的版面解析结果。': 'There is no layout analysis for this PDF yet.',
  '还没有填写 MinerU 的令牌，请在设置里填写。': 'No MinerU token is entered yet. Please enter one in the settings.',
  'MinerU 没有接受这次请求：{detail}': 'MinerU did not accept the request: {detail}',
  'MinerU 不接受这个令牌，可能填错了或者已经过期。': 'MinerU does not accept this token: it may be mistyped or expired.',
  'MinerU 解析失败：{detail}': 'MinerU’s analysis failed: {detail}',
  'MinerU 解析了很久还没有完成，已经停止等待。': 'MinerU’s analysis took too long and is no longer waited for.',
  'MinerU 返回的结果里没有找到可用的版面信息。': 'No usable layout was found in what MinerU returned.',
  '已取消解析。': 'The analysis was cancelled.',
  '模型返回的译文无法识别，请再试一次。': 'The translation the model gave back could not be read. Please try again.',
  '不支持这个搜索服务。': 'This search service is not supported.',
  '系统提示词不能为空。': 'The system prompt must not be empty.',
  '用户提示词不能为空。': 'The user prompt must not be empty.',
  '设置已经在另一个窗口修改过。请重新载入设置后再修改，以免覆盖那边的改动。':
    'The settings have been changed in another window. Reload them before making changes, so that the changes made there are not overwritten.',
}

export const de: Dictionary = {
  // Requests to an API
  '{message}：{detail}': '{message}: {detail}',
  已取消: 'Abgebrochen',
  '接口拒绝了这个密钥（401）': 'Die API hat diesen API-Schlüssel abgelehnt (401)',
  '密钥有效，但没有权限（403）': 'Der API-Schlüssel ist gültig, hat aber keine Berechtigung (403)',
  '接口返回 404，通常是模型名或接口地址不对': 'Die API hat 404 gemeldet; meist stimmt der Modellname oder die API-Adresse nicht',
  '请求过于频繁或额度不足（429）': 'Zu viele Anfragen, oder das Kontingent ist aufgebraucht (429)',
  '网络连接失败，请检查网络和接口地址后重试。':
    'Die Verbindung ist fehlgeschlagen. Bitte prüfen Sie das Netzwerk und die API-Adresse und versuchen Sie es erneut.',
  '接口错误 {status}': 'API-Fehler {status}',
  '接口报告这次生成失败，没有说明原因。': 'Die API hat gemeldet, dass diese Erstellung fehlgeschlagen ist, ohne einen Grund zu nennen.',
  '接口返回了错误。': 'Die API hat einen Fehler gemeldet.',
  '接口的回复没有正常结束。': 'Die Antwort der API wurde nicht ordnungsgemäß abgeschlossen.',
  '一次最多附 10 张图片。': 'Es lassen sich höchstens 10 Bilder auf einmal anhängen.',
  '有一张图片的格式不受支持。': 'Eines der Bilder hat ein Format, das nicht unterstützt wird.',

  // Models
  '这组配置还没有选模型，接口也没有列出任何模型。请在提问框下方的模型选择器里填写模型名。':
    'Für dieses Profil ist noch kein Modell gewählt, und die API hat keines aufgelistet. Bitte tragen Sie den Modellnamen in der Modellauswahl unter dem Fragefeld ein.',
  '这组配置还没有选模型，也没能从接口获取模型列表（{detail}）。请在提问框下方的模型选择器里填写模型名。':
    'Für dieses Profil ist noch kein Modell gewählt, und die Modellliste ließ sich nicht von der API abrufen ({detail}). Bitte tragen Sie den Modellnamen in der Modellauswahl unter dem Fragefeld ein.',
  '找不到这组配置。': 'Dieses Profil wurde nicht gefunden.',
  '完整 URL 只指向对话接口，无法从它获取模型列表，请手动填写模型。':
    'Eine vollständige URL verweist nur auf den Chat-Endpunkt; die Modellliste lässt sich darüber nicht abrufen. Bitte tragen Sie das Modell von Hand ein.',

  // Windows and PDFs
  '还没有打开课件。': 'Es ist noch kein PDF geöffnet.',
  '没有找到这个窗口。': 'Dieses Fenster wurde nicht gefunden.',
  '打开 PDF 课件': 'PDF öffnen',
  '这份课件已经在另一个窗口打开，已切换到那个窗口。':
    'Dieses PDF ist bereits in einem anderen Fenster geöffnet; dieses Fenster wurde in den Vordergrund geholt.',

  // Explanations and questions
  '这份讲解是只读的。': 'Diese Erklärungen sind schreibgeschützt.',
  '设置里还没有选嵌入模型。': 'In den Einstellungen ist noch kein Embedding-Modell gewählt.',
  '笔记太长了，无法保存。': 'Die Notizen sind zu lang und können nicht gespeichert werden.',
  '没能写入课件的向量：{detail}': 'Die Vektoren zu diesen Folien konnten nicht geschrieben werden: {detail}',
  '讲解已经到了这一页或它后面，不能再改是否跳过。': 'Die Erstellung hat diese Seite erreicht oder ist schon weiter; ob sie übersprungen wird, lässt sich nicht mehr ändern.',
  '正在生成中。': 'Die Erstellung läuft bereits.',
  '第 {from} 页': 'Seite {from}',
  '前面 {count} 页': '{count} frühere Seiten',
  '模型没有写出第 {page} 页的概述。': 'Das Modell hat keine Zusammenfassung für Seite {page} geschrieben.',
  '前面页面的概述没有补齐：{error}': 'Die Zusammenfassungen der Seiten davor konnten nicht geschrieben werden: {error}',
  '应生成第 {expected} 页，收到的是第 {page} 页。': 'Erwartet wurde Seite {expected}, eingegangen ist Seite {page}.',
  '找不到这个回答。': 'Diese Antwort wurde nicht gefunden.',
  '找不到这个问题。': 'Diese Frage wurde nicht gefunden.',
  '找不到这条消息。': 'Diese Nachricht wurde nicht gefunden.',
  '上一个问题还在回答中。': 'Die vorherige Frage wird noch beantwortet.',
  '这一页的讲解还没有生成。': 'Die Erklärung dieser Seite wurde noch nicht erstellt.',
  '模型拒绝了这次请求，没有保存任何内容。': 'Das Modell hat diese Anfrage abgelehnt. Es wurde nichts gespeichert.',
  '没能写入课件的记录文件：{detail}': 'Die Aufzeichnungsdatei zu dieser PDF konnte nicht geschrieben werden: {detail}',
  '模型拒绝了这次请求。': 'Das Modell hat diese Anfrage abgelehnt.',
  '模型连续使用工具的次数过多，已停止。': 'Das Modell hat zu oft hintereinander Werkzeuge aufgerufen und wurde angehalten.',
  '模型连续查看页面的次数过多，已停止，没有保存任何内容。':
    'Das Modell hat zu oft hintereinander Werkzeuge aufgerufen und wurde angehalten. Es wurde nichts gespeichert.',
  '接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。':
    'Die API hat diese Anfrage abgelehnt: Die Überlegungen, die bereits im Gespräch stehen, sind mit einem anderen Systemprompt, mit anderen Werkzeugen oder nach anderen Nachrichten entstanden.',
  '没有需要处理的请求。': 'Es gibt keine Anfrage, die zu behandeln wäre.',

  // Saving the settings
  未命名: 'Unbenannt',
  '至少需要一组 API 配置。': 'Mindestens ein API-Profil ist erforderlich.',
  '配置“{label}”的标识重复或为空。': 'Die Kennung des Profils „{label}“ ist leer oder doppelt vergeben.',
  '每组配置都需要一个名称。': 'Jedes Profil braucht einen Namen.',
  '配置“{label}”的接口类型暂未支持。': 'Der API-Typ des Profils „{label}“ wird noch nicht unterstützt.',
  '配置“{label}”选择了完整 URL，但没有填写地址。':
    'Für das Profil „{label}“ ist eine vollständige URL gewählt, aber keine Adresse eingetragen.',
  '配置“{label}”的地址不是有效的 http(s) 网址。': 'Die Adresse des Profils „{label}“ ist keine gültige http(s)-URL.',
  '请选择一组正在使用的配置。': 'Bitte wählen Sie das Profil, das verwendet werden soll.',
  '翻译提示词不能为空。': 'Der Übersetzungs-Prompt darf nicht leer sein.',
  '翻译用的那组配置还没有选模型。请在设置的“课件翻译”里填写模型名。':
    'Das für die Übersetzung gewählte Profil hat noch kein Modell. Bitte tragen Sie in den Einstellungen unter „Übersetzung der Folien“ einen Modellnamen ein.',
  '本机 MinerU 服务的地址要以 http:// 或 https:// 开头。': 'Die Adresse Ihres eigenen MinerU-Dienstes muss mit http:// oder https:// beginnen.',
  '连不上本机的 MinerU 服务（{url}）。请确认它已经启动，地址也没有填错。': 'Ihr eigener MinerU-Dienst ({url}) ist nicht erreichbar. Prüfen Sie, ob er läuft und die Adresse stimmt.',
  '这台电脑上没有 uv，应用也无法替你下载。请先安装 uv（https://docs.astral.sh/uv/），再来安装 MinerU。': 'Auf diesem Computer gibt es kein uv, und die App kann es nicht für Sie herunterladen. Installieren Sie zuerst uv (https://docs.astral.sh/uv/) und dann MinerU.',
  '下载 uv 失败：{detail}': 'uv konnte nicht heruntergeladen werden: {detail}',
  '安装 MinerU 时 {step} 失败：{detail}': 'Die Installation von MinerU ist bei {step} fehlgeschlagen: {detail}',
  '已取消。': 'Abgebrochen.',
  '在 {folder} 里没有找到 MinerU，无法替你启动服务。请先安装，或者在设置里改成它所在的文件夹。': 'In {folder} wurde kein MinerU gefunden, der Dienst kann daher nicht für Sie gestartet werden. Installieren Sie es zuerst oder geben Sie in den Einstellungen seinen Ordner an.',
  '本机的 MinerU 服务没有启动起来：{detail}': 'Ihr eigener MinerU-Dienst ist nicht gestartet: {detail}',
  '没有任何输出': 'keine Ausgabe',
  '只能替你启动这台电脑上的 MinerU 服务（地址要是 http://127.0.0.1:端口）。': 'Nur ein MinerU-Dienst auf diesem Computer kann für Sie gestartet werden (die Adresse muss http://127.0.0.1:Port lauten).',
  '解析结果有 {found} 页，这份课件有 {pages} 页，不是同一份文件。': 'Die Analyse hat {found} Seiten, dieses PDF hat {pages}: Es ist nicht dieselbe Datei.',
  '还没有这份课件的版面解析结果。': 'Für dieses PDF gibt es noch keine Layout-Analyse.',
  '还没有填写 MinerU 的令牌，请在设置里填写。': 'Es ist noch kein MinerU-Token eingetragen. Bitte tragen Sie es in den Einstellungen ein.',
  'MinerU 没有接受这次请求：{detail}': 'MinerU hat die Anfrage nicht angenommen: {detail}',
  'MinerU 不接受这个令牌，可能填错了或者已经过期。': 'MinerU akzeptiert dieses Token nicht: Es ist möglicherweise falsch eingegeben oder abgelaufen.',
  'MinerU 解析失败：{detail}': 'Die MinerU-Analyse ist fehlgeschlagen: {detail}',
  'MinerU 解析了很久还没有完成，已经停止等待。': 'Die MinerU-Analyse hat zu lange gedauert; es wird nicht weiter gewartet.',
  'MinerU 返回的结果里没有找到可用的版面信息。': 'Im Ergebnis von MinerU wurde kein verwendbares Layout gefunden.',
  '已取消解析。': 'Die Analyse wurde abgebrochen.',
  '模型返回的译文无法识别，请再试一次。': 'Die Übersetzung des Modells konnte nicht gelesen werden. Bitte versuchen Sie es erneut.',
  '不支持这个搜索服务。': 'Dieser Suchdienst wird nicht unterstützt.',
  '系统提示词不能为空。': 'Der System-Prompt darf nicht leer sein.',
  '用户提示词不能为空。': 'Der Benutzer-Prompt darf nicht leer sein.',
  '设置已经在另一个窗口修改过。请重新载入设置后再修改，以免覆盖那边的改动。':
    'Die Einstellungen wurden in einem anderen Fenster geändert. Bitte laden Sie sie neu, bevor Sie etwas ändern, damit die dortigen Änderungen nicht überschrieben werden.',
}
