// Client-side File Summarizer for PDFs, Spreadsheets (.xlsx/.csv), Word (.docx), Text, and Figures
// Works directly in the browser on GitHub Pages with offline fallback.

import { parseSpreadsheetFile, unzipEntriesInBrowser, extractPageNumber } from './storage.js';

const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs';
const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs';

let pdfJsPromise = null;

async function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = import(PDFJS_CDN)
      .then((mod) => {
        if (mod?.GlobalWorkerOptions) {
          mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
        }
        return mod;
      })
      .catch(() => null);
  }
  return pdfJsPromise;
}

function cleanExtractedText(raw) {
  return String(raw || '')
    .replace(/[-_=]{3,}/g, ' ')
    .replace(/-\s*\n\s*/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isBoilerplateSentence(s) {
  const lower = s.toLowerCase();
  if (s.length < 35) return true;
  if (/^(copyright|©|all rights reserved|received:|accepted:|published:|doi:|http|www\.|correspondence)/i.test(s)) {
    return true;
  }
  if ((s.match(/@/g) || []).length > 0) return true;
  if (/department of|university of|institute of|creative commons|open-access reference excerpt/i.test(lower) && s.length < 160) {
    return true;
  }
  return false;
}

function summarizeProse(rawText, { prefix = '', maxSentences = 3, maxChars = 420 } = {}) {
  const cleaned = cleanExtractedText(rawText);
  if (!cleaned) return prefix ? `${prefix} Attached document.` : '';

  // Prioritize text after "Abstract" or "Summary" or "KEY FINDING" if present
  let working = cleaned;
  const sectionMatch = cleaned.match(/(?:abstract|summary|overview|key finding)\s*[:\-—]?\s*([\s\S]{120,2400})/i);
  if (sectionMatch) {
    working = sectionMatch[1];
  }

  const normalized = working.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
  const rawSentences = normalized.split(/(?<=[a-zA-Z0-9)"][.!?])\s+(?=[A-Z"(])/).filter(Boolean);

  const candidates = [];
  for (let i = 0; i < rawSentences.length; i++) {
    const s = rawSentences[i].trim();
    if (isBoilerplateSentence(s)) continue;
    let score = 10 - Math.min(i, 6);
    if (/\d+\s*(%|ng|ug|mg|mm|ul|c|bp|hrs|min|days|fold)/i.test(s)) score += 5;
    if (/\b(show|demonstrate|yield|increase|reduce|protocol|result|conclude|method|identify|suggest|optimal)\b/i.test(s)) {
      score += 4;
    }
    if (s.length >= 55 && s.length <= 240) score += 3;
    candidates.push({ s, idx: i, score });
  }

  candidates.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked = candidates.slice(0, maxSentences).sort((a, b) => a.idx - b.idx);

  let body = picked.map((p) => p.s).join(' ');
  if (!body) {
    body = normalized.slice(0, maxChars);
  }
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars - 1).trimEnd()}…`;
  }

  return prefix ? `${prefix} ${body}` : body;
}

async function inflateZlibStream(uint8Slice) {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const format of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(uint8Slice);
      writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(out);
    } catch {
      // try next format
    }
  }
  return null;
}

function extractPdfOperatorsText(streamText) {
  const pieces = [];
  const blocks = streamText.match(/BT[\s\S]*?ET/g) || [streamText];
  for (const block of blocks) {
    for (const m of block.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
      pieces.push(
        m[1]
          .replace(/\\\(/g, '(')
          .replace(/\\\)/g, ')')
          .replace(/\\\\/g, '\\')
      );
    }
    for (const m of block.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      const sub = [...m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)].map((x) =>
        x[1].replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\')
      );
      if (sub.length) pieces.push(sub.join(''));
    }
  }
  return pieces.join('\n');
}

async function extractPdfFallback(arrayBuffer, targetPage = null) {
  const bytes = new Uint8Array(arrayBuffer);
  const latin = new TextDecoder('latin1').decode(bytes);

  const countMatches = [...latin.matchAll(/\/Count\s+(\d{1,4})/g)].map((m) => Number(m[1]));
  const pageCount = countMatches.length ? Math.max(...countMatches) : null;

  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  const pageTexts = [];
  let match;
  while ((match = streamRegex.exec(latin)) !== null) {
    const dict = match[1];
    const start = match.index + match[0].length;
    const endIdx = latin.indexOf('endstream', start);
    if (endIdx === -1) break;
    let sliceEnd = endIdx;
    if (latin[sliceEnd - 1] === '\n') sliceEnd--;
    if (latin[sliceEnd - 1] === '\r') sliceEnd--;

    let contentStr = '';
    if (/\/FlateDecode/.test(dict)) {
      const inflated = await inflateZlibStream(bytes.subarray(start, sliceEnd));
      if (inflated) contentStr = new TextDecoder('latin1').decode(inflated);
    } else if (!/\/DCTDecode|\/JPXDecode|\/Image/.test(dict)) {
      contentStr = latin.slice(start, sliceEnd);
    }

    if (contentStr && contentStr.includes('BT')) {
      const txt = extractPdfOperatorsText(contentStr).trim();
      if (txt) pageTexts.push(txt);
    }
  }

  let chosenText = '';
  if (targetPage && pageTexts[targetPage - 1]) {
    chosenText = pageTexts[targetPage - 1];
  } else {
    chosenText = pageTexts.slice(0, 3).join('\n\n');
  }

  return {
    pageCount: pageCount || pageTexts.length || 1,
    text: chosenText
  };
}

async function summarizePdfFile(file, locationRef = '') {
  const targetPage = extractPageNumber(locationRef);
  const arrayBuffer = await file.arrayBuffer();

  const pdfjs = await loadPdfJs();
  if (pdfjs?.getDocument) {
    try {
      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
      const pdf = await loadingTask.promise;
      const pageCount = pdf.numPages;

      const pagesToRead = [];
      if (targetPage && targetPage >= 1 && targetPage <= pageCount) {
        pagesToRead.push(targetPage);
      } else {
        for (let p = 1; p <= Math.min(3, pageCount); p++) pagesToRead.push(p);
      }

      const chunks = [];
      let detectedTitle = '';

      for (const pNum of pagesToRead) {
        const page = await pdf.getPage(pNum);
        const content = await page.getTextContent();
        if (pNum === 1 && content.items?.length) {
          // Pick largest font-height line near top of Page 1 as candidate title
          const topItems = content.items.filter((it) => it.str && it.str.trim().length > 3).slice(0, 18);
          let maxH = 0;
          for (const it of topItems) {
            const h = Math.abs(it.transform?.[3] || 0);
            if (h > maxH) maxH = h;
          }
          const titleParts = topItems
            .filter((it) => Math.abs((it.transform?.[3] || 0) - maxH) <= 1.2)
            .map((it) => it.str.trim());
          const joinedTitle = titleParts.join(' ').trim();
          if (joinedTitle.length >= 12 && joinedTitle.length <= 160) {
            detectedTitle = joinedTitle;
          }
        }
        const strings = content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' '));
        chunks.push(strings.join(''));
      }

      const prefix =
        targetPage && targetPage <= pageCount
          ? `Page ${targetPage} of ${pageCount} summary:`
          : `${pageCount}-page PDF summary:`;

      return {
        summary: summarizeProse(chunks.join('\n\n'), { prefix }),
        suggestedTitle: detectedTitle
      };
    } catch {
      // Fall through to native fallback parser
    }
  }

  const fb = await extractPdfFallback(arrayBuffer, targetPage);
  const prefix =
    targetPage && targetPage <= fb.pageCount
      ? `Page ${targetPage} of ${fb.pageCount} summary:`
      : `${fb.pageCount}-page PDF summary:`;

  return {
    summary: fb.text
      ? summarizeProse(fb.text, { prefix })
      : `${prefix} Attached PDF "${file.name}". Add key findings or notes here.`,
    suggestedTitle: ''
  };
}

function extractRowNumber(locationRef) {
  if (!locationRef) return null;
  const m = String(locationRef).match(/row\s*(\d{1,5})/i);
  return m ? Number(m[1]) : null;
}

async function summarizeSpreadsheet(file, locationRef = '') {
  const parsed = await parseSpreadsheetFile(file);
  if (!parsed || !parsed.rows?.length) {
    return {
      summary: `Attached spreadsheet "${file.name}".`,
      suggestedTitle: ''
    };
  }

  const [headers, ...dataRows] = parsed.rows;
  const cleanHeaders = headers.filter(Boolean);
  const targetRow = extractRowNumber(locationRef);

  if (targetRow && dataRows.length > 0) {
    const rowIdx = targetRow >= 2 ? targetRow - 2 : 0;
    const row = dataRows[rowIdx];
    if (row) {
      const pairs = cleanHeaders
        .slice(0, 6)
        .map((h, i) => `${h}: ${row[i] ?? 'N/A'}`)
        .join(', ');
      return {
        summary: `Sheet "${parsed.sheetName}" (${dataRows.length} rows) at Row ${targetRow} -> ${pairs}.`,
        suggestedTitle: ''
      };
    }
  }

  const firstSample = dataRows[0]
    ? cleanHeaders
        .slice(0, 4)
        .map((h, i) => `${h}=${dataRows[0][i] ?? ''}`)
        .join(', ')
    : '';

  return {
    summary: `Sheet "${parsed.sheetName}" with ${dataRows.length} data rows across ${cleanHeaders.length} columns (${cleanHeaders.slice(0, 7).join(', ')})${firstSample ? `. Sample entry: ${firstSample}.` : '.'}`,
    suggestedTitle: ''
  };
}

async function summarizeDocx(file) {
  try {
    const zip = await unzipEntriesInBrowser(await file.arrayBuffer(), (name) => name === 'word/document.xml');
    const xml = zip.get('word/document.xml') || '';
    if (!xml) return { summary: `Attached Word document "${file.name}".`, suggestedTitle: '' };
    const paragraphs = [...xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)]
      .map((p) => [...p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(''))
      .filter((t) => t.trim().length > 0);
    return {
      summary: summarizeProse(paragraphs.slice(0, 18).join('\n'), { prefix: 'Document summary:' }),
      suggestedTitle: paragraphs[0]?.length <= 120 ? paragraphs[0].trim() : ''
    };
  } catch {
    return { summary: `Attached Word document "${file.name}".`, suggestedTitle: '' };
  }
}

async function summarizeImage(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.svg') || file.type === 'image/svg+xml') {
    const svgText = await file.text();
    const labels = [...svgText.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').trim())
      .filter((t) => t.length > 2);
    if (labels.length) {
      return {
        summary: `Vector figure "${file.name}": ${labels.slice(0, 4).join(' | ').slice(0, 320)}.`,
        suggestedTitle: labels[0]?.length <= 110 ? labels[0] : ''
      };
    }
  }

  const dims = await new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const d = `${img.naturalWidth}x${img.naturalHeight} px`;
      URL.revokeObjectURL(url);
      resolve(d);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });

  const cleanLabel = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  return {
    summary: `Attached figure "${cleanLabel}"${dims ? ` (${dims})` : ''}. Add key visual takeaway or lane notes if needed.`,
    suggestedTitle: ''
  };
}

export async function generateFileSummary(file, locationRef = '') {
  if (!(file instanceof File)) return { summary: '', suggestedTitle: '' };
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return summarizePdfFile(file, locationRef);
  }
  if (['.xlsx', '.csv', '.tsv', '.xls'].some((ext) => lower.endsWith(ext))) {
    return summarizeSpreadsheet(file, locationRef);
  }
  if (lower.endsWith('.docx')) {
    return summarizeDocx(file);
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md') || file.type.startsWith('text/')) {
    const txt = await file.text();
    return {
      summary: summarizeProse(txt.slice(0, 5000), { prefix: 'Text file summary:' }),
      suggestedTitle: ''
    };
  }
  if (file.type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].some((ext) => lower.endsWith(ext))) {
    return summarizeImage(file);
  }

  return {
    summary: `Attached file "${file.name}".`,
    suggestedTitle: ''
  };
}
