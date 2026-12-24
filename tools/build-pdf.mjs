/**
 * Assemble A4 page JPEGs into a single PDF.
 *
 * Each page is one image XObject drawn full-bleed on its own PDF page, so the
 * Arabic text is exactly what the Java renderer produced (correctly shaped) and
 * needs no PDF text engine.
 *
 * Usage: node tools/build-pdf.mjs <pageDir> <outFile>
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] || '/tmp/turboo-pdf';
const outFile = process.argv[3] || path.join(import.meta.dirname, '..', 'docs', 'TuRbOoO-AI-Guide.pdf');
const TITLE = 'TuRbOoO AI — دليل الاستخدام والوصف التقني';

/** Read width/height from the JPEG SOF marker. */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
  }
  throw new Error('could not read JPEG dimensions');
}

const pages = fs.readdirSync(dir).filter((f) => /^page-\d+\.jpg$/.test(f)).sort();
if (!pages.length) throw new Error('no page-*.jpg in ' + dir);

const W = 595.276, H = 841.89; // A4 in points
const chunks = [];
let length = 0;
const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); chunks.push(buf); length += buf.length; };

// ---------- object plan ----------
// 1 catalog, 2 pages, 3 info, then per page: page, image, content
const pageIds = pages.map((_, i) => 4 + i * 3);
const firstPageId = 4;

const offsets = new Map();
function beginObj(id) {
  offsets.set(id, length);
  push(`${id} 0 obj\n`);
}
function endObj() { push('endobj\n'); }

push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

// 1: catalog
beginObj(1);
push('<< /Type /Catalog /Pages 2 0 R >>\n');
endObj();

// 2: pages
beginObj(2);
push(`<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>\n`);
endObj();

// 3: info
const enc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
beginObj(3);
push(`<< /Title <FEFF${Buffer.from(TITLE, 'utf16le').swap16().toString('hex').toUpperCase()}> /Producer (TuRbOoO AI) /Creator (PdfGuide) >>\n`);
endObj();

// pages
pages.forEach((file, i) => {
  const jpg = fs.readFileSync(path.join(dir, file));
  const { w, h } = jpegSize(jpg);
  const pageId = firstPageId + i * 3;
  const imgId = pageId + 1;
  const contentId = pageId + 2;

  beginObj(pageId);
  push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] `
    + `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n`);
  endObj();

  beginObj(imgId);
  push(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} `
    + `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
  push(jpg);
  push('\nendstream\n');
  endObj();

  const draw = `q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ\n`;
  beginObj(contentId);
  push(`<< /Length ${draw.length} >>\nstream\n`);
  push(draw);
  push('endstream\n');
  endObj();
});

// ---------- xref ----------
const maxId = firstPageId + pages.length * 3 - 1;
const xrefOffset = length;
push(`xref\n0 ${maxId + 1}\n`);
push('0000000000 65535 f \n');
for (let id = 1; id <= maxId; id++) {
  const off = offsets.get(id);
  if (off === undefined) throw new Error('missing object ' + id);
  push(String(off).padStart(10, '0') + ' 00000 n \n');
}
push(`trailer\n<< /Size ${maxId + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, Buffer.concat(chunks));

const kb = (fs.statSync(outFile).size / 1024 / 1024).toFixed(2);
console.log(`PDF → ${outFile}`);
console.log(`pages: ${pages.length} | size: ${kb} MB`);
