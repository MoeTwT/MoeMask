# 验证与发布

[GitHub Actions 工作流](../.github/workflows/verify-release.yml) 在分支推送、PR 和手动运行时验证代码。手动运行只做检查。只有新建并推送正式标签才会触发发布。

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

脚本用全新的临时配置文件分别加载两个包，检查设置页、弹窗、默认权限和后台通信。在本地回环测试页检查请求头、页面字体和恢复行为，并测试 WebRTC 设置的写入和撤销。Firefox 在测试配置中允许可选权限提示自动通过。Chrome 无头模式不能确认系统授权弹窗，因此另用一份只为回环主机及隐私设置预授权的临时副本做功能测试。原始 ZIP 不被修改。可用 `CHROME_BIN` 和 `FIREFOX_BIN` 指定浏览器路径。

常规验证和标签构建成功后均保留 3 天的 `release-bundles` 产物。分支及 PR 不接触签名密钥。

## 扩展源码约定

打包器面向可直接加载的静态扩展，不执行依赖安装或转译。每个 ZIP 的根目录由共享文件和一个浏览器目录合并而成，同名文件、隐藏文件、符号链接和未列入允许清单的文件类型会导致构建失败。

```text
extension/
  common/                 共享 JS、HTML、样式、图标和本地规则
  chrome/manifest.json    MV3，background.service_worker 指向包内脚本
  firefox/manifest.json   MV3，background.scripts 指向包内脚本
```

静态检查覆盖本地文档链接、JS 语法、JSON 解析、清单基本结构、主要资源引用、版本号和 ZIP 可重复性。自动化测试无法证明完整的隐私效果或商店合规性。发布前还需按场景手动核验，见[验收计划](design.md)。

## Chrome 签名

在 GitHub Actions 的仓库 Secrets 中设置 `CRX_PRIVATE_KEY`。支持 Chrome 生成的未加密 RSA 私钥 PEM 全文（保留换行）或整份 PEM 文件的 Base64 编码。不要将私钥提交到仓库、粘贴到工单或打印到日志中。妥善离线备份，同一个签名密钥可维持相同的扩展 ID。

只有新建正式标签且验证成功才进入本工作流的签名任务。任务不检出仓库，只下载本轮 ZIP 并核验摘要。签名步骤从环境变量读取后立即移除该变量，在临时目录生成受限权限的密钥文件，调用运行器预装的 Chrome 打包。退出时清理临时目录。密钥缺失、格式错误或打包失败将阻止发布。建议保护工作流文件和发布标签，仓库级 Secret 也可能被其他有权限的工作流引用。

## 发布操作

1. 在两个清单中填写相同的三段数字版本，例如 `1.2.3`，提交 PR，通过检查并合入 `main`。建议用 GitHub 规则集限制 `v*` 标签的创建、修改和删除权限。
2. 在已验证且属于 `main` 历史的提交上创建对应标签，如 `git tag -a v1.2.3 -m "MoeMask v1.2.3"`，再执行 `git push origin v1.2.3`。这一步会触发公开发布。不要给设计稿打标签。
3. 只读验证任务生成两个 ZIP 和 SHA256SUMS。签名任务添加 Chrome CRX3 文件并更新校验清单。发布任务只下载本轮产物、校验摘要及标签目标并创建 GitHub Release，不执行扩展源码。版本不一致、清单缺失、非正式版本或校验失败时停止。不会覆盖已有 Release。
4. 用户下载两个 ZIP、Chrome CRX 和 SHA256SUMS 后可执行 `sha256sum -c SHA256SUMS` 检查完整性。两个 ZIP 是未签名的开发测试包。自签名 CRX 受 Chrome 平台和安装策略限制，不能保证直接安装。Firefox 正式分发需要 Mozilla 签名，Chrome 商店发行另需开发者账号和商店审核。此工作流不使用商店凭据。
