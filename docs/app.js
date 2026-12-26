import {
  CATEGORIES,
  queryEntries,
  resolveEntryFileUrl,
  createEntry,
  updateEntry,
  deleteEntry,
  createFolder,
  renameFolder,
  deleteFolder,
  clearSampleEntries,
  restoreSampleEntries,
  exportVaultBackupJson,
  importVaultBackupJson,
  getLocalStorageHealth,
  isLocalFolderSyncSupported,
  connectLocalBackupFolder,
  reauthorizeLocalBackupFolder,
  disconnectLocalBackupFolder
} from './storage.js';
import {
  generateAiFileSummary,
  getSavedGeminiKey,
  setSavedGeminiKey
} from './summarizer.js';
import {
  PHD_AFFIRMATIONS,
  getCachedNeuroHighlights,
  fetchFreshDrosophilaNeuroHighlights
} from './neuro-feed.js';

const MIFFY_THEMES = [
  { id: 'classic-white', label: 'Miffy White' },
  { id: 'sunny-yellow', label: 'Bruna Yellow' },
  { id: 'sky-blue', label: 'Dutch Blue' },
  { id: 'garden-green', label: 'Garden Green' },
  { id: 'carrot-orange', label: 'Apricot Orange' },
  { id: 'boris-latte', label: 'Boris Latte' }
];

const MIFFY_QUOTES = [
  'Hop in with a warm coffee and save your favorite reads',
  'Miffy says: one cozy page at a time, you have got this!',
  'Fresh coffee brewed and ready for new discoveries',
  'Every big thesis grows from little daily notes',
  'Time for a warm sip of coffee and a quick stretch!'
];

const state = {
  entries: [],
  folders: [],
  totalAll: 0,
  hasSamples: false,
  categoryCounts: {},
  filters: {
    q: '',
    category: '',
    folder: ''
  },
  selectedId: null,
  editingId: null,
  pickedCategory: 'Experiment',
  renamingFolderId: null,
  pendingFile: null,
  isAutoAiSummary: false,
  quoteIdx: 0,
  affirmationIdx: Math.floor(Math.random() * PHD_AFFIRMATIONS.length),
  neuroHighlights: getCachedNeuroHighlights(),
  neuroIdx: 0,
  timerDurationMinutes: 25,
  timerSeconds: 25 * 60,
  timerRunning: false,
  timerHandle: null
};

