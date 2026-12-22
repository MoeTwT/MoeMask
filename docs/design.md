# MoeMask 设计草案 · 01

> 这是长期设计草案。0.1.0 已交付的能力以 [README](../README.md) 为准。下文的 policy.example.json 用于讨论完整策略，不能直接导入。首版请使用[可导入示例](example-v1.json)。

**首版目标**是让用户知道一个网站用了哪套设置、什么仍然可见、遇到不兼容时如何撤销。先支持桌面版 Firefox 和 Chrome，分别生成 Manifest V3 包。移动端和商店签名另行评估。

## 1. 两种使用方式

| | 日常模式（默认） | 隔离模式（主动选择） |
| --- | --- | --- |
| 使用场景 | 在同一浏览器内按站点选偏好 | 尽量减少不同身份间的关联 |
| 配置 | 两个可重命名的分组，加单站例外 | 用户创建两个独立浏览器配置文件，各自选择所属组 |
| 未知网站 | 保留原生保护，弹窗提示归类 | 对可拦截的 HTTP(S) 顶层导航，默认阻止未明确允许的目标 |
| 账号、Cookie 和本地存储 | 延用浏览器现有分区，不额外隔离 | 依靠不同配置文件分离。避免复用账号、浏览器同步、相同的第三方登录和带标识的链接 |
| 使用限制 | 同一站点换组不会清除历史状态 | 不自动把 URL 转发给另一配置文件，不复制 Cookie，不自动重试 POST |

例如，日常组中的页面嵌入阅读组的视频播放器。按日常组规划该页的显示偏好，播放器的请求单独接受跟踪规则检查。点击播放器打开新标签后，重新判断顶层目标。在隔离模式中，如果该目标未获本配置文件许可，就中止这次导航。已经发出的请求不能撤回。

分组名称和成员由用户决定。域名归类不能证明服务器所在地、流量实际路径或网站是否可信。**允许访问不等于关闭保护**。分组规则永远不切换代理、DNS、WebRTC 或浏览器原生防护。

## 2. 先处理哪些风险

| 风险 | 首选措施 | 仍可能泄露什么 |
| --- | --- | --- |
| 网站通过登录和共享状态关联身份 | 独立配置文件、不同账号，保留浏览器原生分区和跟踪防护 | 同一手机号、支付资料、链接参数、操作时间 |
| 网络路径变化、WebRTC 额外暴露地址 | 独立控制 WebRTC，敏感环境用操作系统防火墙限制非预期出口并测试断线 | 网站可见出口 IP。扩展无法兜底 DNS、IPv6、预连接、QUIC、其他进程或流量时序 |
| 脚本收集罕见设备特征 | 避免罕见组合，优先使用浏览器原生统一化，明确列出未覆盖面 | 渲染、字体、Worker、硬件与协议特征仍可参与关联 |
| 扩展自身泄露浏览活动 | 离线匹配、无遥测、最小权限、默认不记日志 | 本机可访问扩展存储的人可能读取用户规则。导出文件包含域名 |
| 规则更新影响访问范围 | 首版随包发布，订阅只能提供分组建议 | 错误归类仍可能影响显示或工作流程 |

面临高强度定向识别时，优先使用经过专门设计和审计的隐私浏览环境。不要依赖一组自定义参数获得匿名性。两套固定而稀有的组合也可能分别成为长期跟踪标识。

## 3. 规则如何决定结果

[配置样例](policy.example.json)中，`personal`、`reading` 是分组 ID，`template` 是偏好模板 ID。`base: browser` 表示未声明的值保持原样。语言是期望值，支持与否由浏览器适配层单独报告。示例采用保留域名，不代表推荐用户搭配特定语言或字体。

