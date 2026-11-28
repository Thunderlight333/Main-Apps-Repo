// File previews: small thumbnails for any file (photo, video, PDF first page) and a full-screen viewer
// (photos, videos, audio, every page of a PDF, text). Everything is rendered locally.
import { h, fmtBytes } from './dom.js';
import { icon } from './icons.js';
import { kindOf, KIND_ICON } from './files.js';
import { modal } from './ui.js';

const thumbCache = new WeakMap(); // File -> Promise<{ url, pages? }>

/** First page of a PDF as an image URL, plus its page count. */
export function pdfInfo(file, max = 320) {
  const key = thumbCache.get(file);
  if (key?.max >= max) return key.p;
  const p = (async () => {
    const P = await import('../engines/pdf.js');
    let doc;
    try {
      doc = await P.openView(file);
      const c = await P.renderPage(doc, 1, { maxSide: max });
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
      return { url: blob ? URL.createObjectURL(blob) : null, pages: doc.numPages, ratio: c.width / c.height };
    } catch (e) {
      return { url: null, pages: 0, locked: !!e?.needsPassword };
    } finally { if (doc) P.closeView(doc); }
  })();
  thumbCache.set(file, { max, p });
  return p;
}

/** A thumbnail URL for any file kind (null if there's nothing to show). */
export async function fileThumb(file, max = 240) {
  const k = kindOf(file);
  try {
    if (k === 'image') { const { thumbOf } = await import('../engines/image.js'); return await thumbOf(file, max); }
    if (k === 'video') { const { videoThumb } = await import('../engines/thumbs.js'); return await videoThumb(file, 0.1, max); }
    if (k === 'pdf') return (await pdfInfo(file, max)).url;
  } catch { /* no preview */ }
  return null;
}

export const canPreview = (file) => ['image', 'video', 'audio', 'pdf', 'text'].includes(kindOf(file));

/**
 * Open the full-screen viewer. `list` is a File or an array of Files; `start` is the index to show.
 * Left/right arrows (keys, buttons or a swipe) move between files.
 */
export function previewFile(list, start = 0, { page = 1 } = {}) {
  const files = (Array.isArray(list) ? list : [list]).filter(Boolean);
  if (!files.length) return;
  let i = Math.max(0, Math.min(files.length - 1, start));
  let cleanup = () => {};
  const title = h('div.vw-title');
  const stage = h('div.vw-stage');
  const zoomCtl = h('div.vw-zoom');
  const prev = h('button.vw-nav.prev', { type: 'button', 'aria-label': 'Previous file', onclick: () => go(i - 1) }, icon('back', 22));
  const next = h('button.vw-nav.next', { type: 'button', 'aria-label': 'Next file', onclick: () => go(i + 1) }, icon('chevron', 22));
  const closeBtn = h('button.icon-btn.sm.vw-close', { type: 'button', 'aria-label': 'Close preview', title: 'Close (Esc)', onclick: () => m.close() }, icon('x', 18));
  const body = h('div.viewer', h('div.vw-bar', title, h('div.vw-tools', zoomCtl, closeBtn)), h('div.vw-main', prev, stage, next));
  const m = modal({ title: 'Preview', body, wide: true, onClose: () => { cleanup(); document.removeEventListener('keydown', key); } });
  m.el.classList.add('vw-modal');
  m.el.parentElement.classList.add('vw-wrap');

  const key = (e) => {
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'ArrowRight') go(i + 1);
  };
  document.addEventListener('keydown', key);
  // Swipe left/right on phones (not on PDFs, which scroll).
  let sx = null;
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') sx = { x: e.clientX, y: e.clientY }; });
  stage.addEventListener('pointerup', (e) => {
    if (!sx) return;
    const dx = e.clientX - sx.x, dy = e.clientY - sx.y; sx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && !stage.querySelector('.vw-pdf')) go(dx < 0 ? i + 1 : i - 1);
  });

  function go(n) {
    if (n < 0 || n >= files.length) return;
    i = n; show(page); page = 1;
  }
  async function show(startPage) {
    cleanup(); cleanup = () => {};
    const f = files[i];
    const k = kindOf(f);
    title.replaceChildren(
      h('span.vw-ic', icon(KIND_ICON[k] || 'file', 16)),
      h('strong', { title: f.name }, f.name),
      h('span.muted', fmtBytes(f.size)),
      files.length > 1 ? h('span.vw-count', `${i + 1} / ${files.length}`) : null);
    prev.hidden = next.hidden = files.length < 2;
    prev.disabled = i === 0; next.disabled = i === files.length - 1;
    zoomCtl.replaceChildren();
    stage.className = 'vw-stage';
    const urls = [];
    const url = () => { const u = URL.createObjectURL(f); urls.push(u); return u; };
    cleanup = () => urls.forEach((u) => URL.revokeObjectURL(u));
    if (k === 'image') {
      const img = h('img.vw-img', { src: url(), alt: f.name, decoding: 'async' });
      let z = 1;
      const apply = () => { stage.classList.toggle('zoomed', z > 1); img.style.width = z > 1 ? `${z * 100}%` : ''; img.style.maxWidth = z > 1 ? 'none' : ''; img.style.maxHeight = z > 1 ? 'none' : ''; };
      img.addEventListener('error', () => stage.replaceChildren(noPreview(f, 'This photo format can\'t be shown by the browser, but Morph can still convert it.')));
      img.addEventListener('dblclick', () => { z = z > 1 ? 1 : 2; apply(); });
      zoomCtl.append(zoomButtons((d) => { z = Math.max(1, Math.min(5, z + d)); apply(); }, () => { z = 1; apply(); }));
      stage.replaceChildren(img);
    } else if (k === 'video') {
      const v = h('video.vw-video', { src: url(), controls: true, playsInline: true, preload: 'metadata' });
      v.addEventListener('error', () => stage.replaceChildren(noPreview(f, 'This video format can\'t be played by the browser, but Morph can still convert it.')));
      stage.replaceChildren(v);
      const old = cleanup; cleanup = () => { v.pause(); v.removeAttribute('src'); v.load(); old(); };
    } else if (k === 'audio') {
      const a = h('audio', { src: url(), controls: true, preload: 'metadata' });
      stage.replaceChildren(h('div.vw-audio', h('div.vw-audio-ic', icon('audio', 40)), h('strong', f.name), a));
      const old = cleanup; cleanup = () => { a.pause(); old(); };
    } else if (k === 'pdf') {
      stage.classList.add('is-pdf');
      const ctl = pdfPages(f, startPage);
      stage.replaceChildren(ctl.el);
      zoomCtl.append(ctl.bar);
      const old = cleanup; cleanup = () => { ctl.destroy(); old(); };
    } else if (k === 'text') {
      const pre = h('pre.vw-text', 'Loading…');
      f.slice(0, 300_000).text().then((t) => { pre.textContent = t + (f.size > 300_000 ? '\n\n… (only the start is shown)' : ''); });
      stage.replaceChildren(pre);
    } else stage.replaceChildren(noPreview(f));
  }
  show(page); page = 1;
  return m;
}