const els = {
  miffyBtn: document.getElementById('miffyBtn'),
  miffySpeech: document.getElementById('miffySpeech'),
  themeCycleBtn: document.getElementById('themeCycleBtn'),
  themeCycleLabel: document.getElementById('themeCycleLabel'),
  coffeeTimerBtn: document.getElementById('coffeeTimerBtn'),
  coffeeTimerLabel: document.getElementById('coffeeTimerLabel'),
  timerStateIcon: document.getElementById('timerStateIcon'),
  coffeeResetBtn: document.getElementById('coffeeResetBtn'),
  coffeePresetSelect: document.getElementById('coffeePresetSelect'),
  affirmationText: document.getElementById('affirmationText'),
  nextAffirmationBtn: document.getElementById('nextAffirmationBtn'),
  neuroSourceTag: document.getElementById('neuroSourceTag'),
  neuroTitleLink: document.getElementById('neuroTitleLink'),
  neuroSummaryText: document.getElementById('neuroSummaryText'),
  neuroReadBtn: document.getElementById('neuroReadBtn'),
  nextNeuroBtn: document.getElementById('nextNeuroBtn'),
  refreshNeuroFeedBtn: document.getElementById('refreshNeuroFeedBtn'),
  saveNeuroToVaultBtn: document.getElementById('saveNeuroToVaultBtn'),
  optionsMenuBtn: document.getElementById('optionsMenuBtn'),
  optionsMenu: document.getElementById('optionsMenu'),
  storageHealthTitle: document.getElementById('storageHealthTitle'),
  storageHealthMeta: document.getElementById('storageHealthMeta'),
  linkLocalFolderBtn: document.getElementById('linkLocalFolderBtn'),
  unlinkLocalFolderBtn: document.getElementById('unlinkLocalFolderBtn'),
  privateModeBanner: document.getElementById('privateModeBanner'),
  exportBackupBtn: document.getElementById('exportBackupBtn'),
  importBackupBtn: document.getElementById('importBackupBtn'),
  importBackupInput: document.getElementById('importBackupInput'),
  toggleSamplesBtn: document.getElementById('toggleSamplesBtn'),
  geminiKeyInput: document.getElementById('geminiKeyInput'),
  saveGeminiKeyBtn: document.getElementById('saveGeminiKeyBtn'),
  newEntryBtn: document.getElementById('newEntryBtn'),
  emptyNewBtn: document.getElementById('emptyNewBtn'),
  categoryTabs: document.getElementById('categoryTabs'),
  folderPills: document.getElementById('folderPills'),
  inlineFolderForm: document.getElementById('inlineFolderForm'),
  inlineFolderCatSelect: document.getElementById('inlineFolderCatSelect'),
  inlineFolderNameInput: document.getElementById('inlineFolderNameInput'),
  inlineFolderSaveBtn: document.getElementById('inlineFolderSaveBtn'),
  inlineFolderCancelBtn: document.getElementById('inlineFolderCancelBtn'),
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
  folderSelect: document.getElementById('folderSelect'),
  newFolderModalField: document.getElementById('newFolderModalField'),
  newFolderModalInput: document.getElementById('newFolderModalInput'),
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

function folderIconSvg() {
  return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
}

// Cute non-laboratory stationery & café icons
function categoryIconSvg(category) {
  switch (category) {
    case 'Experiment':
      // Cute 4-point sparkle star
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z"/></svg>';
    case 'Material':
      // Cute bookmark ribbon
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z"/></svg>';
    case 'Literature':
      // Cozy open storybook
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/></svg>';
    case 'Fun Purpose':
      // Cute heart
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/></svg>';
    default:
      // Cozy coffee cup
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/></svg>';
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

// Miffy Theme Sync & Click-to-Cycle (also advances automatically on every page refresh)
function syncThemeLabel() {
  const activeId = document.documentElement.getAttribute('data-miffy-theme') || MIFFY_THEMES[0].id;
  const found = MIFFY_THEMES.find((t) => t.id === activeId) || MIFFY_THEMES[0];
  els.themeCycleLabel.textContent = found.label;
}

syncThemeLabel();

els.themeCycleBtn.addEventListener('click', () => {
  const activeId = document.documentElement.getAttribute('data-miffy-theme') || MIFFY_THEMES[0].id;
  const curIdx = Math.max(0, MIFFY_THEMES.findIndex((t) => t.id === activeId));
  const nextIdx = (curIdx + 1) % MIFFY_THEMES.length;
  const nextTheme = MIFFY_THEMES[nextIdx];
  document.documentElement.setAttribute('data-miffy-theme', nextTheme.id);
  try {
    localStorage.setItem('miffy_refresh_theme_idx', String(nextIdx));
  } catch {
    // ignore
  }
  syncThemeLabel();
  showToast(`Theme: ${nextTheme.label}`);
});

// Miffy Buddy & Cozy 25-Min Coffee Focus Timer
els.miffyBtn.addEventListener('click', () => {
  state.quoteIdx = (state.quoteIdx + 1) % MIFFY_QUOTES.length;
  els.miffySpeech.textContent = MIFFY_QUOTES[state.quoteIdx];
});

const BASE_DOC_TITLE = 'miffy study vault: papers, notes and coffee';
const PLAY_ICON_SVG = '<polygon points="6,4 20,12 6,20"/>';
const PAUSE_ICON_SVG = '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>';

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function renderTimerUi() {
  const fullSeconds = state.timerDurationMinutes * 60;
  const formatted = formatTimer(state.timerSeconds);

  if (state.timerRunning) {
    els.coffeeTimerBtn.classList.add('is-brewing');
    els.coffeeTimerBtn.classList.remove('is-paused');
    els.timerStateIcon.innerHTML = PAUSE_ICON_SVG;
    els.coffeeTimerLabel.textContent = `${formatted} Pause`;
    document.title = `${formatted} | miffy study vault`;
  } else if (state.timerSeconds < fullSeconds && state.timerSeconds > 0) {
    els.coffeeTimerBtn.classList.remove('is-brewing');
    els.coffeeTimerBtn.classList.add('is-paused');
    els.timerStateIcon.innerHTML = PLAY_ICON_SVG;
    els.coffeeTimerLabel.textContent = `${formatted} Resume`;
    document.title = BASE_DOC_TITLE;
  } else {
    els.coffeeTimerBtn.classList.remove('is-brewing', 'is-paused');
    els.timerStateIcon.innerHTML = PLAY_ICON_SVG;
    els.coffeeTimerLabel.textContent = formatted;
    document.title = BASE_DOC_TITLE;
  }
}

function resetCoffeeTimer(announce = true) {
  clearInterval(state.timerHandle);
  state.timerHandle = null;
  state.timerRunning = false;
  state.timerSeconds = state.timerDurationMinutes * 60;
  renderTimerUi();
  if (announce) {
    showToast(`Timer restarted (${state.timerDurationMinutes}:00)`);
  }
}

els.coffeeTimerBtn.addEventListener('click', () => {
  if (state.timerRunning) {
    clearInterval(state.timerHandle);
    state.timerHandle = null;
    state.timerRunning = false;
    renderTimerUi();
  } else {
    if (state.timerSeconds <= 0) {
      state.timerSeconds = state.timerDurationMinutes * 60;
    }
    state.timerRunning = true;
    renderTimerUi();
    state.timerHandle = setInterval(() => {
      state.timerSeconds = Math.max(0, state.timerSeconds - 1);
      if (state.timerSeconds === 0) {
        clearInterval(state.timerHandle);
        state.timerHandle = null;
        state.timerRunning = false;
        state.timerSeconds = state.timerDurationMinutes * 60;
        renderTimerUi();
        els.miffySpeech.textContent = `${state.timerDurationMinutes} minutes complete! Miffy says grab a warm coffee break!`;
        showToast('Session complete! Time for a stretch');
      } else {
        renderTimerUi();
      }
    }, 1000);
  }
});

els.coffeeResetBtn.addEventListener('click', () => {
  resetCoffeeTimer(true);
});

els.coffeePresetSelect.addEventListener('change', () => {
  state.timerDurationMinutes = Number(els.coffeePresetSelect.value) || 25;
  resetCoffeeTimer(true);
});

renderTimerUi();

// Daily Affirmation Box
function renderAffirmation() {
  els.affirmationText.textContent = PHD_AFFIRMATIONS[state.affirmationIdx % PHD_AFFIRMATIONS.length];
}

renderAffirmation();

els.nextAffirmationBtn.addEventListener('click', () => {
  state.affirmationIdx = (state.affirmationIdx + 1) % PHD_AFFIRMATIONS.length;
  renderAffirmation();
});

// Drosophila Neurological Research Highlights Feed
function renderNeuroHighlight() {
  const list = state.neuroHighlights;
  if (!list || !list.length) return;
  const item = list[state.neuroIdx % list.length];
  els.neuroSourceTag.textContent = item.isLive ? `${item.source} (New)` : item.source;
  els.neuroTitleLink.textContent = item.title;
  els.neuroTitleLink.href = item.url;
  els.neuroReadBtn.href = item.url;
  els.neuroSummaryText.textContent = item.summary;
}

renderNeuroHighlight();

els.nextNeuroBtn.addEventListener('click', () => {
  if (!state.neuroHighlights.length) return;
  state.neuroIdx = (state.neuroIdx + 1) % state.neuroHighlights.length;
  renderNeuroHighlight();
});

els.refreshNeuroFeedBtn.addEventListener('click', async () => {
  els.refreshNeuroFeedBtn.disabled = true;
  els.refreshNeuroFeedBtn.textContent = 'Fetching…';
  try {
    state.neuroHighlights = await fetchFreshDrosophilaNeuroHighlights(true);
    state.neuroIdx = 0;
    renderNeuroHighlight();
    showToast('Loaded latest Drosophila neuro papers!');
  } finally {
    els.refreshNeuroFeedBtn.disabled = false;
    els.refreshNeuroFeedBtn.textContent = 'Refresh live';
  }
});

els.saveNeuroToVaultBtn.addEventListener('click', async () => {
  const item = state.neuroHighlights[state.neuroIdx % state.neuroHighlights.length];
  if (!item) return;
  const created = await createEntry({
    title: item.title,
    source_url: item.url,
    location_ref: item.source,
    finding: item.summary,
    ai_summary: `Drosophila neurological research highlight (${item.source}): ${item.summary}`,
    category: 'Literature'
  });
  state.selectedId = created.id;
  await loadEntries(true);
  els.miffySpeech.textContent = 'Saved that Drosophila neuro paper into Literature!';
  showToast('Saved paper to Literature!');
});

// Automatically pull latest live Drosophila neuroscience papers in background
fetchFreshDrosophilaNeuroHighlights(false).then((items) => {
  if (items && items.length) {
    state.neuroHighlights = items;
    state.neuroIdx = Math.floor(Math.random() * Math.min(items.length, 10));
    renderNeuroHighlight();
  }
});

function extractRowNumber(locationRef) {
  if (!locationRef) return null;
  const m = String(locationRef).match(/row\s*(\d{1,5})/i);
  return m ? Number(m[1]) : null;
}

async function loadEntries(preserveSelection = true) {
  const data = await queryEntries(state.filters);
  state.entries = data.entries || [];
  state.folders = data.folders || [];
  state.totalAll = data.totalAll || 0;
  state.hasSamples = Boolean(data.hasSamples);
  state.categoryCounts = data.categoryCounts || {};

  if (!preserveSelection || !state.entries.some((e) => e.id === state.selectedId)) {
    state.selectedId = state.entries[0]?.id || null;
  }

  els.toggleSamplesBtn.textContent = state.hasSamples ? 'Clear sample entries' : 'Load sample entries';
  renderCategoryTabs();
  renderFolderBar();
  renderList();
  await renderReader();
  refreshStorageHealthUi();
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

function renderFolderBar() {
  const activeCat = state.filters.category;
  const visibleFolders = activeCat
    ? state.folders.filter((f) => f.category === activeCat)
    : state.folders;

  const allLabel = activeCat ? `All in ${activeCat}` : 'All folders';
  const pills = [
    `<button type="button" class="folder-pill ${!state.filters.folder ? 'is-active' : ''}" data-folder-filter="">
      <span>${escapeHtml(allLabel)}</span>
    </button>`
  ];

  for (const f of visibleFolders) {
    const filterKey = activeCat ? f.name : `${f.category}::${f.name}`;
    const isActive = state.filters.folder === filterKey || (activeCat && state.filters.folder === f.name);
    pills.push(`
      <button
        type="button"
        class="folder-pill ${isActive ? 'is-active' : ''}"
        data-folder-filter="${escapeHtml(filterKey)}"
        data-folder-id="${escapeHtml(f.id)}"
        data-folder-cat="${escapeHtml(f.category)}"
        data-folder-name="${escapeHtml(f.name)}"
      >
        ${folderIconSvg()}
        <span>${escapeHtml(f.name)}</span>
        ${!activeCat ? `<span class="folder-pill-cat">(${escapeHtml(f.category)})</span>` : ''}
        <span class="folder-count">${f.count}</span>
      </button>
    `);
  }

  pills.push(`
    <button type="button" id="openNewFolderInlineBtn" class="folder-pill folder-pill-add">
      <span>+ New folder</span>
    </button>
  `);

  // Show Rename / Delete folder controls when a specific folder is selected
  let selectedFolderObj = null;
  if (state.filters.folder && state.filters.folder !== '__unfiled__') {
    if (state.filters.folder.includes('::')) {
      const [fc, fn] = state.filters.folder.split('::');
      selectedFolderObj = state.folders.find((f) => f.category === fc && f.name === fn);
    } else if (activeCat) {
      selectedFolderObj = state.folders.find((f) => f.category === activeCat && f.name === state.filters.folder);
    }
  }

  if (selectedFolderObj) {
    pills.push(`
      <button
        type="button"
        class="spark-action-btn"
        data-rename-folder="${escapeHtml(selectedFolderObj.id)}"
        data-folder-cat="${escapeHtml(selectedFolderObj.category)}"
        data-folder-name="${escapeHtml(selectedFolderObj.name)}"
      >Rename folder</button>
      <button
        type="button"
        class="spark-action-btn"
        data-delete-folder="${escapeHtml(selectedFolderObj.id)}"
        data-folder-cat="${escapeHtml(selectedFolderObj.category)}"
        data-folder-name="${escapeHtml(selectedFolderObj.name)}"
      >Delete folder</button>
    `);
  }

  els.folderPills.innerHTML = pills.join('');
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
            <div class="reader-badges">
              <span class="category-badge ${categoryClass(entry.category)}">
                ${categoryIconSvg(entry.category)}
                ${escapeHtml(entry.category)}
              </span>
              ${entry.folder ? `<span class="folder-chip-small">${folderIconSvg()} ${escapeHtml(entry.folder)}</span>` : ''}
            </div>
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
  if (entry.attachment_missing) {
    return `
      <div class="preview-wrap">
        <div class="note-section">
          <p class="section-caption">Attachment needs one-time re-upload (${escapeHtml(entry.file_name)})</p>
          <p class="note-prose">Your browser cleared the old temporary handle before local byte storage was enabled. Re-attach this file once to store its raw bytes permanently across every refresh.</p>
          <div class="header-controls reattach-actions">
            <button type="button" id="reattachFileBtn" class="btn btn-secondary btn-sm">Re-attach ${escapeHtml(entry.file_name)}</button>
            ${entry.source_url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Open web link</a>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  if (entry.is_loading_file) {
    return `
      <div class="preview-wrap">
        <p class="section-caption">Opening saved local file (${escapeHtml(entry.file_name)})…</p>
      </div>
    `;
  }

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
          <div class="header-controls">
            ${entry.source_url ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(entry.source_url)}" target="_blank" rel="noopener">Web link</a>` : ''}
            <a class="btn btn-ghost btn-sm" href="${escapeHtml(entry.file_url)}" download="${escapeHtml(entry.file_name || 'paper.pdf')}">Download PDF</a>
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
            <span class="section-caption preview-caption-inline">${escapeHtml(entry.preview.sheetName || 'Sheet 1')}${highlightRow ? ` (Row ${highlightRow} highlighted)` : ''}</span>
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
          <span class="section-caption preview-caption-inline">${escapeHtml(entry.file_name)}</span>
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

  return `<div class="preview-wrap"><div class="header-controls">${links.join('')}</div></div>`;
}

let readerRenderSeq = 0;

function paintReaderDom(entry) {
  const catFolders = state.folders.filter((f) => f.category === entry.category);
  const folderOptions = [
    `<option value="" ${!entry.folder ? 'selected' : ''}>No folder</option>`,
    ...catFolders.map(
      (f) => `<option value="${escapeHtml(f.name)}" ${entry.folder === f.name ? 'selected' : ''}>Folder: ${escapeHtml(f.name)}</option>`
    ),
    `<option value="__new__">+ New folder…</option>`
  ].join('');

  els.readerPanel.innerHTML = `
    <div class="reader-topbar">
      <div class="reader-badges">
        <label for="quickCategorySelect" class="sr-only">Category</label>
        <select id="quickCategorySelect" class="select reader-select-pill">
          ${CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${entry.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
        </select>
        <label for="quickFolderSelect" class="sr-only">Folder</label>
        <select id="quickFolderSelect" class="select reader-select-pill">
          ${folderOptions}
        </select>
        ${entry.location_ref ? `<span class="location-pill">${escapeHtml(entry.location_ref)}</span>` : ''}
      </div>
      <div class="header-controls">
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

async function renderReader() {
  const seq = ++readerRenderSeq;
  const entry = state.entries.find((e) => e.id === state.selectedId);
  if (!entry) {
    els.readerPanel.innerHTML = `<div class="reader-empty">Pick any note card on the left to read your takeaway and flip through the paper.</div>`;
    return;
  }

  if (!entry.file_url && entry.has_stored_binary) {
    entry.is_loading_file = true;
    paintReaderDom(entry);
    const resolvedUrl = await resolveEntryFileUrl(entry);
    entry.is_loading_file = false;
    if (resolvedUrl) {
      entry.file_url = resolvedUrl;
      entry.attachment_missing = false;
    } else {
      entry.attachment_missing = true;
    }
    if (seq !== readerRenderSeq || state.selectedId !== entry.id) return;
  }

  paintReaderDom(entry);
}

function renderModalFolderSelect(selectedFolder = '') {
  const catFolders = state.folders.filter((f) => f.category === state.pickedCategory);
  const opts = [
    `<option value="">No folder</option>`,
    ...catFolders.map(
      (f) => `<option value="${escapeHtml(f.name)}" ${f.name === selectedFolder ? 'selected' : ''}>${escapeHtml(f.name)}</option>`
    ),
    `<option value="__new__">+ Create new folder…</option>`
  ];
  els.folderSelect.innerHTML = opts.join('');
  els.newFolderModalField.hidden = true;
  els.newFolderModalInput.value = '';
}

function renderCategoryPicker(selectedFolder = '') {
  els.categoryPicker.innerHTML = CATEGORIES.map((cat) => {
    const picked = state.pickedCategory === cat;
    return `<button type="button" class="cat-choice ${picked ? 'is-picked' : ''}" role="radio" aria-checked="${picked}" data-pick-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
  }).join('');
  renderModalFolderSelect(selectedFolder);
}

async function runAiSummarize(force = false) {
  const file = state.pendingFile;
  if (!file) return;
  const currentAi = els.aiSummaryInput.value.trim();
  if (!force && currentAi && !state.isAutoAiSummary) return;

  els.dialogStatus.classList.remove('is-error');
  els.dialogStatus.textContent = 'Brewing AI summary…';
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
    els.dialogStatus.textContent = 'AI summary ready!';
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

  const dropTitleEl = els.dropzone.querySelector('.dropzone-title');
  let initialFolder = '';
  if (editEntry) {
    state.editingId = editEntry.id;
    els.dialogTitle.textContent = 'Edit note';
    els.uploadBlock.hidden = false;
    if (dropTitleEl) {
      if (editEntry.attachment_missing && editEntry.file_name) {
        dropTitleEl.textContent = `Re-attach "${editEntry.file_name}" here (or click to browse)`;
      } else if (editEntry.file_name) {
        dropTitleEl.textContent = `Attached: ${editEntry.file_name} (drop a new file only to replace)`;
      } else {
        dropTitleEl.textContent = 'Attach a PDF, Excel sheet, or image (or click to browse)';
      }
    }
    state.pickedCategory = editEntry.category || 'Experiment';
    initialFolder = editEntry.folder || '';
    els.titleInput.value = editEntry.title || '';
    els.locationInput.value = editEntry.location_ref || '';
    els.sourceUrlInput.value = editEntry.source_url || '';
    els.findingInput.value = editEntry.finding || '';
    els.aiSummaryInput.value = editEntry.ai_summary || '';
  } else {
    state.editingId = null;
    els.dialogTitle.textContent = 'New note';
    els.uploadBlock.hidden = false;
    if (dropTitleEl) {
      dropTitleEl.textContent = 'Drop a PDF, Excel sheet, or image here (or click to browse)';
    }
    state.pickedCategory = state.filters.category || 'Experiment';
    if (state.filters.folder && state.filters.folder !== '__unfiled__') {
      if (state.filters.folder.includes('::')) {
        const [fc, fn] = state.filters.folder.split('::');
        state.pickedCategory = fc;
        initialFolder = fn;
      } else {
        initialFolder = state.filters.folder;
      }
    }
  }

  renderCategoryPicker(initialFolder);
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
  renderCategoryPicker('');
});

els.folderSelect.addEventListener('change', () => {
  const isNew = els.folderSelect.value === '__new__';
  els.newFolderModalField.hidden = !isNew;
  if (isNew) els.newFolderModalInput.focus();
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

  const chosenFolder =
    els.folderSelect.value === '__new__'
      ? els.newFolderModalInput.value.trim()
      : els.folderSelect.value.trim();

  try {
    if (state.editingId) {
      await updateEntry(
        state.editingId,
        {
          title: els.titleInput.value.trim(),
          location_ref: els.locationInput.value.trim(),
          source_url: els.sourceUrlInput.value.trim(),
          finding: els.findingInput.value.trim(),
          ai_summary: els.aiSummaryInput.value.trim(),
          category: state.pickedCategory,
          folder: chosenFolder
        },
        state.pendingFile
      );
      showToast(state.pendingFile ? 'Note and document saved permanently!' : 'Note updated!');
    } else {
      const created = await createEntry(
        {
          title: els.titleInput.value.trim(),
          location_ref: els.locationInput.value.trim(),
          source_url: els.sourceUrlInput.value.trim(),
          finding: els.findingInput.value.trim(),
          ai_summary: els.aiSummaryInput.value.trim(),
          category: state.pickedCategory,
          folder: chosenFolder
        },
        state.pendingFile
      );
      state.selectedId = created.id;
      els.miffySpeech.textContent = 'Yay! Miffy tucked your new note onto the desk!';
      showToast('Saved to Miffy Vault!');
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

// Category Tabs, Folders Inside Categories & Search
els.categoryTabs.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-cat]');
  if (!pill) return;
  state.filters.category = pill.dataset.cat;
  state.filters.folder = '';
  els.inlineFolderForm.hidden = true;
  loadEntries(false);
});

function openInlineFolderCreator(defaultCategory = '', renameObj = null) {
  els.inlineFolderForm.hidden = false;
  if (renameObj) {
    state.renamingFolderId = renameObj.id;
    els.inlineFolderCatSelect.hidden = true;
    els.inlineFolderNameInput.value = renameObj.name;
    els.inlineFolderNameInput.placeholder = 'Rename folder…';
    els.inlineFolderSaveBtn.textContent = 'Save name';
  } else {
    state.renamingFolderId = null;
    const cat = defaultCategory || state.filters.category;
    if (cat) {
      els.inlineFolderCatSelect.value = cat;
      els.inlineFolderCatSelect.hidden = true;
      els.inlineFolderNameInput.placeholder = `New folder in ${cat}…`;
    } else {
      els.inlineFolderCatSelect.hidden = false;
      els.inlineFolderNameInput.placeholder = 'New folder name…';
    }
    els.inlineFolderNameInput.value = '';
    els.inlineFolderSaveBtn.textContent = 'Create';
  }
  els.inlineFolderNameInput.focus();
}

els.folderPills.addEventListener('click', async (e) => {
  if (e.target.closest('#openNewFolderInlineBtn')) {
    openInlineFolderCreator(state.filters.category, null);
    return;
  }

  const renameBtn = e.target.closest('[data-rename-folder]');
  if (renameBtn) {
    openInlineFolderCreator(renameBtn.dataset.folderCat, {
      id: renameBtn.dataset.renameFolder,
      category: renameBtn.dataset.folderCat,
      name: renameBtn.dataset.folderName
    });
    return;
  }

  const delBtn = e.target.closest('[data-delete-folder]');
  if (delBtn) {
    await deleteFolder(delBtn.dataset.deleteFolder, delBtn.dataset.folderCat, delBtn.dataset.folderName);
    state.filters.folder = '';
    showToast('Folder removed (notes kept safely)');
    await loadEntries(false);
    return;
  }

  const filterBtn = e.target.closest('[data-folder-filter]');
  if (!filterBtn) return;
  state.filters.folder = filterBtn.dataset.folderFilter;
  els.inlineFolderForm.hidden = true;
  await loadEntries(false);
});

els.inlineFolderCancelBtn.addEventListener('click', () => {
  els.inlineFolderForm.hidden = true;
  state.renamingFolderId = null;
});

els.inlineFolderForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.inlineFolderNameInput.value.trim();
  if (!name) return;

  try {
    if (state.renamingFolderId) {
      const updatedName = await renameFolder(state.renamingFolderId, name);
      state.filters.folder = state.filters.category ? updatedName : '';
      showToast(`Renamed folder to "${updatedName}"`);
    } else {
      const targetCat = state.filters.category || els.inlineFolderCatSelect.value || 'Experiment';
      const created = await createFolder(targetCat, name);
      // If user had just chosen "+ New folder..." on the currently viewed note, also file that note if pending
      if (state.pendingAssignEntryId) {
        await updateEntry(state.pendingAssignEntryId, { folder: created.name });
        state.pendingAssignEntryId = null;
      }
      state.filters.folder = state.filters.category ? created.name : `${created.category}::${created.name}`;
      els.miffySpeech.textContent = `Created "${created.name}" folder inside ${created.category}!`;
      showToast(`Folder "${created.name}" created in ${created.category}`);
    }
    els.inlineFolderForm.hidden = true;
    state.renamingFolderId = null;
    await loadEntries(true);
  } catch (err) {
    showToast(err.message || 'Could not save folder');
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
  const entry = state.entries.find((i) => i.id === state.selectedId);
  if (!entry) return;

  if (e.target.id === 'quickCategorySelect') {
    await updateEntry(entry.id, { category: e.target.value, folder: '' });
    showToast(`Moved to ${e.target.value}`);
    await loadEntries(true);
    return;
  }

  if (e.target.id === 'quickFolderSelect') {
    if (e.target.value === '__new__') {
      state.pendingAssignEntryId = entry.id;
      openInlineFolderCreator(entry.category, null);
      renderReader();
      return;
    }
    await updateEntry(entry.id, { folder: e.target.value });
    showToast(e.target.value ? `Filed in "${e.target.value}"` : 'Removed from folder');
    await loadEntries(true);
  }
});

els.readerPanel.addEventListener('click', async (e) => {
  const entry = state.entries.find((i) => i.id === state.selectedId);
  if (!entry) return;

  if (e.target.closest('#editEntryBtn') || e.target.closest('#reattachFileBtn')) {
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

// Quiet Options Popover & Concrete Local Storage Controls
let currentFolderSyncState = { linked: false, name: '', granted: false };

async function refreshStorageHealthUi() {
  try {
    const health = await getLocalStorageHealth();
    currentFolderSyncState = health.folderSync || { linked: false, name: '', granted: false };

    if (els.privateModeBanner) {
      els.privateModeBanner.hidden = !health.likelyPrivateWindow;
    }

    const engineLabel = health.opfsActive ? 'IndexedDB + OPFS disk mirror' : 'IndexedDB raw byte store';
    const sizeText = health.usageBytes > 0 ? `, ${formatBytes(health.usageBytes)} stored` : '';

    if (els.storageHealthTitle) {
      els.storageHealthTitle.textContent = health.persisted
        ? '100% local storage (eviction-locked)'
        : '100% local browser storage active';
    }
    if (els.storageHealthMeta) {
      const folderPart =
        currentFolderSyncState.linked && currentFolderSyncState.granted
          ? ` + "${currentFolderSyncState.name}" folder`
          : '';
      els.storageHealthMeta.textContent = `${engineLabel}${folderPart}${sizeText}`;
    }

    if (els.linkLocalFolderBtn && els.unlinkLocalFolderBtn) {
      if (!isLocalFolderSyncSupported()) {
        els.linkLocalFolderBtn.hidden = true;
        els.unlinkLocalFolderBtn.hidden = true;
      } else {
        els.linkLocalFolderBtn.hidden = false;
        if (!currentFolderSyncState.linked) {
          els.linkLocalFolderBtn.textContent = 'Link local folder on computer';
          els.unlinkLocalFolderBtn.hidden = true;
        } else if (currentFolderSyncState.granted) {
          els.linkLocalFolderBtn.textContent = `Change linked folder (${currentFolderSyncState.name})`;
          els.unlinkLocalFolderBtn.hidden = false;
        } else {
          els.linkLocalFolderBtn.textContent = `Resume sync to "${currentFolderSyncState.name}"`;
          els.unlinkLocalFolderBtn.hidden = false;
        }
      }
    }
  } catch {
    // ignore
  }
}

els.optionsMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = els.optionsMenu.hidden;
  els.optionsMenu.hidden = !open;
  els.optionsMenuBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    els.geminiKeyInput.value = getSavedGeminiKey();
    refreshStorageHealthUi();
  }
});

els.linkLocalFolderBtn?.addEventListener('click', async () => {
  try {
    let status;
    if (currentFolderSyncState.linked && !currentFolderSyncState.granted) {
      status = await reauthorizeLocalBackupFolder();
    } else {
      status = await connectLocalBackupFolder();
    }
    await loadEntries(true);
    els.optionsMenu.hidden = true;
    els.optionsMenuBtn.setAttribute('aria-expanded', 'false');
    showToast(`Auto-mirroring files to "${status.name}"`);
  } catch (err) {
    if (err?.name !== 'AbortError') {
      showToast(err.message || 'Could not link folder');
    }
  }
});

els.unlinkLocalFolderBtn?.addEventListener('click', async () => {
  await disconnectLocalBackupFolder();
  await refreshStorageHealthUi();
  showToast('Disconnected computer folder (browser vault kept)');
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
  a.download = `miffy-study-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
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
