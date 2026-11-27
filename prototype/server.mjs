import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';

const publicFile = (path) => new URL('./public' + path, import.meta.url);
const maxBytes = 64 * 1024 * 1024;
const ttl = 5 * 60_000;
const sessions = new Map();
const pending = new Map();
const runResolver = promisify(execFile);
const resolverPath = fileURLToPath(new URL('./resolve_instagram.py', import.meta.url));
const python = process.env.INSTALOADER_PYTHON || fileURLToPath(new URL(
  process.platform === 'win32' ? './.venv/Scripts/python.exe' : './.venv/bin/python', import.meta.url,
));
const port = Number(process.env.PORT || 4318);
const routes = new Map([['/', 'text/html; charset=utf-8'], ['/app.js', 'text/javascript; charset=utf-8'], ['/style.css', 'text/css; charset=utf-8'], ['/pixel-workshop.png', 'image/png']]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function parseLink(input) {
  if (typeof input !== 'string') return null;
  for (const match of input.matchAll(/https?:\/\/[^\s<>"'，。；、]+/gi)) {
    const url = URL.parse(match[0]);
    if (!url || url.username || url.password || url.port || !['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname)) continue;
    const post = url.pathname.match(/^\/(p|reel)\/([\w-]{1,32})\/?$/);
    if (post) return { kind: post[1], shortcode: post[2], url: 'https://www.instagram.com/' + post[1] + '/' + post[2] + '/' };
  }
  return null;
}

function mediaUrl(raw) {
  const url = typeof raw === 'string' && URL.parse(raw);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return '';
  const approved = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(url.hostname);
  return approved ? url.href : '';
}

export function normalizePost(post, link) {
  const type = post.carousel ? 'carousel' : link.kind === 'reel' ? 'reel' : 'post';
  if (!Array.isArray(post.files) || !post.files.length) fail(422, '没有读到可预览的素材，请确认原帖仍可访问。');
  const files = post.files.map((item, index) => {
    const video = item.kind === 'video';
    return { index, kind: video ? 'video' : 'image', url: mediaUrl(item.url), poster: video ? mediaUrl(item.poster) : '' };
  });
  if (!files.some((file) => file.url)) fail(422, 'Instagram 未返回可下载的文件，请稍后重试。');
  return { type, files, owner: String(post.owner || 'Instagram').slice(0, 80), caption: String(post.caption || '').slice(0, 350), source: link.url, label: link.shortcode };
}

const demoImages = [1, 2, 3].map((number, index) => ({
  index, kind: 'image', local: '/media/stage-' + number + '.jpg', width: 840, height: 1050,
}));
const demos = {
  carousel: { type: 'carousel', owner: 'miao.stage', caption: '夜场巡演 · 三张灯光手记', label: 'stage-carousel', files: demoImages },
  reel: { type: 'reel', owner: 'miao.stage', caption: '夜场巡演 · 三秒灯光片段', label: 'stage-reel', files: [{ index: 0, kind: 'video', local: '/media/stage-reel.mp4', poster: '/media/stage-1.jpg', width: 540, height: 960, seconds: 3 }] },
  partial: { type: 'carousel', owner: 'miao.stage', caption: '演示图集中的一张素材暂时不可用', label: 'stage-partial', files: [demoImages[0], { index: 1, kind: 'image' }, demoImages[2]] },
};

const resolverErrors = {
  invalid_link: [400, '请粘贴 Instagram 帖子或 Reels 的分享链接。'],
  missing_dependency: [503, '本机尚未安装 Instagram 解析组件，可先体验样例。'],
  restricted: [403, 'Instagram 限制了对此帖子的访问，请确认原帖公开可见。'],
  not_found: [404, '当前无法读取这条帖子，请确认链接有效且原帖公开。'],
  rate_limited: [429, 'Instagram 暂时限制了请求，请稍后再试。'],
  upstream: [502, '暂时无法从 Instagram 读取素材，请稍后再试。'],
};

async function resolve(link) {
  let post;
  try {
    const { stdout } = await runResolver(python, ['-I', resolverPath, link.shortcode], {
      timeout: 35_000,
      maxBuffer: 256 * 1024,
    });
    post = JSON.parse(stdout);
  } catch (error) {
    if (error.code === 'ENOENT') fail(...resolverErrors.missing_dependency);
    if (error.killed) fail(504, '读取 Instagram 素材超时，请稍后重试。');
    fail(...resolverErrors.upstream);
  }
  if (!post || typeof post !== 'object') fail(...resolverErrors.upstream);
  if (post.error) fail(...(resolverErrors[post.error] || resolverErrors.upstream));
  return normalizePost(post, link);
}

function sessionFor(key, post, demo) {
  const now = Date.now();
  for (const [id, item] of sessions) if (item.expires <= now) sessions.delete(id);
  if (sessions.size >= 80) sessions.delete(sessions.keys().next().value);
  const id = randomUUID();
  const session = { key, id, post, demo, expires: now + ttl };
  sessions.set(id, session);
  return session;
}

function publicResult({ id, post, demo }) {
  const { files, ...details } = post;
  return {
    ...details, id, demo,
    files: files.map(({ url, local, poster, ...file }) => ({
      ...file, ready: Boolean(url || local),
      preview: url || local ? '/api/media/' + id + '/' + file.index : '',
      poster: poster ? '/api/media/' + id + '/' + file.index + '?poster=1' : '',
    })),
  };
}

async function getBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) fail(413, '输入内容过长。');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks));
    if (body && typeof body === 'object') return body;
  } catch {}
  fail(400, '请求格式无效。');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function format(type, video) {
  if (video && type === 'video/mp4') return 'mp4';
  if (!video && type === 'image/jpeg') return 'jpg';
  if (!video && type === 'image/png') return 'png';
  if (!video && type === 'image/webp') return 'webp';
  fail(502, '源文件格式不可用。');
}

async function openMedia(file, poster, range) {
  const video = file.kind === 'video' && !poster;
  const local = poster ? file.poster : file.local;
  if (local && local.startsWith('/media/')) {
    const path = publicFile(local);
    const { size } = await stat(path);
    const type = video ? 'video/mp4' : 'image/jpeg';
    if (!range) return { type, size, status: 200, stream: createReadStream(path) };
    const match = range.match(/^bytes=(\d+)-(\d*)$/);
    if (!match) fail(416, '媒体读取范围无效。');
    const start = Number(match[1]);
    const end = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (start > end) fail(416, '媒体读取范围无效。');
    return { type, size: end - start + 1, status: 206, range: 'bytes ' + start + '-' + end + '/' + size, stream: createReadStream(path, { start, end }) };
  }
  const url = poster ? file.poster : file.url;
  if (!url) fail(404, '这项素材暂不可用。');
  let response;
  try {
    response = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: range ? { Range: range, 'Accept-Encoding': 'identity' } : { 'Accept-Encoding': 'identity' },
    });
  } catch {
    fail(502, '源文件暂不可用，请重新解析。');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    fail(502, '源文件暂不可用，请重新解析。');
  }
  const type = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
  const size = Number(response.headers.get('content-length')) || 0;
  try {
    format(type, video);
    if (size > maxBytes) fail(413, '源文件超过原型的 64 MB 上限。');
  } catch (error) {
    await response.body.cancel();
    throw error;
  }
  return { type, size, status: response.status, range: response.headers.get('content-range'), stream: Readable.fromWeb(response.body) };
}