function zoomButtons(step, reset) {
  return h('div.vw-zbtns',
    h('button.icon-btn.sm', { type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out', onclick: () => step(-0.5) }, icon('zoomOut', 17)),
    h('button.icon-btn.sm', { type: 'button', 'aria-label': 'Fit', title: 'Fit to screen', onclick: reset }, icon('expand', 16)),
    h('button.icon-btn.sm', { type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in', onclick: () => step(0.5) }, icon('zoomIn', 17)));
}

function noPreview(f, text = 'There is no preview for this kind of file.') {
  return h('div.vw-none', h('div.empty-ic', icon(KIND_ICON[kindOf(f)] || 'file', 28)), h('strong', f.name), h('p.muted', text));
}

/** Every page of a PDF in a scrolling column, rendered as they come into view. */
function pdfPages(file, startPage = 1) {
  const el = h('div.vw-pdf');
  const info = h('span.vw-pinfo', 'Opening…');
  let zoom = 1, doc = null, io = null, dead = false;
  const rendered = new Map();
  const bar = h('div.vw-pbar', info, zoomButtons((d) => setZoom(zoom + d / 2), () => setZoom(1)));
  function setZoom(z) {
    zoom = Math.max(0.5, Math.min(3, z));
    el.style.setProperty('--vz', zoom);
    // Re-render pages sharper when zooming in.
    if (zoom > 1.2) rendered.forEach((v, n) => { if (v.scale < zoom) { rendered.delete(n); io?.observe(el.querySelector(`[data-n="${n}"]`)); } });
  }
  (async () => {
    const P = await import('../engines/pdf.js');
    try { doc = await P.openView(file); } catch (e) {
      if (!dead) el.replaceChildren(h('div.vw-none', h('div.empty-ic', icon('lock', 28)), h('strong', e.needsPassword ? 'This PDF is password protected' : 'Could not open this PDF'), h('p.muted', e.needsPassword ? 'Unlock it with the Unlock PDF tool to preview it.' : 'The file may be damaged. Try Repair PDF.')));
      info.textContent = '';
      return;
    }
    if (dead) { P.closeView(doc); return; }
    info.textContent = `${doc.numPages} page${doc.numPages > 1 ? 's' : ''}`;
    const first = await doc.getPage(1); const vp = first.getViewport({ scale: 1 }); const ratio = vp.width / vp.height;
    const slots = Array.from({ length: doc.numPages }, (_, k) => h('div.vw-page', { 'data-n': k + 1, style: { aspectRatio: String(ratio) } }, h('span.spinner'), h('span.vw-pnum', String(k + 1))));
    slots.forEach((x) => x.style.setProperty('--ar', String(ratio)));
    el.replaceChildren(...slots);
    io = new IntersectionObserver((ents) => ents.forEach(async (en) => {
      if (!en.isIntersecting || dead) return;
      const n = +en.target.dataset.n;
      if (rendered.has(n)) return;
      io.unobserve(en.target);
      const scale = zoom;
      rendered.set(n, { scale });
      try {
        const w = Math.min(2400, Math.round(Math.min(900, el.clientWidth || 800) * scale * Math.min(2, devicePixelRatio || 1)));
        const c = await P.renderPage(doc, n, { maxSide: w });
        if (dead) return;
        c.className = 'vw-canvas';
        en.target.style.aspectRatio = `${c.width} / ${c.height}`; en.target.style.setProperty('--ar', String(c.width / c.height));
        en.target.replaceChildren(c, h('span.vw-pnum', String(n)));
      } catch { rendered.delete(n); }
    }), { root: el, rootMargin: '600px 0px' });
    slots.forEach((s) => io.observe(s));
    if (startPage > 1) requestAnimationFrame(() => slots[startPage - 1]?.scrollIntoView({ block: 'start' }));
  })();
  return { el, bar, destroy: () => { dead = true; io?.disconnect(); if (doc) import('../engines/pdf.js').then((P) => P.closeView(doc)); } };
}
