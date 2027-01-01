# Digital Tutor

English | [简体中文](README.zh-Hans.md)

PDF courseware on the left, AI explanation on the right. Digital Tutor is a desktop app that reads lecture slides with you, one page at a time. Turn to a page and the model looks at it and explains it; ask about whatever is unclear, and the question is about the page you are on.

## Features

- **Page-by-page explanations**: what each page says, why it matters, and how it ties to what came before. Every symbol in a formula is explained, and you are told how to read the charts. Explain the whole PDF at once, or only the next few pages ahead of you. Nothing is generated, and nothing is spent, until you press start.
- **Questions about a page**: every page has its own thread of questions. Select a passage of the slides or of an explanation to quote it in a question: a quote says which page it is from, several can be gathered for one question, and they stay when you turn the page.
- **Spoken lessons**: have the model teach you aloud. It turns the pages itself, points, frames things and draws lines on the slides with a laser pointer (a line grows as the words along it are spoken), and writes on a board what the slides do not show, where what it has just written and what it points at stay lit; a speech service reads out what it says, and the text appears in time with the sound. Speak up or type at any time to ask (pictures can be pasted or dropped into what you type, and passages selected on the slides, the board or the transcript can be quoted in it), and switch on a laser pointer of your own to show it what you mean, on the slides or on the board, while you speak. The reading can be muted: the text still appears at the pace of reading, and the speech service is no longer called. While a lesson is paused nothing is read and you are not listened to; a typed question takes it up again. Earlier lessons can be taken up where they stopped: pick one and it opens paused, with its board and transcript to read, and the model is asked nothing until you have it go on or ask something. Speech is spoken and heard by Alibaba Cloud Model Studio, Volcengine (Doubao speech), ElevenLabs, Azure AI Speech or MiniMax.
- **Long courseware**: when a PDF is long, the earlier pages are condensed into short summaries, so a request need not carry every page. When the model needs the details, it looks at the page again by itself.
- **Notes**: every PDF has a Markdown notes file. Edit it yourself, or have the model organise it: each change the model makes is shown to you and written only once you approve it. Page links in the notes jump to the page.
- **Translating the slides**: [MinerU](https://mineru.net) reads the layout of the pages, and the translated text is laid over the original where it stood. Switch back to the original at any time. Use MinerU's online service, or run it on your own computer.
- **Web access** (optional): the model's own search, or Tavily or Brave, and the model can read web pages. Answers cite their sources. With DeepSeek through the Responses API, the model's own search is DeepSeek's; DeepSeek decides turn by turn whether the model gets it, so where a search must happen, Tavily or Brave is the surer choice.
- **Several providers**: the Anthropic Messages, OpenAI Chat Completions, OpenAI Responses and Gemini Interactions APIs. Keep several profiles, each with its own endpoint, so compatible gateways work too. Or sign in with your ChatGPT account and use your paid ChatGPT subscription in place of an API key. Prompt caching is supported; token usage is counted, and the cost of an answer is shown where the endpoint reports it.
- **Interface languages**: English, Deutsch and 简体中文. The language of the explanations is set apart from the interface's.
- **Your own prompts**: the system prompt, the prompt sent with each page, the translation prompt and the lesson prompt can all be changed in the settings.

## Installation

Download the app from [Releases](https://github.com/Steve-Li-1998/Digital-Tutor/releases). It is built for x64 computers only.

- **Windows**: the installer (`.exe`).
- **Linux**: the AppImage. Allow it to run (`chmod +x Digital-Tutor-*.AppImage`), then start it. It has been tried far less than the Windows version. Keys are kept through the desktop's Secret Service, so a keyring such as GNOME Keyring or KWallet has to be running. On systems that restrict unprivileged user namespaces (Ubuntu 24.04 and later), the AppImage may only start with `--no-sandbox`.

On first start, enter the API you use and its key in the settings, and you are ready. To use a ChatGPT subscription, choose “OpenAI (ChatGPT subscription)” as the API type and sign in there: no key is needed, and a free ChatGPT account cannot be used this way.

A spoken lesson also needs an account with a speech service (Alibaba Cloud Model Studio, Volcengine, ElevenLabs, Azure AI Speech or MiniMax) and two sizes at which a lesson is condensed, all entered under “Spoken lesson” in the settings. Accounts are kept in a list like the API profiles: add one, choose its service and enter its key (Azure also asks for the region of the resource). Several can be saved, also several of the same service. Below the list you choose which account reads aloud and which listens (they may be two different ones), and with them the model and the voice; with Azure the voice alone says what reads aloud, and what you enter for listening is the language. MiniMax understands what you say only once you have stopped, so no text appears while you speak. Where a service allows only so many requests a minute (each sentence read out is one request), tick “Limit the requests to read out” in that account and enter the most it may send a minute: at the limit, the sentences that follow wait a moment instead of being refused and going without their sound. The lesson is still taught by the text model you chose: the speech service only reads aloud and listens, and bills its own use separately.

## Where your data is kept

- **API keys, the keys of speech services, and the tokens of a ChatGPT sign-in**: in the operating system's credential store, never in a file.
- **Settings and usage records**: in the app's user data folder (`settings.json`, `usage.db`).
- **Explanations, lessons and notes of each PDF**: in a `.tutor/<name of the PDF>/` folder beside the PDF. For `C:/course/Lecture 3.pdf` that is `C:/course/.tutor/Lecture 3/`. The notes are a plain `notes.md` that any editor opens.

Images of the pages are sent to the model provider you choose. The whole PDF is uploaded to MinerU only when you use MinerU's online service. In a spoken lesson, the text the model has read out and the sound of what you say are sent to the speech service you chose; the microphone is open only while a lesson goes on, and sound is sent only while you are heard to speak.

## License

Copyright (C) 2026 Hao Li

This program is released under the [GNU Affero General Public License, version 3](LICENSE) (version 3 only, AGPL-3.0-only); see [COPYRIGHT](COPYRIGHT). The third-party software distributed with it, and the licenses it comes under, are listed in `THIRD-PARTY-LICENSES.txt`, which is written when the app is packaged.
