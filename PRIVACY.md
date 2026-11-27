# EduTrans 隐私说明

发布者：Techwind  
适用范围：本公开候选版  
更新日期：2026-11-22

## 本地处理和存储

扩展在浏览器本机读取用户操作的网页文字，在页面显示译文；PDF 文件在本机解析。网站开关、语言与服务设置、用户输入的 API Key、术语表及生词本保存在 `chrome.storage.local`，不是加密保险库。扩展包不预置开发者的密钥。用户可以在设置中删除配置或卸载扩展；第三方服务器的数据需联系对应服务商处理。

## 发送给翻译服务的数据

选择 Chrome 设备端翻译时，翻译由 Chrome 本机能力处理，语言包可能由 Chrome 下载。选择 Google 或 Microsoft 在线服务时，相应文字发送至该服务。使用用户配置的 AI 服务时，所选的网页文字、选中文字、输入框文字或字幕，及完成翻译所需的目标语言、网页标题、术语表和相邻翻译上下文可能发送到所选的服务商；摘要功能还会发送待摘要文本及标题。用户的 API Key 用于向所配置服务鉴权。服务商可能收取费用，并依据其自己的政策处理请求。

开启某网站的自动翻译后，该网站新打开的页面可在后台预译少量段落；此时选用在线服务可能在用户切换到标签页之前发送文字。可在扩展弹窗关闭该网站的自动翻译。启用多模型分工时，同一账户组内的已配置服务可能处理不同段落，可在设置关闭。

## PDF 与字幕

手动选择的 PDF 在本机读取。用户选择页范围、在线翻译服务并点击开始后，选定页和阅读过程中预译的下一页的文字会发送给所选服务商；扩展不会作为翻译请求的一部分发送 PDF 文件本身或文件名。通过在线 PDF 预览进入时，扩展会向原 PDF 地址重新请求文件，可能使用该网站的浏览器登录凭证；文件留在本机解析。本地 PDF 预览需要用户在扩展详情中开启文件网址访问。输出译文在页面内存中，用户可手动打印或保存。

YouTube 字幕功能按用户操作请求字幕地址并发送字幕文本至所选翻译服务。Chrome 浏览器及各服务商可能根据各自政策处理网络请求。

## 权限与用途限制

扩展使用网页访问权限读取用户选择翻译的网页及支持用户指定的翻译服务，使用本地存储保存设置，使用右键菜单提供翻译入口。此候选版没有开发者运营的遥测或固定翻译服务器。Techwind 对本扩展收到或处理的信息的使用和传输将遵守 Chrome Web Store 用户数据政策和 Limited Use 要求；不会将这些信息用于个性化广告。

建议不要通过公开问题提交 API Key、私人网页内容或含敏感信息的文档。发布时应在商店页面提供发布者的有效联系渠道，并将本说明发布到可公开访问的 HTTPS 地址。

---

# EduTrans Privacy Policy (English)

Publisher: Techwind  
Scope: Public Release (v0.4.8)  
Updated: 2026-11-28  
Contact: morningwind128@gmail.com

## Local Processing and Storage

EduTrans reads text from web pages that the user chooses to translate locally inside the browser and renders translations inline; PDF files are parsed locally on the user's device. Per-site toggles, language and service preferences, user-provided API keys, custom glossaries, and saved vocabulary items are stored exclusively in `chrome.storage.local` (which is not an encrypted vault). The extension package contains no pre-installed developer keys. Users can delete configurations in Settings or uninstall the extension at any time; data processed by third-party providers is governed by those providers' policies.

## Data Sent to Translation Services

When Chrome's built-in on-device translation is selected, translation runs locally inside Chrome (language packs may be downloaded by Chrome). When Google or Microsoft online services are selected, the text to translate is sent to that service. When a user-configured OpenAI-compatible HTTPS AI service is used, the selected web page text, selection, input text, or captions—along with the target language, page title, user glossary, and adjacent translation context needed for continuity—may be sent to the chosen provider; the page summary feature sends the page text and title to that provider. The user's API key is used solely to authenticate requests to the configured service.

When auto-translation is enabled for a website, newly opened tabs on that site may prefetch translations for a limited number of paragraphs in the background; when an online engine is selected, text may be sent before switching to that tab. Auto-translation can be turned off per site in the extension popup. Multi-model collaboration routes different paragraphs across configured models within the same account group and can be disabled in Settings.

## PDF and Subtitles

Manually selected PDF files are read and parsed locally. Only after the user chooses a page range, selects an online translation service, and clicks Start is the extracted text from selected pages (and the next prefetched page during reading) sent to the chosen provider; the extension does not upload the PDF binary file or filename as part of translation requests. When entering dual-column view from an online PDF tab, the extension fetches the PDF from its original URL (which may use the browser's session cookies for that site) and parses it locally. Local file PDF preview requires the user to opt in via Chrome's "Allow access to file URLs" setting. Translated output remains in page memory until printed or saved by the user.

The experimental YouTube subtitle feature requests caption tracks upon user action and sends caption text to the user's selected translation service.

## Permissions and Limited Use Compliance

EduTrans uses host permissions solely to read and translate pages chosen by the user, fetch user-opened online PDFs for local parsing, and connect to user-configured HTTPS translation endpoints; `storage` saves local settings, glossaries, and vocabulary; `contextMenus` provides right-click translation actions. This extension operates no developer-hosted telemetry, analytics, or backend relay servers. Techwind's use and transfer of information received from Chrome APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements; user data is never sold or used for personalized advertising or creditworthiness evaluation.
