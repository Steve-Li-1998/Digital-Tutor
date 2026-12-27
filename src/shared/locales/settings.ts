import type { Dictionary } from '../i18n'

// The settings page and the usage statistics on it.

export const en: Dictionary = {
  '模型内建（Chat Completions 接口没有）': 'Model built-in (not available with Chat Completions)',
  '模型内建': 'Model built-in',
  '搜索由模型接口自己完成，不需要搜索服务的密钥，按次另外计费，费用不计入这里的用量统计。只有 Anthropic 和 OpenAI Responses 两种接口有内建的搜索；Chat Completions 接口下没有搜索。第三方接口不一定支持，不支持时请求会报错，这时请换一种搜索方式。勾选“允许读取网页”后，Anthropic 接口用它内建的网页读取，其余接口用本程序的。':
    'The model API runs the search itself. No search service key is needed; each search is billed separately and is not counted in the usage shown here. Only the Anthropic and OpenAI Responses APIs have a search of their own; with Chat Completions there is no search. Third-party endpoints may not support it: the request then fails, and another search has to be chosen. With “Allow reading web pages” ticked, the Anthropic API reads pages itself; for the other APIs this app reads them.',
  重新载入: 'Reload',
  '设置已在另一个窗口修改。{reload}（这里未保存的修改会丢失）':
    'The settings were changed in another window. {reload} (unsaved changes here will be lost)',
  '正在保存…': 'Saving…',

  // API profiles
  'API 配置': 'API profiles',
  '可以保存多组配置，生成讲解和回答问题时使用标记为“使用中”的那一组。模型在提问框下方选择。':
    'You can save several profiles. The one marked "In use" is used to generate explanations and answer questions. The model is chosen below the question box.',
  '配置 {n}': 'Profile {n}',
  未命名: 'Unnamed',
  使用中: 'In use',
  添加配置: 'Add profile',
  '拖动调整顺序（或按 Alt+↑/↓）': 'Drag to change the order (or press Alt+↑/↓)',
  名称: 'Name',
  接口类型: 'API type',
  'OpenAI 兼容（Chat Completions）': 'OpenAI-compatible (Chat Completions)',
  'OpenAI（Responses）': 'OpenAI (Responses)',
  'Anthropic 的 Messages 接口，以及兼容它的网关。': "Anthropic's Messages API, and gateways compatible with it.",
  'OpenAI 的 Chat Completions 接口。OpenRouter、DeepSeek 等大多数其他服务也用这种格式。模型不支持推理时，请在模型选择器里关掉思考强度。':
    "OpenAI's Chat Completions API. Most other services, such as OpenRouter and DeepSeek, use this format too. If the model does not support reasoning, turn off the reasoning effort in the model picker.",
  'OpenAI 较新的 Responses 接口：能显示推理摘要，并把推理内容带到后面的请求里。其他服务大多不支持，一般只用于 OpenAI 官方。':
    "OpenAI's newer Responses API: it can show reasoning summaries and carries the reasoning over into later requests. Most other services do not support it, so it is normally used only with OpenAI itself.",
  地址类型: 'Address type',
  '完整 URL': 'Full URL',
  '留空使用官方地址 {url}': 'Leave empty to use the official address {url}',
  '程序会在后面自动加上 {path}。': 'The app appends {path} automatically.',
  '程序会在后面自动加上 {path}。地址通常以 /v1 结尾。': 'The app appends {path} automatically. The address usually ends in /v1.',
  'Gemini（Interactions）': 'Gemini (Interactions)',
  'Google 的 Interactions 接口，用于 Gemini 3 及以后的模型。对话不保存在 Google 一侧，每次请求都发送完整内容。':
    "Google's Interactions API, for Gemini 3 and later models. The conversation is not kept on Google's side: every request sends all of it.",
  'Gemini 由服务端自动缓存，至少保留 5 分钟，没有可以设置的开关和保留时间。重复的部分按约二十分之一的价格计费；Gemini 4 写入缓存约为正常输入价格的 1.25 倍。':
    'Gemini caches automatically on the server, for at least 5 minutes; there is no switch or lifetime to set. The repeated parts are billed at about a twentieth of the price; with Gemini 4, writing to the cache costs about 1.25 times the normal input price.',
  '请求会原样发到这个地址，不做任何拼接。': 'Requests are sent to this address exactly as it is; nothing is appended.',
  'API Key': 'API key',
  保存后将清除: 'Will be cleared when saved',
  '输入新密钥以替换；留空则保持不变': 'Enter a new key to replace it; leave empty to keep it',
  '未保存；留空则使用环境变量': 'None saved; leave empty to use the environment variable',
  '密钥保存在系统凭据管理器里，不会写入设置文件。':
    "The key is kept in the system's credential manager and is not written to the settings file.",
  '已保存。密钥保存在系统凭据管理器里，不会写入设置文件。':
    "Saved. The key is kept in the system's credential manager and is not written to the settings file.",
  提示词缓存: 'Prompt cache',
  '开启，保留': 'On, keep for',
  缓存保留时间: 'How long the cache is kept',
  '5 分钟': '5 minutes',
  '1 小时': '1 hour',
  '30 分钟': '30 minutes',
  '12 小时': '12 hours',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 1 小时：写入缓存约为正常输入价格的 2 倍，适合两次提问之间经常隔很久的情况。中转接口不支持缓存参数并因此报错时，可以关掉。':
    'Every request carries the screenshots and explanations of all earlier pages; once cached, these repeated parts are billed at about a tenth of the price. Kept for 1 hour: writing to the cache costs about 2 times the normal input price, which suits long gaps between two questions. If a proxy endpoint does not support the cache parameters and reports an error because of them, you can turn this off.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 5 分钟：写入缓存约为正常输入价格的 1.25 倍；停顿超过 5 分钟后，前面的内容会按原价重新计费一次。中转接口不支持缓存参数并因此报错时，可以关掉。':
    'Every request carries the screenshots and explanations of all earlier pages; once cached, these repeated parts are billed at about a tenth of the price. Kept for 5 minutes: writing to the cache costs about 1.25 times the normal input price; after a pause of more than 5 minutes, the earlier content is billed once more at the full price. If a proxy endpoint does not support the cache parameters and reports an error because of them, you can turn this off.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 12 小时：写入缓存约为正常输入价格的 2.5 倍。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。':
    'Every request carries the screenshots and explanations of all earlier pages; once cached, these repeated parts are billed at about a tenth of the price. Kept for 12 hours: writing to the cache costs about 2.5 times the normal input price. These settings only work with GPT-5.6 and later models. For earlier models keep "on, 30 minutes": the API rejects 12 hours and a cache that is turned off.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 30 分钟：写入缓存约为正常输入价格的 1.25 倍；这是 OpenAI 的默认行为，程序不发送任何缓存参数。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。':
    'Every request carries the screenshots and explanations of all earlier pages; once cached, these repeated parts are billed at about a tenth of the price. Kept for 30 minutes: writing to the cache costs about 1.25 times the normal input price; this is what OpenAI does by default, and the app sends no cache parameters. These settings only work with GPT-5.6 and later models. For earlier models keep "on, 30 minutes": the API rejects 12 hours and a cache that is turned off.',
  '这种接口由服务端自动缓存，约保留 30 分钟，没有可以设置的开关和保留时间。':
    'With this API the server caches automatically, for about 30 minutes; there is no switch or lifetime to set.',
  设为使用中: 'Use this profile',
  清除已保存的密钥: 'Clear the saved key',
  课件翻译: 'Translating the slides',
  翻译提示词: 'Translation prompt',
  翻译用的配置: 'Profile for translating',
  跟随讲解: 'Same as the explanations',
  翻译用的模型: 'Model for translating',
  '翻译每一页是一个单独的请求，可以交给便宜的模型。留空则用这组配置自己的模型。修改只影响之后翻译的页。':
    'Each page is translated in a request of its own, so a cheaper model can do it. Leave empty to use the model this profile has. A change only affects pages translated from now on.',
  '用讲解正在用的那组配置和模型来翻译。': 'Pages are translated with the profile and model the explanations are written with.',
  问答查找: 'Looking up earlier questions',
  '回答问题时，模型可以查看你在其他页下问过的问题和当时的回答，也可以按内容查找。选了嵌入模型就按含义查找，没有选就按关键词查找。':
    'While answering, the model can read what you asked under other pages and the answers you got, and search them. With an embedding model it searches by meaning, without one by keywords.',
  嵌入模型所在的配置: 'Profile with the embedding model',
  '不用，按关键词查找': 'None: search by keywords',
  嵌入模型: 'Embedding model',
  '填这组配置的接口提供的嵌入模型，不是写讲解的模型；留空则按关键词查找。问答的文字会发给它来计算向量，向量保存在课件记录旁边一个单独的文件里。已经有向量的课件会继续用原来的那一套，直到你为它用新的模型再建一套。':
    'An embedding model this profile’s endpoint offers, not a model that writes explanations. Leave empty to search by keywords. The text of your questions and their answers is sent to it to work out vectors, which are kept in a file of their own beside the records of the slides. Slides that have vectors already go on with the set they have, until you have another set made for them with the new model.',
  '每次查找最多返回{n}处': 'Return at most {n} places per search',
  每次查找最多返回的处数: 'Maximum number of places per search',
  '每次要几处由模型决定，不说时是 5 处，这里是上限。按含义查找时，不相关的问答也会排进来凑数，所以不宜太多。':
    'How many it wants each time is for the model to say, 5 when it does not; this is the limit. A search by meaning fills up with questions that have nothing to do with it, so the limit should not be high.',
  筛选结果用的配置: 'Profile for sifting what was found',
  不筛选: 'None: do not sift',
  筛选结果用的模型: 'Model for sifting what was found',
  '查找到的问答先交给这个模型，由它判断哪些和要找的内容有关，只有相关的才交给讲解的模型。每次查找多一个请求，可以交给便宜的模型。留空则用这组配置自己的模型。':
    'What a search finds goes to this model first, which says which of it is about what was looked for: only that is handed to the model that explains. Each search takes one more request, which a cheaper model can do. Leave empty to use the model this profile has.',
  '查找到的问答原样交给讲解的模型。按含义查找总会找到最接近的几处，其中不相关的也会留在对话里。':
    'What a search finds is handed to the model that explains as it is. A search by meaning always finds the closest few places, and those that have nothing to do with the question stay in the conversation too.',
  当前课件的向量: 'Vectors of the slides open here',
  刷新: 'Refresh',
  '这份课件还没有向量。': 'These slides have no vectors yet.',
  '{count} / {total} 条问答': '{count} of {total} questions and answers',
  查找时在用: 'used for searching',
  配置不可用: 'profile not available',
  删除这一套: 'Delete this set',
  '用已保存的嵌入模型 {model} 建一套': 'Make a set with the saved embedding model {model}',
  '向量保存在这份课件记录旁边的 embeddings.jsonl 里，一个嵌入模型一套。查找时用设置里所选模型的那一套；课件没有那一套时，用最新的一套还能用的。删除向量不影响问答本身，这个文件丢了也只是重新计算。建立和删除都立即生效，不用点保存。':
    'The vectors are kept in embeddings.jsonl beside the records of these slides, one set for each embedding model. A search goes by the set of the model chosen in the settings, and where the slides have none of it, by the newest set that can still be used. Deleting vectors leaves the questions and answers as they are, and should the file be lost they are only worked out again. Making and deleting a set takes effect at once, without saving.',
  'Anthropic 类型的配置和填了完整 URL 的配置没有嵌入接口，不在可选之列。':
    'Profiles of the Anthropic type and profiles with a full URL have no embedding endpoint, so they are not listed.',
  解析服务: 'Analysis by',
  'MinerU 云端': 'MinerU’s hosted service',
  '本机的 MinerU 服务': 'A MinerU service of your own',
  服务地址: 'Address of the service',
  '课件只发给这个地址，不经过 MinerU 的服务器。': 'A PDF is sent to this address only, not to MinerU’s servers.',
  'MinerU 所在的文件夹': 'MinerU’s folder',
  '安装到这里，也从这里启动。程序和模型都放在这个文件夹里。': 'It is installed here and started from here. The program and the models are both kept in this folder.',
  '安装': 'Installation',
  '正在准备安装工具…': 'Preparing the installer…',
  '正在准备 Python…': 'Preparing Python…',
  '正在安装 MinerU…': 'Installing MinerU…',
  '正在下载模型（约 2 GB）…': 'Downloading the models (about 2 GB)…',
  '这个文件夹里已经装有 MinerU。': 'MinerU is installed in this folder.',
  '这个文件夹里还没有 MinerU。': 'There is no MinerU in this folder yet.',
  '重新安装': 'Install again',
  '安装 MinerU': 'Install MinerU',
  '需要联网，下载约 2.6 GB：MinerU 4 的基础包和模型。也可以自己安装，应用只负责连接。': 'Needs the internet and downloads about 2.6 GB: MinerU 4’s base package and its models. You can also install it yourself; the app then only connects to it.',
  '需要解析时自动启动服务': 'Start the service when a layout is wanted',
  '勾选后，点翻译时如果上面的地址没有服务在运行，应用会从这个文件夹启动它，并在退出时关掉。不勾选则要你自己启动（{command}）。': 'When ticked and no service is running at the address above, the app starts it from this folder when you translate, and stops it when the app quits. Otherwise you start it yourself ({command}).',
  '服务密钥（可不填）': 'Key of the service (optional)',
  只有启动服务时设了密钥才需要: 'Only needed if the service was started with a key',
  '{language} 会换成讲解语言的名字。译文按讲解语言分别保存，换一种语言不会丢掉之前的译文。修改只影响之后翻译的页。': '{language} is replaced by the name of the explanation language. Translations are kept apart by that language, so changing it loses none of them. A change only affects pages translated afterwards.',
  '翻译会把译文盖在课件原来的位置上。为此要先知道每段文字在页面上的位置，这一步由 MinerU 完成。': 'A translation is laid over the slides where the original stands. For that the place of every piece of text on the page has to be known, which MinerU finds out.',
  'MinerU 令牌': 'MinerU token',
  '在 mineru.net 的 API 管理页申请': 'From the API page at mineru.net',
  '令牌保存在系统凭据管理器里，不会写入设置文件。只有在你点“用 MinerU 解析”时，课件才会上传到 MinerU 的服务器；每份课件只需要解析一次。': 'The token is kept in the system’s credential store and never written to the settings file. A PDF is uploaded to MinerU’s servers only when you choose “Analyse with MinerU”, and each PDF needs to be analysed only once.',
  显示密钥: 'Show the key',
  隐藏密钥: 'Hide the key',
  删除这组配置: 'Delete this profile',

  // Generation
  讲解生成方式: 'How explanations are generated',
  '讲解总是从第一页开始按顺序生成。这里决定什么时候开始，以及一次生成多少。':
    'Explanations are always generated in order, starting from the first page. These settings decide when that starts and how much is generated at a time.',
  打开新课件后自动开始生成: 'Start generating automatically when a new document is opened',
  '还没有讲解的课件一打开就开始生成。已经有讲解的课件不会自己接着生成，等你在讲解面板点“继续”。':
    'A document without explanations starts generating as soon as it is opened. One that already has explanations does not go on by itself: click "Resume" in the explanation panel.',
  '打开课件后什么都不生成，等你在讲解面板点“开始”或“继续”。':
    'Nothing is generated when a document is opened until you click "Start" or "Resume" in the explanation panel.',
  打开课件后生成全部页: 'Generate all pages when a document is opened',
  '翻到哪一页都不用等，但没看的页也会花费用。': 'No waiting on any page, but pages you never look at cost money too.',
  '按阅读进度生成，提前生成到当前页之后{n}页': 'Generate as I read, staying {n} pages ahead of the current page',
  提前生成的页数: 'Number of pages generated ahead',
  '只为读到的部分花费用。直接跳到后面的页时，需要先把中间的页补上，会等一会儿。':
    'You only pay for the part you read. When you jump straight to a later page, the pages in between have to be generated first, which takes a while.',

  // Segments
  长课件分段: 'Segments for long documents',
  '每次请求都要带上前面所有页的截图，页数多了会超出接口的大小限制，费用也越来越高。分段后，每讲完一页就让模型给这一页写一条概述；新的一段从这些概述开始，不再带前面的截图。':
    "Every request has to carry the screenshots of all earlier pages. With many pages this exceeds the API's size limit, and the cost keeps growing. With segments, the model writes a summary of each page right after explaining it, and a new segment starts from these summaries instead of the earlier screenshots.",
  '给每页生成概述，一段最多{n}页':
    'Write a summary of every page, with at most {n} pages per segment',
  每段的页数: 'Pages per segment',
  '新的一段开头附上前面最后{n}页的截图和讲解原文':
    'Begin each new segment with the screenshots and full explanations of the last {n} pages before it',
  附上的页数: 'Number of pages carried over',
  '一段到了页数上限、缓存过期或换了模型时，下一页开始新的一段，开头带上前面各页的概述。附上的几页让讲解在分段处接得上，填 0 则只带概述。模型需要其他页的细节时，会自己取回那一页的截图。':
    "The next page starts a new segment when the current one has reached its page limit, when its cache has expired, or when another model takes over; the new segment begins with the summaries of all earlier pages. The pages carried over let the explanations connect across the break; enter 0 to carry only the summaries. When the model needs details of another page, it fetches that page's screenshot itself.",
  '整份课件始终是一次对话。大约 150 页以上的课件会因为请求过大而无法继续生成。':
    'The whole document always stays one conversation. For documents of more than about 150 pages, generation cannot continue because the request becomes too large.',
  同时请求数: 'Requests at the same time',
  '这组配置同时发出的请求最多几个。讲解、问答、概述、翻译和问答查找都算在内，各个窗口合计；超出的请求排队等候。服务商限制得严就调小。讲解本身始终一页接一页。':
    'The most requests this profile sends at the same time. Explanations, answers, summaries, translations and the search in earlier questions all count, in all windows together; further requests wait their turn. Lower it if the provider limits requests strictly. The explanations themselves are always written one page after the other.',
  '修改从下一页起生效，已经生成的内容不变。':
    'Changes take effect from the next page; what has already been generated stays as it is.',

  // Web tools
  联网工具: 'Web tools',
  网页搜索: 'Web search',
  关闭: 'Off',
  '{name} API Key': '{name} API key',
  '已保存，留空则不修改': 'Saved; leave empty to keep it',
  保存后将清除已保存的密钥: 'The saved key will be cleared when saved',
  填入后才会向模型提供搜索工具: 'The model is only given the search tool once a key is entered',
  '密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。':
    "The key is kept in the system's credential manager and is not written to the settings file. Search terms are sent to this search service.",
  '已保存。密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。':
    "Saved. The key is kept in the system's credential manager and is not written to the settings file. Search terms are sent to this search service.",
  '每次搜索最多返回{n}条结果': 'Return at most {n} results per search',
  每次搜索最多返回的结果条数: 'Maximum number of results per search',
  '每次要几条由模型决定，这里是上限。条数越多，占用的上下文和费用越多。':
    'The model decides how many it asks for each time; this is the upper limit. More results take up more context and cost more.',
  允许读取网页: 'Allow reading web pages',
  '模型可以打开搜索结果或你给出的网址，读取其中的文字（较长的页面只取开头）。只能访问公开的 http/https 网页，不能访问本机和内网地址。':
    'The model can open search results or addresses you give it and read their text (only the beginning of longer pages). It can only reach public http/https pages, not addresses on this computer or the local network.',
  '网页和搜索结果是不可信的内容，其中可能夹带诱导模型的文字，让它给出错误的回答，或再去访问别的网址。请留意模型联网后说的话。':
    'Web pages and search results are untrusted content. They may contain text that steers the model into giving wrong answers or opening further addresses. Watch what the model says after it has used the web.',
  '开关这里的工具会改变发给模型的工具列表。对已经生成了一部分的课件，这会让已有的上下文缓存不再命中（前文按原价重新计费一次），并可能使模型丢失之前的思考内容；遇到后一种情况时会先询问你。':
    'Turning the tools here on or off changes the list of tools sent to the model. For a document that is already partly generated, the existing context cache then no longer hits (the earlier content is billed once more at the full price), and the model may lose its earlier reasoning; in the latter case you are asked first.',

  // Prompts
  提示词: 'Prompts',
  '修改从下一次请求起生效，已经开始的课件也一样。已有的讲解不会变。':
    'Changes apply from the next request on, also to PDFs already begun. Existing explanations stay as they are.',
  系统提示词: 'System prompt',
  恢复默认: 'Restore default',
  '用户提示词（每页随截图一起发送）': 'User prompt (sent with the screenshot of each page)',
  '可以使用 {page}（当前页码）、{total}（总页数）和 {language}（讲解语言的名字）。':
    'You can use {page} (the current page number), {total} (the number of pages) and {language} (the name of the explanation language).',

  // Usage statistics
  '1月': 'Jan',
  '2月': 'Feb',
  '3月': 'Mar',
  '4月': 'Apr',
  '5月': 'May',
  '6月': 'Jun',
  '7月': 'Jul',
  '8月': 'Aug',
  '9月': 'Sep',
  '10月': 'Oct',
  '11月': 'Nov',
  '12月': 'Dec',
  全部模型: 'All models',
  全部时间: 'All time',
  全年: 'Whole year',
  '{year} 年': '{year}',
  '{year} 年 {month} 月': '{month}/{year}',
  '确定清除 {model} 的全部用量统计吗？这个操作无法撤销。': 'Clear all usage statistics for {model}? This cannot be undone.',
  '确定清除所有模型的全部用量统计吗？这个操作无法撤销。': 'Clear all usage statistics for all models? This cannot be undone.',
  '正在读取…': 'Loading…',
  用量统计: 'Usage',
  '这台电脑上通过本程序发出的请求所用的 token 数，按接口返回的数字统计。':
    'The tokens used by requests sent through this app on this computer, counted from the numbers the API returns.',
  模型: 'Model',
  年份: 'Year',
  月份: 'Month',
  总用量: 'Total usage',
  今日: 'Today',
  tokens: 'tokens',
  '{model} · 共 {count} tokens': '{model} · {count} tokens in total',
  缓存命中率: 'Cache hit rate',
  输入: 'Input',
  输出: 'Output',
  其中缓存读取: 'of which read from cache',
  其中缓存写入: 'of which written to cache',
  请求次数: 'Requests',
  '每日活动 · {year} 年': 'Daily activity · {year}',
  少: 'Less',
  多: 'More',
  '{date}：{count} tokens': '{date}: {count} tokens',
  '{date}：没有用量': '{date}: no usage',
  '清除 {model} 的统计': 'Clear statistics for {model}',
  清除所选模型的统计: 'Clear statistics for the selected model',
  清除全部模型的统计: 'Clear statistics for all models',

  // A profile that is signed in to ChatGPT
  'Anthropic（Messages）': 'Anthropic (Messages)',
  'OpenAI（ChatGPT 订阅）': 'OpenAI (ChatGPT subscription)',
  '用自己的 ChatGPT 账号登录，请求计入 ChatGPT 付费订阅的额度，不需要 API key。走的是 OpenAI 的 Responses 接口；免费账号不能用。':
    'Sign in with your own ChatGPT account: requests count against the usage of your paid ChatGPT subscription, and no API key is needed. It uses OpenAI\'s Responses API. Free accounts cannot use it.',
  'ChatGPT 账号': 'ChatGPT account',
  '保存设置后生效。不保存就离开设置，这次登录会被撤销。': 'Takes effect once the settings are saved. If you leave the settings without saving, this sign-in is revoked.',
  '已登录：{account}': 'Signed in: {account}',
  已登录: 'Signed in',
  管理用量: 'Manage usage',
  退出登录: 'Sign out',
  '正在等待浏览器里的登录…': 'Waiting for the sign-in in the browser…',
  '用 ChatGPT 登录': 'Sign in with ChatGPT',
  '登录在浏览器里完成，授权页会问是否允许 Digital Tutor 使用你的套餐额度。令牌保存在系统凭据管理器里，不会写入设置文件。用量和上限在 ChatGPT 的设置里查看和调整。':
    'You sign in in the browser, where a consent page asks whether Digital Tutor may use your plan. The tokens are kept in the system credential manager and are not written to the settings file. Usage and limits are shown and changed in the ChatGPT settings.',
  '缓存由服务端自动完成，不能关闭，也不能改保留时间。程序按 30 分钟来分段和计时；实际保留多久，OpenAI 没有说明。':
    'The server caches by itself: it cannot be switched off, and its retention time cannot be changed. The app goes by 30 minutes for its segments and its clock; how long the cache really lasts, OpenAI does not say.',
}

