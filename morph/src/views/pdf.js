// PDF toolkit (ILovePDF-style), fully local.
import { h, fmtBytes, baseName, clamp } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { pageHeader, dropZone, resultActions, friendly, emptyState, orderTools, sortItems, localBadge } from '../core/components.js';
import { recent } from '../core/recent.js';
import { sortable, settle, reorderChildren } from '../core/sortable.js';
import { segmented, slider, field, toast, progressBar, feedback, modal, select } from '../core/ui.js';
import { tasks } from '../core/tasks.js';
import { kindOf, outName, pickFiles } from '../core/files.js';
import { previewFile, pdfInfo, fileThumb } from '../core/preview.js';
import { startRun, writeBlob } from '../core/save.js';
import { history } from '../core/history.js';
import * as P from '../engines/pdf.js';
import { app } from '../app.js';
import { serverBase } from '../engines/downloader.js';

const TOOLS = [
  { id: 'merge', title: 'Merge PDF', desc: 'Combine PDFs (and images) in the order you want', icon: 'merge', group: 'Organize', accept: 'pdf+image', multi: true, reorder: true },
  { id: 'split', title: 'Split PDF', desc: 'Separate pages or ranges into new PDFs', icon: 'split', group: 'Organize', accept: 'pdf' },
  { id: 'organize', title: 'Organize pages', desc: 'Reorder, rotate, delete and add pages', icon: 'grid', group: 'Organize', accept: 'pdf', pages: 'organize' },
  { id: 'remove', title: 'Remove pages', desc: 'Delete the pages you don\'t need', icon: 'trash', group: 'Organize', accept: 'pdf', pages: 'select' },
  { id: 'extract', title: 'Extract pages', desc: 'Pull selected pages into a new PDF', icon: 'layers', group: 'Organize', accept: 'pdf', pages: 'select' },
  { id: 'rotate', title: 'Rotate PDF', desc: 'Rotate all or selected pages', icon: 'rotate', group: 'Organize', accept: 'pdf', pages: 'select' },
  { id: 'compress', title: 'Compress PDF', desc: 'Reduce file size with quality presets', icon: 'compress', group: 'Optimize', accept: 'pdf', multi: true },
  { id: 'repair', title: 'Repair PDF', desc: 'Rebuild a damaged or odd PDF', icon: 'wrench', group: 'Optimize', accept: 'pdf', multi: true },
  { id: 'pdf2img', title: 'PDF to JPG / PNG', desc: 'Every page as an image', icon: 'image', group: 'Convert', accept: 'pdf', multi: true },
  { id: 'img2pdf', title: 'Images to PDF', desc: 'JPG, PNG, HEIC, WebP… into one PDF', icon: 'pdf', group: 'Convert', accept: 'image', multi: true, reorder: true },
  { id: 'pdf2txt', title: 'PDF to Text', desc: 'Extract all text', icon: 'text', group: 'Convert', accept: 'pdf', multi: true },
  { id: 'txt2pdf', title: 'Text to PDF', desc: 'TXT, Markdown, CSV, code → PDF', icon: 'file', group: 'Convert', accept: 'text', multi: true },
  { id: 'scan', title: 'Scan to PDF', desc: 'Camera photos of paper → clean PDF', icon: 'camera', group: 'Convert', link: '#/scan' },
  { id: 'ocr', title: 'OCR: make searchable', desc: 'Scanned PDF → text you can search and copy', icon: 'search', group: 'Convert', accept: 'pdf', multi: true },
  { id: 'pdfa', title: 'PDF to PDF/A', desc: 'Long-term archive format offices ask for', icon: 'layers', group: 'Convert', accept: 'pdf', multi: true },
  { id: 'webpdf', title: 'Web page to PDF', desc: 'Paste a link, get the page as a PDF', icon: 'link', group: 'Convert', url: true, online: true },
  { id: 'sign', title: 'Sign PDF', desc: 'Draw or type your signature and place it', icon: 'pen', group: 'Edit', accept: 'pdf', canvas: 'sign' },
  { id: 'edit', title: 'Add text', desc: 'Type anywhere on any page', icon: 'text', group: 'Edit', accept: 'pdf', canvas: 'text' },
  { id: 'numbers', title: 'Page numbers', desc: 'Add numbers with position & style', icon: 'hash', group: 'Edit', accept: 'pdf', multi: true },
  { id: 'watermark', title: 'Watermark', desc: 'Stamp text over your pages', icon: 'stamp', group: 'Edit', accept: 'pdf', multi: true },
  { id: 'crop', title: 'Crop PDF', desc: 'Trim page margins', icon: 'crop', group: 'Edit', accept: 'pdf', multi: true },
  { id: 'protect', title: 'Protect PDF', desc: 'Encrypt with a password (AES-256)', icon: 'lock', group: 'Security', accept: 'pdf' },
  { id: 'unlock', title: 'Unlock PDF', desc: 'Remove a password you know', icon: 'unlock', group: 'Security', accept: 'pdf' },
  { id: 'redact', title: 'Redact PDF', desc: 'Black out private info so it is really gone', icon: 'redact', group: 'Security', accept: 'pdf', canvas: 'redact' },
  { id: 'compare', title: 'Compare PDFs', desc: 'See what changed between two versions', icon: 'swap', group: 'Organize', accept: 'pdf', multi: true, reorder: true },
];

export default function pdfView({ sub, files }) {
  const root = h('div.tool.pdf-tools');
  // Each open tool stays alive while it works, so a merge can run while you use another tool.
  const ctls = new Map(); // tool id -> controller
  let toolCtl = null, gridEl = null;
  function show(id, incoming) {
    const t = TOOLS.find((x) => x.id === id);
    // Tidy up tools that are idle and not on screen.
    for (const [k, c] of ctls) if (k !== id && !c.busy) { c.destroy?.(); c.el.remove(); ctls.delete(k); }
    if (!t) {
      toolCtl = null;
      gridEl ||= grid();
      [...root.children].forEach((c) => { c.hidden = c !== gridEl; });
      if (!gridEl.isConnected) root.append(gridEl);
      return;
    }
    let c = ctls.get(id);
    if (c && incoming?.length) {
      if (c.busy) toast(`${t.title} is still working. The new files were added to its list.`);
      else { c.destroy?.(); c.el.remove(); ctls.delete(id); c = null; }
    }
    if (!c) { c = toolPage(t, incoming); ctls.set(id, c); root.append(c.el); }
    else if (incoming?.length) c.accept(incoming);
    toolCtl = c;
    [...root.children].forEach((x) => { x.hidden = x !== c.el; });
  }
  function grid() {
    const groups = [...new Set(TOOLS.map((t) => t.group))];
    const search = h('input.input.search', { type: 'search', placeholder: 'Search PDF tools…', oninput: () => {
      const q = search.value.toLowerCase();
      el.querySelectorAll('.pdf-card').forEach((c) => (c.hidden = !c.dataset.k.includes(q)));
      el.querySelectorAll('.pdf-group').forEach((g) => (g.hidden = ![...g.querySelectorAll('.pdf-card')].some((c) => !c.hidden)));
    } });
    const el = h('div',
      pageHeader('PDF tools', 'Everything you need for PDFs. Private, offline, no page or size limits.', 'pdf', h('label.search-wrap', icon('search', 16), search)),
      groups.map((g) => h('section.pdf-group', h('h2.group-title', g),
        h('div.pdf-grid', TOOLS.filter((t) => t.group === g).map((t, i) => h('a.pdf-card', { href: t.link || `#/pdf/${t.id}`, 'data-k': (t.title + ' ' + t.desc).toLowerCase(), style: { '--i': i } },
          h('span.pc-ic', icon(t.icon, 22)), h('strong', t.title, t.online ? h('span.online-tag.xs', 'Online') : null), h('small', t.desc)))))),
      h('div.note.office-note', icon('info', 16), h('span', 'Word, Excel and PowerPoint ↔ PDF are not included: doing them accurately offline needs a full office suite (hundreds of MB), and results are still unreliable. Export to PDF from your office app, then use these tools.')));
    return el;
  }
  show(sub[0], files);
  return {
    el: root,
    route: (s, f) => show(s[0], f),
    accept: (f) => { if (toolCtl?.accept) return toolCtl.accept(f); return false; },
    destroy: () => ctls.forEach((c) => c.destroy?.()),
    get busy() { return [...ctls.values()].some((c) => c.busy); },
  };
}

function acceptFn(kind) {
  return (f) => {
    const k = kindOf(f);
    if (kind === 'pdf+image') return k === 'pdf' || k === 'image';
    return k === kind;
  };
}
const ACCEPT_ATTR = { pdf: 'application/pdf,.pdf', image: 'image/*,.heic,.heif', 'pdf+image': 'application/pdf,.pdf,image/*,.heic', text: '.txt,.md,.csv,.json,.html,.xml,.log,text/*' };

const LIVE = new Set(['watermark', 'numbers', 'crop']);
const SPLIT_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#0ea5e9', '#a855f7', '#ec4899', '#14b8a6'];

