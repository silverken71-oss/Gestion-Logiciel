/**
 * Génère le guide utilisateur imprimable : docs/guide-utilisateur.md -> docs/guide/guide-utilisateur.pdf.
 *
 * - Convertisseur Markdown maison (suffisant pour ce document : titres, listes, tableaux, images,
 *   encadrés « Attention » / « Astuce »). Aucune dépendance ajoutée.
 * - Rendu par Chromium via Playwright (déjà présent pour les tests e2e) : `page.pdf()`.
 * - Police Atkinson Hyperlegible, lue dans web/src/design/fonts.
 * - Numéros de page du sommaire : le PDF est rendu deux fois ; à la première passe, des repères
 *   invisibles permettent de retrouver la page de chaque titre avec `pdftotext` (poppler, facultatif :
 *   sans lui, le sommaire n'a pas de numéros).
 *
 * Usage : npm run docs:guide
 * Variable facultative : GS_CHROMIUM = chemin d'un exécutable Chromium (sinon recherche automatique).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'docs', 'guide-utilisateur.md');
const IMAGES_DIR = join(ROOT, 'docs', 'guide');
const OUTPUT = join(ROOT, 'docs', 'guide', 'guide-utilisateur.pdf');
const FONTS_DIR = join(ROOT, 'web', 'src', 'design', 'fonts');
const FIRST_CONTENT_PAGE = 3; // page 1 : couverture, page 2 : sommaire

// ---------------------------------------------------------------------------------------------
// Markdown -> HTML
// ---------------------------------------------------------------------------------------------

/** Typographie française : apostrophe courbe, espaces insécables avant « : ; ! ? » et dans « ». */
export function typography(text) {
  return text
    .replace(/'/g, '’')
    .replace(/« /g, '« ')
    .replace(/ »/g, ' »')
    .replace(/ ([:;!?])/g, ' $1');
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Mise en forme d'une ligne : `code`, **gras**, *italique*, [lien](url). */
export function inline(raw) {
  return raw
    .split(/(`[^`]*`)/g)
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      let t = escapeHtml(typography(part));
      t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
      t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
      return t;
    })
    .join('');
}

const stripMarkup = (raw) => raw.replace(/[`*]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

export function slugify(text) {
  return stripMarkup(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;
const LIST_ITEM_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const splitRow = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Découpe le Markdown en blocs typés. */
export function parseBlocks(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const isBlockStart = (l) =>
    /^#{1,3}\s/.test(l) ||
    /^>/.test(l) ||
    /^\s*\|/.test(l) ||
    LIST_ITEM_RE.test(l) ||
    /^---+$/.test(l.trim());

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push({ type: 'heading', level: h[1].length, text: h[2].trim() });
      i++;
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (line.startsWith('>')) {
      const paras = [[]];
      while (i < lines.length && lines[i].startsWith('>')) {
        const t = lines[i].replace(/^>\s?/, '');
        if (t.trim() === '') paras.push([]);
        else paras[paras.length - 1].push(t);
        i++;
      }
      blocks.push({
        type: 'quote',
        paragraphs: paras.filter((p) => p.length).map((p) => p.join(' ')),
      });
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left',
      );
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push({ type: 'table', head, aligns, rows });
      continue;
    }
    if (LIST_ITEM_RE.test(line)) {
      const items = [];
      while (i < lines.length && (LIST_ITEM_RE.test(lines[i]) || /^\s+\S/.test(lines[i]))) {
        items.push(lines[i++]);
      }
      blocks.push({ type: 'list', lines: items });
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      (para.length === 0 || !isBlockStart(lines[i]))
    ) {
      para.push(lines[i++]);
    }
    blocks.push({ type: 'paragraph', text: para.join(' ') });
  }
  return blocks;
}

function renderList(lines) {
  const base = (/^(\s*)/.exec(lines[0]) ?? ['', ''])[1].length;
  const ordered = /^\s*\d+\./.test(lines[0]);
  const items = [];
  for (const l of lines) {
    const m = LIST_ITEM_RE.exec(l);
    if (m && m[1].length <= base) items.push({ text: m[3], children: [] });
    else if (items.length > 0) items[items.length - 1].children.push(l);
  }
  const tag = ordered ? 'ol' : 'ul';
  const html = items
    .map((it) => {
      const sub = it.children.length > 0 ? renderList(it.children) : '';
      return `<li>${inline(it.text)}${sub}</li>`;
    })
    .join('');
  return `<${tag}>${html}</${tag}>`;
}

const CALLOUTS = [
  { re: /^\*\*Attention\*\*\s*[—–-]?\s*/, cls: 'attention', label: 'Attention' },
  { re: /^\*\*Astuce\*\*\s*[—–-]?\s*/, cls: 'astuce', label: 'Astuce' },
  { re: /^\*\*À retenir\*\*\s*[—–-]?\s*/, cls: 'retenir', label: 'À retenir' },
];

function renderQuote(block) {
  const first = block.paragraphs[0] ?? '';
  const kind = CALLOUTS.find((c) => c.re.test(first));
  if (!kind)
    return `<blockquote>${block.paragraphs.map((p) => `<p>${inline(p)}</p>`).join('')}</blockquote>`;
  const paragraphs = [first.replace(kind.re, ''), ...block.paragraphs.slice(1)];
  return (
    `<aside class="callout ${kind.cls}"><p class="callout-label">${kind.label}</p>` +
    paragraphs.map((p) => `<p>${inline(p)}</p>`).join('') +
    '</aside>'
  );
}

function renderTable(block) {
  const cell = (tag, text, align) =>
    `<${tag}${align === 'left' ? '' : ` class="${align}"`}>${inline(text)}</${tag}>`;
  const head = block.head.map((c, k) => cell('th', c, block.aligns[k] ?? 'left')).join('');
  const body = block.rows
    .map(
      (r) =>
        `<tr>${block.head.map((_, k) => cell('td', r[k] ?? '', block.aligns[k] ?? 'left')).join('')}</tr>`,
    )
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** Un paragraphe composé uniquement d'images devient une figure (ou une rangée de figures). */
function renderImages(text, imageUrl) {
  const imgs = [...text.matchAll(IMAGE_RE)];
  if (imgs.length === 0 || text.replace(IMAGE_RE, '').trim() !== '') return null;
  const figures = imgs.map(([, alt, src, title]) => {
    const cls = title ? ` class="${escapeHtml(title)}"` : '';
    return `<figure${cls}><img src="${imageUrl(src)}" alt="${escapeHtml(alt)}"><figcaption>${inline(alt)}</figcaption></figure>`;
  });
  return figures.length > 1 ? `<div class="figure-row">${figures.join('')}</div>` : figures[0];
}

/**
 * Convertit le document. Retourne le HTML du corps, la liste des titres (pour le sommaire)
 * et le titre du document.
 */
export function convert(markdown, imageUrl, withMarkers = false) {
  const blocks = parseBlocks(markdown);
  const headings = [];
  const out = [];
  let title = 'Guide utilisateur';
  let open = null; // 'fiche' | 'front' | null
  const closeSection = () => {
    if (open) out.push('</section>');
    open = null;
  };
  const marker = (id) => (withMarkers ? `<span class="mk">GSMK${id}XK</span>` : '');
  const fiches = [];

  blocks.forEach((b, idx) => {
    if (b.type === 'heading') {
      const text = stripMarkup(b.text);
      if (b.level === 1 && idx === 0) {
        title = text;
        return;
      }
      const id = slugify(b.text);
      if (b.level === 1) {
        closeSection();
        const m = /^(\d+)\.\s+(.*)$/.exec(b.text);
        const next = blocks[idx + 1];
        const divider = next?.type === 'heading' && next.level === 2 && /^Fiche\b/.test(next.text);
        const n = headings.length;
        headings.push({ level: 1, id, text: m ? m[2] : text, number: m ? m[1] : '' });
        out.push(
          `<h1 id="${id}" class="part${divider ? ' divider' : ''}">${marker(n)}` +
            (m ? `<span class="part-number">Partie ${m[1]}</span>` : '') +
            `<span class="part-title">${inline(m ? m[2] : b.text)}</span></h1>`,
        );
        if (divider) {
          out.push(
            '<p class="divider-intro">Chaque fiche tient sur <strong>une page</strong>. ' +
              'Imprimez-les, plastifiez-les ou affichez-les près du poste de travail.</p>',
            '<!--FICHE-LIST-->',
          );
        }
        return;
      }
      if (b.level === 2) {
        closeSection();
        const fm = /^(Fiche\s+(\d+))\s*[—–-]\s*(.*)$/.exec(b.text);
        const n = headings.length;
        headings.push({
          level: 2,
          id,
          text: fm ? `${fm[1]} — ${fm[3]}` : text,
          fiche: Boolean(fm),
        });
        if (fm) {
          fiches.push({ id, label: fm[1], title: fm[3], index: n });
          open = 'fiche';
          out.push(
            `<section class="fiche"><h2 id="${id}">${marker(n)}<span class="fiche-badge">${fm[1]}</span>` +
              `<span class="fiche-title">${inline(fm[3])}</span></h2>`,
          );
        } else {
          if (text === 'Avant de commencer') {
            open = 'front';
            out.push('<section class="front">');
          }
          out.push(`<h2 id="${id}">${marker(n)}${inline(b.text)}</h2>`);
        }
        return;
      }
      out.push(`<h3 id="${id}">${inline(b.text)}</h3>`);
      return;
    }
    if (b.type === 'hr') out.push('<hr>');
    else if (b.type === 'quote') out.push(renderQuote(b));
    else if (b.type === 'table') out.push(renderTable(b));
    else if (b.type === 'list') out.push(renderList(b.lines));
    else {
      const fig = renderImages(b.text, imageUrl);
      if (fig) out.push(fig);
      else {
        const cls = /^\*\*Pour qui/.test(b.text) ? ' class="meta"' : '';
        out.push(`<p${cls}>${inline(b.text)}</p>`);
      }
    }
  });
  closeSection();
  return { html: out.join('\n'), headings, title, fiches };
}

// ---------------------------------------------------------------------------------------------
// Mise en page
// ---------------------------------------------------------------------------------------------

function fontFaces() {
  const face = (file, weight, style) =>
    `@font-face{font-family:'Atkinson Hyperlegible';font-weight:${weight};font-style:${style};` +
    `src:url('${pathToFileURL(join(FONTS_DIR, file)).href}') format('woff2');}`;
  return [
    face('atkinson-hyperlegible-latin-400-normal.woff2', 400, 'normal'),
    face('atkinson-hyperlegible-latin-400-italic.woff2', 400, 'italic'),
    face('atkinson-hyperlegible-latin-700-normal.woff2', 700, 'normal'),
  ].join('\n');
}

const STYLES = `
@page { size: A4; margin: 21mm 17mm 20mm 17mm;
  @top-left { content: "Gestion du stock — Guide utilisateur"; font: 700 8.5pt 'Atkinson Hyperlegible'; color: #111; vertical-align: bottom; padding-bottom: 3mm; border-bottom: 0.6pt solid #111; width: 100%; }
  @top-right { content: ""; border-bottom: 0.6pt solid #111; }
  @bottom-left { content: "Logiciel libre — licence AGPL-3.0"; font: 400 8pt 'Atkinson Hyperlegible'; color: #333; vertical-align: top; padding-top: 3mm; }
  @bottom-right { content: "Page " counter(page) " sur " counter(pages); font: 700 9pt 'Atkinson Hyperlegible'; color: #111; vertical-align: top; padding-top: 3mm; }
}
@page cover { margin: 0; @top-left { content: none; border: 0; } @top-right { content: none; border: 0; } @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html { font-family: 'Atkinson Hyperlegible', sans-serif; font-size: 10.6pt; line-height: 1.48; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; }
p { margin: 0 0 2.6mm; orphans: 3; widows: 3; }
strong { font-weight: 700; }
code { font-family: 'Atkinson Hyperlegible', monospace; font-weight: 700; background: #eee; border: 0.5pt solid #999; border-radius: 2pt; padding: 0 1.2mm; font-size: 0.95em; }
a { color: inherit; text-decoration: underline; }
.mk { position: absolute; font-size: 1px; color: #fff; }

/* Couverture */
.cover { page: cover; break-after: page; height: 297mm; padding: 26mm 22mm 18mm; display: flex; flex-direction: column; background: #fff; }
.cover .logo { width: 22mm; height: 22mm; border: 2pt solid #111; border-radius: 5mm; display: flex; align-items: center; justify-content: center; margin-bottom: 14mm; }
.cover h1 { font-size: 40pt; line-height: 1.05; margin: 0 0 4mm; letter-spacing: -0.5pt; }
.cover .subtitle { font-size: 19pt; font-weight: 700; margin: 0 0 3mm; border-top: 3pt solid #111; padding-top: 5mm; display: inline-block; }
.cover .tagline { font-size: 12.5pt; margin: 0 0 10mm; color: #222; max-width: 130mm; }
.cover .shot { margin: 0 0 auto; border: 1pt solid #111; border-radius: 3mm; overflow: hidden; height: 88mm; }
.cover .shot img { width: 100%; display: block; }
.cover .info { margin-top: 10mm; display: flex; justify-content: space-between; align-items: flex-end; font-size: 10pt; border-top: 0.8pt solid #111; padding-top: 4mm; }
.cover .info strong { display: block; font-size: 11pt; }

/* Sommaire */
.toc { break-after: page; }
.toc h1 { font-size: 24pt; margin: 0 0 6mm; border-bottom: 3pt solid #111; padding-bottom: 2mm; }
.toc ol { list-style: none; margin: 0; padding: 0; counter-reset: none; }
.toc ol > li { padding-left: 0; counter-increment: none; }
.toc ol > li::before { content: none; }
.toc li { margin: 0; }
.toc a { text-decoration: none; display: flex; align-items: baseline; gap: 2mm; }
.toc .lead { flex: 1; border-bottom: 1pt dotted #555; transform: translateY(-1mm); }
.toc .pg { min-width: 8mm; text-align: right; font-weight: 700; }
.toc li.l1 { margin-top: 4.2mm; font-weight: 700; font-size: 11.5pt; }
.toc li.l2 { padding-left: 7mm; font-size: 10.3pt; margin-top: 1mm; }
.toc li.l2.fiche { font-weight: 400; }
.toc .num { display: inline-block; min-width: 6mm; }
.toc-note { margin-top: 8mm; font-size: 9.5pt; border: 1pt solid #111; padding: 3mm 4mm; border-radius: 2mm; }

/* Titres */
h1.part { break-before: page; margin: 0 0 7mm; padding-top: 6mm; border-top: 4pt solid #111; }
h1.part .part-number { display: block; font-size: 11pt; text-transform: uppercase; letter-spacing: 1.5pt; font-weight: 700; margin-bottom: 1mm; }
h1.part .part-title { display: block; font-size: 25pt; line-height: 1.15; }
h1.part.divider { margin-bottom: 8mm; }
.divider-intro { font-size: 11.5pt; margin-bottom: 7mm; }
.fiche-list { list-style: none; margin: 0; padding: 0; }
.fiche-list li { display: flex; align-items: baseline; gap: 3mm; padding: 2.6mm 0; border-bottom: 0.6pt solid #888; font-size: 11.5pt; }
.fiche-list .tag { font-weight: 700; min-width: 20mm; border: 1.2pt solid #111; border-radius: 1.6mm; padding: 0.2mm 2mm; text-align: center; font-size: 9.5pt; }
.fiche-list .lead { flex: 1; }
.fiche-list .pg { font-weight: 700; }
h2 { font-size: 16pt; line-height: 1.2; margin: 8mm 0 3.5mm; break-after: avoid; }
h3 { font-size: 12.2pt; margin: 5mm 0 2mm; break-after: avoid; }
.front h2 { margin-top: 0; }
section.fiche { break-before: page; break-inside: avoid-page; }
section.fiche > h2 { margin-top: 0; display: flex; align-items: center; gap: 4mm; font-size: 18pt; padding-bottom: 3mm; border-bottom: 2.5pt solid #111; margin-bottom: 4mm; }
.fiche-badge { background: #111; color: #fff; font-size: 11pt; letter-spacing: 0.8pt; text-transform: uppercase; padding: 1.2mm 3.2mm; border-radius: 1.8mm; white-space: nowrap; }
section.fiche { font-size: 9.9pt; line-height: 1.4; }
section.fiche p { margin-bottom: 2mm; }
section.fiche figure img { max-height: 72mm; }
section.fiche figure { margin: 1.5mm auto 3mm; }
section.fiche ol > li { margin-bottom: 1.4mm; }
section.fiche .callout { margin: 2mm 0 2.6mm; padding-top: 1.8mm; }
p.meta { font-size: 9.6pt; border: 1pt solid #111; border-radius: 1.8mm; padding: 1.6mm 3mm; background: #f1f1f1; margin-bottom: 3.5mm; }

/* Listes */
ul { margin: 0 0 3mm; padding-left: 6mm; }
ul ul { margin: 1mm 0 0; }
li { margin: 0 0 1.4mm; break-inside: avoid; }
ol { list-style: none; counter-reset: step; margin: 0 0 3mm; padding: 0; }
ol > li { counter-increment: step; position: relative; padding-left: 9mm; margin-bottom: 2mm; }
ol > li::before { content: counter(step); position: absolute; left: 0; top: 0.3mm; width: 6.2mm; height: 6.2mm; border: 1.3pt solid #111; border-radius: 50%; text-align: center; font-weight: 700; font-size: 9pt; line-height: 5.4mm; background: #fff; }
ol ul { margin-top: 1mm; }

/* Tableaux */
table { width: 100%; border-collapse: collapse; margin: 1mm 0 4mm; font-size: 9.6pt; break-inside: auto; }
thead { display: table-header-group; }
th { background: #111; color: #fff; text-align: left; padding: 1.6mm 2.4mm; font-weight: 700; }
td { padding: 1.5mm 2.4mm; border-bottom: 0.7pt solid #777; vertical-align: top; }
tr { break-inside: avoid; }
tbody tr:nth-child(even) td { background: #f4f4f4; }
.center { text-align: center; }
.right { text-align: right; }

/* Images */
figure { margin: 2mm auto 4mm; text-align: center; break-inside: avoid; }
figure img { display: block; margin: 0 auto; max-width: 100%; max-height: 90mm; width: auto; height: auto; border: 1pt solid #111; border-radius: 1.5mm; }
figure figcaption { font-size: 8.8pt; font-style: italic; margin-top: 1.4mm; color: #222; }
section.fiche figure.grand img { max-height: 90mm; }
figure.large img { max-height: 175mm; }
.figure-row { display: flex; justify-content: center; gap: 5mm; margin: 2mm 0 4mm; break-inside: avoid; }
.figure-row figure { margin: 0; flex: 1 1 0; }
.figure-row figure img { max-height: 95mm; }

/* Encadrés (lisibles en noir et blanc : forme + libellé, pas seulement la couleur) */
.callout { break-inside: avoid; margin: 3mm 0 4mm; padding: 2.4mm 4mm 1.2mm; border-radius: 1.6mm; }
.callout p { margin-bottom: 1.8mm; }
.callout-label { font-weight: 700; text-transform: uppercase; letter-spacing: 1pt; font-size: 9pt; margin-bottom: 1mm !important; }
.callout.attention { border: 1.3pt solid #111; border-left: 4.5mm solid #111; background: #fdecec; }
.callout.attention .callout-label::before { content: "! "; font-size: 11pt; }
.callout.astuce { border: 1.3pt dashed #111; background: #eef4ff; }
.callout.astuce .callout-label::before { content: "\\2605  "; }
.callout.retenir { border: 1.3pt solid #111; background: #f1f1f1; }
hr { border: 0; border-top: 0.8pt solid #111; margin: 5mm 0; }
em { font-style: italic; }
`;

const LOGO_SVG =
  '<svg width="14mm" height="14mm" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M12 2.5 3.5 7v10L12 21.5 20.5 17V7z"/><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10"/></svg>';

const frDate = (d) =>
  d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  });

function buildDocument({ body, headings, fiches, pages, version, coverImage }) {
  const pg = (index) => {
    const p = pages?.[index];
    return p ? String(p) : '';
  };
  const tocItems = headings
    .map((h, n) => {
      const num = h.number ? `<span class="num">${h.number}.</span>` : '';
      const cls = h.level === 1 ? 'l1' : `l2${h.fiche ? ' fiche' : ''}`;
      return (
        `<li class="${cls}"><a href="#${h.id}">${num}<span>${inline(h.text)}</span>` +
        `<span class="lead"></span><span class="pg">${pg(n) || '00'}</span></a></li>`
      );
    })
    .join('');
  const ficheList =
    '<ul class="fiche-list">' +
    fiches
      .map(
        (f) =>
          `<li><span class="tag">${escapeHtml(f.label)}</span><a class="lead-text" href="#${f.id}">${inline(f.title)}</a>` +
          `<span class="lead"></span><span class="pg">${pg(f.index) || '00'}</span></li>`,
      )
      .join('') +
    '</ul>';
  const bodyWithLists = body.replace('<!--FICHE-LIST-->', ficheList);
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Gestion du stock — Guide utilisateur</title>
<style>${fontFaces()}
${STYLES}
.fiche-list .lead { border-bottom: 1pt dotted #555; transform: translateY(-1mm); }
.fiche-list a { text-decoration: none; }
</style></head><body>
<section class="cover">
  <div class="logo">${LOGO_SVG}</div>
  <h1>Gestion du stock</h1>
  <p class="subtitle">Guide utilisateur</p>
  <p class="tagline">Le logiciel libre de gestion des stocks pour les cabinets médicaux : produits, lots, péremptions, alertes et trousses d’urgence.</p>
  <div class="shot"><img src="${coverImage}" alt=""></div>
  <div class="info">
    <div><strong>Pour les secrétaires, praticiens et infirmiers</strong>Aucune donnée patient · fonctionne sans Internet</div>
    <div style="text-align:right"><strong>Version ${escapeHtml(version)}</strong>${escapeHtml(frDate(new Date()))}</div>
  </div>
</section>
<section class="toc"><h1>Sommaire</h1><ol>${tocItems}</ol>
<p class="toc-note"><strong>Installer le logiciel ?</strong> Voir le « Guide d’installation » (docs/guide-installation.md). Ce guide-ci explique l’<strong>utilisation</strong> au quotidien.</p></section>
${bodyWithLists}
</body></html>`;
}

// ---------------------------------------------------------------------------------------------
// Rendu PDF
// ---------------------------------------------------------------------------------------------

/** Cherche un Chromium : variable GS_CHROMIUM, Playwright, puis les dossiers usuels. */
function findChromium() {
  if (process.env.GS_CHROMIUM) return process.env.GS_CHROMIUM;
  try {
    const p = chromium.executablePath();
    if (p && existsSync(p)) return p;
  } catch {
    // on cherche ailleurs
  }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(process.env.HOME ?? '', '.cache', 'ms-playwright'),
  ];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const d of dirs) {
      for (const sub of [
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-win/chrome.exe',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
      ]) {
        const p = join(root, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

async function renderPdf(browser, htmlPath, outPath) {
  const page = await browser.newPage();
  try {
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
    await page.evaluate('document.fonts.ready');
    await page.emulateMedia({ media: 'print' });
    await page.pdf({
      path: outPath,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      outline: true,
      tagged: true,
    });
  } finally {
    await page.close();
  }
}

/** Page (1-based) de chaque titre, d'après les repères invisibles de la première passe. */
function findPages(pdfPath, count) {
  let text;
  try {
    text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    console.warn('pdftotext introuvable : le sommaire sera sans numéros de page.');
    return null;
  }
  const pageTexts = text.split('\f');
  const pages = [];
  for (let n = 0; n < count; n++) {
    const re = new RegExp(`GSMK${n}XK`);
    const idx = pageTexts.findIndex((t, k) => k + 1 >= FIRST_CONTENT_PAGE && re.test(t));
    pages.push(idx === -1 ? null : idx + 1);
  }
  return { pages, total: pageTexts.filter((t) => t.trim() !== '').length };
}

async function main() {
  const markdown = readFileSync(SOURCE, 'utf8');
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? '';
  const imageUrl = (src) => pathToFileURL(resolve(IMAGES_DIR, src)).href;
  const coverImage = imageUrl('images/tableau-de-bord.png');
  const missing = [...markdown.matchAll(IMAGE_RE)]
    .map((m) => m[2])
    .filter((src) => !existsSync(resolve(IMAGES_DIR, src)));
  if (missing.length > 0) throw new Error(`Images introuvables : ${missing.join(', ')}`);

  const executablePath = findChromium();
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const work = mkdtempSync(join(tmpdir(), 'gs-guide-'));
  try {
    mkdirSync(dirname(OUTPUT), { recursive: true });
    const draft = convert(markdown, imageUrl, true);
    const draftHtml = join(work, 'draft.html');
    await writeFile(draftHtml, buildDocument({ ...draft, body: draft.html, version, coverImage }));
    const draftPdf = join(work, 'draft.pdf');
    await renderPdf(browser, draftHtml, draftPdf);
    const found = findPages(draftPdf, draft.headings.length);

    const final = convert(markdown, imageUrl, false);
    const finalHtml = join(work, 'guide.html');
    await writeFile(
      finalHtml,
      buildDocument({ ...final, body: final.html, version, coverImage, pages: found?.pages }),
    );
    await renderPdf(browser, finalHtml, OUTPUT);

    if (found) {
      for (const f of final.fiches) {
        const start = found.pages[f.index];
        const next = found.pages.slice(f.index + 1).find((p) => p !== null && p !== undefined);
        const length = start && next ? next - start : null;
        if (length !== null && length !== 1) {
          console.warn(`${f.label} occupe ${length} pages (objectif : 1).`);
        }
      }
      console.log(`${OUTPUT} : ${found.total} pages.`);
    } else {
      console.log(`${OUTPUT} généré.`);
    }
  } finally {
    await browser.close();
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
