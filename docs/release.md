# 验证与发布

[GitHub Actions 工作流](../.github/workflows/verify-release.yml) 在分支推送、PR 和手动运行时验证代码。推送到 main 或在 main 手动运行时，验证通过后继续签名和发布。普通分支与 PR 只执行验证并上传测试 ZIP。无需手动创建标签。

## 本地验证

需要 Node.js 24、Python 3.12 和 Git。从仓库根目录执行以下命令。打包输出目录必须是新目录，已有产物请先移走。

```bash
git ls-files -z -- '*.js' '*.mjs' '*.cjs' | xargs -0 -r -n 1 node --check
git ls-files -z -- '*.json' | xargs -0 -r -n 1 python3 -m json.tool > /dev/null
node --test
python3 -m unittest discover -s tests -v
python3 scripts/package.py
```

安装与功能验证需要当前版 Chrome、Firefox 及匹配的 ChromeDriver 和 GeckoDriver。使用独立虚拟环境安装测试依赖。扩展本身没有这些依赖。

```bash
python3 -m pip install selenium==4.55.0
python3 scripts/smoke.py
```

默认打包并测试两个浏览器。单独验证时，给打包和测试命令都加上 `--browser chrome` 或 `--browser firefox`。

脚本用全新的临时配置文件分别加载两个包，检查设置页、弹窗、默认权限和后台通信。在本地回环测试页比较 HTTP 请求的 UA 与首段内联脚本读取的 UA，同时测试平台、屏幕、时区、硬件偏好、分组继承、站点覆盖、页面字体和恢复行为，并测试 WebRTC 设置的写入和撤销。另外验证设备提示头、Worker、画布、WebGL 和离线音频限制，检查同源子页面的首段脚本、跨源框架拦截、分组严格模式与网站原有的图片安全策略。

两个回环主机使用相同画布、音频和可用的 WebGL 输入。验证原生与固定读数不同、刷新后可重复、按网站分开和按分组共享。浏览器跨站编码的 PNG 字节可能不同，分组比较依据像素。检测中心验证主动触发、已授权页面与扩展环境、重复采样和清空结果。无头环境没有原生 WebGL 时跳过对应读数比较，发布前还应在具备 WebGL 的环境复测。

测试还会只设置操作系统，检查导航、fetch 和匹配框架的 UA 设备提示，以及页面语言与请求语言的一致性。回环页面验证同源连接限制、静态阅读的脚本阻止和原有安全策略。另在回环地址上模拟独立域名，验证整域规则、深层子域、域名文件导入及跨域资源实际携带的 UA 和语言。

Firefox 在测试配置中允许可选权限提示自动通过。Chrome 无头模式不能确认系统授权弹窗，因此另用一份只为回环主机、回环测试域名及隐私设置预授权的临时副本做功能测试。第三方拦截另用独立配置文件，Chrome 仅在该临时副本中预授予 HTTP 和 HTTPS 全站权限及 webRequest。测试使用本地服务器核对跨站请求被拦截、直接访问和同站请求保留、例外和关闭恢复请求。还会验证第三方脚本与嵌入页限制、配对例外、请求分析和跨来源自动停止。原始 ZIP 不被修改。可用 `CHROME_BIN` 和 `FIREFOX_BIN` 指定浏览器路径。

v0.5.0 起还在临时配置中验证模板预览与取消、跨组链接确认与停用、浏览器内核检查和已有同源框架对照。Firefox 容器需在开启容器的非隐私窗口单独验证。

普通分支与 PR 的 `release-bundles` 包含两个 ZIP，验证任务不接触签名密钥。发布时 `release-bundles` 只包含 Chrome 构建，Firefox 单独上传为 `firefox-bundle`。每个浏览器的签名任务只使用自己的凭据。工作流中间产物均保留 3 天。

若使用 web-ext 检查 Firefox 包，请用 `web-ext lint --self-hosted`。本项目采用非公开签名和自托管更新。公开商店模式不允许自行指定更新地址。

## 扩展源码约定

打包器使用 Node.js 将内置预设和 scripts/inject 下的函数生成到包内 profiles/，无需安装前端依赖。每个文件只传入固定值，禁止执行用户提供的代码或把完整规则集带进页面。请加载构建产物。每个 ZIP 的根目录由共享文件和一个浏览器目录合并而成，同名文件、隐藏文件、符号链接和未列入允许清单的文件类型会导致构建失败。

```text
extension/
  common/                 共享 JS、HTML、样式、图标和本地规则
  chrome/manifest.json    MV3，background.service_worker 指向包内脚本
  firefox/manifest.json   MV3，background.scripts 指向包内脚本
```

静态检查覆盖本地文档链接、JS 语法、JSON 解析、清单基本结构、主要资源引用、版本号和 ZIP 可重复性。自动化测试无法证明完整的隐私效果或商店合规性。发布前还需按场景手动核验，见[验收计划](design.md)。

## Chrome 签名

在 GitHub Actions 的仓库 Secrets 中设置 `CRX_PRIVATE_KEY`。支持 Chrome 生成的未加密 RSA 私钥 PEM 全文（保留换行）或整份 PEM 文件的 Base64 编码。不要将私钥提交到仓库、粘贴到工单或打印到日志中。妥善离线备份，同一个签名密钥可维持相同的扩展 ID。

