# <img src="extension/common/icons/48.png" width="36" alt=""> MoeMask

为网站或分组固定浏览器标识、操作系统、屏幕、时区、硬件参数、字体和请求语言。配置保存在本机，WebRTC 由浏览器配置文件统一管理。

**桌面测试版** · Chrome 120+ / Firefox 140+ · 不需要账号，无遥测，无远程规则下载。

## 安装

使用对应浏览器的 ZIP。可从 [最新版本](https://github.com/MoeTwT/MoeMask/releases/latest) 或成功的 [Actions](https://github.com/MoeTwT/MoeMask/actions) 运行中获取，也可在仓库根目录执行 `python3 scripts/package.py` 生成到 `dist/`（需要 Python 3.12 和 Node.js 24）。若下载的是 Actions 产物，先解压外层压缩包。

- **Chrome** 解压 `MoeMask-chrome-<版本>.zip` 到一个保留的位置，打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。另提供项目密钥签名的 CRX，能否直接安装取决于平台与浏览器策略。
- **Firefox** 打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择 `MoeMask-firefox-<版本>.zip`，也可以选择解压后的 `manifest.json`。**退出 Firefox 后需重新载入**，建议先导出配置。标准版永久安装需要 Mozilla 签名。

## 两分钟上手

1. 打开普通网页，点击工具栏里的猫耳面具。选择「日常」或「阅读」，按浏览器提示授予当前主机访问权限。未配置网站保留原有设置。
2. 打开设置，展开分组的「指纹偏好」，选择需要固定的参数，保存分组。在站点规则中可以逐项选择「跟随分组」、单独的值或原生值。例如把「阅读」设为 8 线程，再单独为一个网站选择 4 线程。**保存、改组、撤销授权或恢复原生后，请刷新已打开的网页。**
3. 精确主机优先于子域规则，子域按最长匹配选择。比如为 `example.org` 添加子域规则，再把 `login.example.org` 单独设为「原生」，登录页就不套用分组。子域规则不包含根域，但浏览器的通配授权会覆盖根域。
4. 在 WebRTC 区域可限制非代理 UDP，Firefox 另可关闭网页对等连接。改变设置可能影响会议或通话，选择「浏览器管理」可撤销扩展的设置。该选项作用于整个浏览器配置文件。

可以导入[示例配置](docs/example-v1.json)试用。导入会覆盖现有分组和规则，建议先导出备份。导入不会自动授予权限。授权单独管理，删除规则后仍可在设置中撤回。

## 指纹偏好的覆盖范围

新选项默认保持原生。0.1 版导出的配置仍可导入。浏览器标识和系统使用联动预设，只选一个时，根据当前桌面环境推断另一个。要固定完整组合，请同时选择两者。弹窗可查看每项的目标值。已注册表示浏览器接受了脚本规则，网页仍可能读取其他环境信息。

| 偏好 | 已覆盖 | 仍可能暴露或保持原生 |
| --- | --- | --- |
| UA 和系统 | Chrome 158 或 Firefox 161，搭配 Windows、macOS、Linux。修改顶层导航 User-Agent 和顶层页面 navigator 的主要标识 | 浏览器内核、Client Hints、子资源请求、Worker、嵌入框架 |
| 屏幕分辨率 | 10 种尺寸，修改 screen 的宽高与可用宽高 | 窗口、视口、CSS 媒体查询、DPR |
| 显示时区 | 16 个选项，覆盖默认 Intl.DateTimeFormat、Date 常用本地读取和格式化、时差及夏令时 | 显式时区、时间戳和 UTC 不变。本地日期解析、按年月日构造和本地 setter 仍用原时区，日历页面可能出现偏差 |
| 硬件参数 | 逻辑处理器数、设备内存、最大触控点数 | 仅覆盖浏览器已有接口。Firefox 通常没有 deviceMemory。GPU、实际性能和触控能力不变 |
| 字体和语言 | 顶层正文样式和主导航 Accept-Language | 已安装字体、JavaScript 语言、网站账号偏好 |

这些修改可被页面检测到，少见组合可能更容易被识别。需要避免兼容问题时，优先使用原生值。此版本只支持普通 HTTP 与 HTTPS 顶层网页。浏览器受限页面、缓存恢复和站点自身脚本可能影响结果。

## 隐私和权限

| 权限 | 用途 |
| --- | --- |
| storage | 本地保存配置。导出文件含域名，分享前请检查 |
| activeTab | 打开弹窗时识别当前网站 |
| scripting | 为已授权的页面预注册随包的指纹脚本，应用和撤销字体样式 |
| declarativeNetRequestWithHostAccess | 在已授权的主导航请求中设置语言和 UA |
| HTTP / HTTPS 主机访问（按需） | 对选定主机或子域持续应用规则，覆盖所有端口 |
| privacy（按需） | 读取、设置及恢复 WebRTC 策略 |

本扩展不上传访问记录。Chrome 的限制非代理 UDP 模式仍允许部分连接。

**分组不会分离 Cookie、登录身份或 IP。** 需要隔离不同身份时，建议使用独立浏览器配置文件并分开登录。

## 开发

[设计与后续计划](docs/design.md) · [验证与发布](docs/release.md) · [提交问题](https://github.com/MoeTwT/MoeMask/issues)

反馈时请用虚构域名和脱敏后的设置复现，避免附上浏览记录、账号、Cookie 或完整配置备份。

项目代码使用 [MIT 许可证](LICENSE)。随包的 [Public Suffix List 数据](extension/common/psl.js) 遵循 [MPL 2.0](extension/common/PSL-LICENSE.txt)，用于拒绝对公共后缀或多租户托管根域的通配授权。