export const de: Dictionary = {
  '模型内建（Chat Completions 接口没有）': 'Im Modell eingebaut (bei Chat Completions nicht verfügbar)',
  '模型内建': 'Im Modell eingebaut',
  '搜索由模型接口自己完成，不需要搜索服务的密钥，按次另外计费，费用不计入这里的用量统计。只有 Anthropic 和 OpenAI Responses 两种接口有内建的搜索；Chat Completions 接口下没有搜索。第三方接口不一定支持，不支持时请求会报错，这时请换一种搜索方式。勾选“允许读取网页”后，Anthropic 接口用它内建的网页读取，其余接口用本程序的。':
    'Die Suche führt die Modell-API selbst aus. Dafür ist kein Schlüssel eines Suchdienstes nötig; sie wird pro Aufruf zusätzlich berechnet und erscheint nicht in der Nutzungsstatistik hier. Nur die Anthropic-API und die OpenAI-Responses-API haben eine eigene Suche; mit Chat Completions gibt es keine Suche. Fremdanbieter unterstützen sie nicht unbedingt: Dann schlägt die Anfrage fehl, und es ist eine andere Suche zu wählen. Ist „Lesen von Webseiten erlauben“ angekreuzt, liest die Anthropic-API Seiten selbst, bei den anderen APIs liest sie dieses Programm.',
  重新载入: 'Neu laden',
  '设置已在另一个窗口修改。{reload}（这里未保存的修改会丢失）':
    'Die Einstellungen wurden in einem anderen Fenster geändert. {reload} (nicht gespeicherte Änderungen hier gehen verloren)',
  '正在保存…': 'Wird gespeichert …',

  // API profiles
  'API 配置': 'API-Profile',
  '可以保存多组配置，生成讲解和回答问题时使用标记为“使用中”的那一组。模型在提问框下方选择。':
    'Sie können mehrere Profile speichern. Für Erklärungen und Antworten auf Fragen wird das mit „Aktiv“ markierte Profil verwendet. Das Modell wählen Sie unter dem Fragefeld.',
  '配置 {n}': 'Profil {n}',
  未命名: 'Unbenannt',
  使用中: 'Aktiv',
  添加配置: 'Profil hinzufügen',
  '拖动调整顺序（或按 Alt+↑/↓）': 'Ziehen, um die Reihenfolge zu ändern (oder Alt+↑/↓)',
  名称: 'Name',
  接口类型: 'API-Typ',
  'OpenAI 兼容（Chat Completions）': 'OpenAI-kompatibel (Chat Completions)',
  'OpenAI（Responses）': 'OpenAI (Responses)',
  'Anthropic 的 Messages 接口，以及兼容它的网关。': 'Die Messages-API von Anthropic und dazu kompatible Gateways.',
  'OpenAI 的 Chat Completions 接口。OpenRouter、DeepSeek 等大多数其他服务也用这种格式。模型不支持推理时，请在模型选择器里关掉思考强度。':
    'Die Chat-Completions-API von OpenAI. Auch die meisten anderen Dienste wie OpenRouter oder DeepSeek verwenden dieses Format. Unterstützt das Modell kein Reasoning, schalten Sie den Denkaufwand in der Modellauswahl aus.',
  'OpenAI 较新的 Responses 接口：能显示推理摘要，并把推理内容带到后面的请求里。其他服务大多不支持，一般只用于 OpenAI 官方。':
    'Die neuere Responses-API von OpenAI: Sie kann Zusammenfassungen des Reasonings anzeigen und gibt das Reasoning an spätere Anfragen weiter. Die meisten anderen Dienste unterstützen sie nicht, sie wird daher in der Regel nur mit OpenAI selbst verwendet.',
  地址类型: 'Adresstyp',
  '完整 URL': 'Vollständige URL',
  '留空使用官方地址 {url}': 'Leer lassen für die offizielle Adresse {url}',
  '程序会在后面自动加上 {path}。': 'Das Programm hängt {path} automatisch an.',
  '程序会在后面自动加上 {path}。地址通常以 /v1 结尾。': 'Das Programm hängt {path} automatisch an. Die Adresse endet in der Regel auf /v1.',
  'Gemini（Interactions）': 'Gemini (Interactions)',
  'Google 的 Interactions 接口，用于 Gemini 3 及以后的模型。对话不保存在 Google 一侧，每次请求都发送完整内容。':
    'Die Interactions-API von Google, für Gemini 3 und neuere Modelle. Das Gespräch wird nicht bei Google gespeichert: Jede Anfrage sendet es vollständig.',
  'Gemini 由服务端自动缓存，至少保留 5 分钟，没有可以设置的开关和保留时间。重复的部分按约二十分之一的价格计费；Gemini 4 写入缓存约为正常输入价格的 1.25 倍。':
    'Gemini legt den Cache automatisch auf dem Server an, für mindestens 5 Minuten; es gibt weder Schalter noch Aufbewahrungsdauer einzustellen. Die wiederholten Teile werden mit etwa einem Zwanzigstel des Preises berechnet; bei Gemini 4 kostet das Schreiben in den Cache etwa das 1,25-Fache des normalen Eingabepreises.',
  '请求会原样发到这个地址，不做任何拼接。': 'Anfragen werden unverändert an diese Adresse gesendet; es wird nichts angehängt.',
  'API Key': 'API-Schlüssel',
  保存后将清除: 'Wird beim Speichern gelöscht',
  '输入新密钥以替换；留空则保持不变': 'Neuen Schlüssel eingeben, um ihn zu ersetzen; leer lassen, um ihn zu behalten',
  '未保存；留空则使用环境变量': 'Keiner gespeichert; leer lassen, um die Umgebungsvariable zu verwenden',
  '密钥保存在系统凭据管理器里，不会写入设置文件。':
    'Der Schlüssel liegt in der Anmeldeinformationsverwaltung des Systems und wird nicht in die Einstellungsdatei geschrieben.',
  '已保存。密钥保存在系统凭据管理器里，不会写入设置文件。':
    'Gespeichert. Der Schlüssel liegt in der Anmeldeinformationsverwaltung des Systems und wird nicht in die Einstellungsdatei geschrieben.',
  提示词缓存: 'Prompt-Cache',
  '开启，保留': 'Ein, Aufbewahrung',
  缓存保留时间: 'Aufbewahrungsdauer des Caches',
  '5 分钟': '5 Minuten',
  '1 小时': '1 Stunde',
  '30 分钟': '30 Minuten',
  '12 小时': '12 Stunden',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 1 小时：写入缓存约为正常输入价格的 2 倍，适合两次提问之间经常隔很久的情况。中转接口不支持缓存参数并因此报错时，可以关掉。':
    'Jede Anfrage enthält die Screenshots und Erklärungen aller vorherigen Seiten; aus dem Cache werden diese wiederholten Teile zu etwa einem Zehntel des Preises berechnet. Aufbewahrung 1 Stunde: Das Schreiben in den Cache kostet etwa das 2-Fache des normalen Eingabepreises; geeignet, wenn zwischen zwei Fragen oft viel Zeit vergeht. Unterstützt ein Proxy-Dienst die Cache-Parameter nicht und meldet deshalb einen Fehler, können Sie den Cache ausschalten.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 5 分钟：写入缓存约为正常输入价格的 1.25 倍；停顿超过 5 分钟后，前面的内容会按原价重新计费一次。中转接口不支持缓存参数并因此报错时，可以关掉。':
    'Jede Anfrage enthält die Screenshots und Erklärungen aller vorherigen Seiten; aus dem Cache werden diese wiederholten Teile zu etwa einem Zehntel des Preises berechnet. Aufbewahrung 5 Minuten: Das Schreiben in den Cache kostet etwa das 1,25-Fache des normalen Eingabepreises; nach einer Pause von mehr als 5 Minuten wird der bisherige Inhalt einmal erneut zum vollen Preis berechnet. Unterstützt ein Proxy-Dienst die Cache-Parameter nicht und meldet deshalb einen Fehler, können Sie den Cache ausschalten.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 12 小时：写入缓存约为正常输入价格的 2.5 倍。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。':
    'Jede Anfrage enthält die Screenshots und Erklärungen aller vorherigen Seiten; aus dem Cache werden diese wiederholten Teile zu etwa einem Zehntel des Preises berechnet. Aufbewahrung 12 Stunden: Das Schreiben in den Cache kostet etwa das 2,5-Fache des normalen Eingabepreises. Diese Einstellungen funktionieren nur mit GPT-5.6 und neueren Modellen. Lassen Sie es bei älteren Modellen bei „Ein, 30 Minuten“: 12 Stunden oder ein ausgeschalteter Cache werden von der API abgelehnt.',
  '每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 30 分钟：写入缓存约为正常输入价格的 1.25 倍；这是 OpenAI 的默认行为，程序不发送任何缓存参数。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。':
    'Jede Anfrage enthält die Screenshots und Erklärungen aller vorherigen Seiten; aus dem Cache werden diese wiederholten Teile zu etwa einem Zehntel des Preises berechnet. Aufbewahrung 30 Minuten: Das Schreiben in den Cache kostet etwa das 1,25-Fache des normalen Eingabepreises; das ist das Standardverhalten von OpenAI, das Programm sendet keine Cache-Parameter. Diese Einstellungen funktionieren nur mit GPT-5.6 und neueren Modellen. Lassen Sie es bei älteren Modellen bei „Ein, 30 Minuten“: 12 Stunden oder ein ausgeschalteter Cache werden von der API abgelehnt.',
  '这种接口由服务端自动缓存，约保留 30 分钟，没有可以设置的开关和保留时间。':
    'Bei dieser API legt der Server den Cache automatisch an und bewahrt ihn etwa 30 Minuten auf; es gibt weder einen Schalter noch eine einstellbare Dauer.',
  设为使用中: 'Dieses Profil verwenden',
  清除已保存的密钥: 'Gespeicherten Schlüssel löschen',
  课件翻译: 'Übersetzung der Folien',
  翻译提示词: 'Übersetzungs-Prompt',
  翻译用的配置: 'Profil für die Übersetzung',
  跟随讲解: 'Wie die Erklärungen',
  翻译用的模型: 'Modell für die Übersetzung',
  '翻译每一页是一个单独的请求，可以交给便宜的模型。留空则用这组配置自己的模型。修改只影响之后翻译的页。':
    'Jede Seite wird in einer eigenen Anfrage übersetzt, das kann also ein günstigeres Modell übernehmen. Leer lassen, um das Modell dieses Profils zu verwenden. Eine Änderung wirkt nur auf Seiten, die danach übersetzt werden.',
  '用讲解正在用的那组配置和模型来翻译。': 'Seiten werden mit dem Profil und dem Modell übersetzt, mit denen die Erklärungen geschrieben werden.',
  问答查找: 'Frühere Fragen nachschlagen',
  '回答问题时，模型可以查看你在其他页下问过的问题和当时的回答，也可以按内容查找。选了嵌入模型就按含义查找，没有选就按关键词查找。':
    'Beim Antworten kann das Modell lesen, was Sie zu anderen Seiten gefragt haben und welche Antworten Sie bekamen, und darin suchen. Mit einem Embedding-Modell sucht es nach der Bedeutung, ohne eines nach Stichwörtern.',
  嵌入模型所在的配置: 'Profil mit dem Embedding-Modell',
  '不用，按关键词查找': 'Keines: nach Stichwörtern suchen',
  嵌入模型: 'Embedding-Modell',
  '填这组配置的接口提供的嵌入模型，不是写讲解的模型；留空则按关键词查找。问答的文字会发给它来计算向量，向量保存在课件记录旁边一个单独的文件里。已经有向量的课件会继续用原来的那一套，直到你为它用新的模型再建一套。':
    'Ein Embedding-Modell, das der Endpunkt dieses Profils anbietet, kein Modell, das Erklärungen schreibt. Leer lassen, um nach Stichwörtern zu suchen. Der Text Ihrer Fragen und der Antworten wird an dieses Modell geschickt, um Vektoren zu berechnen; sie stehen in einer eigenen Datei bei den Aufzeichnungen zu den Folien. Folien, die schon Vektoren haben, bleiben bei ihrem bisherigen Satz, bis Sie für sie einen weiteren mit dem neuen Modell anlegen lassen.',
  '每次查找最多返回{n}处': 'Pro Suche höchstens {n} Stellen',
  每次查找最多返回的处数: 'Höchstzahl der Stellen pro Suche',
  '每次要几处由模型决定，不说时是 5 处，这里是上限。按含义查找时，不相关的问答也会排进来凑数，所以不宜太多。':
    'Wie viele es jeweils sein sollen, sagt das Modell, sonst sind es 5; hier steht die Obergrenze. Eine Suche nach der Bedeutung füllt mit Fragen auf, die nichts damit zu tun haben, die Grenze sollte also nicht hoch sein.',
  筛选结果用的配置: 'Profil zum Sichten der Treffer',
  不筛选: 'Keines: nicht sichten',
  筛选结果用的模型: 'Modell zum Sichten der Treffer',
  '查找到的问答先交给这个模型，由它判断哪些和要找的内容有关，只有相关的才交给讲解的模型。每次查找多一个请求，可以交给便宜的模型。留空则用这组配置自己的模型。':
    'Was eine Suche findet, geht zuerst an dieses Modell; es sagt, was davon zum Gesuchten gehört, und nur das wird dem erklärenden Modell übergeben. Jede Suche braucht so eine Anfrage mehr, die ein günstigeres Modell übernehmen kann. Leer lassen, um das Modell dieses Profils zu verwenden.',
  '查找到的问答原样交给讲解的模型。按含义查找总会找到最接近的几处，其中不相关的也会留在对话里。':
    'Was eine Suche findet, wird dem erklärenden Modell unverändert übergeben. Eine Suche nach der Bedeutung findet immer die nächstliegenden Stellen, und auch die, die nichts mit der Frage zu tun haben, bleiben im Gespräch.',
  当前课件的向量: 'Vektoren der hier geöffneten Folien',
  刷新: 'Aktualisieren',
  '这份课件还没有向量。': 'Zu diesen Folien gibt es noch keine Vektoren.',
  '{count} / {total} 条问答': '{count} von {total} Fragen und Antworten',
  查找时在用: 'wird für die Suche verwendet',
  配置不可用: 'Profil nicht verfügbar',
  删除这一套: 'Diesen Satz löschen',
  '用已保存的嵌入模型 {model} 建一套': 'Einen Satz mit dem gespeicherten Embedding-Modell {model} anlegen',
  '向量保存在这份课件记录旁边的 embeddings.jsonl 里，一个嵌入模型一套。查找时用设置里所选模型的那一套；课件没有那一套时，用最新的一套还能用的。删除向量不影响问答本身，这个文件丢了也只是重新计算。建立和删除都立即生效，不用点保存。':
    'Die Vektoren stehen in embeddings.jsonl bei den Aufzeichnungen zu diesen Folien, ein Satz je Embedding-Modell. Gesucht wird mit dem Satz des in den Einstellungen gewählten Modells und, wenn die Folien keinen davon haben, mit dem neuesten Satz, der noch verwendbar ist. Das Löschen von Vektoren lässt die Fragen und Antworten unverändert, und geht die Datei verloren, werden sie nur neu berechnet. Anlegen und Löschen wirken sofort, ohne Speichern.',
  'Anthropic 类型的配置和填了完整 URL 的配置没有嵌入接口，不在可选之列。':
    'Profile vom Typ Anthropic und Profile mit vollständiger URL haben keinen Endpunkt für Embeddings und stehen deshalb nicht zur Auswahl.',
  解析服务: 'Analyse durch',
  'MinerU 云端': 'Den gehosteten MinerU-Dienst',
  '本机的 MinerU 服务': 'Einen eigenen MinerU-Dienst',
  服务地址: 'Adresse des Dienstes',
  '课件只发给这个地址，不经过 MinerU 的服务器。': 'Ein PDF wird nur an diese Adresse gesendet, nicht an die Server von MinerU.',
  'MinerU 所在的文件夹': 'Ordner von MinerU',
  '安装到这里，也从这里启动。程序和模型都放在这个文件夹里。': 'Hierhin wird installiert und von hier aus gestartet. Programm und Modelle liegen beide in diesem Ordner.',
  '安装': 'Installation',
  '正在准备安装工具…': 'Installationswerkzeug wird vorbereitet…',
  '正在准备 Python…': 'Python wird vorbereitet…',
  '正在安装 MinerU…': 'MinerU wird installiert…',
  '正在下载模型（约 2 GB）…': 'Modelle werden heruntergeladen (etwa 2 GB)…',
  '这个文件夹里已经装有 MinerU。': 'In diesem Ordner ist MinerU installiert.',
  '这个文件夹里还没有 MinerU。': 'In diesem Ordner gibt es noch kein MinerU.',
  '重新安装': 'Erneut installieren',
  '安装 MinerU': 'MinerU installieren',
  '需要联网，下载约 2.6 GB：MinerU 4 的基础包和模型。也可以自己安装，应用只负责连接。': 'Benötigt Internet und lädt etwa 2,6 GB herunter: das Basispaket von MinerU 4 und seine Modelle. Sie können es auch selbst installieren; die App verbindet sich dann nur damit.',
  '需要解析时自动启动服务': 'Dienst starten, wenn ein Layout gebraucht wird',
  '勾选后，点翻译时如果上面的地址没有服务在运行，应用会从这个文件夹启动它，并在退出时关掉。不勾选则要你自己启动（{command}）。': 'Ist dies angehakt und läuft unter der Adresse oben kein Dienst, startet die App ihn beim Übersetzen aus diesem Ordner und beendet ihn, wenn sie geschlossen wird. Sonst starten Sie ihn selbst ({command}).',
  '服务密钥（可不填）': 'Schlüssel des Dienstes (optional)',
  只有启动服务时设了密钥才需要: 'Nur nötig, wenn der Dienst mit einem Schlüssel gestartet wurde',
  '{language} 会换成讲解语言的名字。译文按讲解语言分别保存，换一种语言不会丢掉之前的译文。修改只影响之后翻译的页。': '{language} wird durch den Namen der Sprache der Erklärungen ersetzt. Übersetzungen werden nach dieser Sprache getrennt gespeichert; ein Wechsel löscht keine davon. Eine Änderung wirkt nur auf danach übersetzte Seiten.',
  '翻译会把译文盖在课件原来的位置上。为此要先知道每段文字在页面上的位置，这一步由 MinerU 完成。': 'Eine Übersetzung wird an der Stelle des Originals über die Folien gelegt. Dazu muss bekannt sein, wo jeder Textabschnitt auf der Seite steht; das ermittelt MinerU.',
  'MinerU 令牌': 'MinerU-Token',
  '在 mineru.net 的 API 管理页申请': 'Auf der API-Seite von mineru.net erhältlich',
  '令牌保存在系统凭据管理器里，不会写入设置文件。只有在你点“用 MinerU 解析”时，课件才会上传到 MinerU 的服务器；每份课件只需要解析一次。': 'Das Token wird in der Anmeldeinformationsverwaltung des Systems gespeichert und nie in die Einstellungsdatei geschrieben. Ein PDF wird nur dann auf die Server von MinerU hochgeladen, wenn Sie „Mit MinerU analysieren“ wählen, und jedes PDF muss nur einmal analysiert werden.',
  显示密钥: 'Schlüssel anzeigen',
  隐藏密钥: 'Schlüssel verbergen',
  删除这组配置: 'Dieses Profil löschen',

  // Generation
  讲解生成方式: 'Erzeugung der Erklärungen',
  '讲解总是从第一页开始按顺序生成。这里决定什么时候开始，以及一次生成多少。':
    'Erklärungen werden immer der Reihe nach ab der ersten Seite erzeugt. Hier legen Sie fest, wann das beginnt und wie viel auf einmal erzeugt wird.',
  打开新课件后自动开始生成: 'Nach dem Öffnen eines neuen Dokuments automatisch mit dem Erzeugen beginnen',
  '还没有讲解的课件一打开就开始生成。已经有讲解的课件不会自己接着生成，等你在讲解面板点“继续”。':
    'Bei einem Dokument ohne Erklärungen beginnt das Erzeugen, sobald es geöffnet wird. Eines, das schon Erklärungen hat, wird nicht von selbst fortgesetzt: Klicken Sie im Erklärungsbereich auf „Fortsetzen“.',
  '打开课件后什么都不生成，等你在讲解面板点“开始”或“继续”。':
    'Nach dem Öffnen eines Dokuments wird nichts erzeugt, bis Sie im Erklärungsbereich auf „Starten“ oder „Fortsetzen“ klicken.',
  打开课件后生成全部页: 'Nach dem Öffnen eines Dokuments alle Seiten erzeugen',
  '翻到哪一页都不用等，但没看的页也会花费用。': 'Keine Wartezeit auf irgendeiner Seite, aber auch Seiten, die Sie nie ansehen, kosten Geld.',
  '按阅读进度生成，提前生成到当前页之后{n}页': 'Beim Lesen erzeugen, mit {n} Seiten Vorsprung vor der aktuellen Seite',
  提前生成的页数: 'Anzahl der im Voraus erzeugten Seiten',
  '只为读到的部分花费用。直接跳到后面的页时，需要先把中间的页补上，会等一会儿。':
    'Sie zahlen nur für den Teil, den Sie lesen. Springen Sie direkt zu einer späteren Seite, müssen zuerst die Seiten dazwischen erzeugt werden; das dauert einen Moment.',

  // Segments
  长课件分段: 'Abschnitte für lange Dokumente',
  '每次请求都要带上前面所有页的截图，页数多了会超出接口的大小限制，费用也越来越高。分段后，每讲完一页就让模型给这一页写一条概述；新的一段从这些概述开始，不再带前面的截图。':
    'Jede Anfrage muss die Screenshots aller vorherigen Seiten enthalten. Bei vielen Seiten überschreitet das die Größenbeschränkung der API, und die Kosten steigen immer weiter. Mit Abschnitten schreibt das Modell gleich nach der Erklärung einer Seite eine Zusammenfassung dazu; ein neuer Abschnitt beginnt mit diesen Zusammenfassungen statt mit den früheren Screenshots.',
  '给每页生成概述，一段最多{n}页':
    'Zu jeder Seite eine Zusammenfassung erstellen, höchstens {n} Seiten pro Abschnitt',
  每段的页数: 'Seiten pro Abschnitt',
  '新的一段开头附上前面最后{n}页的截图和讲解原文':
    'Jedem neuen Abschnitt die Screenshots und vollständigen Erklärungen der letzten {n} Seiten davor voranstellen',
  附上的页数: 'Anzahl der übernommenen Seiten',
  '一段到了页数上限、缓存过期或换了模型时，下一页开始新的一段，开头带上前面各页的概述。附上的几页让讲解在分段处接得上，填 0 则只带概述。模型需要其他页的细节时，会自己取回那一页的截图。':
    'Die nächste Seite beginnt einen neuen Abschnitt, wenn der aktuelle seine Seitenzahl erreicht hat, sein Cache abgelaufen ist oder ein anderes Modell übernimmt; der neue Abschnitt beginnt mit den Zusammenfassungen aller früheren Seiten. Die übernommenen Seiten sorgen dafür, dass die Erklärungen am Übergang anschließen; mit 0 werden nur die Zusammenfassungen übernommen. Braucht das Modell Einzelheiten einer anderen Seite, ruft es deren Screenshot selbst ab.',
  '整份课件始终是一次对话。大约 150 页以上的课件会因为请求过大而无法继续生成。':
    'Das ganze Dokument bleibt immer eine einzige Unterhaltung. Bei Dokumenten mit mehr als etwa 150 Seiten kann nicht weiter erzeugt werden, weil die Anfrage zu groß wird.',
  同时请求数: 'Gleichzeitige Anfragen',
  '这组配置同时发出的请求最多几个。讲解、问答、概述、翻译和问答查找都算在内，各个窗口合计；超出的请求排队等候。服务商限制得严就调小。讲解本身始终一页接一页。':
    'Wie viele Anfragen dieses Profil höchstens gleichzeitig sendet. Erklärungen, Antworten, Zusammenfassungen, Übersetzungen und die Suche in früheren Fragen zählen alle dazu, über alle Fenster hinweg; weitere Anfragen warten, bis sie an der Reihe sind. Verringern Sie den Wert, wenn der Anbieter Anfragen streng begrenzt. Die Erklärungen selbst entstehen immer Seite für Seite.',
  '修改从下一页起生效，已经生成的内容不变。':
    'Änderungen gelten ab der nächsten Seite; bereits Erzeugtes bleibt unverändert.',

  // Web tools
  联网工具: 'Web-Werkzeuge',
  网页搜索: 'Websuche',
  关闭: 'Aus',
  '{name} API Key': 'API-Schlüssel für {name}',
  '已保存，留空则不修改': 'Gespeichert; leer lassen, um ihn zu behalten',
  保存后将清除已保存的密钥: 'Der gespeicherte Schlüssel wird beim Speichern gelöscht',
  填入后才会向模型提供搜索工具: 'Erst mit einem Schlüssel erhält das Modell das Suchwerkzeug',
  '密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。':
    'Der Schlüssel liegt in der Anmeldeinformationsverwaltung des Systems und wird nicht in die Einstellungsdatei geschrieben. Suchbegriffe werden an diesen Suchdienst gesendet.',
  '已保存。密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。':
    'Gespeichert. Der Schlüssel liegt in der Anmeldeinformationsverwaltung des Systems und wird nicht in die Einstellungsdatei geschrieben. Suchbegriffe werden an diesen Suchdienst gesendet.',
  '每次搜索最多返回{n}条结果': 'Pro Suche höchstens {n} Ergebnisse',
  每次搜索最多返回的结果条数: 'Höchstzahl der Ergebnisse pro Suche',
  '每次要几条由模型决定，这里是上限。条数越多，占用的上下文和费用越多。':
    'Wie viele es jeweils anfordert, entscheidet das Modell; dies ist die Obergrenze. Mehr Ergebnisse belegen mehr Kontext und kosten mehr.',
  允许读取网页: 'Lesen von Webseiten erlauben',
  '模型可以打开搜索结果或你给出的网址，读取其中的文字（较长的页面只取开头）。只能访问公开的 http/https 网页，不能访问本机和内网地址。':
    'Das Modell kann Suchergebnisse oder von Ihnen genannte Adressen öffnen und deren Text lesen (bei längeren Seiten nur den Anfang). Erreichbar sind nur öffentliche http/https-Seiten, keine Adressen auf diesem Computer oder im lokalen Netzwerk.',
  '网页和搜索结果是不可信的内容，其中可能夹带诱导模型的文字，让它给出错误的回答，或再去访问别的网址。请留意模型联网后说的话。':
    'Webseiten und Suchergebnisse sind nicht vertrauenswürdige Inhalte. Sie können Text enthalten, der das Modell dazu verleitet, falsche Antworten zu geben oder weitere Adressen aufzurufen. Achten Sie darauf, was das Modell sagt, nachdem es das Web genutzt hat.',
  '开关这里的工具会改变发给模型的工具列表。对已经生成了一部分的课件，这会让已有的上下文缓存不再命中（前文按原价重新计费一次），并可能使模型丢失之前的思考内容；遇到后一种情况时会先询问你。':
    'Das Ein- oder Ausschalten der Werkzeuge hier ändert die Werkzeugliste, die an das Modell gesendet wird. Bei einem bereits teilweise erzeugten Dokument trifft der vorhandene Kontext-Cache dann nicht mehr (der bisherige Inhalt wird einmal erneut zum vollen Preis berechnet), und das Modell kann seine früheren Überlegungen verlieren; im letzteren Fall werden Sie vorher gefragt.',

  // Prompts
  提示词: 'Prompts',
  '修改从下一次请求起生效，已经开始的课件也一样。已有的讲解不会变。':
    'Änderungen gelten ab der nächsten Anfrage, auch für bereits begonnene PDFs. Vorhandene Erklärungen bleiben, wie sie sind.',
  系统提示词: 'System-Prompt',
  恢复默认: 'Standard wiederherstellen',
  '用户提示词（每页随截图一起发送）': 'Benutzer-Prompt (wird mit dem Screenshot jeder Seite gesendet)',
  '可以使用 {page}（当前页码）、{total}（总页数）和 {language}（讲解语言的名字）。':
    'Sie können {page} (die aktuelle Seitenzahl), {total} (die Gesamtzahl der Seiten) und {language} (den Namen der Sprache der Erklärungen) verwenden.',

  // Usage statistics
  '1月': 'Jan',
  '2月': 'Feb',
  '3月': 'Mär',
  '4月': 'Apr',
  '5月': 'Mai',
  '6月': 'Jun',
  '7月': 'Jul',
  '8月': 'Aug',
  '9月': 'Sep',
  '10月': 'Okt',
  '11月': 'Nov',
  '12月': 'Dez',
  全部模型: 'Alle Modelle',
  全部时间: 'Gesamter Zeitraum',
  全年: 'Ganzes Jahr',
  '{year} 年': '{year}',
  '{year} 年 {month} 月': '{month}/{year}',
  '确定清除 {model} 的全部用量统计吗？这个操作无法撤销。':
    'Die gesamte Nutzungsstatistik für {model} löschen? Das kann nicht rückgängig gemacht werden.',
  '确定清除所有模型的全部用量统计吗？这个操作无法撤销。':
    'Die gesamte Nutzungsstatistik aller Modelle löschen? Das kann nicht rückgängig gemacht werden.',
  '正在读取…': 'Wird geladen …',
  用量统计: 'Nutzung',
  '这台电脑上通过本程序发出的请求所用的 token 数，按接口返回的数字统计。':
    'Die Token, die Anfragen dieses Programms auf diesem Computer verbraucht haben, gezählt nach den Angaben der API.',
  模型: 'Modell',
  年份: 'Jahr',
  月份: 'Monat',
  总用量: 'Gesamtnutzung',
  今日: 'Heute',
  tokens: 'Token',
  '{model} · 共 {count} tokens': '{model} · insgesamt {count} Token',
  缓存命中率: 'Cache-Trefferquote',
  输入: 'Eingabe',
  输出: 'Ausgabe',
  其中缓存读取: 'davon aus dem Cache gelesen',
  其中缓存写入: 'davon in den Cache geschrieben',
  请求次数: 'Anfragen',
  '每日活动 · {year} 年': 'Tägliche Aktivität · {year}',
  少: 'Weniger',
  多: 'Mehr',
  '{date}：{count} tokens': '{date}: {count} Token',
  '{date}：没有用量': '{date}: keine Nutzung',
  '清除 {model} 的统计': 'Statistik für {model} löschen',
  清除所选模型的统计: 'Statistik des gewählten Modells löschen',
  清除全部模型的统计: 'Statistik aller Modelle löschen',

  // A profile that is signed in to ChatGPT
  'Anthropic（Messages）': 'Anthropic (Messages)',
  'OpenAI（ChatGPT 订阅）': 'OpenAI (ChatGPT-Abo)',
  '用自己的 ChatGPT 账号登录，请求计入 ChatGPT 付费订阅的额度，不需要 API key。走的是 OpenAI 的 Responses 接口；免费账号不能用。':
    'Anmeldung mit dem eigenen ChatGPT-Konto: Anfragen zählen zur Nutzung Ihres bezahlten ChatGPT-Abos, ein API-Schlüssel ist nicht nötig. Verwendet wird die Responses-API von OpenAI. Kostenlose Konten können sie nicht nutzen.',
  'ChatGPT 账号': 'ChatGPT-Konto',
  '保存设置后生效。不保存就离开设置，这次登录会被撤销。': 'Gilt, sobald die Einstellungen gespeichert sind. Wenn Sie die Einstellungen ohne Speichern verlassen, wird diese Anmeldung widerrufen.',
  '已登录：{account}': 'Angemeldet: {account}',
  已登录: 'Angemeldet',
  管理用量: 'Nutzung verwalten',
  退出登录: 'Abmelden',
  '正在等待浏览器里的登录…': 'Warte auf die Anmeldung im Browser…',
  '用 ChatGPT 登录': 'Mit ChatGPT anmelden',
  '登录在浏览器里完成，授权页会问是否允许 Digital Tutor 使用你的套餐额度。令牌保存在系统凭据管理器里，不会写入设置文件。用量和上限在 ChatGPT 的设置里查看和调整。':
    'Die Anmeldung erfolgt im Browser; dort fragt eine Zustimmungsseite, ob Digital Tutor Ihr Abo nutzen darf. Die Token werden in der Anmeldeinformationsverwaltung des Systems gespeichert und nicht in die Einstellungsdatei geschrieben. Nutzung und Limits werden in den ChatGPT-Einstellungen angezeigt und geändert.',
  '缓存由服务端自动完成，不能关闭，也不能改保留时间。程序按 30 分钟来分段和计时；实际保留多久，OpenAI 没有说明。':
    'Der Server speichert von selbst zwischen: Das lässt sich nicht abschalten, und die Aufbewahrungsdauer lässt sich nicht ändern. Die App rechnet für ihre Abschnitte und ihre Uhr mit 30 Minuten; wie lange der Zwischenspeicher wirklich hält, gibt OpenAI nicht an.',
}
