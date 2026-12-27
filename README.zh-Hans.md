# Digital Tutor

[English](README.md) | 简体中文

左边是 PDF 课件，右边是 AI 讲解：Digital Tutor 是一个桌面应用，陪你一页一页读课件。翻到一页，模型就看着这一页的截图讲给你听；有不懂的地方，可以针对当前这一页继续提问。

## 功能

- **逐页讲解**：每一页都会讲它在说什么、为什么重要、和前面的内容有什么联系。公式会逐个解释符号，图表会说明怎么读。可以一次生成全部页，也可以只提前生成接下来的几页。默认要按下开始才会生成，不会自动开始花钱。
- **针对某一页提问**：每一页都有自己的问答记录。选中讲解里的一段文字，可以直接引用它来提问。
- **长课件也能讲**：课件很长时，前面的页会压缩成简短的概述，请求不必每次都带上所有页。模型需要细节时，可以自己调出某一页的截图来看。
- **笔记**：每份课件配一个 Markdown 笔记文件。你可以自己编辑，也可以让模型来整理。模型对笔记的每一处修改都要先经过你批准才会写入。笔记里的页码链接点一下就能跳到对应的页。
- **课件翻译**：借助 [MinerU](https://mineru.net) 识别页面版面，把页面上的文字翻译后叠在原来的位置上，随时可以切回原文。MinerU 可以用官方的在线服务，也可以装在自己电脑上运行。
- **联网**（可选）：可以用模型自带的搜索，也可以接 Tavily 或 Brave 搜索，还能让模型读取网页。回答里会注明出处。
- **多家模型**：支持 Anthropic Messages、OpenAI Chat Completions、OpenAI Responses 和 Gemini Interactions 这几种接口。可以保存多组配置，自定义接口地址，适合各类兼容网关。也可以用自己的 ChatGPT 账号登录，直接使用 ChatGPT 付费订阅的额度，不需要 API Key。支持提示缓存，会统计 token 用量；接口返回了费用时，也会显示这次回答的花费。
- **界面语言**：简体中文、English、Deutsch。讲解用的语言可以单独设置。
- **提示词可改**：系统提示词、每页的提示词和翻译提示词都可以在设置里修改。

## 安装

在 [Releases](https://github.com/Steve-Li-1998/Digital-Tutor/releases) 页面下载 Windows 安装包（`.exe`）。目前只提供 Windows x64 版本。

第一次打开时，在设置里填好要用的接口和 API Key 就可以开始了。要用 ChatGPT 订阅，把接口类型选成“OpenAI（ChatGPT 订阅）”，在那里登录即可：不需要 API Key，免费的 ChatGPT 账号不能这样用。

## 数据放在哪里

- **API Key 和 ChatGPT 登录的令牌**：存在操作系统的凭据管理器里，不会写进任何文件。
- **设置和用量记录**：存在应用的用户数据目录里（`settings.json`、`usage.jsonl`）。
- **每份课件的讲解记录和笔记**：放在课件旁边的 `.tutor/<课件名>/` 文件夹里，例如 `C:/course/Lecture 3.pdf` 对应 `C:/course/.tutor/Lecture 3/`。其中笔记是普通的 `notes.md`，用任何编辑器都能打开。

课件的页面截图会发给你选择的模型服务商。只有在你使用 MinerU 在线服务时，整份 PDF 才会上传到 MinerU。

## 许可证

Copyright (C) 2026 Hao Li

本程序以 [GNU Affero General Public License 第 3 版](LICENSE)（仅限第 3 版，AGPL-3.0-only）发布，详见 [COPYRIGHT](COPYRIGHT)。随程序分发的第三方软件及其许可证，列在打包时生成的 `THIRD-PARTY-LICENSES.txt` 里。
