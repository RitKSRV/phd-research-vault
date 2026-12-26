// Concrete 100% Local Browser Storage Engine for Miffy Study Vault
// Layer 1: IndexedDB (entries, folders, and lazy per-entry Uint8Array binary files — never fragile Blobs)
// Layer 2: OPFS (Origin Private File System, navigator.storage.getDirectory()) redundant binary + metadata disk mirror
// Layer 3: localStorage metadata mirror + optional File System Access API local computer folder auto-backup

const DB_NAME = 'labnote_vault_db';
const DB_VERSION = 4;
const STORE_ENTRIES = 'entries';
const STORE_FOLDERS = 'folders';
const STORE_FILES = 'entry_files';
const STORE_CONFIG = 'vault_config';

const META_SEEDED_KEY = 'labnote_vault_seeded_v1';
const META_SCHEMA_V2_KEY = 'labnote_vault_categories_v2';
const META_SCHEMA_V3_KEY = 'labnote_vault_ai_summary_v3';
const META_FOLDERS_V1_KEY = 'labnote_vault_folders_v1';
const META_BYTE_FILES_V1_KEY = 'labnote_vault_byte_files_v1';
const META_OPFS_MIRROR_V4_KEY = 'miffy_vault_opfs_mirror_v4';
const LOCAL_META_MIRROR_KEY = 'miffy_vault_local_meta_mirror_v1';

const OPFS_DIR_NAME = 'miffy_vault_files';
const OPFS_META_FILE = 'miffy_vault_meta.json';
const CONFIG_LOCAL_DIR_HANDLE = 'local_backup_dir_handle';

export const CATEGORIES = ['Experiment', 'Material', 'Literature', 'Fun Purpose'];

const SAMPLE_SHEET_ROWS = [
  ['Cross_ID', 'Genotype_Line', 'Donor_ng_uL', 'Temp_C', 'G0_Fertile', 'HDR_Positive_Pct', 'Lab_Notes'],
  ['F2-01', 'vasa-Cas9 x w1118', 50, 25, 38, 11.2, 'Baseline ssODN concentration'],
  ['F2-02', 'vasa-Cas9 x w1118', 100, 18, 41, 8.4, 'Cold recovery reduced HDR yield'],
  ['F2-03', 'vasa-Cas9 x nos-gRNA', 100, 25, 44, 22.4, 'Optimal HDR window; minimal embryo lethality'],
  ['F2-04', 'vasa-Cas9 x nos-gRNA', 250, 25, 19, 14.1, 'High donor toxicity lowered G0 survival'],
  ['F2-05', 'lig4[169] NHEJ-def', 100, 25, 35, 31.8, 'lig4 background boosted knock-in nearly 1.4x'],
  ['F2-06', 'nos-Cas9 (attP2)', 100, 25, 47, 19.6, 'Clean single-band PCR products in F1']
];

// Request browser persistent storage lock immediately
async function requestPersistentLock() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}
requestPersistentLock();

function openVaultDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
        db.createObjectStore(STORE_ENTRIES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
        db.createObjectStore(STORE_FOLDERS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CONFIG)) {
        db.createObjectStore(STORE_CONFIG, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open local browser database'));
  });
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction error'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function getAllRecords(db, storeName = STORE_ENTRIES) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function getAllStoreKeys(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    if (typeof store.getAllKeys === 'function') {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(new Set(req.result || []));
      req.onerror = () => reject(req.error);
    } else {
      const req = store.getAll();
      req.onsuccess = () => resolve(new Set((req.result || []).map((r) => r.id)));
      req.onerror = () => reject(req.error);
    }
  });
}

function getOneRecord(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

// ---------------- OPFS (Origin Private File System) Redundant Disk Mirror ----------------
async function getOpfsRoot() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function') {
      return await navigator.storage.getDirectory();
    }
  } catch {
    // OPFS unavailable in this context
  }
  return null;
}

async function getOpfsFilesDir(create = true) {
  const root = await getOpfsRoot();
  if (!root) return null;
  try {
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create });
  } catch {
    return null;
  }
}

async function writeOpfsFileBytes(entryId, uint8Bytes) {
  if (!entryId || !uint8Bytes || !uint8Bytes.byteLength) return false;
  const dir = await getOpfsFilesDir(true);
  if (!dir) return false;
  try {
    const fh = await dir.getFileHandle(`${entryId}.bin`, { create: true });
    if (typeof fh.createWritable === 'function') {
      const writable = await fh.createWritable();
      await writable.write(uint8Bytes);
      await writable.close();
      return true;
    }
  } catch {
    // ignore if browser restricts createWritable on main thread
  }
  return false;
}

async function readOpfsFileBytes(entryId) {
  if (!entryId) return null;
  const dir = await getOpfsFilesDir(false);
  if (!dir) return null;
  try {
    const fh = await dir.getFileHandle(`${entryId}.bin`, { create: false });
    const file = await fh.getFile();
    if (file.size > 0) {
      return new Uint8Array(await file.arrayBuffer());
    }
  } catch {
    // not found
  }
  return null;
}

async function deleteOpfsFileBytes(entryId) {
  const dir = await getOpfsFilesDir(false);
  if (!dir || !entryId) return;
  try {
    await dir.removeEntry(`${entryId}.bin`);
  } catch {
    // ignore if absent
  }
}

async function listOpfsFileIds() {
  const ids = new Set();
  const dir = await getOpfsFilesDir(false);
  if (!dir || typeof dir.keys !== 'function') return ids;
  try {
    for await (const name of dir.keys()) {
      if (name.endsWith('.bin')) {
        ids.add(name.slice(0, -4));
      }
    }
  } catch {
    // ignore
  }
  return ids;
}

async function writeMetadataMirrors(entries, folders) {
  const cleanEntries = entries.map((e) => {
    const copy = { ...e };
    delete copy.file_blob;
    delete copy.file_bytes;
    delete copy.file_url;
    return copy;
  });
  const payload = JSON.stringify({
    version: 4,
    mirrored_at: new Date().toISOString(),
    folders,
    entries: cleanEntries
  });

  try {
    localStorage.setItem(LOCAL_META_MIRROR_KEY, payload);
  } catch {
    // ignore if over localStorage quota
  }

  const root = await getOpfsRoot();
  if (root) {
    try {
      const fh = await root.getFileHandle(OPFS_META_FILE, { create: true });
      if (typeof fh.createWritable === 'function') {
        const writable = await fh.createWritable();
        await writable.write(payload);
        await writable.close();
      }
    } catch {
      // ignore
    }
  }
}

