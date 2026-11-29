import {installedImageHashes, lastArtFiles, removeOldArt, saveArtImage, saveArtManifest} from './card-art-store.js';

const preference = 'yffm-card-art-download-v1';
const supported = window.isSecureContext && 'serviceWorker' in navigator && 'indexedDB' in window;
function size(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB';
  return (bytes / 1048576).toFixed(1) + ' MiB';
}
let state = 'checking', total = 0, saved = 0, savedCount = 0, fileCount = 0, message = '';
let active, stop, mode;
try { mode = localStorage.getItem(preference); } catch {}
function remember(value) {
  mode = value;
  try { localStorage.setItem(preference, value); } catch {}
}
function render() {
  const panel = document.querySelector('[data-card-art-download]');
  if (!panel) return;
  const button = panel.querySelector('button');
  const progress = panel.querySelector('progress');
  button.disabled = !supported || state === 'checking' || state === 'stopping';
  const labels = {downloading:'暂停下载', stopping:'正在暂停…', paused:'继续下载', complete:'检查更新', error:'重试'};
  button.textContent = labels[state] ?? '下载全部卡画';
  progress.max = total || 1;
  progress.value = saved;
  const status = panel.querySelector('[role=status]');
  const copy = !supported ? '当前环境无法保存卡画，请使用 HTTPS 或本机地址并打开支持离线存储的浏览器。'
    : message || ({checking:'正在检查资源大小…', downloading:'正在下载', stopping:'正在暂停', paused:'已暂停', complete:'卡画已保存到本机', ready:'可下载至本机'})[state];
  if (status.textContent !== copy) status.textContent = copy;
  panel.querySelector('[data-art-size]').textContent = total
    ? `${size(saved)} / ${size(total)} · ${savedCount} / ${fileCount} 张 · 剩余 ${size(total - saved)}` : '';
}

function inventory(files, hashes) {
  const unique = new Map(files.map(file => [file.sha, file]));
  total = 0; saved = 0; savedCount = 0; fileCount = unique.size;
  const missing = [];
  for (const file of unique.values()) {
    total += file.bytes;
    if (hashes.has(file.sha)) { saved += file.bytes; savedCount++; }
    else missing.push(file);
  }
  return {missing, obsolete:[...hashes].filter(sha => !unique.has(sha))};
}
async function download(file, signal) {
  // A new hash bypasses any older HTTP cache entry at the same path.
  const response = await fetch(file.url + '?art=' + file.sha, {signal});
  if (!response.ok) throw new Error('部分图片暂时无法下载');
  const blob = await response.blob();
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const sha = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
  if (blob.size !== file.bytes || sha !== file.sha) throw new Error('图片版本已变化，请重试更新');
  await saveArtImage(sha, blob);
  saved += file.bytes; savedCount++;
  render();
}
async function activateReader(signal) {
  const registration = await navigator.serviceWorker.register('/versus/card-art-sw.js', {type:'module', scope:'/versus/'});
  const worker = registration.active ?? registration.waiting ?? registration.installing;
  if (!worker) throw new Error('卡画读取服务未启动');
  if (worker.state === 'activated') return;
  await new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timer);
      worker.removeEventListener('statechange', check);
      signal.removeEventListener('abort', check);
      if (error) reject(error); else resolve();
    }
    function check() {
      if (signal.aborted) finish(signal.reason);
      else if (worker.state === 'redundant') finish(new Error('卡画读取服务未启动'));
      else if (worker.state === 'activated') finish();
    }
    const timer = setTimeout(() => finish(new Error('卡画读取服务启动超时')), 30_000);
    worker.addEventListener('statechange', check);
    signal.addEventListener('abort', check);
    check();
  });
}
async function synchronize(install, signal) {
  const response = await fetch('/versus/card-art-manifest.json', {cache:'no-cache', signal});
  if (!response.ok) throw new Error('无法取得卡画清单');
  const manifest = await response.json();
  if (!manifest.files?.length || !manifest.revision) throw new Error('卡画清单暂不可用');
  const {missing, obsolete} = inventory(manifest.files, await installedImageHashes());
  if (install) {
    await activateReader(signal);
    await saveArtManifest(manifest);
    state = 'downloading'; render();
    let index = 0, failure;
    async function worker() {
      try {
        while (!signal.aborted && index < missing.length) await download(missing[index++], signal);
      } catch (error) {
        failure ??= error;
        stop.abort();
      }
    }
    await Promise.all(Array.from({length:Math.min(3,missing.length)}, worker));
    if (failure) throw failure;
    signal.throwIfAborted();
    await removeOldArt(manifest, obsolete);
  }
  if (savedCount === fileCount) state = 'complete';
  else state = savedCount || mode === 'paused' ? 'paused' : 'ready';
}
function run(install) {
  if (!supported || active) { render(); return; }
  stop = new AbortController();
  const {signal} = stop;
  state = 'checking'; message = ''; render();
  const sync = () => synchronize(install, signal);
  active = (async () => {
    try {
      if (install && navigator.locks) await navigator.locks.request(preference, {signal}, sync);
      else await sync();
    } catch (error) {
      if (!total) {
        try { inventory(await lastArtFiles(), await installedImageHashes()); } catch {}
      }
      state = mode === 'paused' && signal.aborted ? 'paused' : 'error';
      if (state === 'error') {
        message = error.name === 'QuotaExceededError' ? '本机空间不足。腾出空间后可继续下载。'
          : '下载检查中断，已保存的卡画可继续使用。请检查网络或浏览器存储后重试。';
      }
    } finally {
      active = null; stop = null; render();
    }
  })();
}

export function showCardArtSettings() { run(mode === 'auto'); }
export function toggleCardArtDownload() {
  if (state === 'downloading') {
    remember('paused'); state = 'stopping'; stop.abort(); render();
  } else if (!active) {
    remember('auto'); run(true);
  }
}
window.addEventListener('storage', event => {
  if (event.key !== preference) return;
  mode = event.newValue;
  if (mode === 'paused') stop?.abort();
});
function resume() { if (mode === 'auto') run(true); }
window.addEventListener('online', resume);
resume();
