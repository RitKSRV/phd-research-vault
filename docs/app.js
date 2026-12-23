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
  pinnedCount: 0,
  hasSamples: false,
  categoryCounts: {},
  facets: {
    topics: [],
    sourceTypes: []
  },
  filters: {
    q: '',
    category: '',
    topic: '',
    source_type: '',
    pinned: false
  },
  selectedId: null,
  editingId: null,
  pendingFile: null,
  isAutoAiSummary: false
};

const els = {
  searchInput: document.getElementById('searchInput'),
  toggleFiltersBtn: document.getElementById('toggleFiltersBtn'),
  toggleCaptureBtn: document.getElementById('toggleCaptureBtn'),
  capturePanel: document.getElementById('capturePanel'),
  cancelCaptureBtn: document.getElementById('cancelCaptureBtn'),
  captureForm: document.getElementById('captureForm'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  selectedFilePill: document.getElementById('selectedFilePill'),
  selectedFileName: document.getElementById('selectedFileName'),
  clearFileBtn: document.getElementById('clearFileBtn'),
  sourceUrlInput: document.getElementById('sourceUrlInput'),
  titleInput: document.getElementById('titleInput'),
  locationInput: document.getElementById('locationInput'),
  findingInput: document.getElementById('findingInput'),
  aiSummaryInput: document.getElementById('aiSummaryInput'),
  regenerateAiBtn: document.getElementById('regenerateAiBtn'),
  toggleAiKeyBtn: document.getElementById('toggleAiKeyBtn'),
  aiKeyDrawer: document.getElementById('aiKeyDrawer'),
  geminiKeyInput: document.getElementById('geminiKeyInput'),
  saveGeminiKeyBtn: document.getElementById('saveGeminiKeyBtn'),
  categorySelect: document.getElementById('categorySelect'),
  topicInput: document.getElementById('topicInput'),
  topicSuggestions: document.getElementById('topicSuggestions'),
  formStatus: document.getElementById('formStatus'),
  saveEntryBtn: document.getElementById('saveEntryBtn'),
  facetRail: document.getElementById('facetRail'),
  quickViewsGroup: document.getElementById('quickViewsGroup'),
  topicsFacetGroup: document.getElementById('topicsFacetGroup'),
  formatsFacetGroup: document.getElementById('formatsFacetGroup'),
  railFooter: document.getElementById('railFooter'),
  importBackupInput: document.getElementById('importBackupInput'),
  feedSummary: document.getElementById('feedSummary'),
  activeFilters: document.getElementById('activeFilters'),
  entryList: document.getElementById('entryList'),
  emptyState: document.getElementById('emptyState'),
  resetFiltersBtn: document.getElementById('resetFiltersBtn'),
  inspectorPane: document.getElementById('inspectorPane'),
  inspectorContent: document.getElementById('inspectorContent')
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

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function sourceTypeLabel(type) {
  const map = {
    pdf: 'PDF paper',
    spreadsheet: 'Spreadsheet',
    url: 'Web link',
    image: 'Figure / image',
    file: 'Document'
  };
  return map[type] || 'Source';
}

function sourceIconSvg(type) {
  switch (type) {
    case 'pdf':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
    case 'spreadsheet':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/></svg>';
    case 'image':
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
    default:
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  }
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

function extractRowNumber(locationRef) {
  if (!locationRef) return null;
  const m = String(locationRef).match(/row\s*(\d{1,5})/i);
  return m ? Number(m[1]) : null;
}

async function loadEntries(preserveSelection = true) {
  const data = await queryEntries(state.filters);

  state.entries = data.entries || [];
  state.totalAll = data.totalAll || 0;
  state.pinnedCount = data.pinnedCount || 0;
  state.hasSamples = Boolean(data.hasSamples);
  state.categoryCounts = data.categoryCounts || {};
  state.facets = data.facets || state.facets;

  if (!preserveSelection || !state.entries.some((e) => e.id === state.selectedId)) {
    state.selectedId = state.entries[0]?.id || null;
  }

  renderAutocompleteLists();
  renderFacets();
  renderFeed();
  renderInspector();
}

function renderAutocompleteLists() {
  els.topicSuggestions.innerHTML = (state.facets.topics || [])
    .map((i) => `<option value="${escapeHtml(i.value)}"></option>`)
    .join('');
}

function renderFacets() {
  const allClear =
    !state.filters.category &&
    !state.filters.pinned &&
    !state.filters.topic &&
    !state.filters.source_type;

  const categoryButtons = CATEGORIES.map((cat) => {
    const cnt = state.categoryCounts[cat] ?? 0;
    const active = state.filters.category === cat && !state.filters.pinned;
    return `
      <button type="button" class="facet-btn ${active ? 'is-active' : ''}" data-facet="category" data-val="${escapeHtml(cat)}">
        <span class="facet-name">${escapeHtml(cat)}</span>
        <span class="facet-count">${cnt}</span>
      </button>
    `;
  }).join('');

  els.quickViewsGroup.innerHTML = `
    <h3 class="facet-heading">Views</h3>
    <button type="button" class="facet-btn ${allClear ? 'is-active' : ''}" data-action="clear-all">
      <span class="facet-name">All entries</span>
      <span class="facet-count">${state.totalAll}</span>
    </button>
    ${categoryButtons}
    <button type="button" class="facet-btn ${state.filters.pinned ? 'is-active' : ''}" data-action="toggle-pinned">
      <span class="facet-name">Pinned</span>
      <span class="facet-count">${state.pinnedCount}</span>
    </button>
  `;

  const renderFacetSection = (container, heading, key, list, formatter = (v) => v) => {
    if (!list || !list.length) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = `
      <h3 class="facet-heading">${escapeHtml(heading)}</h3>
      ${list
        .map(
          (item) => `
        <button
          type="button"
          class="facet-btn ${state.filters[key] === item.value ? 'is-active' : ''}"
          data-facet="${escapeHtml(key)}"
          data-val="${escapeHtml(item.value)}"
        >
          <span class="facet-name" title="${escapeHtml(formatter(item.value))}">${escapeHtml(formatter(item.value))}</span>
          <span class="facet-count">${item.count}</span>
        </button>`
        )
        .join('')}
    `;
  };

  renderFacetSection(els.topicsFacetGroup, 'Topic or method', 'topic', state.facets.topics);
  renderFacetSection(els.formatsFacetGroup, 'Source format', 'source_type', state.facets.sourceTypes, sourceTypeLabel);

  const backupControls = `
    <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
      <button type="button" id="exportBackupBtn" class="btn btn-secondary btn-sm" style="flex:1;">Export backup</button>
      <button type="button" id="importBackupBtn" class="btn btn-secondary btn-sm" style="flex:1;">Import</button>
    </div>
  `;

  if (state.hasSamples) {
    els.railFooter.innerHTML = `
      <div>Stored in browser IndexedDB. Includes 4 sample entries across categories.</div>
      <button type="button" id="clearSamplesBtn" class="btn btn-secondary btn-sm">Clear sample entries</button>
      ${backupControls}
    `;
  } else {
    els.railFooter.innerHTML = `
      <div>Stored offline in browser IndexedDB. Export a JSON backup anytime to move across devices.</div>
      ${state.totalAll === 0 ? '<button type="button" id="restoreSamplesBtn" class="btn btn-secondary btn-sm">Load sample entries</button>' : ''}
      ${backupControls}
    `;
  }
}

function renderFeed() {
  const count = state.entries.length;
  els.feedSummary.textContent =
    count === state.totalAll
      ? `${count} ${count === 1 ? 'entry' : 'entries'} in vault`
      : `Showing ${count} of ${state.totalAll} entries`;

  const chips = [];
  const pushChip = (key, label) => {
    chips.push(
      `<button type="button" class="filter-chip" data-clear="${escapeHtml(key)}" title="Remove filter">${escapeHtml(label)} <span aria-hidden="true">×</span></button>`
    );
  };
  if (state.filters.q) pushChip('q', `Search: "${state.filters.q}"`);
  if (state.filters.category) pushChip('category', state.filters.category);
  if (state.filters.topic) pushChip('topic', state.filters.topic);
  if (state.filters.source_type) pushChip('source_type', sourceTypeLabel(state.filters.source_type));
  if (state.filters.pinned) pushChip('pinned', 'Pinned only');

  els.activeFilters.innerHTML = chips.join('');

  if (!count) {
    els.entryList.innerHTML = '';
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;
  els.entryList.innerHTML = state.entries
    .map((entry) => {
      const isSelected = entry.id === state.selectedId;
      const hasTags = Boolean(entry.topic || entry.is_sample);
      return `
        <li class="entry-row ${isSelected ? 'is-selected' : ''}" data-entry-id="${escapeHtml(entry.id)}" tabindex="0">
          <div class="entry-top">
            <div class="entry-title-wrap">
              <span class="source-badge">${sourceIconSvg(entry.source_type)} ${escapeHtml(sourceTypeLabel(entry.source_type))}</span>
              ${entry.location_ref ? `<span class="location-badge">${escapeHtml(entry.location_ref)}</span>` : ''}
            </div>
            <span class="category-pill ${categoryClass(entry.category)}">${escapeHtml(entry.category)}</span>
          </div>
          <h3 class="entry-title">${entry.pinned ? '★ ' : ''}${escapeHtml(entry.title)}</h3>
          <p class="entry-finding">${escapeHtml(entry.finding)}</p>
          ${entry.ai_summary ? `<p class="entry-ai-summary"><strong>AI summary:</strong> ${escapeHtml(entry.ai_summary)}</p>` : ''}
          ${
            hasTags
              ? `<div class="entry-tags">
                  ${entry.topic ? `<span class="tag">${escapeHtml(entry.topic)}</span>` : ''}
                  ${entry.is_sample ? `<span class="tag">Sample</span>` : ''}
                </div>`
              : ''
          }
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
      <div class="preview-section">
        <div class="preview-bar">
          <div class="page-jumper">
            <label for="pdfPageJumpInput">PDF page:</label>
            <input id="pdfPageJumpInput" class="page-input" type="number" min="1" max="2000" value="${pageNum}" />
            <button type="button" id="pdfPageJumpBtn" class="btn btn-secondary btn-sm">Jump</button>
          </div>
          <div class="topbar-actions">
            ${entry.source_url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Paper URL</a>` : ''}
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
        <div class="preview-section">
          <div class="preview-bar">
            <span class="field-label">Sheet: ${escapeHtml(entry.preview.sheetName || 'Sheet 1')} ${highlightRow ? `(Row ${highlightRow} highlighted)` : ''}</span>
            ${entry.file_url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'spreadsheet.xlsx')}">Download ${escapeHtml(entry.file_name || 'sheet')}</a>` : ''}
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
    if (entry.file_url) {
      return `
        <div class="detail-block">
          <p class="detail-label">Attached spreadsheet</p>
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'sheet')}">Download ${escapeHtml(entry.file_name)} (${formatBytes(entry.file_size)})</a>
        </div>
      `;
    }
  }

  if (entry.source_type === 'image' && entry.file_url) {
    return `
      <div class="preview-section">
        <div class="preview-bar">
          <span class="field-label">${escapeHtml(entry.file_name)}</span>
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" target="_blank" rel="noopener">Open full size</a>
        </div>
        <div class="figure-stage">
          <img src="${escapeHtml(entry.file_url)}" alt="${escapeHtml(entry.title)}" />
        </div>
      </div>
    `;
  }

  const actions = [];
  if (entry.source_url) {
    actions.push(`<a class="btn btn-primary btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Open source URL</a>`);
  }
  if (entry.file_url) {
    actions.push(`<a class="btn btn-secondary btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'document')}">Download ${escapeHtml(entry.file_name)}</a>`);
  }
  if (!actions.length) return '';

  return `
    <div class="detail-block">
      <p class="detail-label">Source access</p>
      <p class="detail-text" style="margin-bottom: 0.6rem; word-break: break-all;">${escapeHtml(entry.source_url || entry.file_name)}</p>
      <div class="topbar-actions">${actions.join('')}</div>
    </div>
  `;
}

function renderInspector() {
  const entry = state.entries.find((e) => e.id === state.selectedId);
  if (!entry) {
    els.inspectorContent.innerHTML = `<div class="inspector-empty">Select any entry to read notes, jump straight to the saved PDF page, or inspect spreadsheet rows.</div>`;
    return;
  }

  if (state.editingId === entry.id) {
    els.inspectorContent.innerHTML = `
      <div class="inspector-header">
        <div class="inspector-actions-bar">
          <span class="field-label">Editing entry</span>
          <button type="button" id="cancelEditBtn" class="btn btn-ghost btn-sm">Cancel</button>
        </div>
      </div>
      <form id="editEntryForm" class="inspector-body">
        <div class="field">
          <label class="field-label" for="editTitle">Title</label>
          <input id="editTitle" class="input" type="text" value="${escapeHtml(entry.title)}" required />
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="editLocation">Exact page / sheet / figure</label>
            <input id="editLocation" class="input" type="text" value="${escapeHtml(entry.location_ref)}" />
          </div>
          <div class="field">
            <label class="field-label" for="editUrl">Source URL</label>
            <input id="editUrl" class="input" type="url" value="${escapeHtml(entry.source_url)}" />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="editFinding">Key line, data, or note</label>
          <textarea id="editFinding" class="textarea" rows="3" required>${escapeHtml(entry.finding)}</textarea>
        </div>
        <div class="field">
          <label class="field-label" for="editAiSummary">AI-generated summary</label>
          <textarea id="editAiSummary" class="textarea ai-summary-box" rows="3">${escapeHtml(entry.ai_summary || '')}</textarea>
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="editCategory">Category</label>
            <select id="editCategory" class="select">
              ${CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${entry.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="editTopic">Topic / method</label>
            <input id="editTopic" class="input" type="text" list="topicSuggestions" value="${escapeHtml(entry.topic)}" />
          </div>
        </div>
        <div class="topbar-actions">
          <button type="submit" class="btn btn-primary">Save changes</button>
        </div>
      </form>
    `;
    return;
  }

  els.inspectorContent.innerHTML = `
    <div class="inspector-header">
      <div class="inspector-actions-bar">
        <div class="entry-title-wrap">
          <button type="button" id="closeMobileInspectorBtn" class="btn btn-secondary btn-sm mobile-close-inspector">Back</button>
          <span class="source-badge">${sourceIconSvg(entry.source_type)} ${escapeHtml(sourceTypeLabel(entry.source_type))}</span>
          ${entry.location_ref ? `<span class="location-badge">${escapeHtml(entry.location_ref)}</span>` : ''}
        </div>
        <div class="topbar-actions">
          <label for="quickCategorySelect" class="sr-only">Update category</label>
          <select id="quickCategorySelect" class="select" style="width: auto; padding: 0.3rem 0.55rem; font-size: 0.8125rem;">
            ${CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${entry.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
          </select>
          <button type="button" id="pinEntryBtn" class="btn btn-secondary btn-sm" title="Pin entry">
            ${entry.pinned ? '★ Pinned' : '☆ Pin'}
          </button>
          <button type="button" id="editEntryBtn" class="btn btn-secondary btn-sm">Edit</button>
          <button type="button" id="deleteEntryBtn" class="btn btn-danger btn-sm">Delete</button>
        </div>
      </div>
      <h2 class="inspector-title">${escapeHtml(entry.title)}</h2>
    </div>

    <div class="inspector-body">
      <div class="detail-block">
        <p class="detail-label">Key line, data, or note</p>
        <p class="detail-text">${escapeHtml(entry.finding)}</p>
      </div>

      ${
        entry.ai_summary
          ? `<div class="detail-block detail-block-ai">
              <p class="detail-label">AI-generated summary</p>
              <p class="detail-text">${escapeHtml(entry.ai_summary)}</p>
            </div>`
          : ''
      }

      <div class="meta-grid">
        <div class="meta-cell">
          <div class="meta-cell-label">Category</div>
          <div class="meta-cell-val">${escapeHtml(entry.category)}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-cell-label">Topic / method</div>
          <div class="meta-cell-val">${escapeHtml(entry.topic || 'Unassigned')}</div>
        </div>
        <div class="meta-cell">
          <div class="meta-cell-label">Logged on</div>
          <div class="meta-cell-val tabular">${escapeHtml(formatDate(entry.created_at))}${entry.file_size ? ` (${formatBytes(entry.file_size)})` : ''}</div>
        </div>
      </div>

      ${buildPreviewHtml(entry)}
    </div>
  `;
}

function updateAiKeyButtonLabel() {
  const hasKey = Boolean(getSavedGeminiKey());
  els.toggleAiKeyBtn.textContent = hasKey ? 'Gemini key active' : 'Gemini key (optional)';
}

async function runAiSummarize(force = false) {
  const file = state.pendingFile;
  if (!file) return;
  const currentAi = els.aiSummaryInput.value.trim();
  if (!force && currentAi && !state.isAutoAiSummary) return;

  els.formStatus.classList.remove('is-error');
  els.formStatus.textContent = `Generating AI summary for ${file.name}…`;
  els.regenerateAiBtn.disabled = true;
  try {
    const { summary, engine, suggestedTitle } = await generateAiFileSummary(file, els.locationInput.value.trim());
    if (state.pendingFile !== file) return;
    if (summary) {
      els.aiSummaryInput.value = summary;
      state.isAutoAiSummary = true;
    }
    if (suggestedTitle && (!els.titleInput.value.trim() || els.titleInput.dataset.autoTitle === '1')) {
      els.titleInput.value = suggestedTitle;
      els.titleInput.dataset.autoTitle = '1';
    }
    els.formStatus.textContent = `AI summary ready (${engine || 'Auto-extracted'}). Add your key line or note and save.`;
  } catch {
    els.formStatus.textContent = 'File attached. You can type or edit the summary manually.';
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

// Event Listeners
els.toggleCaptureBtn.addEventListener('click', () => {
  const isHidden = els.capturePanel.hidden;
  els.capturePanel.hidden = !isHidden;
  els.toggleCaptureBtn.setAttribute('aria-expanded', String(isHidden));
  if (isHidden) els.findingInput.focus();
});

els.cancelCaptureBtn.addEventListener('click', () => {
  els.capturePanel.hidden = true;
  els.toggleCaptureBtn.setAttribute('aria-expanded', 'false');
});

els.toggleFiltersBtn.addEventListener('click', () => {
  els.facetRail.classList.toggle('is-open');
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

els.aiSummaryInput.addEventListener('input', () => {
  state.isAutoAiSummary = false;
});

els.titleInput.addEventListener('input', () => {
  els.titleInput.dataset.autoTitle = '0';
});

els.regenerateAiBtn.addEventListener('click', () => {
  runAiSummarize(true);
});

els.toggleAiKeyBtn.addEventListener('click', () => {
  const open = els.aiKeyDrawer.hidden;
  els.aiKeyDrawer.hidden = !open;
  if (open) {
    els.geminiKeyInput.value = getSavedGeminiKey();
    els.geminiKeyInput.focus();
  }
});

els.saveGeminiKeyBtn.addEventListener('click', () => {
  setSavedGeminiKey(els.geminiKeyInput.value);
  els.aiKeyDrawer.hidden = true;
  updateAiKeyButtonLabel();
  if (state.pendingFile) {
    runAiSummarize(true);
  }
});

let locationAiTimer = null;
els.locationInput.addEventListener('input', () => {
  if (!state.pendingFile || !state.isAutoAiSummary) return;
  clearTimeout(locationAiTimer);
  locationAiTimer = setTimeout(() => {
    runAiSummarize(true);
  }, 350);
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
        els.capturePanel.hidden = false;
        els.toggleCaptureBtn.setAttribute('aria-expanded', 'true');
        const namedFile = new File(
          [file],
          file.name && file.name !== 'image.png' ? file.name : `clipboard-figure-${Date.now()}.png`,
          { type: file.type }
        );
        setPendingFile(namedFile);
        els.formStatus.textContent = 'Clipboard image attached. Add your note and save.';
        break;
      }
    }
  }
});

els.captureForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.saveEntryBtn.disabled = true;
  els.formStatus.classList.remove('is-error');
  els.formStatus.textContent = 'Saving to browser vault…';

  try {
    const created = await createEntry(
      {
        title: els.titleInput.value.trim(),
        source_url: els.sourceUrlInput.value.trim(),
        location_ref: els.locationInput.value.trim(),
        finding: els.findingInput.value.trim(),
        ai_summary: els.aiSummaryInput.value.trim(),
        category: els.categorySelect.value,
        topic: els.topicInput.value.trim()
      },
      state.pendingFile
    );

    els.captureForm.reset();
    els.titleInput.dataset.autoTitle = '0';
    state.isAutoAiSummary = false;
    setPendingFile(null);
    els.formStatus.textContent = 'Saved in browser IndexedDB.';
    state.selectedId = created.id;
    await loadEntries(true);
  } catch (err) {
    els.formStatus.classList.add('is-error');
    els.formStatus.textContent = err.message || 'Save failed';
  } finally {
    els.saveEntryBtn.disabled = false;
  }
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.filters.q = els.searchInput.value.trim();
    loadEntries(true);
  }, 120);
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (e.key === '/' && !inInput) {
    e.preventDefault();
    els.searchInput.focus();
  }
});

