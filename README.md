<div align="center">
  <img src="prototype/public/pixel-workshop.png" width="112" alt="Pixel Factory icon" />
  <h1>Pixel Factory · 像素工坊</h1>
  <p>Save the moments you love, one pixel at a time.</p>
  <p><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>
</div>

> [!NOTE]
> This is an early, local-first prototype. It supports publicly accessible Instagram posts, carousels, and Reels. Stories, private content, Xiaohongshu, Weibo, WeChat Official Accounts, extensions, and mini programs are not implemented.

## Overview

Paste an Instagram share link to preview its images or videos in the original order. Select media to download individually or as a ZIP. Built-in examples work even when Instagram is unavailable from your network.

| Feature | Status | Details |
| --- | --- | --- |
| Public Instagram posts and carousels | ✅ | Ordered images and videos |
| Public Instagram Reels | ✅ | Video, poster, and download |
| Single-file and selected ZIP download | ✅ | Partial ZIP failures include a missing-items list |
| Local demos | ✅ | Carousel, Reel, and partial-failure cases |
| Saved links | ✅ | Browser `localStorage` |
| Stories and private posts | ⏳ | No login flow |
| Other platforms and app forms | ⏳ | Future work |

### Screenshots

<!-- Add screenshots captured from the running app under docs/images/ and uncomment these lines. -->
<!-- ![Desktop interface](docs/images/desktop.png) -->
<!-- ![Mobile interface](docs/images/mobile.png) -->

The icon and demo media are already included in the repository. Screenshot slots are ready for later additions.

## Architecture

```mermaid
flowchart LR
  A[Browser: share link] --> B[Node.js: validate URL]
  B --> C[Python: Instaloader lookup]
  C --> D[Node.js: temporary session]
  D --> E[Browser: preview and select]
  E --> F[Node.js: approved CDN fetch]
  F --> G[Download or ZIP]
```

1. `POST /api/resolve` extracts the first valid Instagram `/p/<shortcode>/` or `/reel/<shortcode>/` URL. Only `instagram.com`, `www.instagram.com`, and `m.instagram.com` are accepted; share query parameters are removed.
2. Node.js starts `resolve_instagram.py`. Instaloader's `Post.from_shortcode()` and `get_sidecar_nodes()` return the owner, caption, and ordered media URLs without account credentials.
3. Node.js accepts only HTTPS media URLs from Instagram/Facebook CDN domains. The API gives the browser local `/api/media/...` paths instead of upstream URLs.
4. Previews stream through the local server. A single-file download fetches the media again; ZIP downloads fetch selected items sequentially and assemble the archive in memory.

The server stores **metadata and upstream media URLs in memory**, not real Instagram media on disk. Sessions expire after **5 minutes** and the store holds at most **80 sessions**. This bounds memory use and limits reuse of CDN URLs that can become stale. Upstream URLs can expire sooner; **Resolve again** requests fresh URLs. Saved links contain no media bytes. Downloaded files remain on your device.

### Limits and performance

- Instaloader requests time out after 12 seconds; the Node.js resolver process has a 35-second limit. At most three distinct lookups run at once; concurrent requests for the same link share one lookup.
- Media fetches time out after 30 seconds. A media file and the combined media in one ZIP are each capped at 64 MiB. A ZIP accepts up to 30 selected indices.
- Initial resolution depends on Python startup, Instagram response time, network latency, and rate limits. Preview then depends on CDN latency, file size, and bandwidth. ZIP takes longer because files are fetched in order and the complete archive is built before it is sent.
- This local prototype has no authentication, persistent database, background worker, or production hosting configuration. It listens on `127.0.0.1` only.

## Run locally

### Requirements

- Node.js **24+** (`import.meta.main`, `URL.parse`, and built-in `crc32` are used)
- Python **3.10+** with `venv` and `pip` (Python 3.12 is known to work)
- Access to public Instagram pages and their media CDN for real links

No npm install or frontend build is needed. The Python dependency is pinned in `prototype/requirements.txt`.

```sh
git clone https://github.com/Atlantis-Brook/pixel-factory.git
cd pixel-factory/prototype
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
node server.mjs
```

Open **http://127.0.0.1:4318/**. Try the built-in **Carousel** and **Reels** examples, then paste a public Instagram link. Press `Ctrl+C` to stop.

On Windows PowerShell, use `py -3.12 -m venv .venv`, then `.venv\Scripts\python.exe -m pip install -r requirements.txt`, followed by `node server.mjs`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4318` | Local HTTP port |
| `INSTALOADER_PYTHON` | `prototype/.venv/bin/python` (Windows: `.venv\Scripts\python.exe`) | Python executable with Instaloader installed |

For example, `PORT=4320 node server.mjs` changes the port. Another phone cannot reach this server through its own `127.0.0.1`.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| 503 / missing resolver | Run `.venv/bin/python -m pip show instaloader`, or set `INSTALOADER_PYTHON` correctly. |
| 410 / expired preview | Resolve the link again. |
| 403, 404, or 429 | The post may be restricted, missing, or Instagram may be rate limiting. |
| 502 or 504 | Check Instagram/CDN access and retry; an upstream request may have timed out. |
| Demo works, real links fail | Check this machine's access to Instagram and its CDN. |

Browser DevTools → Network shows whether the wait is in `/api/resolve`, `/api/media/`, or `/api/zip/`.

## Repository layout

```text
.
├── README.md                  # English guide
├── README.zh-CN.md            # 中文文档
├── LICENSE                    # MIT license
├── prototype/
│   ├── server.mjs             # HTTP API, sessions, media proxy, ZIP
│   ├── resolve_instagram.py   # Instaloader adapter
│   ├── requirements.txt       # Python dependency
│   └── public/                # UI, icon, demo media
└── canvas/
    └── fan-media-research.html # Earlier product research
```

## Responsible use and contributing

Download only content you have the right to use. Respect creators' rights and applicable platform terms. Pixel Factory is independent of Instagram and Meta. Instaloader is a separate open-source dependency with its own license and authorship.

Issues and pull requests are welcome. Describe user-facing behavior, keep the local demos working, and explain new dependencies or access requirements. Do not submit credentials, private media, or unlicensed third-party screenshots.

## License

Pixel Factory is released under the [MIT License](LICENSE).