async function* limit(source, max) {
  let length = 0;
  for await (const chunk of source) {
    length += chunk.length;
    if (length > max) fail(413, '文件超过 64 MB 上限。');
    yield chunk;
  }
}

function fileName(post, file, ext) {
  return post.label + '-' + String(file.index + 1).padStart(2, '0') + '.' + ext;
}

function zip(entries) {
  const contents = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const { name, data } of entries) {
    const filename = Buffer.from(name);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    const checksum = crc32(data);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
    local.writeUInt16LE(33, 12); local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(33, 14); central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    contents.push(local, filename, data);
    directory.push(central, filename);
    offset += local.length + filename.length + data.length;
    directorySize += central.length + filename.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directorySize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, ...directory, end]);
}

async function sendZip(req, res, session) {
  const { indices } = await getBody(req);
  if (!Array.isArray(indices) || !indices.length || indices.length > 30 || indices.some((index) => !Number.isInteger(index))) fail(400, '请选择要打包的素材。');
  const unique = [...new Set(indices)].sort((a, b) => a - b);
  const entries = [], skipped = [];
  let total = 0;
  for (const index of unique) {
    const file = session.post.files[index];
    try {
      if (!file) fail(404, '素材不存在。');
      const media = await openMedia(file, false);
      const chunks = [];
      for await (const chunk of limit(media.stream, maxBytes - total)) chunks.push(chunk);
      const data = Buffer.concat(chunks);
      if (!data.length) fail(502, '源文件为空。');
      entries.push({ name: fileName(session.post, file, format(media.type, file.kind === 'video')), data });
      total += data.length;
    } catch {
      skipped.push(index + 1);
    }
  }
  if (!entries.length) fail(502, '所选文件暂时无法下载，请重新解析后重试。');
  if (skipped.length) entries.push({ name: 'missing-items.txt', data: Buffer.from('Unavailable items: ' + skipped.join(', ')) });
  const data = zip(entries);
  res.writeHead(200, {
    'Content-Type': 'application/zip', 'Content-Length': data.length, 'Cache-Control': 'no-store',
    'Content-Disposition': 'attachment; filename="' + session.post.label + '.zip"',
    'X-Skipped-Items': skipped.join(','),
  });
  res.end(data);
}