async function readMetadataMirror() {
  const root = await getOpfsRoot();
  if (root) {
    try {
      const fh = await root.getFileHandle(OPFS_META_FILE, { create: false });
      const file = await fh.getFile();
      if (file.size > 0) {
        const parsed = JSON.parse(await file.text());
        if (Array.isArray(parsed?.entries) && parsed.entries.length > 0) {
          return parsed;
        }
      }
    } catch {
      // fall through to localStorage mirror
    }
  }

  try {
    const raw = localStorage.getItem(LOCAL_META_MIRROR_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.entries) && parsed.entries.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// ---------------- Optional Local Computer Folder Auto-Sync (File System Access API) ----------------
export function isLocalFolderSyncSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

async function getSavedLocalDirHandle() {
  try {
    const db = await openVaultDb();
    const rec = await getOneRecord(db, STORE_CONFIG, CONFIG_LOCAL_DIR_HANDLE);
    db.close();
    return rec?.handle || null;
  } catch {
    return null;
  }
}

export async function getLocalFolderSyncStatus() {
  const handle = await getSavedLocalDirHandle();
  if (!handle) return { linked: false, name: '', granted: false };
  try {
    const perm = typeof handle.queryPermission === 'function' ? await handle.queryPermission({ mode: 'readwrite' }) : 'granted';
    return { linked: true, name: handle.name || 'Local Folder', granted: perm === 'granted' };
  } catch {
    return { linked: true, name: handle.name || 'Local Folder', granted: false };
  }
}

export async function connectLocalBackupFolder() {
  if (!isLocalFolderSyncSupported()) {
    throw new Error('Direct folder sync requires Chrome, Edge, Brave, or Arc. Use Export backup in Safari/Firefox.');
  }
  const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
  const db = await openVaultDb();
  const tx = db.transaction(STORE_CONFIG, 'readwrite');
  tx.objectStore(STORE_CONFIG).put({ key: CONFIG_LOCAL_DIR_HANDLE, handle: dirHandle });
  await txPromise(tx);
  db.close();

  await restoreMissingFromLocalFolder(dirHandle);
  await syncToLinkedLocalFolder(null, true);
  return { linked: true, name: dirHandle.name, granted: true };
}

export async function reauthorizeLocalBackupFolder() {
  const dirHandle = await getSavedLocalDirHandle();
  if (!dirHandle) {
    return connectLocalBackupFolder();
  }
  if (typeof dirHandle.requestPermission === 'function') {
    const perm = await dirHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      throw new Error('Folder permission was not granted.');
    }
  }
  await restoreMissingFromLocalFolder(dirHandle);
  await syncToLinkedLocalFolder(null, true);
  return { linked: true, name: dirHandle.name || 'Local Folder', granted: true };
}

export async function disconnectLocalBackupFolder() {
  const db = await openVaultDb();
  const tx = db.transaction(STORE_CONFIG, 'readwrite');
  tx.objectStore(STORE_CONFIG).delete(CONFIG_LOCAL_DIR_HANDLE);
  await txPromise(tx);
  db.close();
}

function buildLocalAttachmentFilename(id, fileName) {
  return `${String(id).slice(0, 8)}-${String(fileName || 'document').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

async function restoreMissingFromLocalFolder(dirHandle) {
  if (!dirHandle) return 0;
  try {
    const metaFh = await dirHandle.getFileHandle('miffy-vault-notes-index.json', { create: false });
    const metaFile = await metaFh.getFile();
    if (!metaFile.size) return 0;
    const parsed = JSON.parse(await metaFile.text());
    const incomingEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    const incomingFolders = Array.isArray(parsed?.folders) ? parsed.folders : [];
    if (!incomingEntries.length && !incomingFolders.length) return 0;

    let attachDir = null;
    try {
      attachDir = await dirHandle.getDirectoryHandle('attachments', { create: false });
    } catch {
      attachDir = null;
    }

    const db = await openVaultDb();
    const existingIds = await getAllStoreKeys(db, STORE_ENTRIES);
    const existingFileIds = await getAllStoreKeys(db, STORE_FILES);
    const existingFolderIds = await getAllStoreKeys(db, STORE_FOLDERS);

    const entriesToPut = [];
    const foldersToPut = [];
    const filesToPut = [];

    for (const f of incomingFolders) {
      if (f?.id && f?.name && !existingFolderIds.has(f.id)) {
        foldersToPut.push(f);
      }
    }

    for (const e of incomingEntries) {
      if (!e?.id || !e?.title) continue;
      if (!existingIds.has(e.id)) {
        entriesToPut.push(e);
      }
      if (attachDir && e.file_name && !e.static_file_url && !existingFileIds.has(e.id)) {
        try {
          const safeName = buildLocalAttachmentFilename(e.id, e.file_name);
          const fh = await attachDir.getFileHandle(safeName, { create: false });
          const diskFile = await fh.getFile();
          if (diskFile.size > 0) {
            const bytes = new Uint8Array(await diskFile.arrayBuffer());
            filesToPut.push({
              id: e.id,
              bytes,
              file_name: e.file_name,
              file_mime: inferMimeType(e.file_name, e.file_mime || diskFile.type),
              file_size: bytes.byteLength,
              updated_at: e.updated_at || new Date().toISOString()
            });
          }
        } catch {
          // attachment file not in folder
        }
      }
    }

    if (entriesToPut.length || foldersToPut.length || filesToPut.length) {
      const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS, STORE_FILES], 'readwrite');
      const eStore = tx.objectStore(STORE_ENTRIES);
      const fStore = tx.objectStore(STORE_FOLDERS);
      const fileStore = tx.objectStore(STORE_FILES);
      for (const f of foldersToPut) fStore.put(f);
      for (const e of entriesToPut) eStore.put(e);
      for (const fr of filesToPut) fileStore.put(fr);
      await txPromise(tx);
    }
    db.close();

    for (const fr of filesToPut) {
      await writeOpfsFileBytes(fr.id, fr.bytes);
    }
    return entriesToPut.length + filesToPut.length;
  } catch {
    return 0;
  }
}

async function syncToLinkedLocalFolder(singleFileToWrite = null, syncAllAttachments = false) {
  const dirHandle = await getSavedLocalDirHandle();
  if (!dirHandle) return false;
  try {
    if (typeof dirHandle.queryPermission === 'function') {
      const perm = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return false;
    }

    if (singleFileToWrite?.bytes && singleFileToWrite?.fileName) {
      const attachDir = await dirHandle.getDirectoryHandle('attachments', { create: true });
      const safeName = buildLocalAttachmentFilename(singleFileToWrite.id, singleFileToWrite.fileName);
      const fh = await attachDir.getFileHandle(safeName, { create: true });
      const w = await fh.createWritable();
      await w.write(singleFileToWrite.bytes);
      await w.close();
    }

    const db = await openVaultDb();
    const entries = await getAllRecords(db, STORE_ENTRIES);
    const folders = await getAllRecords(db, STORE_FOLDERS);

    if (syncAllAttachments) {
      const attachDir = await dirHandle.getDirectoryHandle('attachments', { create: true });
      for (const e of entries) {
        if (!e.file_name || e.static_file_url) continue;
        const fRec = await getOneRecord(db, STORE_FILES, e.id);
        let bytes = toUint8Bytes(fRec?.bytes);
        if (!bytes) bytes = await readOpfsFileBytes(e.id);
        if (bytes) {
          const safeName = buildLocalAttachmentFilename(e.id, e.file_name);
          const fh = await attachDir.getFileHandle(safeName, { create: true });
          const w = await fh.createWritable();
          await w.write(bytes);
          await w.close();
        }
      }
    }
    db.close();

    const metaFh = await dirHandle.getFileHandle('miffy-vault-notes-index.json', { create: true });
    const mw = await metaFh.createWritable();
    await mw.write(
      JSON.stringify(
        {
          app: 'Miffy Study Vault (Local Folder Mirror)',
          updated_at: new Date().toISOString(),
          folders,
          entries
        },
        null,
        2
      )
    );
    await mw.close();
    return true;
  } catch {
    return false;
  }
}

export async function getLocalStorageHealth() {
  let persisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;
  let opfsActive = false;

  try {
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
      if (!persisted && navigator.storage?.persist) {
        persisted = await navigator.storage.persist();
      }
    }
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    }
    const root = await getOpfsRoot();
    opfsActive = Boolean(root);
  } catch {
    // ignore
  }

  const likelyPrivateWindow = quotaBytes > 0 && quotaBytes < 140 * 1024 * 1024;
  const folderSync = await getLocalFolderSyncStatus();

  return {
    persisted,
    opfsActive,
    usageBytes,
    quotaBytes,
    likelyPrivateWindow,
    folderSync
  };
}

// ---------------- Helpers & Parsers ----------------
export function normalizeCategory(rawCategory, legacyStatus) {
  if (CATEGORIES.includes(rawCategory)) return rawCategory;
  if (CATEGORIES.includes(legacyStatus)) return legacyStatus;
  switch (legacyStatus) {
    case 'To Try':
    case 'Active Experiment':
      return 'Experiment';
    case 'Verified':
      return 'Material';
    case 'Reference':
      return 'Literature';
    default:
      return 'Experiment';
  }
}

export function extractPageNumber(locationRef) {
  if (!locationRef) return null;
  const match =
    String(locationRef).match(/(?:page|pg\.?|p\.?)\s*(\d{1,4})/i) ||
    String(locationRef).match(/^(\d{1,4})$/);
  return match ? Number(match[1]) : null;
}

export function inferMimeType(fileName, providedMime = '') {
  if (providedMime && providedMime !== 'application/octet-stream') return providedMime;
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.tsv')) return 'text/tab-separated-values';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  return providedMime || 'application/octet-stream';
}

export function detectSourceType(fileName, fileMime, sourceUrl) {
  const lower = String(fileName || '').toLowerCase();
  const ext = lower.includes('.') ? `.${lower.split('.').pop()}` : '';
  if (ext === '.pdf' || fileMime === 'application/pdf') return 'pdf';
  if (['.xlsx', '.xls', '.csv', '.tsv'].includes(ext) || /spreadsheet|excel|csv/i.test(fileMime || '')) {
    return 'spreadsheet';
  }
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext) || (fileMime || '').startsWith('image/')) {
    return 'image';
  }
  if (fileName) return 'file';
  if (sourceUrl) return 'url';
  return 'url';
}

function parseCsvRows(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cur = '';
      if (rows.length >= 120) break;
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return { sheetName: 'Sheet 1', rows: rows.slice(0, 100) };
}

function decodeXmlEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

async function inflateRawBytes(uint8Slice) {
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(uint8Slice);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function unzipEntriesInBrowser(
  arrayBuffer,
  filterFn = (name) =>
    name === 'xl/workbook.xml' ||
    name === 'xl/sharedStrings.xml' ||
    (name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml'))
) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();

  let eocdOffset = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= bytes.length; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

    if (filterFn(name) && localOffset + 30 <= bytes.length && view.getUint32(localOffset, true) === 0x04034b50) {
      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const compSlice = bytes.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        entries.set(name, decoder.decode(compSlice));
      } else if (method === 8) {
        try {
          const inflated = await inflateRawBytes(compSlice);
          if (inflated) entries.set(name, decoder.decode(inflated));
        } catch {
          // ignore malformed entry
        }
      }
    }
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export async function parseSpreadsheetFile(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv')) {
    return parseCsvRows(await file.text(), ',');
  }
  if (lower.endsWith('.tsv')) {
    return parseCsvRows(await file.text(), '\t');
  }
  if (lower.endsWith('.xlsx')) {
    try {
      const zip = await unzipEntriesInBrowser(await file.arrayBuffer());
      if (!zip.size) return null;

      let sheetName = 'Sheet 1';
      const wbXml = zip.get('xl/workbook.xml') || '';
      const nameMatch = wbXml.match(/<sheet[^>]*?\bname="([^"]+)"/i);
      if (nameMatch) sheetName = decodeXmlEntities(nameMatch[1]);

      const sharedStrings = [];
      const ssXml = zip.get('xl/sharedStrings.xml') || '';
      if (ssXml) {
        for (const m of ssXml.matchAll(/<si[\s>][\s\S]*?<\/si>/gi)) {
          const texts = [...m[0].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)].map((t) => decodeXmlEntities(t[1]));
          sharedStrings.push(texts.join(''));
        }
      }

      let sheetXml = zip.get('xl/worksheets/sheet1.xml') || '';
      if (!sheetXml) {
        for (const [k, v] of zip.entries()) {
          if (k.startsWith('xl/worksheets/sheet') && k.endsWith('.xml')) {
            sheetXml = v;
            break;
          }
        }
      }
      if (!sheetXml) return null;

      const rows = [];
      for (const rm of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
        const rowArr = [];
        for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
          const attrs = cm[1];
          const inner = cm[2];
          const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
          const typeMatch = attrs.match(/\bt="([^"]+)"/i);
          const colIdx = refMatch ? colLettersToIndex(refMatch[1].toUpperCase()) : rowArr.length;
          const cellType = typeMatch ? typeMatch[1] : '';

          let val = '';
          if (cellType === 'inlineStr') {
            val = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)].map((t) => decodeXmlEntities(t[1])).join('');
          } else {
            const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/i);
            const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
            val = cellType === 's' ? (sharedStrings[Number(rawV)] ?? rawV) : rawV;
          }
          if (colIdx < 24) {
            while (rowArr.length <= colIdx) rowArr.push('');
            rowArr[colIdx] = val;
          }
        }
        if (rowArr.some((c) => c !== '')) rows.push(rowArr);
        if (rows.length >= 100) break;
      }
      return rows.length ? { sheetName, rows } : null;
    } catch {
      return null;
    }
  }
  return null;
}

function buildSeedSamples() {
  const now = new Date().toISOString();
  return [
    {
      id: 'sample-gratz-crispr-p19',
      title: 'Genome Engineering of Drosophila with CRISPR RNA-Guided Cas9 (Gratz et al.)',
      source_type: 'pdf',
      source_url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3730909/',
      file_name: 'Gratz_Drosophila_CRISPR_Protocol_Excerpt.pdf',
      static_file_url: './samples/Gratz_Drosophila_CRISPR_Protocol_Excerpt.pdf',
      file_mime: 'application/pdf',
      file_size: 20480,
      location_ref: 'Page 19, Table 2',
      page_number: 19,
      finding:
        'Co-injecting ssODN donor at 100 ng/uL with gRNA plasmid (100 ng/uL) into vasa-Cas9 embryos yielded 22.4% germline HDR transmission when recovered at 25 C under halocarbon oil 27.',
      ai_summary:
        '20-page PDF (focused on Page 19): Details programmable RNA-guided Cas9 germline cleavage in Drosophila via NHEJ and HDR pathways, specifying pre-blastoderm embryo microinjection of 60 nt symmetric-arm ssODN donors (100 ng/uL) recovered at 25 C.',
      topic: 'Embryo Microinjection',
      category: 'Experiment',
      folder: 'CRISPR Injections',
      pinned: true,
      is_sample: true,
      preview: null,
      created_at: now,
      updated_at: now
    },
    {
      id: 'sample-squish-pcr-url',
      title: 'Single-Fly Squish Buffer & Proteinase K Stock Recipe (PMC4506758)',
      source_type: 'url',
      source_url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4506758/',
      file_name: '',
      static_file_url: '',
      file_mime: '',
      file_size: 0,
      location_ref: 'Section 2.4, Step 3',
      page_number: null,
      finding:
        'Single-fly homogenate in 50 uL squishing buffer (10 mM Tris-HCl pH 8.2, 1 mM EDTA, 25 mM NaCl, 200 ug/mL Proteinase K): 37 C for 30 min, then 95 C for 2 min to inactivate Proteinase K.',
      ai_summary:
        'Protocol reference link covering rapid single-fly genomic DNA preparation and PCR genotyping parameters for screening CRISPR-edited F1 Drosophila progeny.',
      topic: 'Buffer & Reagents',
      category: 'Material',
      folder: 'Fly Buffers',
      pinned: false,
      is_sample: true,
      preview: null,
      created_at: now,
      updated_at: now
    },
    {
      id: 'sample-f2-hdr-matrix',
      title: 'F2 Homology-Directed Repair Donor Concentration & Survival Matrix',
      source_type: 'spreadsheet',
      source_url: '',
      file_name: 'Drosophila_F2_HDR_Survival_Matrix.xlsx',
      static_file_url: './samples/Drosophila_F2_HDR_Survival_Matrix.xlsx',
      file_mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      file_size: 4608,
      location_ref: 'F2_HDR_Assay, Row 6',
      page_number: null,
      finding:
        'lig4[169] NHEJ-deficient background at 100 ng/uL ssODN increased HDR-positive progeny to 31.8% without the embryo toxicity seen at 250 ng/uL.',
      ai_summary:
        'Dataset "F2_HDR_Assay" contains 6 rows across 7 columns (Cross_ID, Genotype_Line, Donor_ng_uL, Temp_C, G0_Fertile, HDR_Positive_Pct, Lab_Notes). Key ranges: Donor_ng_uL ranges from 50 to 250; HDR_Positive_Pct ranges from 8.4 to 31.8.',
      topic: 'Dosage & Survival Sheet',
      category: 'Literature',
      folder: 'HDR Assays',
      pinned: true,
      is_sample: true,
      preview: { sheetName: 'F2_HDR_Assay', rows: SAMPLE_SHEET_ROWS },
      created_at: now,
      updated_at: now
    },
    {
      id: 'sample-pcr-gel-fig3b',
      title: 'Cleanest Single-Fly 618 bp Gel Bands for Lab Group Slide Deck',
      source_type: 'image',
      source_url: '',
      file_name: 'PCR_Genotyping_Gel_Fig3B.svg',
      static_file_url: './samples/PCR_Genotyping_Gel_Fig3B.svg',
      file_mime: 'image/svg+xml',
      file_size: 1890,
      location_ref: 'Fig. 3B, Lanes 4 to 5',
      page_number: null,
      finding:
        '2% TAE agarose gel at 110V for 35 min cleanly resolved the 618 bp HDR knock-in band from the 420 bp wild-type allele with zero primer dimers.',
      ai_summary:
        'Vector figure "PCR_Genotyping_Gel_Fig3B.svg" annotations: Fig 3B Single-Fly Genotyping PCR Gel (2% Agarose, TAE, 110V, 35 min) comparing WT (420 bp), Het Knock-in, Homozygous HDR (618 bp), and lig4[169] HDR lanes.',
      topic: 'Gel Photography',
      category: 'Fun Purpose',
      folder: '',
      pinned: false,
      is_sample: true,
      preview: null,
      created_at: now,
      updated_at: now
    }
  ];
}

function buildSampleFolders() {
  const now = new Date().toISOString();
  return [
    { id: 'sample-folder-crispr', category: 'Experiment', name: 'CRISPR Injections', is_sample: true, created_at: now },
    { id: 'sample-folder-buffers', category: 'Material', name: 'Fly Buffers', is_sample: true, created_at: now },
    { id: 'sample-folder-hdr', category: 'Literature', name: 'HDR Assays', is_sample: true, created_at: now }
  ];
}

const activeObjectUrls = new Map();

function toUint8Bytes(raw) {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw.byteLength > 0 ? raw : null;
  if (raw instanceof ArrayBuffer) return raw.byteLength > 0 ? new Uint8Array(raw) : null;
  if (ArrayBuffer.isView(raw)) {
    return raw.byteLength > 0 ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : null;
  }
  return null;
}

function getOrCreateObjectUrl(entryId, bytes, mime, versionKey = '') {
  const cached = activeObjectUrls.get(entryId);
  if (cached && cached.versionKey === versionKey) {
    return cached.url;
  }
  if (cached?.url) {
    URL.revokeObjectURL(cached.url);
  }
  const blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  activeObjectUrls.set(entryId, { url, versionKey });
  return url;
}

function hydrateMetadataOnly(record, availableFileIds = new Set()) {
  const category = normalizeCategory(record.category, record.status);
  const mime = inferMimeType(record.file_name, record.file_mime);
  const hasStoredBinary = availableFileIds.has(record.id);
  const cachedUrl = activeObjectUrls.get(record.id)?.url || '';
  const fileUrl = record.static_file_url || cachedUrl;
  const attachmentMissing = Boolean(record.file_name && !record.static_file_url && !hasStoredBinary && !cachedUrl);

  const copy = {
    ...record,
    file_mime: mime,
    ai_summary: record.ai_summary || '',
    folder: (record.folder || '').trim(),
    category,
    has_stored_binary: hasStoredBinary,
    file_url: fileUrl,
    attachment_missing: attachmentMissing
  };
  delete copy.file_blob;
  delete copy.file_bytes;
  return copy;
}

// On-demand lazy binary file loader (checks memory cache -> IndexedDB entry_files -> OPFS disk mirror, and self-heals!)
export async function resolveEntryFileUrl(entry) {
  if (!entry) return '';
  if (entry.static_file_url) return entry.static_file_url;

  const mime = inferMimeType(entry.file_name, entry.file_mime);

  // 1. Check IndexedDB entry_files
  const db = await openVaultDb();
  const fileRec = await getOneRecord(db, STORE_FILES, entry.id);
  db.close();

  let bytes = toUint8Bytes(fileRec?.bytes);
  if (bytes) {
    const vKey = `${fileRec.updated_at || entry.updated_at || ''}-${bytes.byteLength}`;
    // Background mirror to OPFS if not mirrored yet
    readOpfsFileBytes(entry.id).then((opfsBytes) => {
      if (!opfsBytes) writeOpfsFileBytes(entry.id, bytes);
    });
    return getOrCreateObjectUrl(entry.id, bytes, fileRec.file_mime || mime, vKey);
  }

  // 2. Self-heal from OPFS (Origin Private File System) disk mirror if IndexedDB missed it!
  const opfsBytes = await readOpfsFileBytes(entry.id);
  if (opfsBytes && opfsBytes.byteLength > 0) {
    const now = entry.updated_at || new Date().toISOString();
    const healDb = await openVaultDb();
    const tx = healDb.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put({
      id: entry.id,
      bytes: opfsBytes,
      file_name: entry.file_name || 'document',
      file_mime: mime,
      file_size: opfsBytes.byteLength,
      updated_at: now
    });
    await txPromise(tx).catch(() => {});
    healDb.close();
    return getOrCreateObjectUrl(entry.id, opfsBytes, mime, `${now}-${opfsBytes.byteLength}`);
  }

  return '';
}

export async function ensureVaultReady() {
  const db = await openVaultDb();
  let existing = await getAllRecords(db, STORE_ENTRIES);

  // Self-heal metadata from OPFS / localStorage mirror if IndexedDB entries were ever unexpectedly empty
  if (existing.length === 0 && localStorage.getItem(META_SEEDED_KEY)) {
    const mirror = await readMetadataMirror();
    if (mirror && Array.isArray(mirror.entries) && mirror.entries.length > 0) {
      const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS], 'readwrite');
      const eStore = tx.objectStore(STORE_ENTRIES);
      const fStore = tx.objectStore(STORE_FOLDERS);
      for (const e of mirror.entries) {
        if (e.id && e.title) eStore.put(e);
      }
      for (const f of mirror.folders || []) {
        if (f.id && f.name) fStore.put(f);
      }
      await txPromise(tx);
      existing = await getAllRecords(db, STORE_ENTRIES);
    }
  }

  if (existing.length === 0 && !localStorage.getItem(META_SEEDED_KEY)) {
    const samples = buildSeedSamples();
    const sampleFolders = buildSampleFolders();
    const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS], 'readwrite');
    const store = tx.objectStore(STORE_ENTRIES);
    const fStore = tx.objectStore(STORE_FOLDERS);
    for (const sample of samples) store.put(sample);
    for (const sf of sampleFolders) fStore.put(sf);
    await txPromise(tx);
    localStorage.setItem(META_SEEDED_KEY, '1');
    localStorage.setItem(META_SCHEMA_V2_KEY, '1');
    localStorage.setItem(META_SCHEMA_V3_KEY, '1');
    localStorage.setItem(META_FOLDERS_V1_KEY, '1');
    localStorage.setItem(META_BYTE_FILES_V1_KEY, '1');
    localStorage.setItem(META_OPFS_MIRROR_V4_KEY, '1');
    await writeMetadataMirrors(samples, sampleFolders);
  } else if (
    !localStorage.getItem(META_SCHEMA_V2_KEY) ||
    !localStorage.getItem(META_SCHEMA_V3_KEY) ||
    !localStorage.getItem(META_FOLDERS_V1_KEY) ||
    !localStorage.getItem(META_BYTE_FILES_V1_KEY)
  ) {
    const extractedFiles = [];
    for (const item of existing) {
      if (item.file_blob instanceof Blob && item.file_blob.size > 0) {
        try {
          const buf = await item.file_blob.arrayBuffer();
          if (buf.byteLength > 0) {
            extractedFiles.push({
              id: item.id,
              bytes: new Uint8Array(buf),
              file_name: item.file_name || 'document',
              file_mime: inferMimeType(item.file_name, item.file_mime || item.file_blob.type),
              file_size: buf.byteLength,
              updated_at: item.updated_at || new Date().toISOString()
            });
          }
        } catch {
          // ignore unreadable legacy blob
        }
      } else if (toUint8Bytes(item.file_bytes)) {
        const b = toUint8Bytes(item.file_bytes);
        extractedFiles.push({
          id: item.id,
          bytes: b,
          file_name: item.file_name || 'document',
          file_mime: inferMimeType(item.file_name, item.file_mime),
          file_size: b.byteLength,
          updated_at: item.updated_at || new Date().toISOString()
        });
      }
    }

    for (const ef of extractedFiles) {
      await writeOpfsFileBytes(ef.id, ef.bytes);
    }

    const freshSamplesById = new Map(buildSeedSamples().map((s) => [s.id, s]));
    const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS, STORE_FILES], 'readwrite');
    const store = tx.objectStore(STORE_ENTRIES);
    const fStore = tx.objectStore(STORE_FOLDERS);
    const fileStore = tx.objectStore(STORE_FILES);

    for (const ef of extractedFiles) {
      fileStore.put(ef);
    }

    let hasAnySample = false;
    for (const item of existing) {
      if (item.is_sample && freshSamplesById.has(item.id)) {
        hasAnySample = true;
        store.put(freshSamplesById.get(item.id));
      } else {
        const migrated = {
          ...item,
          file_mime: inferMimeType(item.file_name, item.file_mime),
          ai_summary: item.ai_summary || '',
          folder: item.folder || '',
          category: normalizeCategory(item.category, item.status)
        };
        delete migrated.file_blob;
        delete migrated.file_bytes;
        delete migrated.status;
        delete migrated.usage_note;
        delete migrated.experiment;
        delete migrated.organism;
        store.put(migrated);
      }
    }
    if (hasAnySample && !localStorage.getItem(META_FOLDERS_V1_KEY)) {
      for (const sf of buildSampleFolders()) {
        fStore.put(sf);
      }
    }
    await txPromise(tx);
    localStorage.setItem(META_SCHEMA_V2_KEY, '1');
    localStorage.setItem(META_SCHEMA_V3_KEY, '1');
    localStorage.setItem(META_FOLDERS_V1_KEY, '1');
    localStorage.setItem(META_BYTE_FILES_V1_KEY, '1');
  }

  // One-time v4 OPFS backfill for any files uploaded prior to OPFS dual-mirroring
  if (!localStorage.getItem(META_OPFS_MIRROR_V4_KEY)) {
    const idbKeys = await getAllStoreKeys(db, STORE_FILES);
    const opfsKeys = await listOpfsFileIds();
    for (const key of idbKeys) {
      if (!opfsKeys.has(key)) {
        const rec = await getOneRecord(db, STORE_FILES, key);
        const bytes = toUint8Bytes(rec?.bytes);
        if (bytes) {
          await writeOpfsFileBytes(key, bytes);
        }
      }
    }
    const latestEntries = await getAllRecords(db, STORE_ENTRIES);
    const latestFolders = await getAllRecords(db, STORE_FOLDERS);
    await writeMetadataMirrors(latestEntries, latestFolders);
    localStorage.setItem(META_OPFS_MIRROR_V4_KEY, '1');
  }

  db.close();
}

async function refreshMirrorsFromDb() {
  const db = await openVaultDb();
  const entries = await getAllRecords(db, STORE_ENTRIES);
  const folders = await getAllRecords(db, STORE_FOLDERS);
  db.close();
  await writeMetadataMirrors(entries, folders);
}

export async function queryEntries(filters = {}) {
  await ensureVaultReady();
  const db = await openVaultDb();
  const rawRows = await getAllRecords(db, STORE_ENTRIES);
  const rawFolders = await getAllRecords(db, STORE_FOLDERS);
  const idbFileKeys = await getAllStoreKeys(db, STORE_FILES);
  db.close();

  const opfsFileKeys = await listOpfsFileIds();
  const availableFileIds = new Set([...idbFileKeys, ...opfsFileKeys]);

  const allRows = rawRows.map((r) => hydrateMetadataOnly(r, availableFileIds));
  allRows.sort((a, b) => {
    if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  const folderMap = new Map();
  for (const f of rawFolders) {
    const cat = normalizeCategory(f.category);
    const name = String(f.name || '').trim();
    if (!name) continue;
    const key = `${cat}::${name.toLowerCase()}`;
    folderMap.set(key, {
      id: f.id,
      category: cat,
      name,
      count: 0,
      created_at: f.created_at || ''
    });
  }
  for (const r of allRows) {
    if (!r.folder) continue;
    const key = `${r.category}::${r.folder.toLowerCase()}`;
    if (!folderMap.has(key)) {
      folderMap.set(key, {
        id: `implicit-${key}`,
        category: r.category,
        name: r.folder,
        count: 1,
        created_at: r.created_at || ''
      });
    } else {
      folderMap.get(key).count += 1;
    }
  }

  const folders = [...folderMap.values()].sort(
    (a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name)
  );

  const q = (filters.q || '').trim().toLowerCase();
  const filtered = allRows.filter((row) => {
    if (filters.category && row.category !== filters.category) return false;
    if (filters.folder) {
      if (filters.folder === '__unfiled__') {
        if (row.folder) return false;
      } else if (filters.folder.includes('::')) {
        const [fCat, fName] = filters.folder.split('::');
        if (row.category !== fCat || row.folder !== fName) return false;
      } else if (row.folder !== filters.folder) {
        return false;
      }
    }
    if (filters.topic && row.topic !== filters.topic) return false;
    if (filters.source_type && row.source_type !== filters.source_type) return false;
    if (filters.pinned && !row.pinned) return false;
    if (q) {
      const hay = [
        row.title,
        row.location_ref,
        row.finding,
        row.ai_summary,
        row.category,
        row.folder,
        row.topic,
        row.file_name,
        row.source_url,
        row.preview ? JSON.stringify(row.preview) : ''
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    }
    return true;
  });

  const countMap = (field) => {
    const map = new Map();
    for (const r of allRows) {
      const val = String(r[field] || '').trim();
      if (!val) continue;
      map.set(val, (map.get(val) || 0) + 1);
    }
    return [...map.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  };

  const categoryCounts = {};
  for (const cat of CATEGORIES) categoryCounts[cat] = 0;
  for (const r of allRows) {
    categoryCounts[r.category] = (categoryCounts[r.category] || 0) + 1;
  }

  return {
    totalAll: allRows.length,
    pinnedCount: allRows.filter((r) => Boolean(r.pinned)).length,
    hasSamples: allRows.some((r) => Boolean(r.is_sample)),
    entries: filtered,
    folders,
    categoryCounts,
    facets: {
      topics: countMap('topic'),
      sourceTypes: countMap('source_type')
    }
  };
}

export async function createFolder(category, rawName) {
  const cat = normalizeCategory(category);
  const name = String(rawName || '').trim();
  if (!name) throw new Error('Enter a folder name.');

  const db = await openVaultDb();
  const existing = await getAllRecords(db, STORE_FOLDERS);
  const match = existing.find(
    (f) => normalizeCategory(f.category) === cat && String(f.name || '').trim().toLowerCase() === name.toLowerCase()
  );
  if (match) {
    db.close();
    return match;
  }

  const record = {
    id:
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    category: cat,
    name,
    is_sample: false,
    created_at: new Date().toISOString()
  };

  const tx = db.transaction(STORE_FOLDERS, 'readwrite');
  tx.objectStore(STORE_FOLDERS).put(record);
  await txPromise(tx);
  db.close();
  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder();
  return record;
}

export async function renameFolder(folderId, rawNewName) {
  const newName = String(rawNewName || '').trim();
  if (!newName) throw new Error('Folder name cannot be empty.');

  const db = await openVaultDb();
  const folders = await getAllRecords(db, STORE_FOLDERS);
  const entries = await getAllRecords(db, STORE_ENTRIES);
  const target = folders.find((f) => f.id === folderId);

  if (!target) {
    db.close();
    throw new Error('Folder not found.');
  }

  const cat = normalizeCategory(target.category);
  const oldName = String(target.name || '').trim();

  const tx = db.transaction([STORE_FOLDERS, STORE_ENTRIES], 'readwrite');
  const fStore = tx.objectStore(STORE_FOLDERS);
  const eStore = tx.objectStore(STORE_ENTRIES);

  fStore.put({ ...target, name: newName, is_sample: false });

  for (const e of entries) {
    if (normalizeCategory(e.category, e.status) === cat && String(e.folder || '').trim() === oldName) {
      eStore.put({ ...e, folder: newName, updated_at: new Date().toISOString() });
    }
  }

  await txPromise(tx);
  db.close();
  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder();
  return newName;
}

export async function deleteFolder(folderId, fallbackCat = '', fallbackName = '') {
  const db = await openVaultDb();
  const folders = await getAllRecords(db, STORE_FOLDERS);
  const entries = await getAllRecords(db, STORE_ENTRIES);
  const target = folders.find((f) => f.id === folderId);

  const cat = target ? normalizeCategory(target.category) : normalizeCategory(fallbackCat);
  const oldName = target ? String(target.name || '').trim() : String(fallbackName || '').trim();

  const tx = db.transaction([STORE_FOLDERS, STORE_ENTRIES], 'readwrite');
  const fStore = tx.objectStore(STORE_FOLDERS);
  const eStore = tx.objectStore(STORE_ENTRIES);

  if (target) fStore.delete(target.id);

  for (const e of entries) {
    if (normalizeCategory(e.category, e.status) === cat && String(e.folder || '').trim() === oldName) {
      eStore.put({ ...e, folder: '', updated_at: new Date().toISOString() });
    }
  }

  await txPromise(tx);
  db.close();
  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder();
}

export async function createEntry(input, file = null) {
  let fileName = '';
  let fileMime = '';
  let fileSize = 0;
  let fileBytes = null;
  let preview = null;

  if (file instanceof File) {
    fileName = file.name;
    fileMime = inferMimeType(file.name, file.type);
    const buf = await file.arrayBuffer();
    fileBytes = new Uint8Array(buf);
    fileSize = fileBytes.byteLength;
    preview = await parseSpreadsheetFile(file);
  }

  const sourceUrl = (input.source_url || '').trim();
  const finding = (input.finding || '').trim();
  if (!finding && !fileBytes && !sourceUrl) {
    throw new Error('Add a file, URL, or note before saving.');
  }

  const sourceType = detectSourceType(fileName, fileMime, sourceUrl);
  let title = (input.title || '').trim();
  if (!title) {
    if (fileName) {
      title = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    } else if (sourceUrl) {
      try {
        const u = new URL(sourceUrl);
        title = `${u.hostname.replace(/^www\./, '')}${u.pathname !== '/' ? u.pathname : ''}`;
      } catch {
        title = sourceUrl.slice(0, 72);
      }
    } else {
      title = finding.slice(0, 68);
    }
  }

  const locationRef = (input.location_ref || '').trim();
  const pageNumber = extractPageNumber(locationRef);
  const now = new Date().toISOString();
  const id =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const category = normalizeCategory(input.category, input.status);
  const folderName = (input.folder || '').trim();

  if (folderName) {
    await createFolder(category, folderName);
  }

  const record = {
    id,
    title,
    source_type: sourceType,
    source_url: sourceUrl,
    file_name: fileName,
    static_file_url: '',
    file_mime: fileMime,
    file_size: fileSize,
    location_ref: locationRef,
    page_number: pageNumber,
    finding: finding || 'Source uploaded for review.',
    ai_summary: (input.ai_summary || '').trim(),
    topic: (input.topic || '').trim(),
    category,
    folder: folderName,
    pinned: Boolean(input.pinned),
    is_sample: false,
    preview,
    created_at: now,
    updated_at: now
  };

  const fileRecord = fileBytes
    ? {
        id,
        bytes: fileBytes,
        file_name: fileName,
        file_mime: fileMime,
        file_size: fileSize,
        updated_at: now
      }
    : null;

  // 1. Write to IndexedDB (entries + entry_files)
  const db = await openVaultDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_FILES], 'readwrite');
  tx.objectStore(STORE_ENTRIES).put(record);
  if (fileRecord) {
    tx.objectStore(STORE_FILES).put(fileRecord);
  }
  await txPromise(tx);

  // Verify binary read-back from IndexedDB immediately
  let verifiedBytes = null;
  if (fileRecord) {
    const readBack = await getOneRecord(db, STORE_FILES, id);
    verifiedBytes = toUint8Bytes(readBack?.bytes);
  }
  db.close();

  // 2. Write redundant binary copy to OPFS (Origin Private File System)
  if (fileBytes) {
    await writeOpfsFileBytes(id, fileBytes);
    if (!verifiedBytes) verifiedBytes = await readOpfsFileBytes(id);
    if (!verifiedBytes) {
      throw new Error('Browser blocked local file storage. Check that you are not in Private/Incognito mode.');
    }
    getOrCreateObjectUrl(id, verifiedBytes, fileMime, `${now}-${verifiedBytes.byteLength}`);
  }

  // 3. Update OPFS + localStorage metadata mirrors & optional local computer folder
  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder(fileBytes ? { id, fileName, bytes: fileBytes } : null);

  return hydrateMetadataOnly(record, new Set(fileBytes ? [id] : []));
}

export async function updateEntry(id, patch, newFile = null) {
  let db = await openVaultDb();
  const all = await getAllRecords(db, STORE_ENTRIES);
  const idbKeys = await getAllStoreKeys(db, STORE_FILES);
  db.close();
  const opfsKeys = await listOpfsFileIds();
  const existingKeys = new Set([...idbKeys, ...opfsKeys]);

  const existing = all.find((r) => r.id === id);
  if (!existing) {
    throw new Error('Entry not found');
  }

  const prevCat = normalizeCategory(existing.category, existing.status);
  const nextCat = patch.category !== undefined ? normalizeCategory(patch.category, prevCat) : prevCat;
  const nextFolder =
    patch.folder !== undefined
      ? String(patch.folder).trim()
      : nextCat !== prevCat
        ? ''
        : String(existing.folder || '').trim();

  if (nextFolder) {
    await createFolder(nextCat, nextFolder);
  }

  const now = new Date().toISOString();
  let fileName = existing.file_name || '';
  let fileMime = inferMimeType(fileName, existing.file_mime);
  let fileSize = existing.file_size || 0;
  let sourceType = existing.source_type;
  let preview = existing.preview || null;
  let newFileRecord = null;

  if (newFile instanceof File) {
    fileName = newFile.name;
    fileMime = inferMimeType(newFile.name, newFile.type);
    const buf = await newFile.arrayBuffer();
    const bytes = new Uint8Array(buf);
    fileSize = bytes.byteLength;
    preview = await parseSpreadsheetFile(newFile);
    sourceType = detectSourceType(
      fileName,
      fileMime,
      patch.source_url !== undefined ? patch.source_url : existing.source_url
    );
    newFileRecord = {
      id,
      bytes,
      file_name: fileName,
      file_mime: fileMime,
      file_size: fileSize,
      updated_at: now
    };
  }

  const locationRef = patch.location_ref !== undefined ? String(patch.location_ref).trim() : existing.location_ref;
  const updated = {
    ...existing,
    title: patch.title !== undefined ? String(patch.title).trim() || existing.title : existing.title,
    source_type: sourceType,
    source_url: patch.source_url !== undefined ? String(patch.source_url).trim() : existing.source_url,
    file_name: fileName,
    static_file_url: newFileRecord ? '' : (existing.static_file_url || ''),
    file_mime: fileMime,
    file_size: fileSize,
    preview,
    location_ref: locationRef,
    page_number: extractPageNumber(locationRef),
    finding: patch.finding !== undefined ? String(patch.finding).trim() : existing.finding,
    ai_summary: patch.ai_summary !== undefined ? String(patch.ai_summary).trim() : (existing.ai_summary || ''),
    topic: patch.topic !== undefined ? String(patch.topic).trim() : existing.topic,
    category: nextCat,
    folder: nextFolder,
    pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : Boolean(existing.pinned),
    updated_at: now
  };

  delete updated.file_blob;
  delete updated.file_bytes;
  delete updated.status;
  delete updated.usage_note;
  delete updated.experiment;
  delete updated.organism;

  db = await openVaultDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_FILES], 'readwrite');
  tx.objectStore(STORE_ENTRIES).put(updated);
  if (newFileRecord) {
    tx.objectStore(STORE_FILES).put(newFileRecord);
  }
  await txPromise(tx);
  db.close();

  if (newFileRecord) {
    await writeOpfsFileBytes(id, newFileRecord.bytes);
    getOrCreateObjectUrl(id, newFileRecord.bytes, fileMime, `${now}-${newFileRecord.bytes.byteLength}`);
    existingKeys.add(id);
  }

  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder(
    newFileRecord ? { id, fileName: newFileRecord.file_name, bytes: newFileRecord.bytes } : null
  );

  return hydrateMetadataOnly(updated, existingKeys);
}

export async function deleteEntry(id) {
  const cached = activeObjectUrls.get(id);
  if (cached?.url) {
    URL.revokeObjectURL(cached.url);
    activeObjectUrls.delete(id);
  }
  const db = await openVaultDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_FILES], 'readwrite');
  tx.objectStore(STORE_ENTRIES).delete(id);
  tx.objectStore(STORE_FILES).delete(id);
  await txPromise(tx);
  db.close();

  await deleteOpfsFileBytes(id);
  await refreshMirrorsFromDb();
  await syncToLinkedLocalFolder();
}

export async function clearSampleEntries() {
  const db = await openVaultDb();
  const all = await getAllRecords(db, STORE_ENTRIES);
  const allFolders = await getAllRecords(db, STORE_FOLDERS);
  const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS], 'readwrite');
  const store = tx.objectStore(STORE_ENTRIES);
  const fStore = tx.objectStore(STORE_FOLDERS);
  for (const r of all) {
    if (r.is_sample) store.delete(r.id);
  }
  for (const f of allFolders) {
    if (f.is_sample) fStore.delete(f.id);
  }
  await txPromise(tx);
  db.close();
  await refreshMirrorsFromDb();
}

export async function restoreSampleEntries() {
  const db = await openVaultDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS], 'readwrite');
  const store = tx.objectStore(STORE_ENTRIES);
  const fStore = tx.objectStore(STORE_FOLDERS);
  for (const sample of buildSeedSamples()) {
    store.put(sample);
  }
  for (const sf of buildSampleFolders()) {
    fStore.put(sf);
  }
  await txPromise(tx);
  db.close();
  await refreshMirrorsFromDb();
}

function bytesToDataUrl(bytes, mime = 'application/octet-stream') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([bytes], { type: mime }));
  });
}

function dataUrlToUint8(dataUrl, fallbackMime = 'application/octet-stream') {
  const [meta, b64] = String(dataUrl).split(',');
  const mimeMatch = meta.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime };
}

export async function exportVaultBackupJson() {
  const db = await openVaultDb();
  const all = await getAllRecords(db, STORE_ENTRIES);
  const folders = await getAllRecords(db, STORE_FOLDERS);

  const serialized = [];
  for (const r of all) {
    const copy = { ...r, category: normalizeCategory(r.category, r.status), folder: r.folder || '' };
    delete copy.status;
    delete copy.usage_note;
    delete copy.experiment;
    delete copy.organism;

    const fRec = await getOneRecord(db, STORE_FILES, r.id);
    let bytes = toUint8Bytes(fRec?.bytes);
    if (!bytes && r.file_name && !r.static_file_url) {
      bytes = await readOpfsFileBytes(r.id);
    }
    if (bytes) {
      copy.file_data_url = await bytesToDataUrl(bytes, inferMimeType(r.file_name, fRec?.file_mime || r.file_mime));
    }
    delete copy.file_blob;
    delete copy.file_bytes;
    serialized.push(copy);
  }
  db.close();

  return JSON.stringify(
    {
      app: 'Miffy Study Vault',
      version: 4,
      exported_at: new Date().toISOString(),
      folders,
      entries: serialized
    },
    null,
    2
  );
}

export async function importVaultBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  const list = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const folderList = Array.isArray(parsed?.folders) ? parsed.folders : [];
  if (!list.length && !folderList.length) throw new Error('Backup file contained no entries');

  const opfsWrites = [];
  const db = await openVaultDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_FOLDERS, STORE_FILES], 'readwrite');
  const store = tx.objectStore(STORE_ENTRIES);
  const fStore = tx.objectStore(STORE_FOLDERS);
  const fileStore = tx.objectStore(STORE_FILES);

  for (const f of folderList) {
    if (f.id && f.name) fStore.put(f);
  }

  for (const item of list) {
    const copy = {
      ...item,
      folder: item.folder || '',
      category: normalizeCategory(item.category, item.status)
    };
    delete copy.status;
    delete copy.usage_note;
    delete copy.experiment;
    delete copy.organism;
    delete copy.file_blob;
    delete copy.file_bytes;

    if (copy.file_data_url && copy.id) {
      const { bytes, mime } = dataUrlToUint8(copy.file_data_url, inferMimeType(copy.file_name, copy.file_mime));
      fileStore.put({
        id: copy.id,
        bytes,
        file_name: copy.file_name || 'document',
        file_mime: mime,
        file_size: bytes.byteLength,
        updated_at: copy.updated_at || new Date().toISOString()
      });
      opfsWrites.push({ id: copy.id, bytes });
      copy.file_mime = mime;
      copy.file_size = bytes.byteLength;
      delete copy.file_data_url;
    }
    if (copy.id && copy.title) {
      store.put(copy);
    }
  }
  await txPromise(tx);
  db.close();

  for (const w of opfsWrites) {
    await writeOpfsFileBytes(w.id, w.bytes);
  }
  await refreshMirrorsFromDb();
  return list.length;
}
