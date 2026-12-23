import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { ensureSampleAssets } from './generate-samples.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'docs');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SAMPLES_DIR = path.join(__dirname, 'samples');
const PORT = Number(process.env.PORT || 4173);

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const sampleAssets = ensureSampleAssets();

const db = new DatabaseSync(path.join(DATA_DIR, 'vault.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_url TEXT DEFAULT '',
    file_name TEXT DEFAULT '',
    file_stored TEXT DEFAULT '',
    file_mime TEXT DEFAULT '',
    file_size INTEGER DEFAULT 0,
    location_ref TEXT DEFAULT '',
    page_number INTEGER,
    finding TEXT NOT NULL,
    usage_note TEXT DEFAULT '',
    experiment TEXT DEFAULT '',
    organism TEXT DEFAULT '',
    topic TEXT DEFAULT '',
    status TEXT DEFAULT 'To Try',
    pinned INTEGER DEFAULT 0,
    is_sample INTEGER DEFAULT 0,
    preview_json TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function extractPageNumber(locationRef) {
  if (!locationRef) return null;
  const match = String(locationRef).match(/(?:page|pg\.?|p\.?)\s*(\d{1,4})/i) || String(locationRef).match(/^(\d{1,4})$/);
  return match ? Number(match[1]) : null;
}

function decodeXmlEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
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

function unzipEntries(buffer) {
  const entries = new Map();
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minPos = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minPos; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cdOffset + 10);
    const compSize = buffer.readUInt32LE(cdOffset + 20);
    const nameLen = buffer.readUInt16LE(cdOffset + 28);
    const extraLen = buffer.readUInt16LE(cdOffset + 30);
    const commentLen = buffer.readUInt16LE(cdOffset + 32);
    const localOffset = buffer.readUInt32LE(cdOffset + 42);
    const name = buffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    if (localOffset + 30 <= buffer.length && buffer.readUInt32LE(localOffset) === 0x04034b50) {
      const lNameLen = buffer.readUInt16LE(localOffset + 26);
      const lExtraLen = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const compSlice = buffer.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        entries.set(name, compSlice);
      } else if (method === 8) {
        try {
          entries.set(name, zlib.inflateRawSync(compSlice));
        } catch {
          // ignore malformed entry
        }
      }
    }
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function colLettersToIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseXlsxPreview(buffer) {
  try {
    const zip = unzipEntries(buffer);
    if (!zip.size) return null;

    let sheetName = 'Sheet 1';
    const wbXml = zip.get('xl/workbook.xml')?.toString('utf8') || '';
    const nameMatch = wbXml.match(/<sheet[^>]*?\bname="([^"]+)"/i);
    if (nameMatch) sheetName = decodeXmlEntities(nameMatch[1]);

    const sharedStrings = [];
    const ssXml = zip.get('xl/sharedStrings.xml')?.toString('utf8') || '';
    if (ssXml) {
      const siMatches = ssXml.matchAll(/<si[\s>][\s\S]*?<\/si>/gi);
      for (const m of siMatches) {
        const texts = [...m[0].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)].map((t) => decodeXmlEntities(t[1]));
        sharedStrings.push(texts.join(''));
      }
    }

    let sheetXml = zip.get('xl/worksheets/sheet1.xml')?.toString('utf8') || '';
    if (!sheetXml) {
      for (const [k, v] of zip.entries()) {
        if (k.startsWith('xl/worksheets/sheet') && k.endsWith('.xml')) {
          sheetXml = v.toString('utf8');
          break;
        }
      }
    }
    if (!sheetXml) return null;

    const rows = [];
    const rowMatches = sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi);
    for (const rm of rowMatches) {
      const rowArr = [];
      const cellMatches = rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi);
      for (const cm of cellMatches) {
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
          if (cellType === 's') {
            val = sharedStrings[Number(rawV)] ?? rawV;
          } else {
            val = rawV;
          }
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

function seedInitialSamplesIfEmpty() {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM entries').get();
  if (countRow && countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO entries (
      id, title, source_type, source_url, file_name, file_stored, file_mime, file_size,
      location_ref, page_number, finding, usage_note, experiment, organism, topic,
      status, pinned, is_sample, preview_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const pdfPath = path.join(UPLOADS_DIR, `sample-${sampleAssets.pdfName}`);
  const xlsxPath = path.join(UPLOADS_DIR, `sample-${sampleAssets.xlsxName}`);
  const svgPath = path.join(UPLOADS_DIR, `sample-${sampleAssets.svgName}`);

  insert.run(
    crypto.randomUUID(),
    'Genome Engineering of Drosophila with CRISPR RNA-Guided Cas9 (Gratz et al.)',
    'pdf',
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC3730909/',
    sampleAssets.pdfName,
    `sample-${sampleAssets.pdfName}`,
    'application/pdf',
    fs.statSync(pdfPath).size,
    'Page 19, Table 2',
    19,
    'Co-injecting ssODN donor at 100 ng/uL with gRNA plasmid (100 ng/uL) into vasa-Cas9 embryos yielded 22.4% germline HDR transmission when recovered at 25 C under halocarbon oil 27.',
    'Use this exact 100 ng/uL ssODN concentration and 25 C recovery (avoid 18 C cold shock) for next month’s F0 knock-in injections.',
    'CRISPR HDR Knock-in',
    'Drosophila melanogaster',
    'Embryo Microinjection',
    'To Try',
    1,
    1,
    '',
    now,
    now
  );

  insert.run(
    crypto.randomUUID(),
    'F2 Homology-Directed Repair Donor Concentration & Survival Matrix',
    'spreadsheet',
    '',
    sampleAssets.xlsxName,
    `sample-${sampleAssets.xlsxName}`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fs.statSync(xlsxPath).size,
    'F2_HDR_Assay, Row 6',
    null,
    'lig4[169] NHEJ-deficient background at 100 ng/uL ssODN increased HDR-positive progeny to 31.8% without the embryo toxicity seen at 250 ng/uL.',
    'Filter this before setting up F2 crosses if wild-type vasa-Cas9 knock-in efficiency drops below 15%.',
    'CRISPR HDR Knock-in',
    'Drosophila (lig4 mutant)',
    'Dosage & Survival Sheet',
    'Active Experiment',
    1,
    1,
    JSON.stringify({ sheetName: 'F2_HDR_Assay', rows: sampleAssets.sheetRows }),
    now,
    now
  );

  insert.run(
    crypto.randomUUID(),
    'CRISPR-Cas9 Genome Editing in Drosophila: Single-Fly Squish PCR Protocol',
    'url',
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC4506758/',
    '',
    '',
    '',
    0,
    'Section 2.4, Step 3',
    null,
    'Single-fly homogenate in 50 uL squishing buffer (10 mM Tris-HCl pH 8.2, 1 mM EDTA, 25 mM NaCl, 200 ug/mL Proteinase K): 37 C for 30 min, then 95 C for 2 min to inactivate Proteinase K.',
    'Quick wing-clip or single-fly screening recipe before discarding negative F1 balancer vials.',
    'F1 Genotyping PCR',
    'Drosophila melanogaster',
    'DNA Extraction Protocol',
    'Verified',
    0,
    1,
    '',
    now,
    now
  );

  insert.run(
    crypto.randomUUID(),
    'Agarose Gel Verification of 618 bp HDR Knock-in Amplicon',
    'image',
    '',
    sampleAssets.svgName,
    `sample-${sampleAssets.svgName}`,
    'image/svg+xml',
    fs.statSync(svgPath).size,
    'Fig. 3B, Lanes 4–5',
    null,
    '2% TAE agarose gel at 110V for 35 min cleanly resolves the 618 bp HDR knock-in band from the 420 bp wild-type allele without non-specific primer dimers.',
    'Reference gel running conditions when confirming homozygous F2 lines.',
    'F1 Genotyping PCR',
    'Genomic DNA',
    'Gel Electrophoresis',
    'Reference',
    0,
    1,
    '',
    now,
    now
  );
}

seedInitialSamplesIfEmpty();

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Upload exceeds 60 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function detectSourceType(fileName, fileMime, sourceUrl) {
  const ext = path.extname(fileName || '').toLowerCase();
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

function formatEntry(row) {
  let preview = null;
  if (row.preview_json) {
    try {
      preview = JSON.parse(row.preview_json);
    } catch {
      preview = null;
    }
  }
  return {
    ...row,
    pinned: Boolean(row.pinned),
    is_sample: Boolean(row.is_sample),
    file_url: row.file_stored ? `/uploads/${encodeURIComponent(row.file_stored)}` : '',
    preview
  };
}

function streamFile(req, res, filePath, forceDownload = false) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('File not found');
    return;
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] || 'application/octet-stream';
  const disposition = forceDownload
    ? `attachment; filename="${path.basename(filePath)}"`
    : 'inline';

  const range = req.headers.range;
  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
      if (start < stat.size && end < stat.size && start <= end) {
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
          'Content-Disposition': disposition
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': disposition
  });
  fs.createReadStream(filePath).pipe(res);
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${PORT}`);
      }
    }
  }
  return urls;
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    if (req.method === 'GET' && pathname === '/api/info') {
      return sendJson(res, 200, {
        port: PORT,
        lanUrls: getLanAddresses(),
        samples: [
          { name: sampleAssets.pdfName, label: 'Sample 20-page Drosophila CRISPR PDF (test Page 19)', url: `/samples/${encodeURIComponent(sampleAssets.pdfName)}` },
          { name: sampleAssets.xlsxName, label: 'Sample Drosophila F2 HDR Excel Sheet (.xlsx)', url: `/samples/${encodeURIComponent(sampleAssets.xlsxName)}` },
          { name: sampleAssets.svgName, label: 'Sample Genotyping PCR Gel Figure (.svg)', url: `/samples/${encodeURIComponent(sampleAssets.svgName)}` }
        ]
      });
    }

    if (req.method === 'GET' && pathname === '/api/entries') {
      const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
      const experiment = urlObj.searchParams.get('experiment') || '';
      const organism = urlObj.searchParams.get('organism') || '';
      const topic = urlObj.searchParams.get('topic') || '';
      const status = urlObj.searchParams.get('status') || '';
      const sourceType = urlObj.searchParams.get('source_type') || '';
      const pinnedOnly = urlObj.searchParams.get('pinned') === '1';

      const allRows = db.prepare('SELECT * FROM entries ORDER BY pinned DESC, updated_at DESC').all();
      const filtered = allRows.filter((row) => {
        if (experiment && row.experiment !== experiment) return false;
        if (organism && row.organism !== organism) return false;
        if (topic && row.topic !== topic) return false;
        if (status && row.status !== status) return false;
        if (sourceType && row.source_type !== sourceType) return false;
        if (pinnedOnly && !row.pinned) return false;
        if (q) {
          const hay = [
            row.title,
            row.location_ref,
            row.finding,
            row.usage_note,
            row.experiment,
            row.organism,
            row.topic,
            row.file_name,
            row.source_url,
            row.preview_json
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
          const val = (r[field] || '').trim();
          if (!val) continue;
          map.set(val, (map.get(val) || 0) + 1);
        }
        return [...map.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      };

      return sendJson(res, 200, {
        totalAll: allRows.length,
        hasSamples: allRows.some((r) => Boolean(r.is_sample)),
        entries: filtered.map(formatEntry),
        facets: {
          experiments: countMap('experiment'),
          organisms: countMap('organism'),
          topics: countMap('topic'),
          statuses: countMap('status'),
          sourceTypes: countMap('source_type')
        }
      });
    }

    if (req.method === 'POST' && pathname === '/api/entries') {
      const body = await readJsonBody(req);
      let fileName = (body.file_name || '').trim();
      let fileMime = (body.file_mime || '').trim();
      let fileStored = '';
      let fileSize = 0;
      let previewObj = null;

      if (body.file_base64 && fileName) {
        const cleanName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
        fileStored = `${Date.now()}-${cleanName}`;
        const rawBase64 = String(body.file_base64).includes(',')
          ? String(body.file_base64).split(',')[1]
          : String(body.file_base64);
        const buf = Buffer.from(rawBase64, 'base64');
        fileSize = buf.length;
        fs.writeFileSync(path.join(UPLOADS_DIR, fileStored), buf);

        const ext = path.extname(cleanName).toLowerCase();
        if (ext === '.csv') {
          previewObj = parseCsvRows(buf.toString('utf8'), ',');
        } else if (ext === '.tsv') {
          previewObj = parseCsvRows(buf.toString('utf8'), '\t');
        } else if (ext === '.xlsx') {
          previewObj = parseXlsxPreview(buf);
        }
      }

      const sourceUrl = (body.source_url || '').trim();
      const finding = (body.finding || '').trim();
      if (!finding && !fileStored && !sourceUrl) {
        return sendJson(res, 400, { error: 'Add a file, URL, or finding note before saving.' });
      }

      const sourceType = detectSourceType(fileName, fileMime, sourceUrl);
      let title = (body.title || '').trim();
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

      const locationRef = (body.location_ref || '').trim();
      const pageNumber = body.page_number ? Number(body.page_number) : extractPageNumber(locationRef);
      const now = new Date().toISOString();
      const id = crypto.randomUUID();

      db.prepare(`
        INSERT INTO entries (
          id, title, source_type, source_url, file_name, file_stored, file_mime, file_size,
          location_ref, page_number, finding, usage_note, experiment, organism, topic,
          status, pinned, is_sample, preview_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(
        id,
        title,
        sourceType,
        sourceUrl,
        fileName,
        fileStored,
        fileMime || MIME_MAP[path.extname(fileName).toLowerCase()] || '',
        fileSize,
        locationRef,
        pageNumber,
        finding || 'Source uploaded for review.',
        (body.usage_note || '').trim(),
        (body.experiment || '').trim(),
        (body.organism || '').trim(),
        (body.topic || '').trim(),
        (body.status || 'To Try').trim(),
        body.pinned ? 1 : 0,
        previewObj ? JSON.stringify(previewObj) : '',
        now,
        now
      );

      const created = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
      return sendJson(res, 201, { entry: formatEntry(created) });
    }

    if (req.method === 'PATCH' && pathname.startsWith('/api/entries/')) {
      const id = pathname.slice('/api/entries/'.length);
      const existing = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Entry not found' });

      const body = await readJsonBody(req);
      const locationRef = body.location_ref !== undefined ? String(body.location_ref).trim() : existing.location_ref;
      const pageNumber =
        body.page_number !== undefined
          ? (body.page_number ? Number(body.page_number) : null)
          : extractPageNumber(locationRef);
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE entries SET
          title = ?,
          source_url = ?,
          location_ref = ?,
          page_number = ?,
          finding = ?,
          usage_note = ?,
          experiment = ?,
          organism = ?,
          topic = ?,
          status = ?,
          pinned = ?,
          updated_at = ?
        WHERE id = ?
      `).run(
        body.title !== undefined ? String(body.title).trim() || existing.title : existing.title,
        body.source_url !== undefined ? String(body.source_url).trim() : existing.source_url,
        locationRef,
        pageNumber,
        body.finding !== undefined ? String(body.finding).trim() : existing.finding,
        body.usage_note !== undefined ? String(body.usage_note).trim() : existing.usage_note,
        body.experiment !== undefined ? String(body.experiment).trim() : existing.experiment,
        body.organism !== undefined ? String(body.organism).trim() : existing.organism,
        body.topic !== undefined ? String(body.topic).trim() : existing.topic,
        body.status !== undefined ? String(body.status).trim() : existing.status,
        body.pinned !== undefined ? (body.pinned ? 1 : 0) : existing.pinned,
        now,
        id
      );

      const updated = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
      return sendJson(res, 200, { entry: formatEntry(updated) });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/entries/')) {
      const id = pathname.slice('/api/entries/'.length);
      const existing = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Entry not found' });

      if (existing.file_stored && !existing.file_stored.startsWith('sample-')) {
        const fp = path.join(UPLOADS_DIR, existing.file_stored);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      }
      db.prepare('DELETE FROM entries WHERE id = ?').run(id);
      return sendJson(res, 200, { deleted: id });
    }

    if (req.method === 'POST' && pathname === '/api/clear-samples') {
      db.prepare('DELETE FROM entries WHERE is_sample = 1').run();
      return sendJson(res, 200, { cleared: true });
    }

    if (req.method === 'POST' && pathname === '/api/restore-samples') {
      db.prepare('DELETE FROM entries WHERE is_sample = 1').run();
      const current = db.prepare('SELECT COUNT(*) as cnt FROM entries').get();
      if (current.cnt === 0) {
        seedInitialSamplesIfEmpty();
      }
      return sendJson(res, 200, { restored: true });
    }

    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const file = path.basename(pathname.slice('/uploads/'.length));
      return streamFile(req, res, path.join(UPLOADS_DIR, file), urlObj.searchParams.get('download') === '1');
    }

    if (req.method === 'GET' && pathname.startsWith('/samples/')) {
      const file = path.basename(pathname.slice('/samples/'.length));
      return streamFile(req, res, path.join(SAMPLES_DIR, file), urlObj.searchParams.get('download') === '1');
    }

    const staticTarget = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(PUBLIC_DIR, staticTarget);
    if (resolved.startsWith(PUBLIC_DIR) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return streamFile(req, res, resolved);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const lan = getLanAddresses();
  console.log(`Research Vault running at http://localhost:${PORT}`);
  if (lan.length) console.log(`Cross-device LAN access: ${lan.join(', ')}`);
});