1. 只对 HTTP(S) 顶层 URL 归类。用标准 URL 解析器取 hostname，处理大小写、IDN、端口、尾点和 IP。不要在整个 URL 上搜索域名。内部页面、受限页面和无法解析的输入要单列为未覆盖。
2. 用户精确主机 > 用户最长子域规则 > 内置精确主机 > 内置最长子域规则 > 未知。`subdomains` 仅匹配点分隔的子域，不含根域。IP 只允许精确匹配。导入时使用含私有域的 [Public Suffix List](https://publicsuffix.org/learn/) 拒绝公共后缀和已知托管根域泛匹配。
3. 胜出规则可引用完整模板，否则取组默认值。校验重复 ID、相同优先级冲突、缺失引用、非法参数和规则数量上限。拒绝整批错误更新，保留上次有效版本。没有可用版本时，日常模式回到原生，隔离模式不新增放行。
4. 隔离模式另查本地精确主机允许列表，分组和允许目标须同时匹配。样例只区分主机，不区分端口，HTTP 与 HTTPS 均计入。需要更窄范围时另加协议和端口限制。内置规则或订阅不可自行添加放行项。
5. 每次顶层重定向重新判断目标。文档提交后绑定规则版本和文档标识，更新后提示刷新。在隔离模式下新限制立即用于后续导航。处理回退缓存恢复、弹窗、标签复用和权限撤销，避免沿用旧文档状态。

[匹配用例](policy.cases.json)的 `allowIn` 给出允许该顶层导航的隔离配置文件，`null` 表示均不允许。比如 `ads.home.example` 命中用户子域规则 L2，优先于内置精确规则 B1，但不在任何允许列表中。测试只定义规则决策，无法证明浏览器真的阻断了网络请求。

## 4. 哪些参数值得做

| 用户想设置的项目 | 实现路线 | 应向用户说明的边界 |
| --- | --- | --- |
| 固定字体 | 首版按站注入预设 CSS 字体族，保留图标字体、代码块及用户样式，提供一键恢复 | 仅影响显示。字体枚举、字形测量、Canvas 和网页字体仍可能暴露真实环境 |
| 系统语言、时区 | 优先在独立配置文件设置浏览器语言。按站语言实验同时检查 Accept-Language、navigator.languages、Intl、日期和 Worker | 请求头、脚本语言、系统区域和时区分别显示。不能修改操作系统语言 |
| 屏幕分辨率 | 提供常见窗口尺寸建议或用户主动调整窗口，记录视口与目标差异 | screen、可用区域、DPR、缩放、媒体查询、多显示器不能靠改一个值统一 |
| 浏览器识别、系统类型 | 保留真实引擎。仅在兼容实验中联合检查 UA、Client Hints、navigator.platform、Worker 和特性检测 | 无法把 Firefox 变成 Chrome，也不能统一 TLS、图形栈和字体渲染 |
| CPU、内存、触控、图形与音频 | 默认原生。高级页分列 hardwareConcurrency、deviceMemory、maxTouchPoints、WebGL、Canvas、Audio 的支持状态 | 部分属性不存在。避免补出独有属性、逐请求随机值和可长期识别的独特噪声 |
| WebRTC | 单独的配置文件级选项，见下表 | 站点规则不能临时解除该限制 |

**高级模板的保存与生效分开。** 允许未来为单站保存语言、屏幕、浏览器、平台、硬件目标。适配器逐项返回「原生 / 已应用 / 部分覆盖 / 未授权 / 不支持 / 待刷新」。读回设置只能证明设置值，不能证明网站无法识别用户。对已开启 Firefox 原生抗指纹的配置，优先保留原生行为，跳过冲突覆盖。

| WebRTC 操作 | Firefox | Chrome |
| --- | --- | --- |
| 保持原状（初始） | 不写入 | 不写入 |
| 限制非代理 UDP | 可选择 `webRTCIPHandlingPolicy`，须验证无代理情况 | `disable_non_proxied_udp`，仍可能建立其他连接 |
| 更严格 | `peerConnectionEnabled=false` 禁用 RTCPeerConnection，通话可能失效。需要保留通话时可另测 `proxy_only` | 普通扩展没有等效总开关。需要完全禁用时明确提示能力不足 |

用户主动启用时申请 `privacy`，检查 `levelOfControl`、写入后读回、监听外部变化。恢复时只清除本扩展施加的覆盖，避免改写其他扩展或管理员策略。切换标签不改变设置。现有连接需另行验证，提示关闭相关页面再复测。摄像头和麦克风授权单独管理。

## 5. 双浏览器实现

- **共用层**负责规则校验、归类、模板选择和状态解释。只处理规范化主机和文档上下文。浏览器适配器负责权限、规则下发和实际能力检测。弹窗展示「当前主机 → 命中规则 → 目标模板 → 实际状态」，提供改组、临时停用显示偏好、恢复默认和查看遗漏项。
- **后台**分别生成 Chrome MV3 的 `background.service_worker` 和 Firefox MV3 的 `background.scripts`。在后台重启时从 `storage.local` 恢复有效版本并核对已安装规则。不要仅靠内存里的 tabId 作决定。
- **顶层导航**优先用预装的 declarativeNetRequest（DNR）规则。隔离模式默认阻止可覆盖的 HTTP(S) `main_frame`，以更高优先级仅放行本地精确主机。避免 `allowAllRequests` 连带放行子资源。`requestDomains` 包含子域，精确主机要用受约束、经过转义的 URL 条件并验证端口和尾点。超出规则配额或编译失败时保留旧版，首次安装不成功就显示隔离未启用。
- **第三方资源**按目标域独立拦截已知跟踪请求。页面偏好尽量跟随顶层文档。Chrome 145+ 支持 DNR `topDomains`，没有关联顶层框架时可能回退到请求发起域。旧版及 Firefox 不依赖这一能力。`initiatorDomains` 不能代表任意深度的顶层来源。无法判定时保留原生并提示部分覆盖。
- **请求头和脚本**放到实验阶段。Chrome 使用预装 DNR `modifyHeaders`，Firefox 可另评估阻塞式 webRequest。需要目标域权限，非导航请求通常还需要发起域权限。异步读取配置可能晚于首个请求或首段脚本。提前注册随包分发的 `document_start` 脚本仍不能覆盖所有上下文。MAIN 世界可能被页面读写，禁止传入完整规则、身份标识或特权命令。
- **更新与权限**默认不申请全部网站访问权。手动操作优先 `activeTab`，持久字体按域申请 `scripting` 和必要的站点权限。DNR 拦截与改头的权限分开说明。不开远程代码、浏览器同步、自动遥测或访问日志。后续如有订阅，必须由用户开启，限定为签名数据，验证来源、版本、有效期、大小和结构，防重放。更新方可能看到下载 IP 和时间，禁止附带当前网站或实例 ID。

## 6. 实施顺序与发布门槛

| 阶段 | 可交付成果 | 必须通过的检查 |
| --- | --- | --- |
| M0 规则规范 | 配置样例、决策用例、自动验证与发布流程 | 规则优先级、IDN、伪后缀、未知站点、显式允许、无源码拒绝发布 |
| M1 首个可安装版本 | 本地规则编辑器、弹窗、双浏览器构建、WebRTC 控制、字体偏好 | 两组同时打开不互相影响。权限撤销、重启、设置被接管时 UI 如实显示。验证空闲和浏览时扩展无额外上报 |
| M2 隔离模式 | 双配置文件引导、严格顶层允许列表、本地诊断页 | 冷启动、跨组 302、弹窗、POST、恢复页面、规则更新和超额失败。检查被阻止的目标服务器是否收到请求 |
| M3 高级兼容实验 | 按站语言与其他参数的分项能力报告 | 只有通过以下观测的字段才能标为已应用。首请求或 Worker 不一致时标记部分覆盖，允许回退 |

**实测设计**。在受控测试环境中使用两个顶层站和同一第三方站，记录服务器首请求、首段脚本、嵌套跨源 iframe、空白框架、srcdoc、沙箱、Dedicated / Shared / Service Worker 的可见值。比较无扩展、日常模式、两个独立配置文件三组，覆盖登录、视频会议与验证码。分别检查 Cookie、IndexedDB、缓存以及浏览器原生分区。

在受控网络下分别测试正常连接、网络切换与断开。核查 STUN、TURN、IPv4、IPv6、DNS、预连接、UDP、TCP 和 QUIC 的实际出口。将浏览器设置、扩展规则和系统防火墙的效果分别记录。一次没有发现额外地址，不能推断所有环境均安全。测试仅使用虚构账号和测试域名。

## 7. 开发依据

- [Chrome Privacy](https://developer.chrome.com/docs/extensions/reference/api/privacy) · [Firefox privacy.network](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/privacy/network)
- [Chrome DNR 条件和限制](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-RuleCondition) · [Firefox DNR 权限](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/declarativeNetRequest)
- [后台脚本差异](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background) · [内容脚本](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/content_scripts) · [WorkerNavigator](https://developer.mozilla.org/en-US/docs/Web/API/WorkerNavigator)
- [Firefox 状态分区](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/State_Partitioning) · [Firefox 增强型跟踪保护](https://support.mozilla.org/en-US/kb/enhanced-tracking-protection-firefox-desktop) · [UA Client Hints](https://developer.mozilla.org/en-US/docs/Web/API/User-Agent_Client_Hints_API)