function toolPage(t, incoming) {
  let files = [], working = false;
  const opts = {};
  const usesPages = !!(t.pages || t.canvas || t.id === 'split');
  const multiDoc = t.id === 'organize'; // Organize can take pages from several PDFs
  const filesHost = h('div.pdf-files-host');
  const cards = new Map(); // File -> card element (reused so reordering doesn't rebuild them)
  const cardGrid = h('div.fcard-grid');
  const addTile = h('button.fc-add', { type: 'button', onclick: () => pickMore() }, h('span.fc-add-ic', icon('plus', 22)), h('strong', 'Add more'), h('small', t.accept === 'image' ? 'Photos' : t.accept === 'pdf+image' ? 'PDFs or photos' : t.accept === 'text' ? 'Text files' : 'PDFs'));
  const tools = t.reorder ? orderTools({ onSort: (kind) => { files = sortItems(files, kind); reorderChildren(cardGrid, files.map((f) => cards.get(f))); cardGrid.append(addTile); renumber(); }, hint: t.id === 'compare' ? 'Drag: old version first' : 'Drag the cards to set the order' }) : null;
  if (t.reorder) sortable(cardGrid, { items: '.fcard', onSort: (from, to) => { const [x] = files.splice(from, 1); files.splice(to, 0, x); renumber(); live?.setFile(files[0]); } });
  const optsHost = h('div.opts');
  const pagesHost = h('div.pages-host');
  const liveHost = h('div.live-host');
  const resultHost = h('div.pdf-results');
  const summary = h('div.go-sum');
  const progress = progressBar(); progress.hidden = true;
  const goBtn = h('button.btn.primary.lg', { onclick: go }, icon('bolt', 18), t.title);
  const back = h('a.btn.ghost.sm', { href: '#/pdf' }, icon('back', 16), 'All PDF tools');
  const accepts = acceptFn(t.accept);
  let pageGrid = null, canvasEd = null, live = null;

  const pickMore = async () => { const f = await pickFiles({ accept: ACCEPT_ATTR[t.accept], multiple: !!t.multi || multiDoc }); if (f.length) add(f); };
  const urlInput = h('input.input', { type: 'url', placeholder: 'https://example.com/article', inputmode: 'url', onkeydown: (e) => e.key === 'Enter' && go() });
  const landing = t.url
    ? h('div.landing', h('div.card.url-card',
      h('label.field', h('span.field-label', 'Web page link'), h('div.inline', urlInput, goBtn)),
      h('p.hint', icon('info', 14), ' Needs internet and the Morph server on a PC with Chrome or Edge. Pages that need a login may not work.'),
      progress, resultHost))
    : h('div.landing', dropZone({ title: `Drop ${t.accept === 'image' ? 'images' : t.accept === 'text' ? 'text files' : t.multi || multiDoc ? 'PDFs' : 'a PDF'} here`, multiple: !!t.multi || multiDoc, accept: ACCEPT_ATTR[t.accept], onFiles: add }));
  const work = h('div.tool-body.has-files',
    h('div.tool-main', filesHost, liveHost, pagesHost),
    h('div.tool-side', optsHost, t.url ? null : h('div.card.go-card', summary, progress, goBtn, resultHost)));
  work.hidden = true;
  const el = h('div', h('div.crumbs', back), pageHeader(t.title, t.desc, t.icon), landing, work);

  async function add(newFiles) {
    const ok = newFiles.filter(accepts);
    if (!ok.length) { toast('Those files are not supported in this tool', 'error'); return; }
    if (multiDoc && pageGrid && files.length) {
      // Organize: more PDFs add their pages to the end.
      for (const f of ok) { files.push(f); await pageGrid.addSource(f); }
      renderFiles(); updateSummary();
      return;
    }
    files = t.multi ? files.concat(ok) : multiDoc ? ok : [ok[0]];
    landing.hidden = true; work.hidden = false;
    resultHost.replaceChildren();
    renderFiles(); renderOpts();
    if (LIVE.has(t.id)) { if (!live) { live = livePreview(t.id, () => opts); liveHost.replaceChildren(live.el); } live.setFile(files[0]); }
    if (usesPages) await loadPages();
  }

  // ---- Files: big preview cards (most tools) or a compact bar (page tools, where the pages are the preview) ----
  function card(f) {
    if (cards.has(f)) return cards.get(f);
    const k = kindOf(f);
    const img = h('div.fc-img', h('span.fc-ph', icon(k === 'pdf' ? 'pdf' : k === 'image' ? 'image' : 'text', 30)));
    const pagesBadge = h('span.fc-pages');
    const setImg = (url) => { if (!url) return; const im = h('img', { src: url, alt: '', decoding: 'async', draggable: false }); im.onload = () => img.classList.add('loaded'); img.replaceChildren(im); };
    if (k === 'pdf') pdfInfo(f, 360).then((inf) => { setImg(inf.url); if (inf.pages) pagesBadge.textContent = `${inf.pages} page${inf.pages > 1 ? 's' : ''}`; if (inf.locked) pagesBadge.replaceChildren(icon('lock', 12), 'Locked'); });
    else if (k === 'image') fileThumb(f, 360).then(setImg);
    else f.slice(0, 600).text().then((s) => img.replaceChildren(h('div.fc-text', s))).catch(() => {});
    const el = settle(h('div.fcard', { tabIndex: t.reorder ? 0 : undefined, 'aria-label': t.reorder ? `${f.name}. Drag, or use the arrow keys, to move it.` : undefined },
      h('div.fc-thumb', { title: 'Preview', onclick: () => previewFile(files, files.indexOf(f)) },
        img, pagesBadge,
        h('span.fc-num'),
        h('span.fc-eye', icon('eye', 18), 'Preview')),
      h('div.fc-foot', h('span.fc-name', { title: f.name }, f.name), h('span.fc-size', fmtBytes(f.size))),
      h('button.fc-del', { type: 'button', 'aria-label': `Remove ${f.name}`, title: 'Remove', onclick: () => removeFile(f) }, icon('x', 14))));
    cards.set(f, el);
    return el;
  }
  function bar(f) {
    const k = kindOf(f);
    const thumb = h('span.pf-ic', icon(k === 'pdf' ? 'pdf' : 'file', 18));
    const sub = h('span.pf-size', fmtBytes(f.size));
    if (k === 'pdf') pdfInfo(f, 120).then((inf) => { if (inf.url) { thumb.replaceChildren(h('img', { src: inf.url, alt: '' })); thumb.classList.add('has-img'); } if (inf.pages) sub.textContent = `${fmtBytes(f.size)} · ${inf.pages} page${inf.pages > 1 ? 's' : ''}`; });
    return h('div.pdf-file.file-bar',
      thumb,
      h('div.pf-text', h('span.pf-name', { title: f.name }, f.name), sub),
      h('button.btn.ghost.sm', { type: 'button', onclick: () => previewFile(files, files.indexOf(f)) }, icon('eye', 16), h('span.hide-xs', 'Preview')),
      multiDoc ? null : h('button.btn.ghost.sm', { type: 'button', onclick: pickMore }, icon('swap', 16), h('span.hide-xs', 'Change')),
      h('button.icon-btn.sm', { 'aria-label': `Remove ${f.name}`, title: 'Remove', onclick: () => removeFile(f) }, icon('x', 16)));
  }
  function removeFile(f) {
    const i = files.indexOf(f); if (i < 0) return;
    files.splice(i, 1);
    const c = cards.get(f); cards.delete(f);
    if (!files.length) { reset(); return; }
    if (multiDoc && pageGrid) { pageGrid.removeSource(i); renderFiles(); updateSummary(); return; }
    if (c) { c.classList.add('leaving'); setTimeout(() => c.remove(), 180); }
    renumber(); renderOpts();
    if (live) live.setFile(files[0]);
  }
  function renderFiles() {
    if (usesPages) {
      filesHost.replaceChildren(...[h('div.file-bars', files.map(bar)), multiDoc ? h('div.btn-row.org-add', h('button.btn.ghost.sm', { type: 'button', onclick: pickMore }, icon('filePlus', 16), 'Add another PDF')) : null].filter(Boolean));
      return;
    }
    cardGrid.replaceChildren(...files.map(card), ...(t.multi ? [addTile] : []));
    filesHost.replaceChildren(h('div.q-wrap', tools, cardGrid));
    renumber();
  }
  function renumber() {
    const w = String(files.length).length;
    files.forEach((f, i) => {
      const n = cards.get(f)?.querySelector('.fc-num');
      if (n) n.textContent = t.id === 'compare' ? (i === 0 ? 'Old' : i === 1 ? 'New' : 'Extra') : String(i + 1).padStart(w, '0');
    });
    cardGrid.classList.toggle('can-sort', !!t.reorder && files.length > 1);
    cardGrid.classList.toggle('numbered', (!!t.reorder && files.length > 1) || t.id === 'compare');
    tools?.update(files);
    updateSummary();
  }
  function updateSummary() {
    if (!files.length) { summary.replaceChildren(); return; }
    const total = files.reduce((a, f) => a + f.size, 0);
    const pages = pageGrid?.count?.();
    summary.replaceChildren(
      h('span.gs-ic', icon(t.icon, 18)),
      h('div.gs-text', h('strong', files.length > 1 ? `${files.length} files` : files[0].name), h('small', [fmtBytes(total), pages ? `${pages} page${pages > 1 ? 's' : ''}` : null].filter(Boolean).join(' · '))));
  }
  function reset() {
    files = []; cards.clear(); landing.hidden = false; work.hidden = true;
    pagesHost.replaceChildren(); filesHost.replaceChildren(); liveHost.replaceChildren();
    pageGrid?.destroy(); canvasEd?.destroy(); live?.destroy(); pageGrid = canvasEd = live = null;
  }

  async function loadPages() {
    pageGrid?.destroy(); canvasEd?.destroy(); pageGrid = canvasEd = null;
    pagesHost.replaceChildren(h('div.loading-row', h('span.spinner'), 'Reading pages…'));
    if (t.canvas) {
      let doc;
      try { doc = await P.openView(files[0]); } catch (e) { pagesHost.replaceChildren(openError(e)); return; }
      canvasEd = canvasEditor(doc, t.canvas); pagesHost.replaceChildren(canvasEd.el);
      renderOpts(); return;
    }
    const mode = t.id === 'split' ? 'split' : t.pages;
    try { pageGrid = await pageGridView(files, mode, t.id, () => { if (t.id === 'split') syncSplit(); renderOpts(); updateSummary(); }); } catch (e) { pagesHost.replaceChildren(openError(e)); return; }
    pagesHost.replaceChildren(pageGrid.el);
    if (t.id === 'split') syncSplit();
    if (t.id === 'rotate') pageGrid.previewRotate(opts.deg || 90);
    renderOpts(); updateSummary();
  }
  const openError = (e) => emptyState('lock', e.needsPassword ? 'This PDF is password protected' : 'Could not open this PDF', e.needsPassword ? 'Unlock it first with the Unlock PDF tool.' : friendly(e));

  // Split: work out the output files from the chosen mode, and colour the pages to match.
  function splitGroups() {
    const count = pageGrid?.count() || 0;
    if (!count) return [];
    const mode = opts.mode || 'every';
    if (mode === 'ranges') return P.parseRanges(opts.ranges ?? '1-2, 3-', count);
    if (mode === 'fixed') { const n = opts.n || 2; const g = []; for (let i = 0; i < count; i += n) g.push(Array.from({ length: Math.min(n, count - i) }, (_, k) => i + k)); return g; }
    if (mode === 'cuts') { const cuts = pageGrid.cuts(); const g = []; let cur = []; for (let i = 0; i < count; i++) { cur.push(i); if (cuts.has(i) || i === count - 1) { g.push(cur); cur = []; } } return g; }
    return Array.from({ length: count }, (_, i) => [i]);
  }
  function syncSplit() {
    if (!pageGrid || t.id !== 'split') return;
    pageGrid.setSplit(splitGroups(), (opts.mode || 'every') === 'cuts');
    paintSplitInfo();
  }
  const splitInfo = h('div.split-info');
  function paintSplitInfo() {
    if (!pageGrid) { splitInfo.replaceChildren(); return; }
    const g = splitGroups();
    const lbl = (x) => (x.length === 1 ? `${x[0] + 1}` : `${x[0] + 1}–${x.at(-1) + 1}`);
    splitInfo.replaceChildren(
      h('div.si-head', icon('split', 16), h('strong', g.length ? `Makes ${g.length} PDF${g.length > 1 ? 's' : ''}` : 'No pages chosen yet')),
      g.length ? h('div.si-chips', g.slice(0, 24).map((x, i) => h('span.si-chip', { style: { '--gc': SPLIT_COLORS[i % SPLIT_COLORS.length] } }, `PDF ${i + 1}: p. ${lbl(x)}`)), g.length > 24 ? h('span.muted.small', `+${g.length - 24} more`) : null) : null);
  }

  function renderOpts() {
    const rows = [];
    const set = (k, v) => {
      opts[k] = v;
      live?.update();
      if (t.id === 'split') syncSplit();
      if (t.id === 'rotate' && k === 'deg') pageGrid?.previewRotate(v);
    };
    const def = (k, v) => { if (!(k in opts)) opts[k] = v; return opts[k]; };
    switch (t.id) {
      case 'split': {
        const mode = def('mode', 'every');
        rows.push(field('How to split', h('div.mode-cards', [
          ['every', 'grid', 'Every page', 'One PDF per page'],
          ['cuts', 'scissors', 'Pick cuts', 'Tap ✂ between pages'],
          ['ranges', 'listNum', 'Page ranges', 'e.g. 1-3, 5, 8-'],
          ['fixed', 'layers', 'Every N pages', 'Equal parts'],
        ].map(([v, ic, l, d]) => h('button.mode-card', { type: 'button', 'aria-pressed': mode === v, onclick: () => { set('mode', v); renderOpts(); } }, h('span.mc-ic', icon(ic, 18)), h('strong', l), h('small', d))))));
        if (mode === 'ranges') rows.push(field('Ranges', h('input.input', { value: def('ranges', '1-2, 3-'), placeholder: 'e.g. 1-3, 5, 8-', oninput: (e) => { set('ranges', e.target.value); paintSplitInfo(); } }), 'Each range becomes one PDF. The page view shows the result as you type.'));
        if (mode === 'fixed') rows.push(field('Pages per file', h('input.input', { type: 'number', min: 1, value: def('n', 2), oninput: (e) => { set('n', Math.max(1, +e.target.value || 1)); paintSplitInfo(); } })));
        if (mode === 'cuts' && pageGrid) rows.push(h('div.btn-row', h('button.btn.ghost.sm', { type: 'button', onclick: () => { pageGrid.cuts().clear(); syncSplit(); renderOpts(); } }, icon('x', 14), 'Clear cuts')));
        rows.push(splitInfo);
        paintSplitInfo();
        break;
      }
      case 'compress':
        rows.push(field('Compression level', h('div.level-list', [
          ['extreme', 'Extreme', 'Smallest file, lower quality'], ['recommended', 'Recommended', 'Good quality, good compression'], ['light', 'Less', 'High quality, less compression'], ['lossless', 'Lossless', 'Keeps text selectable; smaller savings'],
        ].map(([v, l, d]) => h('button.level', { 'aria-pressed': def('level', 'recommended') === v, onclick: () => { set('level', v); renderOpts(); } }, v === 'recommended' ? h('span.rec', 'Recommended') : null, h('strong', l), h('small', d))))));
        if (opts.level !== 'lossless') rows.push(h('label.check', h('input', { type: 'checkbox', checked: def('gray', false), onchange: (e) => set('gray', e.target.checked) }), 'Convert to grayscale (even smaller)'), h('p.hint', 'Pages are re-rendered as images, so text won\'t be selectable afterwards.'));
        break;
      case 'pdf2img':
        rows.push(field('Format', segmented(['jpg', 'png', 'webp'].map((v) => ({ value: v, label: v.toUpperCase() })), def('format', 'jpg'), (v) => set('format', v), { small: true })));
        rows.push(field('Quality', segmented([{ value: 72, label: 'Screen' }, { value: 150, label: 'Standard' }, { value: 220, label: 'High' }, { value: 300, label: 'Print' }], def('dpi', 150), (v) => set('dpi', v), { small: true })));
        break;
      case 'img2pdf':
        rows.push(field('Page size', segmented([{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }, { value: 'fit', label: 'Fit image' }], def('pageSize', 'a4'), (v) => set('pageSize', v), { small: true })));
        rows.push(field('Orientation', segmented([{ value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }], def('orientation', 'auto'), (v) => set('orientation', v), { small: true })));
        rows.push(field('Margin', segmented([{ value: 0, label: 'None' }, { value: 18, label: 'Small' }, { value: 40, label: 'Big' }], def('margin', 18), (v) => set('margin', v), { small: true })));
        break;
      case 'numbers':
        rows.push(field('Position', h('div.pos-grid', ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'].map((p) => h('button.pos', { 'aria-pressed': def('position', 'bottom-center') === p, title: p, onclick: () => { set('position', p); renderOpts(); } }, h('span'))))));
        rows.push(field('Format', select([{ value: '{n}', label: '1, 2, 3…' }, { value: 'Page {n}', label: 'Page 1' }, { value: '{n} / {total}', label: '1 / 10' }, { value: 'Page {n} of {total}', label: 'Page 1 of 10' }], def('format', '{n}'), (v) => set('format', v))));
        rows.push(h('div.row2', field('Start at', h('input.input', { type: 'number', min: 1, value: def('start', 1), oninput: (e) => set('start', +e.target.value || 1) })), field('Size', h('input.input', { type: 'number', min: 6, max: 48, value: def('size', 11), oninput: (e) => set('size', +e.target.value || 11) }))));
        break;
      case 'watermark':
        rows.push(field('Text', h('input.input', { value: def('text', 'CONFIDENTIAL'), oninput: (e) => set('text', e.target.value) })));
        rows.push(field('Layout', segmented([{ value: 'center', label: 'Center' }, { value: 'tile', label: 'Tiled' }], def('mode', 'center'), (v) => set('mode', v), { small: true })));
        rows.push(field('Opacity', slider({ min: 0.05, max: 1, step: 0.05, value: def('opacity', 0.2), format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => set('opacity', v) })));
        rows.push(field('Angle', segmented([0, 30, 45, 90].map((v) => ({ value: v, label: `${v}°` })), def('rotation', 45), (v) => set('rotation', v), { small: true })));
        rows.push(h('div.row2', field('Size', h('input.input', { type: 'number', value: def('size', 48), oninput: (e) => set('size', +e.target.value || 48) })), field('Color', h('input.input.color', { type: 'color', value: def('color', '#e11d48'), oninput: (e) => set('color', e.target.value) }))));
        break;
      case 'crop':
        for (const s of ['top', 'right', 'bottom', 'left']) rows.push(field(`${s[0].toUpperCase() + s.slice(1)} margin`, slider({ min: 0, max: 40, step: 0.5, value: def(s, 5), format: (v) => `${v}%`, onInput: (v) => set(s, v) })));
        break;
      case 'rotate':
        rows.push(field('Direction', segmented([{ value: 270, label: 'Left', icon: 'back' }, { value: 180, label: '180°' }, { value: 90, label: 'Right', icon: 'chevron' }], def('deg', 90), (v) => set('deg', v)), pageGrid ? `${pageGrid.selected().length ? pageGrid.selected().length + ' selected page(s)' : 'All pages'}. Tap pages to rotate only some. The pages show the result.` : ''));
        break;
      case 'remove': case 'extract':
        if (pageGrid) {
          const n = pageGrid.selected().length, all = pageGrid.count();
          rows.push(h('div.stat-row',
            h('div.stat', h('strong', String(n)), h('small', t.id === 'remove' ? 'to remove' : 'to extract')),
            h('div.stat', h('strong', String(t.id === 'remove' ? all - n : n)), h('small', 'pages in the new PDF'))));
        }
        rows.push(h('p.hint', 'Tap pages to select them (Shift+click picks a range). Use ⤢ on a page to see it larger.'));
        break;
      case 'organize':
        rows.push(h('p.hint', 'Drag pages to reorder them. Hover or tap a page for rotate, delete and a larger view. Add more PDFs or blank pages to combine them here.'));
        break;
      case 'protect':
        rows.push(field('Password', h('input.input', { type: 'password', autocomplete: 'new-password', oninput: (e) => set('pw', e.target.value) })));
        rows.push(field('Repeat password', h('input.input', { type: 'password', autocomplete: 'new-password', oninput: (e) => set('pw2', e.target.value) })));
        rows.push(h('label.check', h('input', { type: 'checkbox', checked: def('print', true), onchange: (e) => set('print', e.target.checked) }), 'Allow printing'));
        rows.push(h('label.check', h('input', { type: 'checkbox', checked: def('copy', false), onchange: (e) => set('copy', e.target.checked) }), 'Allow copying text'));
        break;
      case 'unlock':
        rows.push(field('Current password', h('input.input', { type: 'password', autocomplete: 'current-password', oninput: (e) => set('pw', e.target.value) }), 'Only works with a password you know.'));
        break;
      case 'ocr':
        rows.push(h('label.check', h('input', { type: 'checkbox', checked: def('skip', true), onchange: (e) => set('skip', e.target.checked) }), 'Skip pages that already have text (faster)'));
        rows.push(h('label.check', h('input', { type: 'checkbox', checked: def('txt', false), onchange: (e) => set('txt', e.target.checked) }), 'Also save the text as a .txt file'));
        rows.push(h('p.hint', 'Pages keep their exact look; invisible text is added so you can search and copy. English. The text reader (11 MB) downloads the first time.'));
        break;
      case 'pdfa':
        rows.push(h('p.hint', 'Adds PDF/A-2b archive tags, an sRGB colour profile, and removes scripts. If the PDF uses fonts that are not built in, Morph tells you (those can only be fixed in the app that made the PDF).'));
        break;
      case 'compare':
        rows.push(h('p.hint', files.length === 2 ? `Comparing “${files[0].name}” (old) with “${files[1].name}” (new).` : 'Add exactly 2 PDFs: the old version first, then the new one.'));
        break;
      case 'redact': {
        const q = h('input.input', { placeholder: 'Word, name or number', onkeydown: (e) => e.key === 'Enter' && find(q.value) });
        const find = async (what, label) => {
          if (!canvasEd || !what) return;
          const n = await canvasEd.findAndMark(what);
          toast(n ? `${n} match${n > 1 ? 'es' : ''} blacked out${label ? ` (${label})` : ''}` : 'Nothing found', n ? 'success' : 'info');
        };
        rows.push(h('p.hint', 'Drag on the page to draw a black box. Or find text and black it out on every page.'));
        rows.push(field('Find & black out', h('div.inline', q, h('button.btn.ghost.sm', { type: 'button', onclick: () => find(q.value) }, icon('search', 16), 'Find'))));
        rows.push(h('div.btn-row', h('button.chip', { type: 'button', onclick: () => find(P.PATTERNS.email, 'emails') }, 'Emails'), h('button.chip', { type: 'button', onclick: () => find(P.PATTERNS.phone, 'phone numbers') }, 'Phone numbers'), h('button.chip', { type: 'button', onclick: () => find(P.PATTERNS.number, 'long numbers') }, 'Long numbers')));
        rows.push(h('div.plan', icon('lock', 16), h('span', 'Pages with boxes are flattened into images, so the hidden text is truly removed (not just covered). Other pages stay as they are.')));
        break;
      }
      case 'sign': case 'edit':
        rows.push(h('p.hint', t.id === 'sign' ? 'Create your signature, then tap on the page to place it. Drag to move, use the corner to resize.' : 'Tap anywhere on the page to add text. Drag to move it.'));
        break;
      default: break;
    }
    optsHost.replaceChildren(rows.length ? h('div.card.opt-block', h('div.ob-head', icon('settings', 18), h('h3', 'Options')), h('div.ob-extra', rows)) : '');
  }

  async function go() {
    if (!files.length && !t.url) return;
    const outFor = (suffix, ext = 'pdf') => outName(files[0]?.name || 'web-page.pdf', ext, suffix);
    let firstName = outFor(t.id);
    if (t.id === 'merge') firstName = 'merged.pdf';
    if (t.id === 'img2pdf') firstName = `${baseName(files[0].name)}${files.length > 1 ? '-and-more' : ''}.pdf`;
    const multiOut = ['split', 'pdf2img'].includes(t.id) || (t.id === 'ocr' && opts.txt) || (t.multi && !['merge', 'img2pdf'].includes(t.id) && files.length > 1);
    if (t.id === 'protect' && (!opts.pw || opts.pw !== opts.pw2)) { toast(opts.pw ? 'Passwords don\'t match' : 'Enter a password', 'error'); return; }
    if (t.id === 'unlock' && !opts.pw) { toast('Enter the password', 'error'); return; }
    if ((t.id === 'remove' || t.id === 'extract') && !pageGrid?.selected().length) { toast('Select at least one page', 'error'); return; }
    if (usesPages && !t.canvas && !pageGrid) { toast('The pages are still loading', 'error'); return; }
    if (t.id === 'compare' && files.length !== 2) { toast('Add exactly 2 PDFs to compare', 'error'); return; }
    if (t.id === 'redact' && !canvasEd?.overlays().length) { toast('Draw a box or find text to black out first', 'error'); return; }
    if (t.id === 'webpdf') {
      const u = urlInput.value.trim();
      let okUrl = false; try { const x = new URL(u); okUrl = /^https?:$/.test(x.protocol) && !!x.hostname; } catch { /* not a link */ }
      if (!okUrl) { toast('Paste a full web link (starting with https://)', 'error'); return; }
      if (!navigator.onLine) { toast('Web page to PDF needs internet', 'error'); return; }
      firstName = 'web-page.pdf';
    }
    const run = startRun(multiOut ? 2 : 1, firstName, 'application/pdf');
    progress.hidden = false; progress.set(0); goBtn.disabled = true; resultHost.replaceChildren();
    working = true;
    const tk = tasks.start({ title: t.title, route: `pdf/${t.id}`, iconName: t.icon });
    let reportEl = null;
    const onP = (p) => { progress.set(p); tk.progress(p, `${Math.round(p * 100)}%`); };
    const results = [];
    const save = async (name, blob) => results.push(await writeBlob(run, name, blob));
    try {
      const f0 = files[0];
      switch (t.id) {
        case 'merge': await save('merged.pdf', await P.merge(files, onP)); break;
        case 'img2pdf': await save(firstName, await P.imagesToPdf(files, { pageSize: opts.pageSize, orientation: opts.orientation, margin: opts.margin }, onP)); break;
        case 'split': {
          const groups = splitGroups();
          if (!groups.length) throw new Error('No valid page ranges');
          const blobs = await P.split(f0, groups, onP);
          for (let i = 0; i < blobs.length; i++) await save(outFor(groups[i].length === 1 ? `page-${groups[i][0] + 1}` : `pages-${groups[i][0] + 1}-${groups[i].at(-1) + 1}`), blobs[i]);
          break;
        }
        case 'organize': await save(outFor('organized'), await P.assemble(files, pageGrid.plan())); break;
        case 'remove': { const sel = new Set(pageGrid.selected()); const keep = pageGrid.allIndices().filter((i) => !sel.has(i)); if (!keep.length) throw new Error('You can\'t remove every page'); await save(outFor('removed'), await P.pickPages(f0, keep.map((index) => ({ index })))); break; }
        case 'extract': await save(outFor('extract'), await P.pickPages(f0, pageGrid.selected().map((index) => ({ index })))); break;
        case 'rotate': { const sel = pageGrid?.selected(); await save(outFor('rotated'), await P.rotate(f0, opts.deg || 90, sel?.length ? sel : null)); break; }
        case 'sign': case 'edit': {
          const ov = canvasEd.overlays();
          if (!ov.length) throw new Error(t.id === 'sign' ? 'Place your signature on a page first' : 'Add some text first');
          await save(outFor(t.id === 'sign' ? 'signed' : 'edited'), await P.applyOverlays(f0, ov)); break;
        }
        case 'redact': {
          const r = await P.redact(f0, canvasEd.overlays(), { onProgress: onP });
          await save(outFor('redacted'), r.blob); break;
        }
        case 'compare': {
          const rep = await comparePdfs(files[0], files[1], onP);
          reportEl = rep.el;
          await save(outName(files[1].name, 'html', 'changes'), rep.html);
          break;
        }
        case 'webpdf': {
          const u = urlInput.value.trim();
          tk.status('Opening the page…'); progress.set(0.3);
          let res;
          try { res = await fetch(`${serverBase()}/api/webpdf?url=${encodeURIComponent(u)}`); }
          catch { throw new Error('Could not reach the Morph server. Start it on your PC (npm run serve), then try again.'); }
          if (!res.ok) { let m = 'Could not make a PDF of that page'; try { m = (await res.json()).error || m; } catch { /* */ } throw new Error(m); }
          const name = decodeURIComponent((res.headers.get('Content-Disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] || 'web-page.pdf');
          await save(name, await res.blob());
          break;
        }
        case 'protect': await save(outFor('protected'), await P.protect(f0, { userPassword: opts.pw, allowPrint: opts.print !== false, allowCopy: !!opts.copy })); break;
        case 'unlock':
          try { await save(outFor('unlocked'), await P.unlock(f0, opts.pw)); } catch { throw new Error('Wrong password, or this PDF uses an unsupported encryption.'); }
          break;
        default:
          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            const sub = (p) => onP((i + p) / files.length);
            if (t.id === 'compress') await save(outName(f.name, 'pdf', 'compressed'), await P.compress(f, { level: opts.level || 'recommended', grayscale: !!opts.gray }, sub));
            else if (t.id === 'repair') await save(outName(f.name, 'pdf', 'repaired'), await P.repair(f));
            else if (t.id === 'pdf2txt') await save(outName(f.name, 'txt', ''), await P.toText(f, sub));
            else if (t.id === 'txt2pdf') await save(outName(f.name, 'pdf', ''), await P.textToPdf(await f.text()));
            else if (t.id === 'numbers') await save(outName(f.name, 'pdf', 'numbered'), await P.pageNumbers(f, opts));
            else if (t.id === 'watermark') await save(outName(f.name, 'pdf', 'watermarked'), await P.watermark(f, opts));
            else if (t.id === 'crop') await save(outName(f.name, 'pdf', 'cropped'), await P.crop(f, opts));
            else if (t.id === 'ocr') {
              const r = await P.ocrPdf(f, { skipText: opts.skip !== false, onProgress: sub, onStatus: (m) => tk.status(m) });
              await save(outName(f.name, 'pdf', 'searchable'), r.blob);
              if (opts.txt) await save(outName(f.name, 'txt', ''), new Blob([r.text], { type: 'text/plain' }));
              if (!r.done) toast(`${f.name}: every page already had text, so nothing needed reading.`);
            } else if (t.id === 'pdfa') {
              const r = await P.toPdfA(f);
              await save(outName(f.name, 'pdf', 'pdfa'), r.blob);
              if (r.unembeddedFonts) toast(`${f.name}: ${r.unembeddedFonts} font(s) aren't built into the PDF. Strict archive checkers may reject it. Re-export from the original app with “embed fonts”.`, 'info', 9000);
            }
            else if (t.id === 'pdf2img') {
              const imgs = await P.toImages(f, { format: opts.format || 'jpg', dpi: opts.dpi || 150 }, sub);
              for (const im of imgs) await save(outName(f.name, opts.format || 'jpg', `p${im.page}`), im.blob);
            }
            sub(1);
          }
      }
      progress.set(1);
      const inSize = files.reduce((a, f) => a + f.size, 0) || results[0].size, outSize = results.reduce((a, r) => a + r.size, 0);
      history.add({ tool: t.title, name: files.length > 1 ? `${files.length} files` : files[0]?.name || results[0].name, inSize, outSize, kind: 'pdf' });
      results.forEach((r) => recent.add(r, { tool: t.title, local: !t.online }));
      const diff = Math.round((1 - outSize / inSize) * 100);
      resultHost.replaceChildren(h('div.result-card',
        h('div.rc-info', icon('check', 18), h('strong', results.length > 1 ? `${results.length} files ready` : results[0].name),
          h('span.muted', `${fmtBytes(outSize)}${t.id === 'compress' && diff > 0 ? ` (−${diff}%)` : ''}`), t.online ? h('span.online-tag.xs', 'Online') : localBadge()),
        h('div.rc-actions', resultActions(results))), reportEl);
      feedback('done');
      tk.done(results.length > 1 ? `${results.length} files ready` : results[0].name);
    } catch (e) {
      console.error(e);
      toast(friendly(e), 'error', 6000); feedback('error');
      tk.fail(friendly(e));
    } finally { working = false; goBtn.disabled = false; setTimeout(() => (progress.hidden = true), 600); }
  }

  if (incoming?.length) add(incoming);
  return {
    el, accept: (f) => { add(f); }, destroy: () => { pageGrid?.destroy(); canvasEd?.destroy(); live?.destroy(); },
    get busy() { return working; },
    get dirty() { return files.length > 0; },
  };
}

/**
 * Page thumbnails that work like iLovePDF's page view.
 * mode: 'select' (remove / extract / rotate), 'organize' (drag, rotate, delete, add PDFs and blank pages), 'split' (coloured groups + cut points).
 */
async function pageGridView(srcFiles, mode, variant, onChange) {
  const sources = []; // { file, doc, color }
  const pages = []; // { s (source), index, rotate, selected, blank }
  let original = [];
  let groupOf = null, cutMode = false, rotPreview = 0, lastClick = -1;
  const cuts = new Set();
  const SRC_COLORS = ['#6366f1', '#f59e0b', '#10b981', '#ef4444', '#0ea5e9', '#a855f7'];
  const el = h('div.page-grid', { 'data-variant': variant, 'data-mode': mode });
  const info = h('span.pgt-info');
  const sizeKey = 'morph.pgsize';
  let size = 'm'; try { size = localStorage.getItem(sizeKey) || 'm'; } catch { /* */ }
  const sizeSeg = segmented([{ value: 's', label: 'S', title: 'Small pages' }, { value: 'm', label: 'M', title: 'Medium pages' }, { value: 'l', label: 'L', title: 'Large pages' }], size, (v) => { size = v; wrap.dataset.size = v; try { localStorage.setItem(sizeKey, v); } catch { /* */ } }, { small: true });
  const chip = (label, ic, fn, title) => h('button.chip.sm', { type: 'button', title: title || label, onclick: fn }, ic ? icon(ic, 14) : null, label);
  const modeTools = mode === 'select'
    ? [chip('All', 'check', () => selectWhere(() => true)), chip('Odd', null, () => selectWhere((p, i) => i % 2 === 0), 'Select pages 1, 3, 5…'), chip('Even', null, () => selectWhere((p, i) => i % 2 === 1), 'Select pages 2, 4, 6…'), chip('None', 'x', () => selectWhere(() => false))]
    : mode === 'organize'
      ? [chip('Blank page', 'filePlus', () => { pages.push({ blank: true, rotate: 0 }); render(); onChange(); el.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 'Add an empty page at the end'),
        chip('Reverse', 'swap', () => { pages.reverse(); render(); onChange(); }), chip('Reset', 'history', () => { pages.splice(0, pages.length, ...original.map((p) => ({ ...p, rotate: 0 }))); render(); onChange(); }, 'Undo all changes')]
      : [];
  const toolbar = h('div.pg-toolbar', h('div.pgt-left', info, ...modeTools), h('div.pgt-right', h('span.pgt-label', 'Size'), sizeSeg));
  const wrap = h('div.pg-wrap', { 'data-size': size }, toolbar, el);
  const thumbs = new Map(); // source -> Map(index -> canvas)

  const io = new IntersectionObserver((ents) => ents.forEach(async (en) => {
    if (!en.isIntersecting) return;
    io.unobserve(en.target);
    const p = en.target._page; if (!p || p.blank) return;
    const m = thumbs.get(p.s); if (!m || m.has(p.index)) return;
    m.set(p.index, null);
    try {
      const c = await P.renderPage(p.s.doc, p.index + 1, { maxSide: 340 });
      c.className = 'pg-canvas';
      m.set(p.index, c);
      // The card may have been rebuilt meanwhile: find the current one.
      const card = [...el.children].find((x) => x._page?.s === p.s && x._page.index === p.index && !x.querySelector('.pg-canvas'));
      card?.querySelector('.pg-img')?.replaceChildren(c);
    } catch { m.delete(p.index); }
  }), { rootMargin: '400px' });

  async function addSource(file) {
    const doc = await P.openView(file);
    const s = { file, doc, color: SRC_COLORS[sources.length % SRC_COLORS.length] };
    sources.push(s); thumbs.set(s, new Map());
    const add = Array.from({ length: doc.numPages }, (_, i) => ({ s, index: i, rotate: 0, selected: false }));
    pages.push(...add); original.push(...add.map((p) => ({ ...p })));
    if (el.isConnected) { render(); onChange(); }
  }
  function removeSource(i) {
    const s = sources[i]; if (!s) return;
    sources.splice(i, 1); thumbs.delete(s); P.closeView(s.doc);
    const keep = (p) => p.blank || p.s !== s;
    pages.splice(0, pages.length, ...pages.filter(keep)); original = original.filter(keep);
    sources.forEach((x, k) => (x.color = SRC_COLORS[k % SRC_COLORS.length]));
    render(); onChange();
  }

  function selectWhere(fn) {
    pages.forEach((p, i) => (p.selected = fn(p, i)));
    paintSel(); onChange();
  }
  function paintSel() {
    [...el.children].forEach((c) => c.setAttribute('aria-pressed', !!c._page?.selected));
    applyRot();
    updateInfo();
  }
  function applyRot() {
    const anySel = pages.some((p) => p.selected);
    [...el.children].forEach((c) => {
      const p = c._page; if (!p) return;
      const r = p.rotate + (variant === 'rotate' && (!anySel || p.selected) ? rotPreview : 0);
      c.querySelector('.pg-img').style.transform = r ? `rotate(${r}deg)${r % 180 ? ' scale(.74)' : ''}` : '';
    });
  }
  function updateInfo() {
    const n = pages.length, sel = pages.filter((p) => p.selected).length;
    info.replaceChildren(...[h('strong', `${n} page${n === 1 ? '' : 's'}`),
      mode === 'select' && sel ? h('span.pgt-sel', `${sel} selected`) : null,
      mode === 'split' && groupOf ? h('span.pgt-sel', `→ ${new Set(groupOf.filter((g) => g >= 0)).size} PDF${new Set(groupOf.filter((g) => g >= 0)).size === 1 ? '' : 's'}`) : null].filter(Boolean));
  }

  function cardFor(p, pos) {
    const isSel = mode === 'select';
    const canvas = p.blank ? null : thumbs.get(p.s)?.get(p.index);
    const label = p.blank ? 'Blank' : String(p.index + 1);
    const actions = h('div.pg-actions',
      p.blank ? null : h('button.pg-act', { type: 'button', 'aria-label': `View page ${label} larger`, title: 'View larger', onclick: (e) => { e.stopPropagation(); previewFile(p.s.file, 0, { page: p.index + 1 }); } }, icon('expand', 14)),
      mode === 'organize' ? h('button.pg-act', { type: 'button', 'aria-label': `Rotate page ${label}`, title: 'Rotate', onclick: (e) => { e.stopPropagation(); p.rotate = (p.rotate + 90) % 360; applyRot(); } }, icon('rotate', 14)) : null,
      mode === 'organize' ? h('button.pg-act.danger', { type: 'button', 'aria-label': `Delete page ${label}`, title: 'Delete page', onclick: (e) => { e.stopPropagation(); pages.splice(pages.indexOf(p), 1); card.classList.add('leaving'); setTimeout(() => { render(); onChange(); }, 160); } }, icon('trash', 14)) : null);
    const card = h('div.pg', {
      tabIndex: 0,
      'aria-label': mode === 'organize' ? `Page ${label}. Drag, or use the arrow keys, to move it.` : isSel ? `Page ${label}` : undefined,
      'aria-pressed': isSel ? !!p.selected : undefined,
      onclick: (e) => {
        if (e.target.closest('button')) return;
        if (isSel) {
          const i = pages.indexOf(p);
          if (e.shiftKey && lastClick >= 0) { const [a, b] = [Math.min(lastClick, i), Math.max(lastClick, i)]; for (let k = a; k <= b; k++) pages[k].selected = true; }
          else p.selected = !p.selected;
          lastClick = i; paintSel(); onChange();
        } else if (!p.blank && mode !== 'organize') previewFile(p.s.file, 0, { page: p.index + 1 });
      },
      ondblclick: () => { if (mode === 'organize' && !p.blank) previewFile(p.s.file, 0, { page: p.index + 1 }); },
      onkeydown: (e) => { if (isSel && (e.key === ' ' || e.key === 'Enter') && e.target === card) { e.preventDefault(); card.click(); } },
    },
    h('div.pg-img', p.blank ? h('div.pg-blank') : canvas || h('span.spinner')),
    actions,
    mode === 'organize' && sources.length > 1 && !p.blank ? h('span.pg-src', { style: { background: p.s.color }, title: p.s.file.name }) : null,
    h('div.pg-foot', h('span.pg-num', label), isSel ? h('span.pg-check', icon(variant === 'remove' ? 'trash' : 'check', 12)) : null));
    card._page = p;
    if (mode === 'split' && pos < pages.length - 1) {
      card.append(h('button.pg-cut', { type: 'button', 'aria-label': `Cut after page ${label}`, title: 'Split here', 'aria-pressed': cuts.has(pos), onclick: (e) => { e.stopPropagation(); cuts.has(pos) ? cuts.delete(pos) : cuts.add(pos); onChange('cuts'); } }, icon('scissors', 14)));
    }
    return card;
  }
  function render() {
    io.disconnect();
    el.replaceChildren(...pages.map(cardFor));
    [...el.children].forEach((c) => { if (!c.querySelector('.pg-canvas') && !c._page.blank) io.observe(c); });
    paintSplit(); applyRot(); updateInfo();
  }
  function paintSplit() {
    if (mode !== 'split' || !groupOf) return;
    el.classList.toggle('cut-mode', cutMode);
    [...el.children].forEach((c, i) => {
      const g = groupOf[i];
      c.classList.toggle('excluded', g < 0);
      c.style.setProperty('--gc', g >= 0 ? SPLIT_COLORS[g % SPLIT_COLORS.length] : 'transparent');
      const first = g >= 0 && (i === 0 || groupOf[i - 1] !== g);
      c.querySelector('.pg-group')?.remove();
      if (first) c.prepend(h('span.pg-group', `PDF ${g + 1}`));
      c.querySelector('.pg-cut')?.setAttribute('aria-pressed', cuts.has(i));
    });
    updateInfo();
  }

  if (mode === 'organize') {
    el.classList.add('can-sort');
    sortable(el, { items: '.pg', onSort: (from, to) => { const [x] = pages.splice(from, 1); pages.splice(to, 0, x); onChange(); } });
  }
  for (const f of srcFiles) await addSource(f);
  render();
  return {
    el: wrap,
    count: () => pages.length,
    selected: () => pages.filter((p) => p.selected).map((p) => p.index),
    allIndices: () => pages.map((p) => p.index),
    plan: () => pages.map((p) => (p.blank ? { blank: true } : { src: sources.indexOf(p.s), index: p.index, rotate: p.rotate })),
    selectAll: (v) => selectWhere(() => v),
    cuts: () => cuts,
    setSplit(groups, cm) {
      cutMode = cm;
      groupOf = pages.map(() => -1);
      groups.forEach((g, gi) => g.forEach((i) => { if (groupOf[i] === -1) groupOf[i] = gi; }));
      paintSplit();
    },
    previewRotate(deg) { rotPreview = deg === 270 ? -90 : deg; applyRot(); },
    addSource: async (f) => { await addSource(f); },
    removeSource,
    destroy: () => { io.disconnect(); sources.forEach((s) => P.closeView(s.doc)); },
  };
}

/** Live preview of a page for Watermark, Page numbers and Crop: redraws as the options change. */
function livePreview(kind, getOpts) {
  const canvas = h('canvas.lp-canvas');
  const pageLbl = h('span.lp-page');
  const prevB = h('button.icon-btn.sm', { type: 'button', 'aria-label': 'Previous page', onclick: () => goPage(page - 1) }, icon('back', 16));
  const nextB = h('button.icon-btn.sm', { type: 'button', 'aria-label': 'Next page', onclick: () => goPage(page + 1) }, icon('chevron', 16));
  const stage = h('div.lp-stage', h('div.lp-paper', canvas));
  const el = h('div.card.live-card',
    h('div.lp-head', h('span.lp-title', icon('eye', 16), 'Live preview'), h('div.lp-nav', prevB, pageLbl, nextB)),
    stage);
  let file = null, doc = null, page = 1, base = null, ptW = 1, total = 1, token = 0;
  async function setFile(f) {
    if (f === file) return;
    file = f; page = 1;
    if (doc) { P.closeView(doc); doc = null; }
    if (!f || kindOf(f) !== 'pdf') { el.hidden = true; return; }
    el.hidden = false;
    try { doc = await P.openView(f); total = doc.numPages; await goPage(1); } catch { el.hidden = true; }
  }
  async function goPage(n) {
    if (!doc || n < 1 || n > total) return;
    page = n; const my = ++token;
    pageLbl.textContent = `Page ${n} of ${total}`;
    prevB.disabled = n === 1; nextB.disabled = n === total;
    const pg = await doc.getPage(n);
    ptW = pg.getViewport({ scale: 1 }).width;
    const c = await P.renderPage(doc, n, { maxSide: Math.round(760 * Math.min(2, devicePixelRatio || 1)) });
    if (my !== token) return;
    base = c; update();
  }
  function update() {
    if (!base) return;
    const o = getOpts();
    canvas.width = base.width; canvas.height = base.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(base, 0, 0);
    const k = base.width / ptW; // canvas pixels per PDF point
    const W = base.width, H = base.height;
    if (kind === 'watermark') {
      const text = o.text ?? 'CONFIDENTIAL', size = (o.size || 48) * k, rot = ((o.rotation ?? 45) * Math.PI) / 180;
      ctx.save();
      ctx.globalAlpha = o.opacity ?? 0.2; ctx.fillStyle = o.color || '#e11d48';
      ctx.font = `bold ${size}px Helvetica, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width || size;
      const draw = (x, y) => { ctx.save(); ctx.translate(x, y); ctx.rotate(-rot); ctx.fillText(text, 0, 0); ctx.restore(); };
      if ((o.mode || 'center') === 'tile') { for (let y = size; y < H + tw; y += tw * 0.9) for (let x = 0; x < W + tw; x += tw * 1.2) draw(x, H - y); }
      else draw(W / 2, H / 2);
      ctx.restore();
    } else if (kind === 'numbers') {
      const size = (o.size || 11) * k, margin = 24 * k;
      const fmt = o.format || '{n}', start = o.start || 1;
      const txt = fmt.replace('{n}', page - 1 + start).replace('{total}', total + start - 1);
      const [v, hz] = (o.position || 'bottom-center').split('-');
      ctx.font = `${size}px Helvetica, Arial, sans-serif`; ctx.fillStyle = '#333'; ctx.textBaseline = 'alphabetic';
      const tw = ctx.measureText(txt).width;
      const x = hz === 'left' ? margin : hz === 'right' ? W - margin - tw : (W - tw) / 2;
      const y = v === 'top' ? margin + size * 0.8 : H - margin;
      ctx.fillText(txt, x, y);
      // Highlight where it goes
      ctx.strokeStyle = 'rgba(99,102,241,.9)'; ctx.lineWidth = Math.max(1, k); ctx.setLineDash([4 * k, 3 * k]);
      ctx.strokeRect(x - 4 * k, y - size - 2 * k, tw + 8 * k, size + 6 * k);
    } else if (kind === 'crop') {
      const t = (o.top ?? 5) / 100 * H, r = (o.right ?? 5) / 100 * W, b = (o.bottom ?? 5) / 100 * H, l = (o.left ?? 5) / 100 * W;
      ctx.fillStyle = 'rgba(10,12,20,.55)';
      ctx.fillRect(0, 0, W, t); ctx.fillRect(0, H - b, W, b); ctx.fillRect(0, t, l, H - t - b); ctx.fillRect(W - r, t, r, H - t - b);
      ctx.strokeStyle = '#6366f1'; ctx.lineWidth = Math.max(2, 1.5 * k); ctx.setLineDash([]);
      ctx.strokeRect(l, t, W - l - r, H - t - b);
    }
  }
  return { el, setFile, update, destroy: () => { token++; if (doc) P.closeView(doc); } };
}

/** Single-page canvas with draggable overlays (signatures or text). */
function canvasEditor(doc, kind) {
  let page = 1;
  const overlays = []; // { page(0-based), kind, x,y,w,h (fractions), text, size, color, png, url }
  let signature = null; // { png: Blob, url, ratio }
  const pageBox = h('div.pe-page', { 'data-own-drop': '' });
  const layer = h('div.pe-layer');
  const pageLbl = h('span.muted');
  const color = { v: '#111827' };
  const toolbar = h('div.pe-bar',
    h('div.btn-row',
      h('button.icon-btn', { 'aria-label': 'Previous page', onclick: () => goPage(page - 1) }, icon('back', 18)), pageLbl,
      h('button.icon-btn', { 'aria-label': 'Next page', onclick: () => goPage(page + 1) }, icon('chevron', 18))),
    kind === 'sign' ? h('button.btn.primary.sm', { onclick: makeSignature }, icon('pen', 16), 'Create signature')
      : kind === 'redact' ? h('span.muted.small', 'Drag to black out')
        : h('label.color-pick', 'Color', h('input', { type: 'color', value: color.v, oninput: (e) => (color.v = e.target.value) })));
  const el = h('div.pe', toolbar, h('div.pe-stage', pageBox));
  let canvas = null;

  async function goPage(n) {
    if (n < 1 || n > doc.numPages) return;
    page = n; pageLbl.textContent = `Page ${n} / ${doc.numPages}`;
    const c = await P.renderPage(doc, n, { maxSide: 1400 });
    c.className = 'pe-canvas';
    canvas?.remove(); canvas = c;
    pageBox.replaceChildren(c, layer);
    paint();
  }
  function paint() {
    layer.replaceChildren(...overlays.filter((o) => o.page === page - 1).map(ovEl));
  }
  function ovEl(o) {
    const del = h('button.ov-del', { 'aria-label': 'Delete', onclick: (e) => { e.stopPropagation(); overlays.splice(overlays.indexOf(o), 1); paint(); } }, icon('x', 12));
    if (o.kind === 'box') {
      return h('div.ov.ov-box', { style: { left: o.x * 100 + '%', top: o.y * 100 + '%', width: o.w * 100 + '%', height: o.h * 100 + '%' } }, del);
    }
    let content;
    if (o.kind === 'image') content = h('img', { src: o.url, alt: 'signature', draggable: false });
    else {
      content = h('div.ov-text', { contentEditable: 'true', spellcheck: false, style: { color: o.color, fontSize: `calc(var(--ph) * ${o.size})` } }, o.text);
      content.addEventListener('input', () => (o.text = content.innerText));
      content.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    const grip = o.kind === 'image' ? h('span.ov-grip') : null;
    const box = h('div.ov', { style: { left: o.x * 100 + '%', top: o.y * 100 + '%', width: o.kind === 'image' ? o.w * 100 + '%' : 'auto', height: o.kind === 'image' ? o.h * 100 + '%' : 'auto' } }, content, del, grip);
    box.addEventListener('pointerdown', (e) => {
      if (e.target === del || e.target.closest('.ov-del')) return;
      e.preventDefault();
      const r = layer.getBoundingClientRect();
      const resizing = e.target === grip;
      const sx = e.clientX, sy = e.clientY, st = { ...o };
      box.setPointerCapture(e.pointerId);
      const mv = (ev) => {
        const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
        if (resizing) { o.w = clamp(st.w + dx, 0.05, 1 - o.x); o.h = st.h * (o.w / st.w); }
        else { o.x = clamp(st.x + dx, 0, 0.98); o.y = clamp(st.y + dy, 0, 0.98); }
        Object.assign(box.style, { left: o.x * 100 + '%', top: o.y * 100 + '%', width: o.kind === 'image' ? o.w * 100 + '%' : 'auto', height: o.kind === 'image' ? o.h * 100 + '%' : 'auto' });
      };
      const up = () => { box.removeEventListener('pointermove', mv); box.removeEventListener('pointerup', up); };
      box.addEventListener('pointermove', mv); box.addEventListener('pointerup', up);
    });
    return box;
  }
  layer.addEventListener('click', (e) => {
    if (e.target !== layer) return;
    const r = layer.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (kind === 'redact') return;
    if (kind === 'sign') {
      if (!signature) { makeSignature(); return; }
      const w = 0.28, hh = (w * r.width) / signature.ratio / r.height;
      overlays.push({ page: page - 1, kind: 'image', x: clamp(x - w / 2, 0, 1 - w), y: clamp(y - hh / 2, 0, 1 - hh), w, h: hh, png: signature.png, url: signature.url });
    } else {
      overlays.push({ page: page - 1, kind: 'text', x, y: Math.max(0, y - 0.012), text: 'Type here', size: 0.018, color: color.v });
    }
    paint();
    if (kind === 'text') { const last = layer.lastElementChild?.querySelector('.ov-text'); if (last) { last.focus(); document.getSelection().selectAllChildren(last); } }
  });
  new ResizeObserver(() => layer.style.setProperty('--ph', layer.clientHeight + 'px')).observe(layer);
  // Redact: drag to draw black boxes.
  if (kind === 'redact') layer.addEventListener('pointerdown', (e) => {
    if (e.target !== layer) return;
    e.preventDefault();
    const r = layer.getBoundingClientRect();
    const x0 = (e.clientX - r.left) / r.width, y0 = (e.clientY - r.top) / r.height;
    const ghost = h('div.ov.ov-box.drawing'); layer.append(ghost);
    layer.setPointerCapture(e.pointerId);
    let box = null;
    const mv = (ev) => {
      const x1 = clamp((ev.clientX - r.left) / r.width, 0, 1), y1 = clamp((ev.clientY - r.top) / r.height, 0, 1);
      box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
      Object.assign(ghost.style, { left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' });
    };
    const up = () => {
      layer.removeEventListener('pointermove', mv); layer.removeEventListener('pointerup', up); ghost.remove();
      if (box && box.w > 0.005 && box.h > 0.004) { overlays.push({ page: page - 1, kind: 'box', ...box }); paint(); }
    };
    layer.addEventListener('pointermove', mv); layer.addEventListener('pointerup', up);
  });

  function makeSignature() {
    const pad = document.createElement('canvas'); pad.width = 900; pad.height = 300; pad.className = 'sig-pad';
    const ctx = pad.getContext('2d');
    let ink = '#111827', drawing = false, mode = 'draw', last = null, dirty = false;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height)]; };
    pad.onpointerdown = (e) => { if (mode !== 'draw') return; drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); };
    pad.onpointermove = (e) => {
      if (!drawing) return;
      const p = pos(e); const pr = e.pressure && e.pointerType === 'pen' ? e.pressure : 0.6;
      ctx.strokeStyle = ink; ctx.lineWidth = 3 + pr * 5;
      ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke(); last = p; dirty = true;
    };
    pad.onpointerup = () => (drawing = false);
    const typed = h('input.input', { placeholder: 'Type your name', oninput: () => drawTyped() });
    function drawTyped() {
      ctx.clearRect(0, 0, pad.width, pad.height);
      ctx.fillStyle = ink; ctx.font = 'italic 110px "Segoe Script","Brush Script MT","Snell Roundhand",cursive';
      ctx.textBaseline = 'middle'; ctx.fillText(typed.value, 30, pad.height / 2, pad.width - 60); dirty = !!typed.value;
    }
    const typedRow = h('div', { hidden: true }, typed);
    const m = modal({
      title: 'Your signature',
      body: h('div.sig',
        segmented([{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }], 'draw', (v) => { mode = v; typedRow.hidden = v !== 'type'; ctx.clearRect(0, 0, pad.width, pad.height); dirty = false; if (v === 'type') { drawTyped(); typed.focus(); } }, { small: true }),
        typedRow, pad,
        h('div.btn-row', ['#111827', '#1d4ed8', '#b91c1c'].map((c) => h('button.swatch', { style: { background: c }, 'aria-label': 'Ink color', onclick: () => { ink = c; if (mode === 'type') drawTyped(); } })),
          h('button.btn.ghost.sm', { onclick: () => { ctx.clearRect(0, 0, pad.width, pad.height); dirty = false; typed.value = ''; } }, 'Clear'))),
      actions: [{ label: 'Cancel' }, { label: 'Use signature', primary: true, onClick: () => {
        if (!dirty) { toast('Draw or type a signature first'); return false; }
        const t = trimCanvas(pad);
        t.toBlob((b) => { signature = { png: b, url: URL.createObjectURL(b), ratio: t.width / t.height }; toast('Now tap on the page to place it', 'success'); });
      } }],
    });
    void m;
  }
  goPage(1);
  return {
    el,
    overlays: () => overlays.map((o) => ({ ...o })),
    async findAndMark(q) {
      const found = await P.findText(doc, P.textMatcher(q));
      for (const b of found) if (!overlays.some((o) => o.kind === 'box' && o.page === b.page && Math.abs(o.x - b.x) < 0.002 && Math.abs(o.y - b.y) < 0.002)) overlays.push({ kind: 'box', page: b.page, x: b.x, y: b.y, w: b.w, h: b.h });
      paint();
      return found.length;
    },
    destroy: () => { P.closeView(doc); overlays.forEach((o) => o.url && URL.revokeObjectURL(o.url)); },
  };
}

function trimCanvas(c) {
  const ctx = c.getContext('2d');
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < x0) return c;
  const pad = 8, out = document.createElement('canvas');
  out.width = x1 - x0 + pad * 2; out.height = y1 - y0 + pad * 2;
  out.getContext('2d').drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

export { TOOLS as PDF_TOOLS };
void app;

// ---------------------------------------------------------------------------------------------
// Compare two PDFs: word-level text changes per page, plus a picture check for layout/image changes.
// ---------------------------------------------------------------------------------------------
function diffWords(a, b) {
  const N = a.length, M = b.length, max = N + M, off = max + 1;
  if (!N || !M) return [...a.map((w) => ['-', w]), ...b.map((w) => ['+', w])];
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  const LIMIT = 1500;
  for (let d = 0; d <= max; d++) {
    if (d > LIMIT) return null; // too different to show word by word
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1 + off] < v[k + 1 + off]) ? v[k + 1 + off] : v[k - 1 + off] + 1;
      let y = x - k;
      while (x < N && y < M && a[x] === b[y]) { x++; y++; }
      v[k + off] = x;
      if (x >= N && y >= M) {
        const ops = [];
        let cx = N, cy = M;
        for (let dd = d; dd > 0; dd--) {
          const tv = trace[dd], kk = cx - cy;
          const pk = kk === -dd || (kk !== dd && tv[kk - 1 + off] < tv[kk + 1 + off]) ? kk + 1 : kk - 1;
          const px = tv[pk + off], py = px - pk;
          while (cx > px && cy > py) { ops.push(['=', a[cx - 1]]); cx--; cy--; }
          if (cx === px) { ops.push(['+', b[cy - 1]]); cy--; } else { ops.push(['-', a[cx - 1]]); cx--; }
        }
        while (cx > 0 && cy > 0) { ops.push(['=', a[cx - 1]]); cx--; cy--; }
        return ops.reverse();
      }
    }
  }
  return null;
}
/** Collapse long unchanged stretches. Returns [{ t: '='|'+'|'-'|'…', s }]. */
function compact(ops) {
  const runs = [];
  for (const [t, w] of ops) { const last = runs.at(-1); if (last && last.t === t) last.w.push(w); else runs.push({ t, w: [w] }); }
  return runs.map((r, i) => {
    if (r.t !== '=' || r.w.length <= 16) return { t: r.t, s: r.w.join(' ') };
    const head = i > 0 ? r.w.slice(0, 7).join(' ') : '', tail = i < runs.length - 1 ? r.w.slice(-7).join(' ') : '';
    return { t: '=', s: [head, '…', tail].filter(Boolean).join(' ') };
  });
}
async function pictureDiff(va, vb, n) {
  const A = await P.renderPage(va, n, { maxSide: 420 }), B = await P.renderPage(vb, n, { maxSide: 420 });
  const w = A.width, hh = A.height;
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(B, 0, 0, w, hh);
  const bd = ctx.getImageData(0, 0, w, hh);
  ctx.clearRect(0, 0, w, hh); ctx.drawImage(A, 0, 0);
  const ad = ctx.getImageData(0, 0, w, hh);
  let changed = 0;
  const out = ctx.createImageData(w, hh);
  for (let i = 0; i < ad.data.length; i += 4) {
    const diff = Math.abs(ad.data[i] - bd.data[i]) + Math.abs(ad.data[i + 1] - bd.data[i + 1]) + Math.abs(ad.data[i + 2] - bd.data[i + 2]);
    const g = (bd.data[i] * 0.3 + bd.data[i + 1] * 0.59 + bd.data[i + 2] * 0.11) * 0.35 + 165;
    if (diff > 90) { changed++; out.data[i] = 230; out.data[i + 1] = 30; out.data[i + 2] = 60; }
    else { out.data[i] = out.data[i + 1] = out.data[i + 2] = g; }
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  A.width = A.height = B.width = B.height = 0;
  return { ratio: changed / (w * hh), url: c.toDataURL('image/jpeg', 0.8) };
}
async function comparePdfs(fa, fb, onP) {
  const va = await P.openView(fa), vb = await P.openView(fb);
  try {
    const wa = await P.pageWords(va), wb = await P.pageWords(vb);
    const n = Math.max(va.numPages, vb.numPages);
    const pages = [];
    for (let i = 0; i < n; i++) {
      const a = wa[i] || [], b = wb[i] || [];
      const ops = diffWords(a, b);
      const textChanged = ops ? ops.some(([t]) => t !== '=') : true;
      let pic = null;
      if (i < va.numPages && i < vb.numPages) pic = await pictureDiff(va, vb, i + 1);
      const looks = pic ? pic.ratio > 0.002 : true;
      pages.push({ n: i + 1, onlyA: i >= vb.numPages, onlyB: i >= va.numPages, ops, textChanged, looks, pic });
      onP((i + 1) / n);
    }
    const changed = pages.filter((p) => p.textChanged || p.looks);
    const added = pages.reduce((a, p) => a + (p.ops ? p.ops.filter(([t]) => t === '+').length : 0), 0);
    const removed = pages.reduce((a, p) => a + (p.ops ? p.ops.filter(([t]) => t === '-').length : 0), 0);
    const summary = changed.length
      ? `${changed.length} of ${n} page${n > 1 ? 's' : ''} changed · ${added} word${added === 1 ? '' : 's'} added · ${removed} removed${va.numPages !== vb.numPages ? ` · pages: ${va.numPages} → ${vb.numPages}` : ''}`
      : 'No differences found. The two PDFs look the same.';
    const textNode = (p) => p.onlyA ? h('p.cmp-text', h('del', 'This page was removed in the new version.'))
      : p.onlyB ? h('p.cmp-text', h('ins', 'This page is new.'))
        : !p.ops ? h('p.cmp-text.muted', 'The text on this page changed a lot.')
          : h('p.cmp-text', compact(p.ops).map((r) => (r.t === '+' ? h('ins', r.s + ' ') : r.t === '-' ? h('del', r.s + ' ') : h('span', r.s + ' '))));
    const el = h('div.cmp',
      h('div.plan', icon('swap', 16), h('span', summary)),
      h('div.cmp-legend', h('span', h('ins', 'green'), ' = added'), h('span', h('del', 'red'), ' = removed'), h('span', h('i.cmp-dot'), ' = looks different')),
      ...changed.map((p) => h('div.card.cmp-page',
        h('div.cmp-head', h('strong', `Page ${p.n}`), p.looks && !p.textChanged ? h('span.badge.grow', 'Layout or pictures changed') : null),
        p.textChanged ? textNode(p) : null,
        p.pic && p.looks ? h('img.cmp-img', { src: p.pic.url, alt: `Changes on page ${p.n}`, loading: 'lazy' }) : null)));
    const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const html = `<!doctype html><meta charset="utf-8"><title>Changes: ${esc(fa.name)} → ${esc(fb.name)}</title>
<style>body{font:15px/1.6 system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;color:#111}ins{background:#d1fae5;text-decoration:none}del{background:#fee2e2;color:#991b1b}.p{border:1px solid #ddd;border-radius:10px;padding:14px 16px;margin:14px 0}img{max-width:100%;border:1px solid #eee;border-radius:6px}</style>
<h1>Changes</h1><p><b>Old:</b> ${esc(fa.name)}<br><b>New:</b> ${esc(fb.name)}</p><p>${esc(summary)}</p>
${changed.map((p) => `<div class="p"><h3>Page ${p.n}</h3>${p.onlyA ? '<p><del>Removed in the new version.</del></p>' : p.onlyB ? '<p><ins>New page.</ins></p>' : !p.ops ? '<p>The text changed a lot.</p>' : p.textChanged ? `<p>${compact(p.ops).map((r) => (r.t === '+' ? `<ins>${esc(r.s)}</ins>` : r.t === '-' ? `<del>${esc(r.s)}</del>` : esc(r.s))).join(' ')}</p>` : ''}${p.pic && p.looks ? `<img src="${p.pic.url}" alt="">` : ''}</div>`).join('')}
<p style="color:#888">Made with Morph, on this device.</p>`;
    return { el, html: new Blob([html], { type: 'text/html' }) };
  } finally { P.closeView(va); P.closeView(vb); }
}
