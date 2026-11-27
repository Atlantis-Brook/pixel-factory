<div align="center">
  <img src="prototype/public/pixel-workshop.png" width="112" alt="像素工坊图标" />
  <h1>像素工坊 · Pixel Factory</h1>
  <p>把喜欢的瞬间，一像素一像素地保存下来。</p>
  <p><a href="README.md">English</a> · <strong>简体中文</strong></p>
</div>

> [!NOTE]
> 这是一个本地优先的早期原型。目前支持公开可访问的 Instagram 帖子、图集和 Reels；快拍、私密内容、小红书、微博、微信公众号、浏览器插件和小程序尚未实现。

## 项目简介

粘贴 Instagram 分享链接，像素工坊会按原帖顺序展示图片和视频。你可以预览、勾选、单项下载或打包为 ZIP。即使当前网络无法访问 Instagram，也能通过内置样例体验界面。

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| Instagram 公开帖子与图集 | ✅ | 按原帖顺序展示 |
| Instagram 公开 Reels | ✅ | 视频、封面和下载 |
| 单项下载与勾选打包 | ✅ | 部分失败时，ZIP 内附缺失清单 |
| 本地演示 | ✅ | 图集、Reel、部分失败三种样例 |
| 链接收藏 | ✅ | 存在当前浏览器的 `localStorage` |
| 快拍与私密帖子 | ⏳ | 没有登录流程 |
| 其他平台和应用形态 | ⏳ | 后续探索 |

### 界面预览

<!-- 获取真实界面截图后放入 docs/images/，并启用以下两行。 -->
<!-- ![桌面端预览](docs/images/desktop.png) -->
<!-- ![手机端预览](docs/images/mobile.png) -->

仓库已包含像素图标和本地演示素材；截图位置留待后续补充。

## 技术实现

```mermaid
flowchart LR
  A[浏览器：分享链接] --> B[Node.js：校验 URL]
  B --> C[Python：Instaloader 解析]
  C --> D[Node.js：临时会话]
  D --> E[浏览器：预览和勾选]
  E --> F[Node.js：从允许的 CDN 获取媒体]
  F --> G[下载或 ZIP]
```

1. `POST /api/resolve` 提取第一个有效的 Instagram `/p/<shortcode>/` 或 `/reel/<shortcode>/` 链接。只接受 `instagram.com`、`www.instagram.com` 和 `m.instagram.com`，并去除分享参数。
2. Node.js 启动 `resolve_instagram.py`。Python 使用 Instaloader 的 `Post.from_shortcode()` 和 `get_sidecar_nodes()` 获取作者、文案及按顺序排列的媒体地址，无需账号凭据。
3. Node.js 只接受 Instagram/Facebook CDN 域名上的 HTTPS 媒体地址，向浏览器提供本地 `/api/media/...` 路径，接口结果中不暴露上游地址。
4. 预览通过本地服务流式转发。单项下载会重新请求文件；ZIP 会依次获取所选项目，并在内存中组装压缩包。

服务端在内存中保存**帖子信息和上游媒体 URL**，不会把真实 Instagram 文件缓存到磁盘。会话 **5 分钟**后失效，最多保留 **80 条**，以控制内存占用，减少复用陈旧 CDN 地址。上游地址也可能提前失效，点击「重新解析」即可刷新。收藏夹仅保存链接及标识信息；已下载文件仍留在你的设备上。

### 容量与耗时

- Instaloader 单次上游请求超时为 12 秒，Node.js 对整个 Python 进程限制为 35 秒。最多并发解析三个不同链接；同一链接的并发请求共用一次解析。
- 媒体请求超时为 30 秒。单个媒体文件及一个 ZIP 内所选媒体总量分别限制为 64 MiB；ZIP 最多接收 30 个序号。
- 首次解析取决于 Python 启动、Instagram 响应、网络延迟和访问限制。预览取决于 CDN 首字节、文件大小和带宽。ZIP 按顺序拉取全部文件，并在组装完成后响应，通常需要更久。
- 当前是本地原型，没有登录、持久化数据库、后台任务或生产环境部署配置，仅监听 `127.0.0.1`。

## 本地部署与启动

### 环境要求

- Node.js **24+**（使用了 `import.meta.main`、`URL.parse` 和内置 `crc32`）
- Python **3.10+**，带 `venv` 和 `pip`（已知 Python 3.12 可用）
- 使用真实链接时，本机需能访问公开 Instagram 页面和媒体 CDN

无需 `npm install` 或前端构建。Python 依赖固定在 `prototype/requirements.txt`。

```sh
git clone https://github.com/Atlantis-Brook/pixel-factory.git
cd pixel-factory/prototype
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
node server.mjs
```

打开 **http://127.0.0.1:4318/**。先试「图集」和「Reels」内置样例，再粘贴一条公开 Instagram 链接。按 `Ctrl+C` 停止服务。

Windows PowerShell：用 `py -3.12 -m venv .venv` 创建环境，执行 `.venv\Scripts\python.exe -m pip install -r requirements.txt` 安装依赖，再运行 `node server.mjs`。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `4318` | 本地 HTTP 端口 |
| `INSTALOADER_PYTHON` | `prototype/.venv/bin/python`（Windows 为 `.venv\Scripts\python.exe`） | 已安装 Instaloader 的 Python 解释器 |

例如 `PORT=4320 node server.mjs` 可改端口。服务仍只监听本机回环地址；手机上的 `127.0.0.1` 不能连接这台电脑。

### 常见问题

| 现象 | 排查方向 |
| --- | --- |
| 503／缺少解析组件 | 运行 `.venv/bin/python -m pip show instaloader`，或正确设置 `INSTALOADER_PYTHON`。 |
| 410／预览过期 | 重新解析链接。 |
| 403、404 或 429 | 帖子可能受限、已不可用，或 Instagram 暂时限制请求。 |
| 502 或 504 | 检查 Instagram/CDN 连通性并重试；上游请求可能超时。 |
| 样例正常，真实链接失败 | 检查本机到 Instagram 和 CDN 的网络。 |

可在浏览器开发者工具的 Network 面板查看 `/api/resolve`、`/api/media/` 和 `/api/zip/`，判断等待发生在哪一步。

## 目录结构

```text
.
├── README.md                   # 英文文档
├── README.zh-CN.md             # 中文文档
├── LICENSE                     # MIT 许可证
├── prototype/
│   ├── server.mjs              # HTTP 接口、会话、媒体转发、ZIP
│   ├── resolve_instagram.py    # Instaloader 适配层
│   ├── requirements.txt        # Python 依赖
│   └── public/                 # 页面、图标与演示素材
└── canvas/
    └── fan-media-research.html # 前期产品调研
```

## 使用与贡献

请仅下载你有权使用的内容，并尊重创作者权益和适用的平台条款。像素工坊与 Instagram、Meta 无关联。Instaloader 是独立的开源依赖，保留其自身许可和作者权利。

欢迎提交 Issue 和 Pull Request。修改代码时，请说明用户可见行为，保证本地演示仍可用，并解释新增依赖或访问要求。请勿提交账号凭据、私密素材或未经许可的第三方截图。

## 开源许可

像素工坊采用 [MIT License](LICENSE)。
