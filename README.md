# <img src="extension/common/icons/48.png" width="36" alt=""> MoeMask

使用本地规则管理网站的字体和请求语言，集中控制 WebRTC。支持桌面版 Chrome 与 Firefox。

**0.1.0 开发测试版** · Chrome 120+ / Firefox 140+ · 不需要账号，无遥测，无远程规则下载。

## 安装

使用对应浏览器的 ZIP。可从已发布的 [Releases](https://github.com/MoeTwT/MoeMask/releases) 或成功的 [Actions](https://github.com/MoeTwT/MoeMask/actions) 运行中获取，也可在仓库根目录执行 `python3 scripts/package.py` 生成到 `dist/`（需要 Python 3.12 和 Node.js 24）。若下载的是 Actions 产物，先解压外层压缩包。

- **Chrome** 解压 `MoeMask-chrome-0.1.0.zip` 到一个保留的位置，打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。
- **Firefox** 打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择 `MoeMask-firefox-0.1.0.zip`，也可以选择解压后的 `manifest.json`。**退出 Firefox 后需重新载入**，建议先导出配置。标准版永久安装需要 Mozilla 签名。

## 两分钟上手

1. 打开普通网页，点击工具栏里的猫耳面具。选择「日常」或「阅读」，按浏览器提示授予当前主机访问权限。未配置网站保留原有设置。
2. 打开设置，修改两个分组的名称、字体与语言。也可为一个站点单独选择偏好。语言仅修改顶层导航的 `Accept-Language`，请刷新后查看，网站也可能优先采用账号偏好。
3. 精确主机优先于子域规则，子域按最长匹配选择。比如为 `example.org` 添加子域规则，再把 `login.example.org` 单独设为「原生」，登录页就不套用分组。子域规则不包含根域，但浏览器的通配授权会覆盖根域。
4. 在 WebRTC 区域可限制非代理 UDP，Firefox 另可关闭网页对等连接。改变设置可能影响会议或通话，选择「浏览器管理」可撤销扩展的设置。该选项作用于整个浏览器配置文件。

可以导入[示例配置](docs/example-v1.json)试用。导入会覆盖现有分组和规则，建议先导出备份。导入不会自动授予权限。授权单独管理，删除规则后仍可在设置中撤回。

## 隐私和权限

| 权限 | 用途 |
| --- | --- |
| storage | 本地保存配置。导出文件含域名，分享前请检查 |
| activeTab | 打开弹窗时识别当前网站 |
| scripting | 对已授权的顶层页面应用和撤销字体样式 |
| declarativeNetRequestWithHostAccess | 在已授权的主导航请求中设置语言 |
| HTTP / HTTPS 主机访问（按需） | 对选定主机或子域持续应用规则，覆盖所有端口 |
| privacy（按需） | 读取、设置及恢复 WebRTC 策略 |

本扩展不上传访问记录。字体偏好仅改变部分正文样式，不能隐藏系统字体。请求语言不会改变 JavaScript 语言、时区或系统设置。Chrome 的限制非代理 UDP 模式仍允许部分连接。浏览器内部页面和受限制的网站无法保证生效。

**分组不会分离 Cookie、登录身份、IP 或硬件指纹。** 需要隔离不同身份时，建议使用独立浏览器配置文件并分开登录。首版没有实现导航允许列表、UA、屏幕、系统类型或硬件参数覆盖。

## 开发

[设计与后续计划](docs/design.md) · [验证与发布](docs/release.md) · [提交问题](https://github.com/MoeTwT/MoeMask/issues)

反馈时请用虚构域名和脱敏后的设置复现，避免附上浏览记录、账号、Cookie 或完整配置备份。

项目代码使用 [MIT 许可证](LICENSE)。随包的 [Public Suffix List 数据](extension/common/psl.js) 遵循 [MPL 2.0](extension/common/PSL-LICENSE.txt)，用于拒绝对公共后缀或多租户托管根域的通配授权。
