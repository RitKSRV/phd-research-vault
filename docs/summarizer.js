// AI & Document Intelligence Summarizer for LabNote Vault
// Tier 1: Optional Google Gemini API (key stored locally in browser localStorage, never committed)
// Tier 2: Browser built-in Summarizer API (Chrome on-device AI when available)
// Tier 3: Instant local PDF / Excel / Word / Figure document analyzer (works offline & zero-key)

import { parseSpreadsheetFile, unzipEntriesInBrowser, extractPageNumber } from './storage.js';

const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs';
const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs';
export const GEMINI_KEY_STORAGE = 'labnote_vault_gemini_api_key';

let pdfJsPromise = null;

export function getSavedGeminiKey() {
  try {
    return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedGeminiKey(key) {
  try {
    const clean = String(key || '').trim();
    if (clean) {
      localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore storage restrictions
  }
}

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
  if (s.length < 32) return true;
  if (/^(copyright|©|all rights reserved|received:|accepted:|published:|doi:|http|www\.|correspondence)/i.test(s)) {
    return true;
  }
  if ((s.match(/@/g) || []).length > 0) return true;
  if (/department of|university of|institute of|creative commons|open-access reference excerpt/i.test(lower) && s.length < 165) {
    return true;
  }
  return false;
}

function synthesizeExtractiveSummary(rawText, { prefix = '', maxSentences = 3, maxChars = 460 } = {}) {
  const cleaned = cleanExtractedText(rawText);
  if (!cleaned) return prefix ? `${prefix} Attached document.` : '';

  let working = cleaned;
  const sectionMatch = cleaned.match(/(?:abstract|summary|overview|key finding)\s*[:\-]?\s*([\s\S]{100,2800})/i);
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
    if (/\d+(?:\.\d+)?\s*(%|ng|ug|mg|mm|ul|c|bp|hrs|min|days|fold)/i.test(s)) score += 6;
    if (/\b(show|demonstrate|yield|increase|reduce|protocol|result|conclude|method|identify|suggest|optimal|repair|cleavage)\b/i.test(s)) {
      score += 4;
    }
    if (s.length >= 50 && s.length <= 250) score += 3;
    candidates.push({ s, idx: i, score });
  }

  candidates.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked = candidates.slice(0, maxSentences).sort((a, b) => a.idx - b.idx);

  let body = picked.map((p) => p.s).join(' ');
  if (!body) body = normalized.slice(0, maxChars);
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars - 1).trimEnd()}…`;
  }

  return prefix ? `${prefix} ${body}` : body;
}

async function tryGeminiTextSummary(extractedContext, fileName, locationRef) {
  const apiKey = getSavedGeminiKey();
  if (!apiKey || !extractedContext) return null;

  const prompt = [
    `Summarize the following attached research file (${fileName}${locationRef ? `, focus on ${locationRef}` : ''}) in 2 to 3 concise, factual sentences for a PhD researcher's vault.`,
    'Highlight the main purpose, methods or parameters, and key quantitative findings. Plain text only, no markdown bullets.',
    '',
    extractedContext.slice(0, 14000)
  ].join('\n');

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 220 }
      })
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const out = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim();
  return out || null;
}

