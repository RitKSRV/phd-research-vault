// Curated + Live Europe PMC Feed of Drosophila Neurological Research Highlights
// Works instantaneously offline and automatically merges brand-new published papers when online.

const LIVE_CACHE_KEY = 'miffy_drosophila_neuro_cache_v1';
const LIVE_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export const PHD_AFFIRMATIONS = [
  'Your worth as a scientist is never measured by one tricky assay or reviewer comment. Every careful observation moves neuroscience forward.',
  'Even Drosophila circadian pacemaker neurons know rest is essential for memory consolidation. Sip your coffee and breathe.',
  'An unexpected phenotype is not a setback. It is the nervous system showing you a circuit nobody has mapped yet.',
  'You are building real knowledge, one paper, one note, and one quiet morning at a time.',
  'Progress in a PhD is rarely a straight line, and you are doing far better than you give yourself credit for today.',
  'Take three slow breaths and unclench your shoulders. Curiosity brought you here, and curiosity will carry you through.',
  'A slow reading day is still a productive day. Giving your brain space to connect ideas is part of discovery.',
  'Every great neurobiologist once stared at a confusing dataset over cold coffee before the pattern clicked.',
  'You do not have to finish the whole thesis today. Just take the next small, kind step in front of you.',
  'Your questions matter, your rigor matters, and you belong in science.',
  'Celebrate the small wins today: a clean cross, a clear paragraph, or simply showing up for yourself.',
  'When an experiment needs troubleshooting, remember how many complex puzzles you have already solved to get this far.'
];

export const CURATED_NEURO_HIGHLIGHTS = [
  {
    id: 'flywire-connectome-2024',
    title: 'Neuronal wiring diagram of an adult Drosophila brain (FlyWire Consortium)',
    source: 'Nature, 2024',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11446845/',
    summary:
      'Maps all 139,255 neurons and over 50 million chemical synapses across an adult female Drosophila brain at synaptic resolution, enabling circuit-wide tracing from sensory inputs to motor outputs.',
    isLive: false
  },
  {
    id: 'flywire-cell-types-2024',
    title: 'Whole-brain annotation and multi-connectome cell typing of Drosophila',
    source: 'Nature, 2024',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11446846/',
    summary:
      'Defines over 8,400 distinct cell types across the adult fly brain and reveals how parallel mushroom body and central complex circuits maintain excitation-inhibition homeostasis.',
    isLive: false
  },
  {
    id: 'flywire-network-stats-2024',
    title: 'Network statistics and rich-club architecture of the whole-brain connectome',
    source: 'Nature, 2024',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11446843/',
    summary:
      'Demonstrates that roughly 30% of highly interconnected Drosophila neurons form a rich-club integrative core linking 78 brain neuropils for rapid sensorimotor broadcast.',
    isLive: false
  },
  {
    id: 'mushroom-body-dopamine-engrams',
    title: 'Compartmentalized dopaminergic plasticity shapes associative memory in the mushroom body',
    source: 'Neuron / PubMed',
    url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Drosophila+%22mushroom+body%22+dopaminergic+compartment+synaptic+plasticity',
    summary:
      'Distinct PAM and PPL1 dopaminergic neuron subsets depress or potentiate Kenyon cell-to-MBON synapses within micron-scale compartments, allowing flexible updating of valence memories.',
    isLive: false
  },
  {
    id: 'central-complex-sleep-ring',
    title: 'Ellipsoid body R5 ring neurons and dorsal fan-shaped body circuits track sleep drive',
    source: 'Current Biology / PubMed',
    url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Drosophila+%22ellipsoid+body%22+%22fan-shaped+body%22+sleep+homeostasis',
    summary:
      'Persistent oscillatory activity and synaptic potentiation (Bruchpilot accumulation) in R5 and dFB circuits encode cumulative waking load to trigger restorative sleep.',
    isLive: false
  },
  {
    id: 'circadian-lnv-plasticity',
    title: 'Daily structural remodeling of PDF+ s-LNv clock neuron projections gates circadian output',
    source: 'eLife / PubMed',
    url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Drosophila+s-LNv+PDF+structural+plasticity+circadian',
    summary:
      'Dorsal terminals of small ventral lateral clock neurons expand every morning and retract at night, dynamically rewiring downstream synaptic partners across the 24-hour cycle.',
    isLive: false
  },
  {
    id: 'glia-neuron-lactate-memory',
    title: 'Cortex glia fuel Kenyon cell long-term memory consolidation via alanine-lactate shuttling',
    source: 'Nature Neuroscience / PubMed',
    url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Drosophila+cortex+glia+metabolic+coupling+%22long-term+memory%22',
    summary:
      'Cholinergic activation during spaced training triggers Drosophila cortex glia to supply metabolic substrates required by mushroom body neurons to stabilize long-term memory.',
    isLive: false
  }
];

