const $ = (id) => document.getElementById(id);
const form = $('resolve');
const input = $('link');
const mediaList = $('media-list');
const status = $('status');
const downloadStatus = $('download-status');
const save = $('save-selection');
const selectAll = $('select-all');
const collection = $('collection');
const favorite = $('favorite');
const storeKey = 'miaoyinfang-collection';
let current;
let request;
let busy = false;
let downloading = false;
let collectionItems = [];
try {
  const stored = JSON.parse(localStorage.getItem(storeKey) || '[]');
  if (Array.isArray(stored)) collectionItems = stored.filter((item) => item && typeof item.source === 'string' && typeof item.owner === 'string');
} catch {}

function message(node, text = '', error = false) {
  node.hidden = !text;
  node.dataset.error = error;
  node.textContent = text;
}

async function post(url, body, signal) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || '请求失败，请稍后重试。');
  return response;
}

function selected() {
  return [...mediaList.querySelectorAll('input:checked:not(:disabled)')].map((box) => Number(box.value));
}

function updateSelection() {
  const total = mediaList.querySelectorAll('input:not(:disabled)').length;
  const count = selected().length;
  selectAll.checked = total > 0 && count === total;
  selectAll.indeterminate = count > 0 && count < total;
  selectAll.disabled = total === 0;
  save.disabled = count === 0 || downloading;
  save.textContent = downloading ? '正在准备…' : count > 1 ? '下载 ' + count + ' 项 · ZIP' : '下载所选';
}

function mediaCard(file) {
  const item = document.createElement('article');
  item.className = 'media-item';
  const label = document.createElement('label');
  label.className = 'media-label';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.value = file.index;
  checkbox.checked = file.ready;
  checkbox.disabled = !file.ready;
  const name = (file.kind === 'video' ? '视频 ' : '图片 ') + (file.index + 1);
  const meta = document.createElement('span');
  meta.className = 'metadata';
  function showDimensions(width, height) {
    meta.textContent = width && height ? width + ' × ' + height : '尺寸待确认';
  }
  function missing() {
    const placeholder = document.createElement('div');
    placeholder.className = 'media-preview media-missing';
    placeholder.textContent = '素材暂不可用';
    return placeholder;
  }
  showDimensions(file.width, file.height);
  if (file.ready) {
    const element = document.createElement(file.kind === 'video' ? 'video' : 'img');
    element.className = 'media-preview';
    element.addEventListener('error', () => {
      element.replaceWith(missing());
      checkbox.disabled = true;
      checkbox.checked = false;
      meta.textContent = '可重新解析';
      updateSelection();
    }, { once: true });
    if (file.kind === 'video') {
      element.controls = true;
      element.playsInline = true;
      element.preload = 'metadata';
      if (file.poster) element.poster = file.poster;
      element.addEventListener('loadedmetadata', () => showDimensions(element.videoWidth, element.videoHeight), { once: true });
    } else {
      element.alt = name;
      element.loading = 'lazy';
      element.addEventListener('load', () => showDimensions(element.naturalWidth, element.naturalHeight), { once: true });
    }
    element.src = file.preview;
    item.append(element);
  } else {
    item.append(missing());
    meta.textContent = '源文件缺失';
  }
  checkbox.setAttribute('aria-label', '选择' + name);
  label.append(checkbox, name, meta);
  item.append(label);
  return item;
}

function render(result, values) {
  current = { ...result, values };
  const kinds = { carousel: '图集', reel: 'Reels', post: '帖子' };
  $('result-type').textContent = (result.demo ? '演示素材' : 'INSTAGRAM') + ' · ' + kinds[result.type];
  $('result-title').textContent = '@' + result.owner + ' · ' + result.files.length + ' 项素材';
  $('caption').textContent = result.caption;
  const source = $('source');
  source.hidden = !result.source;
  if (result.source) source.href = result.source;
  favorite.hidden = !result.source;
  favorite.textContent = collectionItems.some((item) => item.source === result.source) ? '取消收藏' : '收藏原帖';
  mediaList.replaceChildren(...result.files.map(mediaCard));
  updateSelection();
  $('result').hidden = false;
  const missing = result.files.filter((file) => !file.ready).length;
  message(downloadStatus, missing ? missing + ' 项暂不可用，其余素材可以下载。' : '');
  $('result-title').focus({ preventScroll: true });
  $('result').scrollIntoView({ block: 'start' });
}