async function tryGeminiImageSummary(file, locationRef) {
  const apiKey = getSavedGeminiKey();
  if (!apiKey || !file.type.startsWith('image/') || file.type === 'image/svg+xml') return null;

  const b64 = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  if (!b64) return null;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Summarize this research figure or image (${file.name}${locationRef ? `, focus on ${locationRef}` : ''}) in 2 concise sentences for a PhD research vault. Plain text only.`
              },
              { inlineData: { mimeType: file.type, data: b64 } }
            ]
          }
        ],
        generationConfig: { temperature: 0.2, maxOutputTokens: 180 }
      })
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim() || null;
}

async function tryBrowserOnDeviceSummarizer(extractedContext) {
  try {
    if (typeof self !== 'undefined' && 'Summarizer' in self && extractedContext.length > 160) {
      const avail = await self.Summarizer.availability();
      if (avail === 'available') {
        const summarizer = await self.Summarizer.create({ type: 'tldr', format: 'plain-text', length: 'medium' });
        const result = await summarizer.summarize(extractedContext.slice(0, 8000));
        if (result) return String(result).trim();
      }
    }
  } catch {
    // ignore if browser on-device AI unavailable
  }
  return null;
}

async function refineWithAiIfAvailable(extractedContext, fileName, locationRef, fallbackSummary) {
  try {
    const geminiOut = await tryGeminiTextSummary(extractedContext, fileName, locationRef);
    if (geminiOut) return { summary: geminiOut, engine: 'Gemini AI' };
  } catch {
    // fall back cleanly
  }

  const onDeviceOut = await tryBrowserOnDeviceSummarizer(extractedContext);
  if (onDeviceOut) return { summary: onDeviceOut, engine: 'Browser AI' };

  return { summary: fallbackSummary, engine: 'Auto-extracted' };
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
      pieces.push(m[1].replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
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
    chosenText = `${pageTexts[0] || ''}\n\n[Page ${targetPage}]\n${pageTexts[targetPage - 1]}`;
  } else {
    chosenText = pageTexts.slice(0, 4).join('\n\n');
  }

  return {
    pageCount: pageCount || pageTexts.length || 1,
    focusText: targetPage && pageTexts[targetPage - 1] ? pageTexts[targetPage - 1] : chosenText,
    fullContext: chosenText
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

      const pagesToRead = new Set([1]);
      if (targetPage && targetPage >= 1 && targetPage <= pageCount) {
        pagesToRead.add(targetPage);
      } else {
        for (let p = 1; p <= Math.min(3, pageCount); p++) pagesToRead.add(p);
      }

      const pageTextMap = new Map();
      let detectedTitle = '';

      for (const pNum of pagesToRead) {
        const page = await pdf.getPage(pNum);
        const content = await page.getTextContent();
        if (pNum === 1 && content.items?.length) {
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
        pageTextMap.set(
          pNum,
          content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('')
        );
      }

      const focusRaw =
        targetPage && pageTextMap.has(targetPage)
          ? pageTextMap.get(targetPage)
          : [...pageTextMap.values()].join('\n\n');
      const fullContext = [...pageTextMap.entries()].map(([p, t]) => `[Page ${p}]\n${t}`).join('\n\n');
      const prefix =
        targetPage && targetPage <= pageCount
          ? `${pageCount}-page PDF (focused on Page ${targetPage}):`
          : `${pageCount}-page PDF:`;

      const fallback = synthesizeExtractiveSummary(focusRaw, { prefix });
      const aiRes = await refineWithAiIfAvailable(fullContext, file.name, locationRef, fallback);
      return {
        summary: aiRes.summary,
        engine: aiRes.engine,
        suggestedTitle: detectedTitle
      };
    } catch {
      // fall through to native PDF stream reader
    }
  }

  const fb = await extractPdfFallback(arrayBuffer, targetPage);
  const prefix =
    targetPage && targetPage <= fb.pageCount
      ? `${fb.pageCount}-page PDF (focused on Page ${targetPage}):`
      : `${fb.pageCount}-page PDF:`;
  const fallback = fb.focusText
    ? synthesizeExtractiveSummary(fb.focusText, { prefix })
    : `${prefix} Attached manuscript "${file.name}".`;
  const aiRes = await refineWithAiIfAvailable(fb.fullContext, file.name, locationRef, fallback);

  return {
    summary: aiRes.summary,
    engine: aiRes.engine,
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
    return { summary: `Attached spreadsheet "${file.name}".`, engine: 'Auto-extracted', suggestedTitle: '' };
  }

  const [headers, ...dataRows] = parsed.rows;
  const cleanHeaders = headers.filter(Boolean);
  const targetRow = extractRowNumber(locationRef);

  // Compute quick numeric column range insight if present
  const numericInsights = [];
  for (let c = 0; c < Math.min(cleanHeaders.length, 10); c++) {
    const nums = dataRows.map((r) => Number(r[c])).filter((n) => !Number.isNaN(n) && Number.isFinite(n));
    if (nums.length >= 2) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      if (min !== max) numericInsights.push(`${cleanHeaders[c]} ranges from ${min} to ${max}`);
    }
  }

  let fallback = `Dataset "${parsed.sheetName}" contains ${dataRows.length} rows across ${cleanHeaders.length} columns (${cleanHeaders.slice(0, 7).join(', ')}).`;
  if (numericInsights.length) {
    fallback += ` Key ranges: ${numericInsights.slice(0, 3).join('; ')}.`;
  }
  if (targetRow && dataRows[targetRow >= 2 ? targetRow - 2 : 0]) {
    const r = dataRows[targetRow >= 2 ? targetRow - 2 : 0];
    const rowSummary = cleanHeaders
      .slice(0, 5)
      .map((h, i) => `${h}=${r[i] ?? ''}`)
      .join(', ');
    fallback += ` Referenced Row ${targetRow}: ${rowSummary}.`;
  }

  const csvPreviewContext = parsed.rows
    .slice(0, 30)
    .map((r) => r.join('\t'))
    .join('\n');
  const aiRes = await refineWithAiIfAvailable(csvPreviewContext, file.name, locationRef, fallback);
  return { summary: aiRes.summary, engine: aiRes.engine, suggestedTitle: '' };
}

async function summarizeDocx(file, locationRef = '') {
  try {
    const zip = await unzipEntriesInBrowser(await file.arrayBuffer(), (name) => name === 'word/document.xml');
    const xml = zip.get('word/document.xml') || '';
    if (!xml) return { summary: `Attached Word document "${file.name}".`, engine: 'Auto-extracted', suggestedTitle: '' };
    const paragraphs = [...xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)]
      .map((p) => [...p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(''))
      .filter((t) => t.trim().length > 0);
    const fullText = paragraphs.slice(0, 30).join('\n');
    const fallback = synthesizeExtractiveSummary(fullText, { prefix: 'Word document:' });
    const aiRes = await refineWithAiIfAvailable(fullText, file.name, locationRef, fallback);
    return {
      summary: aiRes.summary,
      engine: aiRes.engine,
      suggestedTitle: paragraphs[0]?.length <= 120 ? paragraphs[0].trim() : ''
    };
  } catch {
    return { summary: `Attached Word document "${file.name}".`, engine: 'Auto-extracted', suggestedTitle: '' };
  }
}

async function summarizeImage(file, locationRef = '') {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.svg') || file.type === 'image/svg+xml') {
    const svgText = await file.text();
    const labels = [...svgText.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').trim())
      .filter((t) => t.length > 2);
    const fallback = labels.length
      ? `Vector figure "${file.name}" annotations: ${labels.slice(0, 4).join(' | ').slice(0, 340)}.`
      : `Attached vector figure "${file.name}".`;
    const aiRes = await refineWithAiIfAvailable(labels.join('\n'), file.name, locationRef, fallback);
    return {
      summary: aiRes.summary,
      engine: aiRes.engine,
      suggestedTitle: labels[0]?.length <= 110 ? labels[0] : ''
    };
  }

  try {
    const geminiVision = await tryGeminiImageSummary(file, locationRef);
    if (geminiVision) {
      return { summary: geminiVision, engine: 'Gemini Vision AI', suggestedTitle: '' };
    }
  } catch {
    // fall back to local figure metadata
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
    summary: `Attached figure "${cleanLabel}"${dims ? ` (${dims})` : ''}. Connect an optional Gemini API key above for full visual image summarization.`,
    engine: 'Auto-extracted',
    suggestedTitle: ''
  };
}

export async function generateAiFileSummary(file, locationRef = '') {
  if (!(file instanceof File)) return { summary: '', engine: '', suggestedTitle: '' };
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return summarizePdfFile(file, locationRef);
  }
  if (['.xlsx', '.csv', '.tsv', '.xls'].some((ext) => lower.endsWith(ext))) {
    return summarizeSpreadsheet(file, locationRef);
  }
  if (lower.endsWith('.docx')) {
    return summarizeDocx(file, locationRef);
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md') || file.type.startsWith('text/')) {
    const txt = await file.text();
    const fallback = synthesizeExtractiveSummary(txt.slice(0, 6000), { prefix: 'Text document:' });
    const aiRes = await refineWithAiIfAvailable(txt.slice(0, 14000), file.name, locationRef, fallback);
    return { summary: aiRes.summary, engine: aiRes.engine, suggestedTitle: '' };
  }
  if (file.type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].some((ext) => lower.endsWith(ext))) {
    return summarizeImage(file, locationRef);
  }

  return { summary: `Attached file "${file.name}".`, engine: 'Auto-extracted', suggestedTitle: '' };
}
