import {
  CATEGORIES,
  queryEntries,
  createEntry,
  updateEntry,
  deleteEntry,
  clearSampleEntries,
  restoreSampleEntries,
  exportVaultBackupJson,
  importVaultBackupJson
} from './storage.js';
import {
  generateAiFileSummary,
  getSavedGeminiKey,
  setSavedGeminiKey
} from './summarizer.js';

const state = {
  entries: [],
  totalAll: 0,
  hasSamples: false,
  categoryCounts: {},
  filters: {
    q: '',
    category: ''
  },
  selectedId: null,
  editingId: null,
  pickedCategory: 'Experiment',
  pendingFile: null,
  isAutoAiSummary: false
};

const els = {
  optionsMenuBtn: document.getElementById('optionsMenuBtn'),
  optionsMenu: document.getElementById('optionsMenu'),
  exportBackupBtn: document.getElementById('exportBackupBtn'),
  importBackupBtn: document.getElementById('importBackupBtn'),
  importBackupInput: document.getElementById('importBackupInput'),
  toggleSamplesBtn: document.getElementById('toggleSamplesBtn'),
  geminiKeyInput: document.getElementById('geminiKeyInput'),
  saveGeminiKeyBtn: document.getElementById('saveGeminiKeyBtn'),
  newEntryBtn: document.getElementById('newEntryBtn'),
  emptyNewBtn: document.getElementById('emptyNewBtn'),
  categoryTabs: document.getElementById('categoryTabs'),
  searchInput: document.getElementById('searchInput'),
  entryList: document.getElementById('entryList'),
  emptyState: document.getElementById('emptyState'),
  readerPanel: document.getElementById('readerPanel'),
  entryDialog: document.getElementById('entryDialog'),
  entryForm: document.getElementById('entryForm'),
  dialogTitle: document.getElementById('dialogTitle'),
  closeDialogBtn: document.getElementById('closeDialogBtn'),
  cancelDialogBtn: document.getElementById('cancelDialogBtn'),
  uploadBlock: document.getElementById('uploadBlock'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  selectedFilePill: document.getElementById('selectedFilePill'),
  selectedFileName: document.getElementById('selectedFileName'),
  clearFileBtn: document.getElementById('clearFileBtn'),
  sourceUrlInput: document.getElementById('sourceUrlInput'),
  categoryPicker: document.getElementById('categoryPicker'),
  titleInput: document.getElementById('titleInput'),
  locationInput: document.getElementById('locationInput'),
  findingInput: document.getElementById('findingInput'),
  aiSummaryInput: document.getElementById('aiSummaryInput'),
  regenerateAiBtn: document.getElementById('regenerateAiBtn'),
  dialogStatus: document.getElementById('dialogStatus'),
  saveEntryBtn: document.getElementById('saveEntryBtn'),
  saveToast: document.getElementById('saveToast'),
  saveToastText: document.getElementById('saveToastText')
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function categoryClass(category) {
  switch (category) {
    case 'Experiment':
      return 'cat-experiment';
    case 'Material':
      return 'cat-material';
    case 'Literature':
      return 'cat-literature';
    case 'Fun Purpose':
      return 'cat-fun';
    default:
      return 'cat-experiment';
  }
}

function categoryIconSvg(category) {
  switch (category) {
    case 'Experiment':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6"/><path d="M10 3v5.2a2 2 0 0 1-.5 1.3L5.6 15a3.2 3.2 0 0 0 2.4 5.3h8a3.2 3.2 0 0 0 2.4-5.3l-3.9-5.5a2 2 0 0 1-.5-1.3V3"/></svg>';
    case 'Material':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.4 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.9-5.4 5.1-6.2C9.5 14.2 12 13 13 12"/></svg>';
    case 'Literature':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/></svg>';
    case 'Fun Purpose':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2"/><path d="M12 4.5a2.8 2.8 0 0 1 2.4 4.2A2.8 2.8 0 0 1 18.8 12a2.8 2.8 0 0 1-3.2 2.8 2.8 2.8 0 0 1-3.6 3.9 2.8 2.8 0 0 1-3.6-3.9A2.8 2.8 0 0 1 5.2 12a2.8 2.8 0 0 1 4.4-3.3A2.8 2.8 0 0 1 12 4.5Z"/></svg>';
    default:
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="7" rx="2"/><rect x="14" y="4" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>';
  }
}

let toastTimer = null;
function showToast(message) {
  els.saveToastText.textContent = message;
  els.saveToast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.saveToast.classList.remove('is-visible');
  }, 2400);
}