export const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (req.method === 'GET' && routes.has(path)) {
      const data = await readFile(publicFile(path === '/' ? '/index.html' : path));
      res.writeHead(200, { 'Content-Type': routes.get(path) });
      return res.end(data);
    }
    if (req.method === 'GET' && /^\/media\/stage-[1-3]\.jpg$/.test(path)) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      return await pipeline(createReadStream(publicFile(path)), res);
    }
    if (req.method === 'POST' && path === '/api/resolve') {
      const { input, demo, refresh } = await getBody(req);
      if (Object.hasOwn(demos, demo)) return sendJson(res, 200, publicResult(sessionFor('', demos[demo], true)));
      const link = parseLink(input);
      if (!link) fail(400, '请粘贴 Instagram 帖子或 Reels 的分享链接。');
      const key = link.kind + '/' + link.shortcode;
      const recent = !refresh && [...sessions.values()].findLast((item) => item.key === key && item.expires > Date.now());
      if (recent) return sendJson(res, 200, publicResult(recent));
      if (!pending.has(key)) {
        if (pending.size >= 3) fail(429, '解析任务较多，请稍后再试。');
        pending.set(key, resolve(link).then((post) => sessionFor(key, post, false)).finally(() => pending.delete(key)));
      }
      return sendJson(res, 200, publicResult(await pending.get(key)));
    }
    const route = path.match(/^\/api\/(media|zip)\/([0-9a-f-]{36})(?:\/(\d+))?$/);
    if (route) {
      const [, action, id, index] = route;
      const session = sessions.get(id);
      if (!session || session.expires <= Date.now()) fail(410, '这次预览已过期，请重新解析。');
      if (action === 'zip' && req.method === 'POST' && index === undefined) return await sendZip(req, res, session);
      if (action === 'media' && req.method === 'GET' && index !== undefined) {
        const file = session.post.files[Number(index)];
        if (!file) fail(404, '这项素材不存在。');
        const download = url.searchParams.has('download');
        const poster = url.searchParams.has('poster');
        const media = await openMedia(file, poster, download ? undefined : req.headers.range);
        const headers = { 'Content-Type': media.type, 'Cache-Control': 'no-store' };
        if (media.size) headers['Content-Length'] = media.size;
        if (media.range) headers['Content-Range'] = media.range;
        if (media.type === 'video/mp4') headers['Accept-Ranges'] = 'bytes';
        if (download) headers['Content-Disposition'] = 'attachment; filename="' + fileName(session.post, file, format(media.type, !poster && file.kind === 'video')) + '"';
        res.writeHead(media.status, headers);
        return await pipeline(Readable.from(limit(media.stream, maxBytes)), res);
      }
    }
    fail(404, '未找到请求的内容。');
  } catch (error) {
    if (!res.headersSent && !res.destroyed) sendJson(res, error.status || 500, { error: error.status ? error.message : '请求暂时失败，请重试。' });
    else if (!res.destroyed) res.destroy();
  }
});

if (import.meta.main) server.listen(port, '127.0.0.1', () => console.log('像素工坊 http://127.0.0.1:' + port));