els.facetRail.addEventListener('click', async (e) => {
  if (e.target.closest('#clearSamplesBtn')) {
    await clearSampleEntries();
    updateAiKeyButtonLabel();
await loadEntries(false);
    return;
  }
  if (e.target.closest('#restoreSamplesBtn')) {
    await restoreSampleEntries();
    updateAiKeyButtonLabel();
await loadEntries(false);
    return;
  }
  if (e.target.closest('#exportBackupBtn')) {
    const json = await exportVaultBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `labnote-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return;
  }
  if (e.target.closest('#importBackupBtn')) {
    els.importBackupInput.click();
    return;
  }

  const btn = e.target.closest('.facet-btn');
  if (!btn) return;

  const action = btn.dataset.action;
  if (action === 'clear-all') {
    state.filters = { q: state.filters.q, category: '', topic: '', source_type: '', pinned: false };
  } else if (action === 'toggle-pinned') {
    state.filters.pinned = !state.filters.pinned;
    if (state.filters.pinned) state.filters.category = '';
  } else {
    const key = btn.dataset.facet;
    const val = btn.dataset.val;
    if (key === 'category') state.filters.pinned = false;
    state.filters[key] = state.filters[key] === val ? '' : val;
  }
  updateAiKeyButtonLabel();
await loadEntries(false);
});

els.importBackupInput.addEventListener('change', async () => {
  const file = els.importBackupInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const count = await importVaultBackupJson(text);
    els.formStatus.classList.remove('is-error');
    els.formStatus.textContent = `Imported ${count} entries from backup.`;
    updateAiKeyButtonLabel();
await loadEntries(false);
  } catch (err) {
    els.formStatus.classList.add('is-error');
    els.formStatus.textContent = err.message || 'Backup import failed';
  } finally {
    els.importBackupInput.value = '';
  }
});

els.activeFilters.addEventListener('click', (e) => {
  const chip = e.target.closest('.filter-chip');
  if (!chip) return;
  const key = chip.dataset.clear;
  if (key === 'pinned') {
    state.filters.pinned = false;
  } else if (key === 'q') {
    state.filters.q = '';
    els.searchInput.value = '';
  } else {
    state.filters[key] = '';
  }
  loadEntries(false);
});

els.resetFiltersBtn.addEventListener('click', () => {
  state.filters = { q: '', category: '', topic: '', source_type: '', pinned: false };
  els.searchInput.value = '';
  loadEntries(false);
});

els.entryList.addEventListener('click', (e) => {
  const row = e.target.closest('.entry-row');
  if (!row) return;
  state.selectedId = row.dataset.entryId;
  state.editingId = null;
  els.inspectorPane.classList.add('is-open-mobile');
  renderFeed();
  renderInspector();
});

els.entryList.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    const row = e.target.closest('.entry-row');
    if (!row) return;
    e.preventDefault();
    row.click();
  }
});

els.inspectorContent.addEventListener('click', async (e) => {
  const entry = state.entries.find((item) => item.id === state.selectedId);
  if (!entry) return;

  if (e.target.closest('#closeMobileInspectorBtn')) {
    els.inspectorPane.classList.remove('is-open-mobile');
    return;
  }

  if (e.target.closest('#pinEntryBtn')) {
    await updateEntry(entry.id, { pinned: !entry.pinned });
    await loadEntries(true);
    return;
  }

  if (e.target.closest('#editEntryBtn')) {
    state.editingId = entry.id;
    renderInspector();
    return;
  }

  if (e.target.closest('#cancelEditBtn')) {
    state.editingId = null;
    renderInspector();
    return;
  }

  if (e.target.closest('#deleteEntryBtn')) {
    await deleteEntry(entry.id);
    state.editingId = null;
    updateAiKeyButtonLabel();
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

els.inspectorContent.addEventListener('change', async (e) => {
  if (e.target.id === 'quickCategorySelect') {
    const entry = state.entries.find((item) => item.id === state.selectedId);
    if (!entry) return;
    await updateEntry(entry.id, { category: e.target.value });
    await loadEntries(true);
  }
});

els.inspectorContent.addEventListener('submit', async (e) => {
  if (e.target.id !== 'editEntryForm') return;
  e.preventDefault();
  const entry = state.entries.find((item) => item.id === state.selectedId);
  if (!entry) return;

  await updateEntry(entry.id, {
    title: document.getElementById('editTitle').value.trim(),
    location_ref: document.getElementById('editLocation').value.trim(),
    source_url: document.getElementById('editUrl').value.trim(),
    finding: document.getElementById('editFinding').value.trim(),
    ai_summary: document.getElementById('editAiSummary').value.trim(),
    category: document.getElementById('editCategory').value,
    topic: document.getElementById('editTopic').value.trim()
  });
  state.editingId = null;
  await loadEntries(true);
});

updateAiKeyButtonLabel();
await loadEntries(false);