function extractRowNumber(locationRef) {
  if (!locationRef) return null;
  const m = String(locationRef).match(/row\s*(\d{1,5})/i);
  return m ? Number(m[1]) : null;
}

async function loadEntries(preserveSelection = true) {
  const data = await queryEntries(state.filters);
  state.entries = data.entries || [];
  state.totalAll = data.totalAll || 0;
  state.hasSamples = Boolean(data.hasSamples);
  state.categoryCounts = data.categoryCounts || {};

  if (!preserveSelection || !state.entries.some((e) => e.id === state.selectedId)) {
    state.selectedId = state.entries[0]?.id || null;
  }

  els.toggleSamplesBtn.textContent = state.hasSamples ? 'Clear sample entries' : 'Load sample entries';
  renderCategoryTabs();
  renderList();
  renderReader();
}

function renderCategoryTabs() {
  const tabs = [
    { label: 'All', value: '', count: state.totalAll },
    ...CATEGORIES.map((cat) => ({
      label: cat,
      value: cat,
      count: state.categoryCounts[cat] ?? 0
    }))
  ];

  els.categoryTabs.innerHTML = tabs
    .map((t) => {
      const active = state.filters.category === t.value;
      return `
        <button type="button" class="tab-pill ${active ? 'is-active' : ''}" data-cat="${escapeHtml(t.value)}">
          ${categoryIconSvg(t.value)}
          <span>${escapeHtml(t.label)}</span>
          <span class="tab-count">${t.count}</span>
        </button>
      `;
    })
    .join('');
}