async function resolve(values) {
  request?.abort();
  const active = new AbortController();
  request = active;
  busy = true;
  $('resolve-button').disabled = true;
  $('refresh').disabled = true;
  message(status, '正在解析链接…');
  try {
    const response = await post('/api/resolve', values, active.signal);
    const result = await response.json();
    if (request !== active) return;
    render(result, values);
    message(status);
  } catch (error) {
    if (request !== active || error.name === 'AbortError') return;
    message(status, error.message, true);
    if (values.refresh) message(downloadStatus, error.message, true);
  } finally {
    if (request === active) {
      busy = false;
      $('resolve-button').disabled = false;
      $('refresh').disabled = false;
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!input.value.trim()) {
    message(status, '请先粘贴 Instagram 分享链接。', true);
    input.focus();
    return;
  }
  resolve({ input: input.value });
});
for (const button of document.querySelectorAll('[data-demo]')) {
  button.addEventListener('click', () => resolve({ demo: button.dataset.demo }));
}
$('refresh').addEventListener('click', () => {
  if (current && !busy) resolve({ ...current.values, refresh: true });
});
mediaList.addEventListener('change', updateSelection);
selectAll.addEventListener('change', () => {
  for (const box of mediaList.querySelectorAll('input:not(:disabled)')) box.checked = selectAll.checked;
  updateSelection();
});

save.addEventListener('click', async () => {
  const indices = selected();
  if (!current || !indices.length || downloading) return;
  const { id, label } = current;
  downloading = true;
  updateSelection();
  message(downloadStatus);
  try {
    const response = indices.length > 1
      ? await post('/api/zip/' + id, { indices })
      : await fetch('/api/media/' + id + '/' + indices[0] + '?download=1');
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || '下载失败，请重新解析。');
    const file = await response.blob();
    const href = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = href;
    link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || label;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    const skipped = response.headers.get('X-Skipped-Items');
    if (current.id === id) message(downloadStatus, skipped ? '已生成 ZIP。第 ' + skipped.replaceAll(',', '、') + ' 项失败，详见压缩包内清单。' : '已交给浏览器下载，可在设备的下载记录查看。');
  } catch (error) {
    if (current.id === id) message(downloadStatus, error.message, true);
  } finally {
    downloading = false;
    updateSelection();
  }
});

function renderCollection() {
  $('collection-count').textContent = collectionItems.length;
  const rows = collectionItems.map((item) => {
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = '@' + item.owner + ' · ' + item.label;
    open.addEventListener('click', () => {
      collection.close();
      input.value = item.source;
      resolve({ input: item.source });
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.addEventListener('click', () => updateCollection(collectionItems.filter(({ source }) => source !== item.source)));
    row.append(open, remove);
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('li');
    row.textContent = '收藏的原帖会出现在这里。';
    rows.push(row);
  }
  $('collection-list').replaceChildren(...rows);
  if (current?.source) favorite.textContent = collectionItems.some((item) => item.source === current.source) ? '取消收藏' : '收藏原帖';
}

function updateCollection(items) {
  collectionItems = items;
  try {
    localStorage.setItem(storeKey, JSON.stringify(collectionItems));
  } catch {
    $('collection').querySelector('.caption').textContent = '本次打开期间保留收藏，浏览器存储不可用。';
  }
  renderCollection();
}

favorite.addEventListener('click', () => {
  if (!current?.source) return;
  const { source, owner, label } = current;
  const existing = collectionItems.some((item) => item.source === source);
  updateCollection(existing ? collectionItems.filter((item) => item.source !== source) : [{ source, owner, label }, ...collectionItems]);
});
$('open-collection').addEventListener('click', () => collection.showModal());
renderCollection();
