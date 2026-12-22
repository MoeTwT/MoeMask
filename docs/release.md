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

设计阶段没有 `extension/` 时，常规验证执行示例决策测试和打包器测试，跳过真实打包。标签构建会因缺少源码失败。存在 `extension/` 时，普通验证也要求双端都能打包。

## 扩展源码约定

打包器面向可直接加载的静态扩展，不执行依赖安装或转译。每个 ZIP 的根目录由共享文件和一个浏览器目录合并而成，同名文件、隐藏文件、符号链接和未列入允许清单的文件类型会导致构建失败。

```text
extension/
  common/                 共享 JS、HTML、样式、图标和本地规则
  chrome/manifest.json    MV3，background.service_worker 指向包内脚本
  firefox/manifest.json   MV3，background.scripts 指向包内脚本
```

检查覆盖 本地文档链接、JS 语法、JSON 解析、清单基本结构、主要资源引用、版本号和 ZIP 可重复性。它无法验证真实安装、隐私效果或商店合规性。M1 在首次打正式标签前须补充双浏览器实际加载和功能测试，见[验收计划](design.md)。

## 发布操作

1. 在两个清单中填写相同的三段数字版本，例如 `1.2.3`，提交 PR，通过检查并合入 `main`。建议用 GitHub 规则集限制 `v*` 标签的创建、修改和删除权限。
2. 在已验证且属于 `main` 历史的提交上创建对应标签，如 `git tag -a v1.2.3 -m "MoeMask v1.2.3"`，再执行 `git push origin v1.2.3`。这一步会触发公开发布。不要给设计稿打标签。
3. 只读验证任务生成两个 ZIP 和 SHA256SUMS。发布任务只下载本轮产物、校验摘要及标签目标并创建 GitHub Release，不执行扩展源码。版本不一致、清单缺失、非正式版本或校验失败时停止。不会覆盖已有 Release。
4. 用户下载两个 ZIP 和 SHA256SUMS 后可执行 `sha256sum -c SHA256SUMS` 检查完整性。这些是未签名的开发测试包。Firefox 正式分发需要 Mozilla 签名，Chrome 商店发行另需开发者账号和商店审核。此工作流不使用商店凭据。