function renderList() {
  if (!state.entries.length) {
    els.entryList.innerHTML = '';
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;
  els.entryList.innerHTML = state.entries
    .map((entry) => {
      const selected = entry.id === state.selectedId;
      return `
        <li class="entry-item ${selected ? 'is-selected' : ''}" data-id="${escapeHtml(entry.id)}" tabindex="0">
          <div class="entry-item-meta">
            <span class="category-badge ${categoryClass(entry.category)}">
              ${categoryIconSvg(entry.category)}
              ${escapeHtml(entry.category)}
            </span>
            ${entry.location_ref ? `<span class="page-tag">${escapeHtml(entry.location_ref)}</span>` : ''}
          </div>
          <h3 class="entry-item-title">${escapeHtml(entry.title)}</h3>
          <p class="entry-item-snippet">${escapeHtml(entry.finding)}</p>
        </li>
      `;
    })
    .join('');
}

function buildPreviewHtml(entry) {
  if (entry.source_type === 'pdf' && entry.file_url) {
    const pageNum = entry.page_number || 1;
    const pdfSrc = `${entry.file_url}#page=${pageNum}&view=FitH`;
    return `
      <div class="preview-wrap">
        <div class="preview-controls">
          <div class="page-jumper">
            <label for="pdfPageJumpInput">Page</label>
            <input id="pdfPageJumpInput" class="page-input" type="number" min="1" max="2000" value="${pageNum}" />
            <button type="button" id="pdfPageJumpBtn" class="btn btn-secondary btn-sm">Go</button>
          </div>
          <div class="topbar-actions">
            ${entry.source_url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Web link</a>` : ''}
            <a class="btn btn-secondary btn-sm" href="${escapeHtml(pdfSrc)}" target="_blank" rel="noopener">Open full PDF</a>
          </div>
        </div>
        <iframe id="pdfPreviewFrame" class="pdf-frame" title="${escapeHtml(entry.title)}" src="${escapeHtml(pdfSrc)}"></iframe>
      </div>
    `;
  }

  if (entry.source_type === 'spreadsheet') {
    const highlightRow = extractRowNumber(entry.location_ref);
    if (entry.preview && Array.isArray(entry.preview.rows) && entry.preview.rows.length > 0) {
      const [header, ...bodyRows] = entry.preview.rows;
      return `
        <div class="preview-wrap">
          <div class="preview-controls">
            <span class="section-caption" style="margin:0;">${escapeHtml(entry.preview.sheetName || 'Sheet 1')}${highlightRow ? ` (Row ${highlightRow} highlighted)` : ''}</span>
            ${entry.file_url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'sheet.xlsx')}">Download sheet</a>` : ''}
          </div>
          <div class="sheet-table-wrap">
            <table class="sheet-table">
              <thead>
                <tr>
                  <th class="sheet-row-num">#</th>
                  ${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${bodyRows
                  .map((r, idx) => {
                    const excelRowNumber = idx + 2;
                    const isHighlighted = highlightRow === excelRowNumber || highlightRow === idx + 1;
                    return `
                      <tr class="${isHighlighted ? 'sheet-row-highlight' : ''}">
                        <td class="sheet-row-num">${excelRowNumber}</td>
                        ${header.map((_, cIdx) => `<td>${escapeHtml(r[cIdx] ?? '')}</td>`).join('')}
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }
  }

  if (entry.source_type === 'image' && entry.file_url) {
    return `
      <div class="preview-wrap">
        <div class="preview-controls">
          <span class="section-caption" style="margin:0;">${escapeHtml(entry.file_name)}</span>
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" target="_blank" rel="noopener">Open full size</a>
        </div>
        <div class="figure-stage">
          <img src="${escapeHtml(entry.file_url)}" alt="${escapeHtml(entry.title)}" />
        </div>
      </div>
    `;
  }

  const links = [];
  if (entry.source_url) {
    links.push(`<a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Open source link</a>`);
  }
  if (entry.file_url) {
    links.push(`<a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'file')}">Download ${escapeHtml(entry.file_name)}</a>`);
  }
  if (!links.length) return '';

  return `<div class="preview-wrap"><div class="topbar-actions">${links.join('')}</div></div>`;
}

function renderReader() {
  const entry = state.entries.find((e) => e.id === state.selectedId);
  if (!entry) {
    els.readerPanel.innerHTML = `<div class="reader-empty">Pick any note on the left to read your takeaway and view the paper.</div>`;
    return;
  }

  els.readerPanel.innerHTML = `
    <div class="reader-topbar">
      <div class="reader-badges">
        <label for="quickCategorySelect" class="sr-only">Category</label>
        <select id="quickCategorySelect" class="select" style="width:auto; padding:0.25rem 0.65rem; border-radius:999px; font-size:0.8125rem; font-weight:600;">
          ${CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${entry.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
        </select>
        ${entry.location_ref ? `<span class="location-pill">${escapeHtml(entry.location_ref)}</span>` : ''}
      </div>
      <div class="topbar-actions">
        <button type="button" id="editEntryBtn" class="btn btn-ghost btn-sm">Edit</button>
        <button type="button" id="deleteEntryBtn" class="btn btn-danger-ghost btn-sm">Delete</button>
      </div>
    </div>

    <h2 class="reader-title">${escapeHtml(entry.title)}</h2>

    <div class="note-section">
      <p class="section-caption">Key line, data, or note</p>
      <p class="note-prose">${escapeHtml(entry.finding)}</p>
    </div>

    ${
      entry.ai_summary
        ? `<div class="ai-box">
            <p class="section-caption">AI-generated summary</p>
            <p class="note-prose">${escapeHtml(entry.ai_summary)}</p>
          </div>`
        : ''
    }

    ${buildPreviewHtml(entry)}
  `;
}

function renderCategoryPicker() {
  els.categoryPicker.innerHTML = CATEGORIES.map((cat) => {
    const picked = state.pickedCategory === cat;
    return `<button type="button" class="cat-choice ${picked ? 'is-picked' : ''}" role="radio" aria-checked="${picked}" data-pick-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
  }).join('');
}

async function runAiSummarize(force = false) {
  const file = state.pendingFile;
  if (!file) return;
  const currentAi = els.aiSummaryInput.value.trim();
  if (!force && currentAi && !state.isAutoAiSummary) return;

  els.dialogStatus.classList.remove('is-error');
  els.dialogStatus.textContent = 'Generating AI summary…';
  els.regenerateAiBtn.disabled = true;
  try {
    const { summary, suggestedTitle } = await generateAiFileSummary(file, els.locationInput.value.trim());
    if (state.pendingFile !== file) return;
    if (summary) {
      els.aiSummaryInput.value = summary;
      state.isAutoAiSummary = true;
    }
    if (suggestedTitle && (!els.titleInput.value.trim() || els.titleInput.dataset.autoTitle === '1')) {
      els.titleInput.value = suggestedTitle;
      els.titleInput.dataset.autoTitle = '1';
    }
    els.dialogStatus.textContent = 'AI summary ready.';
  } catch {
    els.dialogStatus.textContent = '';
  } finally {
    els.regenerateAiBtn.disabled = false;
  }
}

function setPendingFile(file) {
  state.pendingFile = file || null;
  if (file) {
    els.selectedFilePill.hidden = false;
    els.regenerateAiBtn.hidden = false;
    els.selectedFileName.textContent = `${file.name} (${formatBytes(file.size)})`;
    if (!els.titleInput.value.trim() || els.titleInput.dataset.autoTitle === '1') {
      els.titleInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      els.titleInput.dataset.autoTitle = '1';
    }
    runAiSummarize(false);
  } else {
    els.selectedFilePill.hidden = true;
    els.regenerateAiBtn.hidden = true;
    els.selectedFileName.textContent = '';
    els.fileInput.value = '';
    if (state.isAutoAiSummary) {
      els.aiSummaryInput.value = '';
      state.isAutoAiSummary = false;
    }
  }
}

function openEntryDialog(editEntry = null) {
  els.entryForm.reset();
  els.dialogStatus.textContent = '';
  els.dialogStatus.classList.remove('is-error');
  els.titleInput.dataset.autoTitle = '0';
  state.isAutoAiSummary = false;
  setPendingFile(null);

  if (editEntry) {
    state.editingId = editEntry.id;
    els.dialogTitle.textContent = 'Edit note';
    els.uploadBlock.hidden = true;
    state.pickedCategory = editEntry.category || 'Experiment';
    els.titleInput.value = editEntry.title || '';
    els.locationInput.value = editEntry.location_ref || '';
    els.sourceUrlInput.value = editEntry.source_url || '';
    els.findingInput.value = editEntry.finding || '';
    els.aiSummaryInput.value = editEntry.ai_summary || '';
  } else {
    state.editingId = null;
    els.dialogTitle.textContent = 'New note';
    els.uploadBlock.hidden = false;
    state.pickedCategory = state.filters.category || 'Experiment';
  }

  renderCategoryPicker();
  els.entryDialog.showModal();
}

// Events
els.newEntryBtn.addEventListener('click', () => openEntryDialog(null));
els.emptyNewBtn.addEventListener('click', () => openEntryDialog(null));

els.closeDialogBtn.addEventListener('click', () => els.entryDialog.close());
els.cancelDialogBtn.addEventListener('click', () => els.entryDialog.close());

els.entryDialog.addEventListener('click', (e) => {
  if (e.target === els.entryDialog) els.entryDialog.close();
});

els.categoryPicker.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-cat]');
  if (!btn) return;
  state.pickedCategory = btn.dataset.pickCat;
  renderCategoryPicker();
});

els.dropzone.addEventListener('click', (e) => {
  if (e.target.closest('#clearFileBtn')) return;
  els.fileInput.click();
});

els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.fileInput.addEventListener('change', () => {
  if (els.fileInput.files?.[0]) setPendingFile(els.fileInput.files[0]);
});

els.clearFileBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setPendingFile(null);
});

['dragenter', 'dragover'].forEach((evt) => {
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.add('is-dragover');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('is-dragover');
  });
});

els.dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) setPendingFile(file);
});

document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (file) {
        if (!els.entryDialog.open) openEntryDialog(null);
        const named = new File(
          [file],
          file.name && file.name !== 'image.png' ? file.name : `screenshot-${Date.now()}.png`,
          { type: file.type }
        );
        setPendingFile(named);
        break;
      }
    }
  }
});

els.aiSummaryInput.addEventListener('input', () => {
  state.isAutoAiSummary = false;
});

els.titleInput.addEventListener('input', () => {
  els.titleInput.dataset.autoTitle = '0';
});

els.regenerateAiBtn.addEventListener('click', () => runAiSummarize(true));

let locTimer = null;
els.locationInput.addEventListener('input', () => {
  if (!state.pendingFile || !state.isAutoAiSummary) return;
  clearTimeout(locTimer);
  locTimer = setTimeout(() => runAiSummarize(true), 350);
});

els.entryForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.saveEntryBtn.disabled = true;
  els.dialogStatus.classList.remove('is-error');

  try {
    if (state.editingId) {
      await updateEntry(state.editingId, {
        title: els.titleInput.value.trim(),
        location_ref: els.locationInput.value.trim(),
        source_url: els.sourceUrlInput.value.trim(),
        finding: els.findingInput.value.trim(),
        ai_summary: els.aiSummaryInput.value.trim(),
        category: state.pickedCategory
      });
      showToast('Note updated');
    } else {
      const created = await createEntry(
        {
          title: els.titleInput.value.trim(),
          location_ref: els.locationInput.value.trim(),
          source_url: els.sourceUrlInput.value.trim(),
          finding: els.findingInput.value.trim(),
          ai_summary: els.aiSummaryInput.value.trim(),
          category: state.pickedCategory
        },
        state.pendingFile
      );
      state.selectedId = created.id;
      showToast('Planted in your vault');
    }

    els.entryDialog.close();
    await loadEntries(true);
  } catch (err) {
    els.dialogStatus.classList.add('is-error');
    els.dialogStatus.textContent = err.message || 'Could not save note';
  } finally {
    els.saveEntryBtn.disabled = false;
  }
});

// Category Tabs & Search
els.categoryTabs.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-cat]');
  if (!pill) return;
  state.filters.category = pill.dataset.cat;
  loadEntries(false);
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.filters.q = els.searchInput.value.trim();
    loadEntries(true);
  }, 120);
});

// Entry Selection
els.entryList.addEventListener('click', (e) => {
  const item = e.target.closest('.entry-item');
  if (!item) return;
  state.selectedId = item.dataset.id;
  renderList();
  renderReader();
});

els.entryList.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    const item = e.target.closest('.entry-item');
    if (!item) return;
    e.preventDefault();
    item.click();
  }
});

// Reader Controls
els.readerPanel.addEventListener('change', async (e) => {
  if (e.target.id === 'quickCategorySelect') {
    const entry = state.entries.find((i) => i.id === state.selectedId);
    if (!entry) return;
    await updateEntry(entry.id, { category: e.target.value });
    showToast(`Moved to ${e.target.value}`);
    await loadEntries(true);
  }
});

els.readerPanel.addEventListener('click', async (e) => {
  const entry = state.entries.find((i) => i.id === state.selectedId);
  if (!entry) return;

  if (e.target.closest('#editEntryBtn')) {
    openEntryDialog(entry);
    return;
  }

  if (e.target.closest('#deleteEntryBtn')) {
    await deleteEntry(entry.id);
    showToast('Note removed');
    await loadEntries(false);
    return;
  }

  if (e.target.closest('#pdfPageJumpBtn')) {
    const pageInput = document.getElementById('pdfPageJumpInput');
    const frame = document.getElementById('pdfPreviewFrame');
    const p = Math.max(1, Number(pageInput?.value || 1));
    if (frame) {
      frame.src = 'about:blank';
      setTimeout(() => {
        frame.src = `${entry.file_url}#page=${p}&view=FitH`;
      }, 30);
    }
  }
});

