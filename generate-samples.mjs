import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = path.join(__dirname, 'samples');
const UPLOADS_DIR = path.join(__dirname, 'data', 'uploads');

function escapePdfText(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function buildSampleDrosophilaPdf() {
  const totalPages = 20;
  const pageNotes = {
    1: [
      'OPEN-ACCESS PROTOCOL EXCERPT (SAMPLE TEST PAPER)',
      'Adapted from Gratz et al., Genetics / PMC3730909 & PMC4506758',
      'Title: CRISPR-Cas9 Genome Engineering & HDR Repair in Drosophila melanogaster',
      '',
      'Abstract Overview:',
      'Programmable RNA-guided Cas9 cleavage introduces targeted double-strand breaks',
      'in the Drosophila germline. Repair proceeds via Non-Homologous End Joining (NHEJ)',
      'or Homology-Directed Repair (HDR) when an exogenous donor template is supplied.',
      '',
      'Tip for testing the vault: Jump to Page 19 to verify exact page-level recall',
      'for embryo microinjection concentrations and 25 C post-injection recovery.'
    ],
    7: [
      'Section 2.4 — Genomic DNA Extraction from Single Adult Flies',
      '',
      '1. Homogenize single adult fly in 50 uL squishing buffer:',
      '   10 mM Tris-HCl (pH 8.2), 1 mM EDTA, 25 mM NaCl, 200 ug/mL Proteinase K.',
      '2. Incubate at 37 C for 30 minutes to digest tissue.',
      '3. Inactivate Proteinase K at 95 C for 2 minutes.',
      '4. Use 1.5 uL supernatant directly per 20 uL genotyping PCR reaction.'
    ],
    14: [
      'Section 3.2 — Balancing Edited Chromosomes & F1 Screening',
      '',
      'Cross injected G0 adults individually to w[1118]; TM3, Sb / TM6B, Tb balancer stock.',
      'Collect F1 progeny over 6 days at 25 C on standard cornmeal-molasses medium.',
      'Screen non-Tubby pupae by wing-clip or single-fly squish PCR after mating.'
    ],
    19: [
      'Section 4.3 — KEY FINDING: ssODN Donor Concentration & HDR Efficiency (Page 19)',
      '-------------------------------------------------------------------------------',
      '',
      'CRITICAL PROTOCOL LINE FOR FUTURE KNOCK-IN EXPERIMENTS:',
      '"Co-injecting single-stranded oligodeoxynucleotide (ssODN) donor at 100 ng/uL',
      ' with gRNA plasmid (100 ng/uL) into vasa-Cas9 embryos yielded 22.4% germline',
      ' HDR transmission when embryos were recovered at 25 C under halocarbon oil 27."',
      '',
      'Table 2 — Embryo Injection Mix Parameters (Page 19):',
      '  - Embryo age at injection: 30 to 45 min after egg laying (pre-blastoderm)',
      '  - ssODN homology arms: 60 nt symmetric arms flanking Cas9 cut site (-3 bp)',
      '  - ssODN concentration: 100 ng/uL in 0.1 mM sodium phosphate, 5 mM KCl',
      '  - Post-injection temperature: 25 C humidified chamber (avoid 18 C shock)',
      '  - Observed NHEJ vs HDR ratio: 1.8 : 1 with phosphorothioate-protected ends'
    ]
  };

  // Object numbering:
  // 1: Catalog
  // 2: Pages root
  // 3: Font Helvetica
  // 4: Font Helvetica-Bold
  // Pages: 5 .. 5 + totalPages - 1
  // Contents: 5 + totalPages .. 5 + 2*totalPages - 1
  const objects = new Map();
  const pageObjIds = [];

  for (let p = 1; p <= totalPages; p++) {
    const pageId = 4 + p;
    const contentId = 4 + totalPages + p;
    pageObjIds.push(pageId);

    const lines = pageNotes[p] || [
      `Section ${Math.ceil(p / 4)}.${(p % 4) + 1} — Drosophila Germline Editing Reference Notes`,
      '',
      `Reference manuscript page ${p} of ${totalPages}.`,
      'Standard maintenance on Bloomington formulation medium at 25 C, 60% relative humidity.',
      'Dechorionate 0-45 min embryos in 50% household bleach for 2 min 15 sec, rinse thoroughly.',
      p === 18
        ? 'Next page (Page 19) contains Table 2: ssODN HDR donor concentration benchmarks.'
        : 'Record exact batch lot numbers and guide RNA cleavage scores prior to G0 crosses.'
    ];

    const streamOps = [
      'BT',
      '/F2 11 Tf',
      '48 748 Td',
      `(Gratz et al. | Drosophila CRISPR-Cas9 & DNA Repair Protocol   [Page ${p} of ${totalPages}]) Tj`,
      '0 -16 Td',
      '/F1 9 Tf',
      '(Open-Access Reference Excerpt: https://pmc.ncbi.nlm.nih.gov/articles/PMC3730909/) Tj',
      '0 -28 Td',
      '/F2 13 Tf',
      `(${escapePdfText(lines[0] || '')}) Tj`,
      '/F1 10.5 Tf',
      '0 -22 Td'
    ];

    for (let i = 1; i < lines.length; i++) {
      streamOps.push(`(${escapePdfText(lines[i])}) Tj`);
      streamOps.push('0 -17 Td');
    }
    streamOps.push('ET');
    // Subtle header rule
    streamOps.push('0.82 0.81 0.78 RG 0.75 w 48 724 m 564 724 l S');
    if (p === 19) {
      streamOps.push('0.06 0.43 0.34 RG 1.5 w 44 455 524 235 re S');
    }

    const streamBody = streamOps.join('\n');
    objects.set(
      contentId,
      `<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream`
    );
    objects.set(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    );
  }

  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(
    2,
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>`
  );
  objects.set(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.set(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const maxId = 4 + totalPages * 2;
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let byteLen = Buffer.byteLength(chunks[0], 'utf8');

  for (let id = 1; id <= maxId; id++) {
    offsets[id] = byteLen;
    const block = `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
    chunks.push(block);
    byteLen += Buffer.byteLength(block, 'utf8');
  }

  const xrefStart = byteLen;
  let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id++) {
    xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xref);

  return Buffer.from(chunks.join(''), 'utf8');
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const deflated = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(deflated.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, deflated);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(deflated.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + deflated.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildSampleXlsx(rows) {
  const colLetter = (idx) => String.fromCharCode(65 + idx);
  const sheetRowsXml = rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const cells = row
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          if (typeof cell === 'number') {
            return `<c r="${ref}"><v>${cell}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cells}</row>`;
    })
    .join('');

  return createZipBuffer([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="F2_HDR_Assay" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`
    }
  ]);
}

export function ensureSampleAssets() {
  fs.mkdirSync(SAMPLES_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const pdfBuf = buildSampleDrosophilaPdf();
  const pdfName = 'Gratz_Drosophila_CRISPR_Protocol_Excerpt.pdf';
  fs.writeFileSync(path.join(SAMPLES_DIR, pdfName), pdfBuf);
  fs.writeFileSync(path.join(UPLOADS_DIR, `sample-${pdfName}`), pdfBuf);

  const sheetRows = [
    ['Cross_ID', 'Genotype_Line', 'Donor_ng_uL', 'Temp_C', 'G0_Fertile', 'HDR_Positive_Pct', 'Lab_Notes'],
    ['F2-01', 'vasa-Cas9 x w1118', 50, 25, 38, 11.2, 'Baseline ssODN concentration'],
    ['F2-02', 'vasa-Cas9 x w1118', 100, 18, 41, 8.4, 'Cold recovery reduced HDR yield'],
    ['F2-03', 'vasa-Cas9 x nos-gRNA', 100, 25, 44, 22.4, 'Optimal HDR window; minimal embryo lethality'],
    ['F2-04', 'vasa-Cas9 x nos-gRNA', 250, 25, 19, 14.1, 'High donor toxicity lowered G0 survival'],
    ['F2-05', 'lig4[169] NHEJ-def', 100, 25, 35, 31.8, 'lig4 background boosted knock-in nearly 1.4x'],
    ['F2-06', 'nos-Cas9 (attP2)', 100, 25, 47, 19.6, 'Clean single-band PCR products in F1']
  ];

  const xlsxBuf = buildSampleXlsx(sheetRows);
  const xlsxName = 'Drosophila_F2_HDR_Survival_Matrix.xlsx';
  fs.writeFileSync(path.join(SAMPLES_DIR, xlsxName), xlsxBuf);
  fs.writeFileSync(path.join(UPLOADS_DIR, `sample-${xlsxName}`), xlsxBuf);

  const csvText = sheetRows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  fs.writeFileSync(path.join(SAMPLES_DIR, 'Drosophila_F2_HDR_Survival_Matrix.csv'), csvText, 'utf8');

  const gelSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="360" viewBox="0 0 680 360">
  <rect width="680" height="360" rx="8" fill="#181A1B"/>
  <text x="28" y="34" fill="#E4E4E7" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600">Fig 3B — Single-Fly Genotyping PCR Gel (2% Agarose, TAE, 110V, 35 min)</text>
  <text x="28" y="54" fill="#A1A1AA" font-family="monospace" font-size="12">L1: Ladder   L2: WT (420 bp)   L3: Het Knock-in   L4: Homozygous HDR (618 bp)   L5: lig4[169] HDR   L6: NTC</text>
  <rect x="28" y="72" width="624" height="256" rx="4" fill="#232629" stroke="#3F3F46"/>
  <g fill="#52525B">
    <rect x="64" y="84" width="64" height="8" rx="2"/>
    <rect x="164" y="84" width="64" height="8" rx="2"/>
    <rect x="264" y="84" width="64" height="8" rx="2"/>
    <rect x="364" y="84" width="64" height="8" rx="2"/>
    <rect x="464" y="84" width="64" height="8" rx="2"/>
    <rect x="564" y="84" width="56" height="8" rx="2"/>
  </g>
  <g fill="#6EE7B7" opacity="0.9">
    <rect x="66" y="128" width="60" height="5" rx="2" opacity="0.55"/>
    <rect x="66" y="162" width="60" height="6" rx="2"/>
    <rect x="66" y="204" width="60" height="5" rx="2"/>
    <rect x="66" y="252" width="60" height="4" rx="2" opacity="0.6"/>
    <rect x="166" y="204" width="60" height="7" rx="2"/>
    <rect x="266" y="162" width="60" height="6" rx="2"/>
    <rect x="266" y="204" width="60" height="6" rx="2"/>
    <rect x="366" y="162" width="60" height="8" rx="2"/>
    <rect x="466" y="162" width="60" height="9" rx="2"/>
  </g>
  <g fill="#D4D4D8" font-family="monospace" font-size="11">
    <text x="12" y="133">1000</text>
    <text x="16" y="167">618</text>
    <text x="16" y="209">420</text>
    <text x="16" y="256">200</text>
  </g>
</svg>`;
  const svgName = 'PCR_Genotyping_Gel_Fig3B.svg';
  fs.writeFileSync(path.join(SAMPLES_DIR, svgName), gelSvg, 'utf8');
  fs.writeFileSync(path.join(UPLOADS_DIR, `sample-${svgName}`), gelSvg, 'utf8');

  return { pdfName, xlsxName, svgName, sheetRows };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = ensureSampleAssets();
  console.log('Generated sample assets in ./samples:', res.pdfName, res.xlsxName, res.svgName);
}