只有 main 的发布任务验证成功才进入签名阶段。任务不检出仓库，只下载本轮 ZIP 并核验摘要。签名步骤从环境变量读取后立即移除该变量，在临时目录生成受限权限的密钥文件，调用运行器预装的 Chrome 打包。退出时清理临时目录。密钥缺失、格式错误或打包失败将阻止发布。建议保护工作流文件和发布标签，仓库级 Secret 也可能被其他有权限的工作流引用。

## Firefox 非公开签名

在仓库 Actions Secrets 配置 Mozilla 开发者凭据 `AMO_JWT_ISSUER` 和 `AMO_JWT_SECRET`。签名任务只在调用 Mozilla 的 web-ext 时把凭据提供给该步骤。使用 `--channel unlisted` 提交经过验证的 Firefox 扩展，不创建公开商店页面。工作流核对 XPI 签名文件、扩展 ID、版本号和全部资源。首次发布可能需要在 Mozilla 开发者中心完成账号设置。

Mozilla 已接收的版本号不能用来提交另一份构建。若审批超时，待 Mozilla 批准后在原工作流中重跑失败的任务。签名任务会先按扩展 ID 和版本查询，复用已批准的非公开 XPI 并核验摘要和内容。若需要更改代码重新送签，推送到 main 后会生成新版本。

## 自动版本与发布

1. 推送 main 即可。两个清单必须声明相同的三段数字版本。第一次发布采用清单值。已有正式标签时，若清单版本高于最新标签就沿用清单，否则补丁号自动加一。例如已有 v0.2.0，下一次推送自动发布 v0.2.1。升级次版本时可在两个清单中预先填写 0.3.0。
2. 只读任务先运行静态检查和单元测试，再打包并测试 Chrome。独立签名任务生成 CRX3。此阶段失败不会创建新标签。
3. 发布任务仅在 main 仍指向预期提交时继续。如有版本变化，机器人只更新两个清单，与 vX.Y.Z 标签原子推送。仓库须允许 GitHub Actions 写入 main 和发布标签。机器人提交带有跳过 CI 的标记，不会循环发布。
4. **先发布 Chrome**。工作流将 Chrome ZIP、签名 CRX 和这两个文件的 `SHA256SUMS` 上传到草稿，随即公开 Release。此时可下载和测试 Chrome。
5. **再打包 Firefox**。从同一标签指向的提交构建并测试 Firefox，申请 Mozilla 非公开签名。通过校验后，向同一 Release 补传 Firefox ZIP 和签名 XPI。工作流重新计算已公开的 Chrome 文件摘要，再更新 `SHA256SUMS`，涵盖全部四个包。下载对应阶段的包和校验文件后执行 `sha256sum -c SHA256SUMS`。
6. Firefox 打包、签名或上传失败不会撤下 Chrome。可在中间产物保留期内重跑失败的任务。补传会核对标签指向，不替换 Chrome 下载文件，也不改变最新版本标记。仓库需要允许发布后更新 Release 附件。
7. 此流程不公开上架浏览器商店。自签名 CRX 仍受 Chrome 安装策略限制。Firefox 可通过签名 XPI 安装。

## 自动更新清单

两个签名包使用稳定的 HTTPS 更新地址。推送 main 时，[发布流程](../.github/workflows/verify-release.yml) 在每个浏览器的附件公开后调用[清单发布流程](../.github/workflows/update-feed.yml)。首次运行自动创建只存放生成数据的 `updates` 分支，后续按浏览器单独提交。仓库须允许 Actions 写入此分支。请保护签名密钥、工作流与清单分支。修改更新地址前需要通过旧地址发布过渡版本。

| 安装包 | 更新清单 | 固定扩展 ID |
| --- | --- | --- |
| 签名 CRX | [chrome.xml](https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/chrome.xml) | `gdokcdghhdnmkeihioakokphlcplhnem` |
| Mozilla 非公开签名 XPI | [firefox.json](https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/firefox.json) | `moemask@moetwt.github.io` |

- 发布清单的任务只读取正式 Release，重新下载公开安装包并核对 SHA256SUMS、GitHub 摘要、版本、更新地址和固定下载路径。Chrome 签名前检查公钥对应的扩展 ID。Firefox 送签后校验扩展 ID 和包内全部资源。
- 清单写入当前签名版本、最低浏览器版本、版本固定的 HTTPS 下载链接和 SHA-256。Chrome 公开后无需等待 Firefox。Firefox 签名失败不会清空上一版清单。重跑前确认原标签与附件仍完整，校验通过才允许提交，旧版重跑不能回退版本。
- 发布后用新配置测试「关于 → 检查更新」。要验证真实自动升级，保留一份已安装且带有更新地址的旧签名包，在下版发布后使用浏览器的更新检查，确认 ID、版本、分组和站点授权。GitHub 缓存和浏览器定期检查都可能造成延迟。

参考 [Chrome 自托管更新](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux) 和 [Firefox 更新清单](https://extensionworkshop.com/documentation/manage/updating-your-extension/)。

## 可选域名包

在 Actions 选择「Publish optional domain pack」，从 main 手动运行。此任务读取当前清单版本，向对应的正式 Release 添加独立的域名规则包。已有同名附件时任务停止，不覆盖已发布的内容。无需重新签名插件。

本地可在空目录里用 Python 3.12、Node.js 24 和 curl 运行仓库中的 `scripts/domain-pack.py`。发布新快照时，先审查并更新脚本中的来源提交、日期、许可与各文件的预期摘要，检查转换结果和跳过条数，再运行工作流。压缩包包含源数据、许可说明、复现命令与独立的 SHA256SUMS。浏览器不会自动下载这些数据。
