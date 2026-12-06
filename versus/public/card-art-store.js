// Shared by the settings page and the Service Worker. One verified blob can
// serve several image URLs; install the URL mapping in a single transaction.
let connection;
function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('yffm-card-art-v1', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('files', {keyPath:'url'});
        request.result.createObjectStore('images');
        request.result.createObjectStore('manifest');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { connection = null; throw error; });
  }
  return connection;
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function committed(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('本地写入被中断'));
  });
}
export async function installedImageHashes() {
  const db = await database();
  return new Set(await result(db.transaction('images').objectStore('images').getAllKeys()));
}
export async function lastArtFiles() {
  const db = await database();
  return result(db.transaction('files').objectStore('files').getAll());
}
export async function saveArtManifest(manifest) {
  const db = await database();
  const tx = db.transaction(['manifest','files'], 'readwrite');
  const done = committed(tx);
  const meta = tx.objectStore('manifest');
  const current = meta.get('revision');
  current.onsuccess = () => {
    if (current.result === manifest.revision) return;
    const files = tx.objectStore('files');
    files.clear();
    for (const entry of manifest.files) files.put(entry);
    meta.put(manifest.revision, 'revision');
  };
  return done;
}
export async function saveArtImage(sha, blob) {
  const db = await database();
  const tx = db.transaction('images','readwrite');
  tx.objectStore('images').put(blob, sha);
  return committed(tx);
}
export async function removeOldArt(manifest, obsolete) {
  if (!obsolete.length) return;
  const db = await database();
  const tx = db.transaction(['manifest','images'], 'readwrite');
  const check = tx.objectStore('manifest').get('revision');
  check.onsuccess = () => {
    if (check.result === manifest.revision) {
      for (const sha of obsolete) tx.objectStore('images').delete(sha);
    }
  };
  return committed(tx);
}
export async function localArtImage(url) {
  const db = await database();
  const tx = db.transaction(['files','images']);
  const entry = await result(tx.objectStore('files').get(url.pathname));
  if (!entry) return;
  const version = url.searchParams.get('v');
  if (version && version !== entry.sha.slice(0,12) && version !== entry.alias) return;
  return result(tx.objectStore('images').get(entry.sha));
}
