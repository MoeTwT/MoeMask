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

脚本用全新的临时配置文件分别加载两个包，检查设置页、弹窗、默认权限和后台通信。在本地回环测试页比较 HTTP 请求的 UA 与首段内联脚本读取的 UA，同时测试平台、屏幕、时区、硬件偏好、分组继承、站点覆盖、页面字体和恢复行为，并测试 WebRTC 设置的写入和撤销。另外验证设备提示头、Worker、画布、WebGL 和离线音频限制，检查同源子页面的首段脚本、跨源框架拦截、分组严格模式与网站原有的图片安全策略。

两个回环主机使用相同画布、音频和可用的 WebGL 输入。验证原生与固定读数不同、刷新后可重复、按网站分开和按分组共享。浏览器跨站编码的 PNG 字节可能不同，分组比较依据像素。检测中心验证主动触发、已授权页面与扩展环境、重复采样和清空结果。无头环境没有原生 WebGL 时跳过对应读数比较，发布前还应在具备 WebGL 的环境复测。

另在回环地址上模拟独立域名，验证整域规则、深层子域、域名文件导入及跨域资源实际携带的 UA 和语言。

Firefox 在测试配置中允许可选权限提示自动通过。Chrome 无头模式不能确认系统授权弹窗，因此另用一份只为回环主机、回环测试域名及隐私设置预授权的临时副本做功能测试。原始 ZIP 不被修改。可用 `CHROME_BIN` 和 `FIREFOX_BIN` 指定浏览器路径。

常规验证和标签构建成功后均保留 3 天的 `release-bundles` 产物。分支及 PR 不接触签名密钥。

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

Mozilla 已接收的版本号不能用来提交另一份构建。若审批超时或签名后的发布失败，先检查 Mozilla 版本状态。有已签名产物时优先重跑失败的发布任务，避免重复提交。若需要更改代码重新送签，请同步提高两份清单中的版本号。

## 自动版本与发布

1. 推送 main 即可。两个清单必须声明相同的三段数字版本。第一次发布采用清单值。已有正式标签时，若清单版本高于最新标签就沿用清单，否则补丁号自动加一。例如已有 v0.2.0，下一次推送自动发布 v0.2.1。升级次版本时可在两个清单中预先填写 0.3.0。
2. 只读任务按选定版本打包并验证。独立签名任务生成 CRX3 和签名 XPI，检查其中的清单并更新 SHA256SUMS。签名失败不会创建新标签。
3. 发布任务仅在 main 仍指向预期提交时继续。如有版本变化，机器人只更新两个清单，与 vX.Y.Z 标签原子推送。仓库须允许 GitHub Actions 写入 main 和发布标签。机器人提交带有跳过 CI 的标记，不会循环发布。
4. 工作流先创建草稿，上传两个 ZIP、签名 CRX、签名 XPI 和 SHA256SUMS，再将 Release 设为公开。若上传中断，可重跑同一工作流。已发布版本不会被重复创建。可下载全部文件并执行 `sha256sum -c SHA256SUMS`。
5. 此流程不公开上架浏览器商店。自签名 CRX 仍受 Chrome 安装策略限制。Firefox 可通过签名 XPI 安装。