function stripHtmlTags(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function summarizeAbstract(abstractText) {
  const clean = stripHtmlTags(abstractText);
  if (!clean) return '';
  const sentences = clean
    .split(/(?<=[a-zA-Z0-9)"][.!?])\s+(?=[A-Z"(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 45 && !/^(background|objective|author summary|significance)\s*:/i.test(s));

  const picked = sentences.slice(0, 2).join(' ') || clean.slice(0, 320);
  return picked.length > 340 ? `${picked.slice(0, 338).trimEnd()}…` : picked;
}

function parseEuropePmcResults(results = []) {
  const out = [];
  for (const r of results) {
    const title = stripHtmlTags(r.title || '').replace(/\.$/, '');
    const summary = summarizeAbstract(r.abstractText || '');
    if (!title || summary.length < 60) continue;

    const journal = r.journalInfo?.journal?.medlineAbbreviation || r.journalInfo?.journal?.title || r.bookOrReportDetails?.publisher || 'Neuroscience';
    const year = r.pubYear || '';
    const source = year ? `${journal}, ${year}` : journal;

    let url = '';
    if (r.pmcid) {
      url = `https://pmc.ncbi.nlm.nih.gov/articles/${r.pmcid}/`;
    } else if (r.pmid) {
      url = `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`;
    } else if (r.doi) {
      url = `https://doi.org/${r.doi}`;
    } else {
      continue;
    }

    out.push({
      id: r.id || r.pmid || r.doi || title.slice(0, 40),
      title,
      source,
      url,
      summary,
      isLive: true
    });
  }
  return out;
}

export function getCachedNeuroHighlights() {
  try {
    const raw = localStorage.getItem(LIVE_CACHE_KEY);
    if (!raw) return [...CURATED_NEURO_HIGHLIGHTS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
      return [...parsed.items, ...CURATED_NEURO_HIGHLIGHTS];
    }
  } catch {
    // ignore storage parse error
  }
  return [...CURATED_NEURO_HIGHLIGHTS];
}

export async function fetchFreshDrosophilaNeuroHighlights(forceRefresh = false) {
  try {
    if (!forceRefresh) {
      const raw = localStorage.getItem(LIVE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed?.fetchedAt &&
          Date.now() - parsed.fetchedAt < LIVE_CACHE_TTL_MS &&
          Array.isArray(parsed.items) &&
          parsed.items.length > 0
        ) {
          return [...parsed.items, ...CURATED_NEURO_HIGHLIGHTS];
        }
      }
    }

    const query =
      '(TITLE:"Drosophila" AND (neuro* OR brain OR synap* OR "mushroom body" OR connectome OR circuit OR dopamin* OR glia* OR circadian OR olfact* OR "central complex")) AND HAS_ABSTRACT:Y';
    const endpoint = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
      query
    )}&resultType=core&pageSize=20&sort=P_PDATE_D%20desc&format=json`;

    const res = await fetch(endpoint);
    if (!res.ok) throw new Error('Feed offline');
    const data = await res.json();
    const liveItems = parseEuropePmcResults(data?.resultList?.result || []);

    if (liveItems.length > 0) {
      try {
        localStorage.setItem(
          LIVE_CACHE_KEY,
          JSON.stringify({ fetchedAt: Date.now(), items: liveItems })
        );
      } catch {
        // ignore quota errors
      }
      return [...liveItems, ...CURATED_NEURO_HIGHLIGHTS];
    }
  } catch {
    // seamlessly fall back to cached or curated highlights offline
  }
  return getCachedNeuroHighlights();
}
