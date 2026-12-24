# MoeMask time zone service

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/MoeTwT/MoeMask/tree/main/worker)

1. Confirm the repository copy, Worker name and deployment in your own Cloudflare account. This directory is standalone and needs no API key, database or third-party IP lookup.
2. Open the deployed HTTPS address. A GET to the root or `/timezone` should return a single time zone such as `Europe/Warsaw`. Preview tools without Cloudflare request metadata can return HTTP 503.
3. Paste the root URL into **跟随出口时区 → 检测地址** in MoeMask, select your group and choose **保存并检测**. Route the Worker and the target sites through the same network exit.

Cloudflare sees the connecting IP and infers a time zone. The Worker sends only the zone name back, disables response caching and does not write application logs. Cloudflare's platform policies, usage limits and billing still apply. This is a public URL. Do not embed secrets in it. If you change the Workers subdomain, update the address in the extension too.

## 简体中文

点击上方链接，在自己的 Cloudflare 账号中确认复制仓库和部署。无需第三方 IP 查询密钥。打开部署后的 HTTPS 根地址，确认只显示类似 `Asia/Tokyo` 的时区名。在 MoeMask「跟随出口时区」选择分组，粘贴根地址，点击「保存并检测」。请让检测服务与目标网站经过同一个网络出口。

这是公开地址。Cloudflare 能看到连接 IP 并推断时区。Worker 不写应用日志、不请求其他服务，返回值禁止缓存。平台仍有配额和计费规则。预览环境若缺少定位信息会返回 HTTP 503。

## If the dashboard rejects the repository URL

You can run this Worker without Git integration. In **Workers & Pages**, choose **Create application → Start with Hello World**. After creating the Worker, open **Edit code**. Replace the entire example with [index.mjs](https://raw.githubusercontent.com/MoeTwT/MoeMask/main/worker/index.mjs), then click **Deploy**. No build step, secrets, or bindings are needed. For this manual method, check the logging settings in your dashboard separately.

For local deployment with Node.js 22.19 or newer, run `npm install` in the Worker directory, followed by `npm run deploy -- --dry-run` to check the bundle. Use `npm run deploy` when you are ready to publish.

### 控制台提示「存储库 URL 无效」时

在 Cloudflare 的 Workers 和 Pages 中选择「创建应用 → 从 Hello World 开始」。创建后点「编辑代码」，将示例全部替换为 [index.mjs 源码](https://raw.githubusercontent.com/MoeTwT/MoeMask/main/worker/index.mjs)，然后点「部署」。无需关联 Git、设置密钥或绑定资源。手动创建时，请在控制台单独检查日志设置。打开部署后的根地址确认时区，再把该地址填入 MoeMask。