// Quiet Options Popover
els.optionsMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = els.optionsMenu.hidden;
  els.optionsMenu.hidden = !open;
  els.optionsMenuBtn.setAttribute('aria-expanded', String(open));
  if (open) els.geminiKeyInput.value = getSavedGeminiKey();
});

document.addEventListener('click', (e) => {
  if (!els.optionsMenu.hidden && !e.target.closest('#optionsMenu') && !e.target.closest('#optionsMenuBtn')) {
    els.optionsMenu.hidden = true;
    els.optionsMenuBtn.setAttribute('aria-expanded', 'false');
  }
});

els.saveGeminiKeyBtn.addEventListener('click', () => {
  setSavedGeminiKey(els.geminiKeyInput.value);
  els.optionsMenu.hidden = true;
  els.optionsMenuBtn.setAttribute('aria-expanded', 'false');
  showToast('Gemini key saved');
});

els.toggleSamplesBtn.addEventListener('click', async () => {
  if (state.hasSamples) {
    await clearSampleEntries();
    showToast('Sample notes cleared');
  } else {
    await restoreSampleEntries();
    showToast('Sample notes loaded');
  }
  els.optionsMenu.hidden = true;
  await loadEntries(false);
});

els.exportBackupBtn.addEventListener('click', async () => {
  const json = await exportVaultBackupJson();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `labnote-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  els.optionsMenu.hidden = true;
});

els.importBackupBtn.addEventListener('click', () => {
  els.importBackupInput.click();
});

els.importBackupInput.addEventListener('change', async () => {
  const file = els.importBackupInput.files?.[0];
  if (!file) return;
  try {
    const count = await importVaultBackupJson(await file.text());
    els.optionsMenu.hidden = true;
    showToast(`Imported ${count} notes`);
    await loadEntries(false);
  } finally {
    els.importBackupInput.value = '';
  }
});

await loadEntries(false);
