'use strict';
/* A small in-place editor for the one-page site.
   The page itself (../index.html, between the content markers) is the only copy of the content:
   parse() reads it into blocks, build() writes it back. Anything parse() doesn't recognise is kept
   exactly as it is and shown as a "custom section". */
const REPO = 'nadrojer/nadrojer.github.io', BRANCH = 'main', KEY = 'edit-key', DRAFT = 'edit-draft';
const START = '<!-- content:start -->', END = '<!-- content:end -->';
const $ = id => document.getElementById(id);
const canvas = $('canvas'), stage = $('stage'), pop = $('pop'), dlg = $('dlg'), fmt = $('format');
const store = {
  get(k){ try{ return localStorage.getItem(k) || sessionStorage.getItem(k); }catch{ return null; } },
  set(k, v, keep = true){ try{ (keep ? localStorage : sessionStorage).setItem(k, v); return true; }catch{ return false; } },
  del(k){ try{ localStorage.removeItem(k); sessionStorage.removeItem(k); }catch{} },
};
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const button = (t, fn, cls = '') => { const b = el('button', { type:'button', textContent:t, className:cls }); b.onclick = fn; return b; };

let base = '';      // index.html as last loaded or published
let doc = null;     // {title, desc, theme:{}, blocks:[]}
let past = [], future = [], snap = '';
let busy = false, typing = null;
const local = new Map();   // pictures just published, shown from memory until the live copy appears

/* ---------- page <-> blocks ---------- */
function safeUrl(u){
  u = (u || '').trim();
  if(!u || /\s/.test(u)) return '';
  if(/^[^@/:]+@[^@/]+\.[^@/]+$/.test(u)) return 'mailto:' + u;
  if(/^(https?:|mailto:|tel:)/i.test(u) || /^[#/]/.test(u)) return u;
  if(/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[^:]+:\d/.test(u)) return '';
  return 'https://' + u;
}
function clean(node){
  let out = '';
  for(const n of node.childNodes){
    if(n.nodeType === 3){ out += esc(n.data.replace(/\u200b/g, '').replace(/\u00a0/g, ' ')).replace(/&quot;/g, '"'); continue; }
    if(n.nodeType !== 1) continue;
    const t = n.tagName, inner = clean(n), href = t === 'A' && safeUrl(n.getAttribute('href'));
    if(t === 'BR') out += '<br>';
    else if(!inner) continue;
    else if(t === 'B' || t === 'STRONG') out += `<b>${inner}</b>`;
    else if(t === 'I' || t === 'EM') out += `<i>${inner}</i>`;
    else if(href) out += `<a href="${esc(href)}">${inner}</a>`;
    else out += inner;
  }
  return out;
}
const tidy = h => h.replace(/\s+/g, ' ').replace(/(<br>\s*)+$/, '').trim();
const inlineOnly = n => [...n.querySelectorAll('*')].every(x => ['A', 'B', 'STRONG', 'I', 'EM', 'BR', 'SPAN'].includes(x.tagName));

function parseTimeline(ul){
  return { type:'timeline', items:[...ul.children].map(li => ({
    year: li.querySelector('.year')?.textContent || '',
    title: li.querySelector('.name')?.textContent || '',
    img: li.querySelector('button')?.dataset.img || '',
  })) };
}
function bare(li){ const c = li.cloneNode(true); c.querySelectorAll(':scope > .timeline').forEach(x => x.remove()); return c; }
function parse(text){
  const a = text.indexOf(START), b = text.indexOf(END);
  if(a < 0 || b < a) throw new Error('That version was made before the editor existed, so it can\'t be opened here. Ask Claude to bring it back.');
  const whole = new DOMParser().parseFromString(text, 'text/html');
  const body = new DOMParser().parseFromString(text.slice(a + START.length, b), 'text/html').body;
  const blocks = [];
  for(const n of body.children){
    const t = n.tagName;
    if((t === 'H1' || t === 'H2' || t === 'P') && inlineOnly(n)) blocks.push({ type:{ H1:'title', H2:'heading', P:'text' }[t], html:tidy(clean(n)) });
    else if(t === 'UL' && n.classList.contains('timeline')) blocks.push(parseTimeline(n));
    else if(t === 'IMG') blocks.push({ type:'image', img:n.getAttribute('src'), alt:n.alt });
    else if(t === 'UL' && [...n.children].every(li => inlineOnly(bare(li)))){
      for(const li of n.children) blocks.push({ type:'bullet', html:tidy(clean(bare(li))) }, ...[...li.querySelectorAll(':scope > .timeline')].map(parseTimeline));
    }
    else blocks.push({ type:'custom', html:n.outerHTML });
  }
  const theme = {};
  for(const m of (whole.getElementById('theme')?.textContent || '').matchAll(/--(\w+):([^;}]+)/g)) theme[m[1]] = m[2].trim();
  return { title:whole.title, desc:whole.querySelector('meta[name=description]')?.content || '', theme, blocks };
}
function buildTimeline(b, pad){
  return `${pad}<ul class="timeline">\n` + b.items.map(i =>
    `${pad}  <li><button type="button"${i.img ? ` data-img="${esc(i.img)}"` : ''}><span class="year">${esc(i.year)}</span><span class="dot"></span><span class="name">${esc(i.title)}</span></button></li>\n`).join('') + `${pad}</ul>\n`;
}
function build(d, template){
  let out = '', i = 0;
  const bs = d.blocks.filter(b => b.type === 'timeline' ? b.items.length : b.type === 'image' ? b.img : b.html);
  while(i < bs.length){
    const b = bs[i];
    if(b.type === 'bullet'){
      out += '<ul>\n';
      while(i < bs.length && bs[i].type === 'bullet'){
        out += `  <li>${bs[i++].html}`;
        let tl = '';
        while(i < bs.length && bs[i].type === 'timeline') tl += buildTimeline(bs[i++], '    ');
        out += tl ? `\n${tl}  </li>\n` : '</li>\n';
      }
      out += '</ul>\n';
      continue;
    }
    if(b.type === 'timeline') out += buildTimeline(b, '');
    else if(b.type === 'image') out += `<img class="pic" src="${esc(b.img)}" alt="${esc(b.alt || '')}">\n`;
    else if(b.type === 'custom') out += b.html + '\n';
    else { const t = { title:'h1', heading:'h2', text:'p' }[b.type]; out += `<${t}>${b.html}</${t}>\n`; }
    i++;
  }
  const css = Object.entries(d.theme).map(([k, v]) => `--${k}:${v}`).join(';');
  return (template.slice(0, template.indexOf(START)) + START + '\n' + out + template.slice(template.indexOf(END)))
    .replace(/<title>[^]*?<\/title>/, () => `<title>${esc(d.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${esc(d.desc)}">`)
    .replace(/<style id="theme">[^]*?<\/style>/, () => `<style id="theme">:root{${css}}</style>`);
}

/* ---------- drawing the page ---------- */
const src = i => /^(data:|https?:|\/)/.test(i) ? i : local.get(i) || '../' + i;
const labels = { title:'Title', heading:'Heading', text:'Text', bullet:'Bullet point', timeline:'Timeline', image:'Image', custom:'Custom section' };
const typed = b => ['title', 'heading', 'text', 'bullet'].includes(b.type);

function render(focus){
  canvas.replaceChildren();
  for(const [k, v] of Object.entries(doc.theme)) canvas.style.setProperty('--' + k, v);
  let nested = false;
  doc.blocks.forEach((b, i) => {
    const w = el('div', { className:'block' });
    w.dataset.i = i;
    if(b.type === 'timeline'){
      if(nested) w.classList.add('nested');
      const ul = el('ul', { className:'timeline' });
      b.items.forEach((it, j) => {
        const btn = el('button', { type:'button', title:'Click to edit' }, el('span', { className:'year', textContent:it.year }), el('span', { className:'dot' }), el('span', { className:'name', textContent:it.title || 'Untitled' }));
        btn.onclick = () => editItem(i, j);
        ul.append(el('li', { className:it.img ? '' : 'noimg' }, btn));
      });
      const add = el('div', { className:'add' }, button('+ Add to timeline', () => { b.items.push({ year:'', title:'New credit', img:'' }); commit(); render(); editItem(i, b.items.length - 1); }));
      w.append(ul, add);
    } else if(b.type === 'image'){
      const im = el('img', { className:'pic', src:src(b.img), alt:b.alt || '' });
      im.onclick = () => editImage(i);
      w.append(im);
    } else if(b.type === 'custom'){
      w.append(el('div', { innerHTML:b.html }), el('div', { className:'rawnote', textContent:'Custom section. You can move or delete it here. Ask Claude to change what\'s inside.' }));
    } else {
      const t = el({ title:'h1', heading:'h2', text:'p', bullet:'li' }[b.type]);
      t.contentEditable = 'true';
      t.dataset.ph = labels[b.type];
      t.setAttribute('role', 'textbox');
      t.setAttribute('aria-label', labels[b.type]);
      t.innerHTML = b.html;
      t.classList.toggle('empty', !b.html);
      w.append(b.type === 'bullet' ? el('ul', { className:'b' }, t) : t);
    }
    if(b.type !== 'timeline') nested = b.type === 'bullet';
    const plus = button('+', () => addMenu(plus, i + 1));
    plus.title = 'Add below'; plus.setAttribute('aria-label', 'Add below');
    const grip = button('⠿', () => { if(!grip.moved) blockMenu(grip, i); grip.moved = false; }, 'grip');
    grip.title = 'Drag to move, click for options'; grip.setAttribute('aria-label', 'Options for this ' + labels[b.type].toLowerCase());
    grip.onpointerdown = e => drag(e, i, w);
    w.append(el('div', { className:'tools' }, plus, grip));
    canvas.append(w);
  });
  if(!doc.blocks.length){ const a = button('+ Add something', () => addMenu(a, 0)); canvas.append(a); }
  if(focus){
    const t = canvas.querySelector(`.block[data-i="${focus.i}"] [contenteditable]`);
    if(t){ t.focus(); caret(t, focus.at ?? 0); }
  }
  narrow();
  refresh();
}
function narrow(){ canvas.classList.toggle('narrow', canvas.getBoundingClientRect().left < 80 || stage.classList.contains('phone')); }
addEventListener('resize', narrow);

function caret(node, at){           // at = characters from the start, or 'end'
  const r = document.createRange(), w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let n, left = at;
  r.selectNodeContents(node); r.collapse(at !== 'end');
  if(at !== 'end') while((n = w.nextNode())){ if(left <= n.length){ r.setStart(n, left); r.collapse(true); break; } left -= n.length; }
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
const plain = h => el('div', { innerHTML:h }).textContent.length;

/* ---------- changes, undo, draft ---------- */
const changed = () => build(doc, base) !== build(parse(base), base);
function commit(){
  clearTimeout(typing); typing = null;
  const s = JSON.stringify(doc);
  if(s === snap) return refresh();
  past.push(snap); if(past.length > 100) past.shift();
  future = []; snap = s;
  saveDraft(); refresh();
}
function later(){ clearTimeout(typing); typing = setTimeout(commit, 500); refresh(); }
function saveDraft(){
  if(changed()){ if(!store.set(DRAFT, JSON.stringify({ base, doc }))) say('Too big to save on this device. Publish soon.'); }
  else store.del(DRAFT);
}
function step(back){
  if(!doc || busy) return;
  if(typing) commit();
  const from = back ? past : future, to = back ? future : past;
  if(!from.length) return;
  to.push(snap); snap = from.pop(); doc = JSON.parse(snap);
  closePop(); render(); saveDraft();
}
function say(t){ $('state').textContent = t; }
function refresh(){
  $('undo').disabled = !past.length && !typing; $('redo').disabled = !future.length;
  if(busy) return;
  const c = changed();
  $('publish').disabled = !c;
  if(c || !$('state').textContent.startsWith('Published')) say(c ? 'Unpublished changes' : 'Up to date');
}
$('undo').onclick = () => step(true);
$('redo').onclick = () => step(false);

canvas.addEventListener('input', e => {
  const t = e.target.closest('[contenteditable]'); if(!t) return;
  const b = doc.blocks[t.closest('.block').dataset.i];
  b.html = tidy(clean(t));
  t.classList.toggle('empty', !b.html);
  later();
});
canvas.addEventListener('paste', e => {
  if(!e.target.closest('[contenteditable]')) return;
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' '));
});
canvas.addEventListener('drop', e => e.preventDefault());
canvas.addEventListener('click', e => {
  document.querySelectorAll('.block.sel').forEach(x => x.classList.remove('sel'));
  e.target.closest('.block')?.classList.add('sel');
  const a = e.target.closest('a');
  if(a){ e.preventDefault(); if(a.closest('[contenteditable]')) editLink(a); }
});
canvas.addEventListener('keydown', e => {
  const t = e.target.closest('[contenteditable]'), s = getSelection();
  if(!t || e.isComposing || !s.rangeCount) return;
  const i = +t.closest('.block').dataset.i, b = doc.blocks[i], r = s.getRangeAt(0);
  if(e.key === 'Enter' && !e.shiftKey){
    e.preventDefault();
    if(typing) commit();
    if(b.type === 'bullet' && !b.html){ b.type = 'text'; commit(); return render({ i }); }
    r.deleteContents();
    const tail = document.createRange(); tail.selectNodeContents(t); tail.setStart(r.endContainer, r.endOffset);
    const rest = el('div'); rest.append(tail.extractContents());
    b.html = tidy(clean(t));
    doc.blocks.splice(i + 1, 0, { type:b.type === 'bullet' ? 'bullet' : 'text', html:tidy(clean(rest)) });
    commit(); render({ i:i + 1 });
  } else if(e.key === 'Backspace' && r.collapsed){
    const head = document.createRange(); head.selectNodeContents(t); head.setEnd(r.startContainer, r.startOffset);
    if(head.toString()) return;
    e.preventDefault();
    if(typing) commit();
    const p = doc.blocks[i - 1];
    if(b.type === 'bullet' && b.html){ b.type = 'text'; commit(); render({ i }); }
    else if(p && typed(p)){ const at = plain(p.html); p.html = tidy(p.html + (p.html && b.html ? ' ' : '') + b.html); doc.blocks.splice(i, 1); commit(); render({ i:i - 1, at }); }
    else if(!b.html){ doc.blocks.splice(i, 1); commit(); render({ i:Math.max(0, i - 1), at:'end' }); }
  }
});
document.addEventListener('keydown', e => {
  if(e.key === 'Escape') closePop();
  if(!(e.metaKey || e.ctrlKey) || dlg.open || pop.contains(e.target)) return;
  const k = e.key.toLowerCase();
  if(k === 'z'){ e.preventDefault(); step(!e.shiftKey); }
  if(k === 'y'){ e.preventDefault(); step(false); }
  if(k === 's'){ e.preventDefault(); if(typing) commit(); say('Draft saved on this device'); }
  if(k === 'k' && e.target.closest?.('[contenteditable]')){ e.preventDefault(); makeLink(); }
});

/* ---------- popups ---------- */
let popDone = null;
function openPop(anchor, content, done){
  closePop();
  fmt.hidden = true;
  pop.replaceChildren(content); pop.hidden = false; popDone = done || null;
  place(pop, anchor.getBoundingClientRect());
}
function place(p, r){
  const w = p.offsetWidth, h = p.offsetHeight, below = r.bottom + 6, above = r.top - h - 6;
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  p.style.top = (below + h <= innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, innerHeight - h - 8)) + 'px';
}
function closePop(){ if(pop.hidden) return; pop.hidden = true; const d = popDone; popDone = null; if(d) d(); }
document.addEventListener('pointerdown', e => { if(!pop.contains(e.target)) closePop(); }, true);
function menu(anchor, items){
  const m = el('div', { className:'menu' });
  for(const [t, fn, cls] of items.filter(Boolean)) m.append(button(t, () => { closePop(); fn(); }, cls));
  openPop(anchor, m); m.querySelector('button').focus({ preventScroll:true });
}
function move(i, to){ const [b] = doc.blocks.splice(i, 1); doc.blocks.splice(to, 0, b); commit(); render(); }
function blockMenu(a, i){
  const b = doc.blocks[i];
  const turn = typed(b) ? ['title', 'heading', 'text', 'bullet'].filter(t => t !== b.type).map(t => ['Turn into ' + labels[t].toLowerCase(), () => { b.type = t; commit(); render({ i, at:'end' }); }]) : [];
  menu(a, [
    i > 0 && ['Move up', () => move(i, i - 1)],
    i < doc.blocks.length - 1 && ['Move down', () => move(i, i + 1)],
    ...turn,
    b.type === 'image' && ['Edit image', () => editImage(i)],
    ['Duplicate', () => { doc.blocks.splice(i + 1, 0, JSON.parse(JSON.stringify(b))); commit(); render(); }],
    ['Delete', () => { doc.blocks.splice(i, 1); commit(); render(); }, 'danger'],
  ]);
}
function addMenu(a, i){
  const put = b => { doc.blocks.splice(i, 0, b); commit(); render({ i }); };
  menu(a, [
    ['Text', () => put({ type:'text', html:'' })],
    ['Bullet point', () => put({ type:'bullet', html:'' })],
    ['Heading', () => put({ type:'heading', html:'' })],
    ['Image', () => pick(shrink, img => { put({ type:'image', img, alt:'' }); editImage(i); })],
    ['Timeline', () => { put({ type:'timeline', items:[{ year:String(new Date().getFullYear()), title:'New credit', img:'' }] }); editItem(i, 0); }],
  ]);
}
function drag(e, i, w){
  if(e.button) return;
  const grip = e.currentTarget, y0 = e.clientY; let to = i, line = null;
  grip.moved = false;
  grip.setPointerCapture(e.pointerId);
  const mv = ev => {
    if(!line){ if(Math.abs(ev.clientY - y0) < 6) return; grip.moved = true; w.classList.add('dragging'); line = el('div', { id:'drop' }); canvas.append(line); }
    if(ev.clientY < 90) scrollBy(0, -12); else if(ev.clientY > innerHeight - 40) scrollBy(0, 12);
    const all = [...canvas.querySelectorAll('.block')];
    to = all.findIndex(b => { const r = b.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
    if(to < 0) to = all.length;
    const edge = to < all.length ? all[to].getBoundingClientRect().top : all.at(-1).getBoundingClientRect().bottom;
    line.style.top = edge - canvas.getBoundingClientRect().top - 3 + 'px';
  };
  const up = ev => {
    grip.removeEventListener('pointermove', mv);
    grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
    if(!line) return;
    line.remove(); w.classList.remove('dragging');
    if(ev.type === 'pointerup' && to !== i && to !== i + 1) move(i, to > i ? to - 1 : to);
  };
  grip.addEventListener('pointermove', mv);
  grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
}

/* ---------- bold, italic, links ---------- */
const holder = n => n && (n.nodeType === 1 ? n : n.parentElement);
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  const ok = !s.isCollapsed && holder(s.anchorNode)?.closest('#canvas [contenteditable]') && pop.hidden && !dlg.open;
  fmt.hidden = !ok;
  if(ok) place(fmt, s.getRangeAt(0).getBoundingClientRect());
});
fmt.addEventListener('mousedown', e => e.preventDefault());
fmt.addEventListener('click', e => {
  const c = e.target.closest('button')?.dataset.cmd;
  if(c === 'link') makeLink(); else if(c) document.execCommand(c);
});
function makeLink(){
  const s = getSelection(); if(!s.rangeCount || s.isCollapsed) return;
  const n = holder(s.anchorNode), old = n.closest('a');
  if(old) return editLink(old);
  const range = s.getRangeAt(0).cloneRange(), box = n.closest('[contenteditable]');
  linkForm(range, '', url => {
    box.focus(); const q = getSelection(); q.removeAllRanges(); q.addRange(range);
    document.execCommand('createLink', false, url);
  });
}
function editLink(a){
  const box = a.closest('[contenteditable]'), ping = () => box.dispatchEvent(new Event('input', { bubbles:true }));
  linkForm(a, a.getAttribute('href'), url => { a.setAttribute('href', url); ping(); }, () => { a.replaceWith(...a.childNodes); ping(); });
}
function linkForm(anchor, value, save, remove){
  const inp = el('input', { type:'text', value, placeholder:'Web address or email', inputMode:'url' }), err = el('div', { className:'err' });
  const go = () => { const u = safeUrl(inp.value); if(!u){ err.textContent = 'That doesn\'t look like a link.'; return; } closePop(); save(u); };
  const row = el('div', { className:'row' }, button('Save link', go, 'primary'));
  if(remove) row.append(button('Remove link', () => { closePop(); remove(); }));
  inp.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); go(); } };
  openPop(anchor, el('div', {}, el('label', {}, 'Links to', inp), err, row));
  inp.focus(); inp.select();
}

/* ---------- pictures ---------- */
function pick(convert, use){
  const f = $('file'); f.value = '';
  f.onchange = async () => { if(!f.files[0]) return; try{ use(await convert(f.files[0])); }catch(e){ say(e.message); } };
  f.click();
}
async function bitmap(file){
  const url = URL.createObjectURL(file);
  try{ const i = new Image(); i.src = url; await i.decode(); return i; }
  catch{ throw new Error('Couldn\'t open that picture. Try a JPG or PNG.'); }
  finally{ URL.revokeObjectURL(url); }
}
async function shrink(file){
  const i = await bitmap(file), k = Math.min(1, 1400 / i.naturalWidth);
  const c = el('canvas', { width:Math.round(i.naturalWidth * k), height:Math.round(i.naturalHeight * k) }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', .85);
}
async function dither(file){      // crop to 4:3, shrink to 120x90, stretch contrast, then black and white dots
  const i = await bitmap(file), W = 120, H = 90, c = el('canvas', { width:W, height:H }), g = c.getContext('2d');
  const k = Math.max(W / i.naturalWidth, H / i.naturalHeight), w = i.naturalWidth * k, h = i.naturalHeight * k;
  g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.drawImage(i, (W - w) / 2, (H - h) / 2, w, h);
  const d = g.getImageData(0, 0, W, H), p = new Float32Array(W * H);
  for(let n = 0; n < p.length; n++) p[n] = .299 * d.data[n * 4] + .587 * d.data[n * 4 + 1] + .114 * d.data[n * 4 + 2];
  const s = [...p].sort((a, b) => a - b), lo = s[Math.floor(s.length * .02)], hi = s[Math.floor(s.length * .98)];
  if(hi - lo > 10) for(let n = 0; n < p.length; n++) p[n] = (p[n] - lo) * 255 / (hi - lo);
  for(let y = 0; y < H; y++) for(let x = 0; x < W; x++){
    const n = y * W + x, v = p[n] < 128 ? 0 : 255, e = p[n] - v;
    if(x + 1 < W) p[n + 1] += e * 7 / 16;
    if(y + 1 < H){ if(x) p[n + W - 1] += e * 3 / 16; p[n + W] += e * 5 / 16; if(x + 1 < W) p[n + W + 1] += e / 16; }
    d.data[n * 4] = d.data[n * 4 + 1] = d.data[n * 4 + 2] = v; d.data[n * 4 + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/png');
}
function editItem(i, j){
  const items = doc.blocks[i].items, it = items[j];
  const btn = canvas.querySelectorAll(`.block[data-i="${i}"] .timeline li`)[j].querySelector('button');
  btn.scrollIntoView({ block:'nearest', inline:'nearest' });
  const title = el('input', { type:'text', value:it.title }), year = el('input', { type:'text', value:it.year, placeholder:'Blank = same as before' });
  title.oninput = () => { it.title = title.value; btn.querySelector('.name').textContent = title.value || 'Untitled'; later(); };
  year.oninput = () => { it.year = year.value; btn.querySelector('.year').textContent = year.value; later(); };
  const again = n => { commit(); closePop(); render(); if(n != null) editItem(i, n); };
  const shift = n => { items.splice(j, 1); items.splice(n, 0, it); again(n); };
  const left = button('← Earlier', () => shift(j - 1)), right = button('Later →', () => shift(j + 1));
  left.disabled = j === 0; right.disabled = j === items.length - 1;
  const box = el('div');
  if(it.img) box.append(el('img', { src:src(it.img), alt:'' }));
  box.append(
    el('div', { className:'row' }, button(it.img ? 'Change picture' : 'Add picture', () => pick(dither, img => { it.img = img; again(j); })), it.img ? button('Remove picture', () => { it.img = ''; again(j); }) : ''),
    el('label', {}, 'Name', title), el('label', {}, 'Year', year),
    el('div', { className:'row' }, left, right),
    el('div', { className:'row' }, button('Done', closePop, 'primary'), button('Delete', () => { items.splice(j, 1); if(!items.length) doc.blocks.splice(i, 1); again(); }, 'danger')));
  openPop(btn, box, () => { if(typing) commit(); });
  if(it.title === 'New credit'){ title.focus(); title.select(); }
}
function editImage(i){
  const b = doc.blocks[i], im = canvas.querySelector(`.block[data-i="${i}"] img`);
  const alt = el('input', { type:'text', value:b.alt || '', placeholder:'What\'s in the picture?' });
  alt.oninput = () => { b.alt = alt.value; later(); };
  openPop(im, el('div', {}, el('label', {}, 'Description for people who can\'t see it', alt), el('div', { className:'row' },
    button('Done', closePop, 'primary'),
    button('Replace', () => pick(shrink, img => { b.img = img; commit(); closePop(); render(); })),
    button('Delete', () => { closePop(); doc.blocks.splice(i, 1); commit(); render(); }, 'danger'))), () => { if(typing) commit(); });
}

/* ---------- settings ---------- */
const FONTS = { 'Times':'"Times New Roman", Times, serif', 'Georgia':'Georgia, serif', 'Helvetica / Arial':'Helvetica, Arial, sans-serif', 'Verdana':'Verdana, Geneva, sans-serif', 'Courier':'"Courier New", Courier, monospace' };
function choose(name, key, opts){
  const s = el('select');
  if(!Object.values(opts).includes(doc.theme[key])) s.append(el('option', { textContent:'Current', value:doc.theme[key] }));
  for(const [t, v] of Object.entries(opts)) s.append(el('option', { textContent:t, value:v }));
  s.value = doc.theme[key]; s.onchange = () => { doc.theme[key] = s.value; commit(); render(); };
  return el('label', {}, name, s);
}
function color(name, key){
  const c = el('input', { type:'color', value:doc.theme[key] });
  c.oninput = () => canvas.style.setProperty('--' + key, c.value);
  c.onchange = () => { doc.theme[key] = c.value; commit(); render(); };
  return el('label', {}, name, c);
}
function openDlg(...kids){ closePop(); fmt.hidden = true; dlg.replaceChildren(...kids); if(!dlg.open) dlg.showModal(); }
const foot = (...b) => el('div', { className:'foot' }, ...b);
const h3 = t => el('h3', { textContent:t }), para = (t, c = '') => el('p', { textContent:t, className:c });
const close = (t = 'Close') => button(t, () => dlg.close());
$('settings').onclick = () => {
  if(!doc) return;
  const t = el('input', { type:'text', value:doc.title }), d = el('textarea', { rows:3, value:doc.desc });
  t.onchange = () => { doc.title = t.value; commit(); };
  d.onchange = () => { doc.desc = d.value.replace(/\s+/g, ' '); commit(); };
  openDlg(h3('Settings'),
    choose('Font', 'font', FONTS), choose('Text size', 'size', { Small:'14px', Normal:'16px', Large:'18px', 'Extra large':'21px' }),
    choose('Page width', 'width', { Narrow:'560px', Normal:'664px', Wide:'820px' }),
    el('div', { className:'cols' }, color('Text', 'text'), color('Background', 'bg'), color('Links', 'link')),
    el('label', {}, 'Name in the browser tab and Google', t), el('label', {}, 'Google description', d),
    foot(store.get(KEY) ? button('Forget key on this device', () => { store.del(KEY); dlg.close(); say('Key forgotten'); }) : '', button('Done', () => dlg.close(), 'primary')));
};
$('phone').onclick = e => { const on = stage.classList.toggle('phone'); e.currentTarget.setAttribute('aria-pressed', on); narrow(); };

/* ---------- GitHub ---------- */
async function api(path, opt = {}, key = store.get(KEY)){
  let r;
  const headers = { Accept:'application/vnd.github+json' };
  if(key) headers.Authorization = 'Bearer ' + key;
  try{ r = await fetch(`https://api.github.com/repos/${REPO}${path && '/' + path}`, { ...opt, cache:'no-store', headers }); }
  catch{ throw new Error('Couldn\'t reach GitHub. Check your internet and try again.'); }
  if(!r.ok) throw Object.assign(new Error(
    r.status === 401 ? 'That key has expired or is wrong.' :
    r.status === 403 || r.status === 404 ? 'GitHub said no. The key may not have permission for this site.' :
    `GitHub had a problem (${r.status}). Try again in a minute.`), { status:r.status });
  return r.json();
}
const post = (path, body, method = 'POST') => api(path, { method, body:JSON.stringify(body) });
const decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
const pageAt = async ref => decode((await api(`contents/index.html?ref=${ref}`)).content);

function askKey(next, msg = ''){
  const [owner, name] = REPO.split('/');
  const url = `https://github.com/settings/personal-access-tokens/new?name=Website+editor&description=Publish+from+the+website+editor&target_name=${owner}&expires_in=365&contents=write`;
  const inp = el('input', { type:'password', autocomplete:'off', placeholder:'github_pat_…' });
  const keep = el('input', { type:'checkbox', checked:true }), err = para(msg, 'err');
  const li = (...x) => el('li', {}, ...x), b = t => el('b', { textContent:t });
  const go = button('Connect', async () => {
    const k = inp.value.trim(); if(!k) return;
    go.disabled = true; err.textContent = '';
    try{
      const r = await api('', {}, k);
      if(!r.permissions?.push) throw new Error('That key can\'t publish to this site. Check steps 2 and 3.');
      store.del(KEY);
      if(!store.set(KEY, k, keep.checked)) throw new Error('This browser is blocking saved data, so it can\'t hold the key.');
      dlg.close(); next();
    }catch(e){ err.textContent = e.message; go.disabled = false; }
  }, 'primary');
  openDlg(h3('Connect to GitHub'), para('You do this once per device. Your changes are saved here while you do.'),
    el('ol', {},
      li(el('a', { href:url, target:'_blank', rel:'noopener', textContent:'Open this GitHub page' }), ', signed in as ', b(owner), '.'),
      li('Under ', b('Repository access'), ', choose ', b('Only select repositories'), ' and pick ', b(name), '.'),
      li('Check that ', b('Contents'), ' says ', b('Read and write'), ', then press ', b('Generate token'), '.'),
      li('Copy the key and paste it here. Don\'t share it with anyone.')),
    el('label', {}, 'Key', inp), el('label', { className:'check' }, keep, 'Remember on this device'), err, foot(close('Cancel'), go));
}

async function publish(force){
  if(typing) commit();
  if(busy || !doc || !changed()) return;
  if(!store.get(KEY)) return askKey(() => publish());
  busy = true; $('publish').disabled = true; canvas.inert = true; closePop(); say('Publishing…');
  try{
    const head = (await api(`git/ref/heads/${BRANCH}`)).object.sha;
    const now = await pageAt(head);
    parse(now);
    if(now !== base && !force){ busy = false; return conflict(now); }
    const out = JSON.parse(JSON.stringify(doc)), tree = [], done = new Map();
    const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'picture';
    const save = async (o, name, dir) => {
      const m = (o.img || '').match(/^data:image\/(\w+);base64,(.*)$/);
      if(!m) return;
      if(!done.has(o.img)){
        const { sha } = await post('git/blobs', { content:m[2], encoding:'base64' });
        const path = `assets/${dir}/${slug(name)}-${sha.slice(0, 7)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
        tree.push({ path, mode:'100644', type:'blob', sha }); done.set(o.img, path);
      }
      o.img = done.get(o.img);
    };
    for(const b of out.blocks){
      if(b.type === 'image') await save(b, b.alt || '', 'images');
      if(b.type === 'timeline') for(const it of b.items) await save(it, it.title, 'shows');
    }
    const html = build(out, now);
    tree.push({ path:'index.html', mode:'100644', type:'blob', content:html });
    const top = await api(`git/commits/${head}`);
    const t = await post('git/trees', { base_tree:top.tree.sha, tree });
    const c = await post('git/commits', { message:'Edit site in the browser editor', tree:t.sha, parents:[head] });
    await post(`git/refs/heads/${BRANCH}`, { sha:c.sha, force:false }, 'PATCH');
    for(const [d, p] of done) local.set(p, d);
    busy = false; store.del(DRAFT); load(html);
    say('Published. It\'ll be live in a minute or so.'); watch(html);
  }catch(e){
    busy = false; refresh();
    if(e.status === 401) askKey(() => publish(force), e.message + ' Make a new one with the steps above.');
    else openDlg(h3('Not published'), para(e.message + ' Your changes are still here.'), foot(e.status === 403 || e.status === 404 ? button('Use a different key', () => askKey(() => publish(force))) : '', close()));
  }finally{ canvas.inert = false; }
}
async function watch(html){
  for(let n = 0; n < 60; n++){
    await new Promise(r => setTimeout(r, 5000));
    if(base !== html) return;
    try{ if(await livePage() === html){ if(!changed()) say('Published. It\'s live now.'); return; } }catch{}
  }
  if(base === html && !changed()) say('Published, but GitHub is slow today. It should show up on its own.');
}
function conflict(now){
  refresh();
  openDlg(h3('The site changed since you started'),
    para('A newer version was published after you opened this page, probably by Claude or by you on another device.'),
    foot(close('Cancel'), button('Drop mine, use the new one', () => { dlg.close(); store.del(DRAFT); load(now); }), button('Publish mine over it', () => { dlg.close(); publish(true); }, 'primary')));
}
$('publish').onclick = () => publish();

$('history').onclick = async () => {
  if(!doc) return;
  if(typing) commit();
  openDlg(h3('History'), para('Loading…'), foot(close()));
  try{
    const list = await api(`commits?path=index.html&sha=${BRANCH}&per_page=20`), ul = el('ul', { className:'versions' }), err = para('', 'err');
    for(const c of list){
      const when = new Date(c.commit.committer.date).toLocaleString([], { dateStyle:'medium', timeStyle:'short' });
      ul.append(el('li', {}, el('span', {}, when, el('br'), el('small', { textContent:c.commit.message.split('\n')[0] })), button('Open', async () => {
        try{ doc = parse(await pageAt(c.sha)); commit(); dlg.close(); render(); }catch(e){ err.textContent = e.message; }
      })));
    }
    openDlg(h3('History'), para('Opening an old version doesn\'t change the site until you publish it. Undo brings you back.'), err, ul, foot(close()));
  }catch(e){ openDlg(h3('History'), para(e.message, 'err'), foot(close())); }
};

/* ---------- start ---------- */
const livePage = async () => { const r = await fetch('../index.html?' + Date.now(), { cache:'no-store' }); if(!r.ok) throw new Error('Try again in a minute.'); return r.text(); };
function load(text){ const d = parse(text); base = text; doc = d; snap = JSON.stringify(d); past = []; future = []; render(); }
(async () => {
  say('Loading…');
  try{
    let text = null;
    if(store.get(KEY)) try{ text = await pageAt(BRANCH); }catch{}
    load(text ?? await livePage());
    let d = null; try{ d = JSON.parse(store.get(DRAFT)); }catch{}
    if(d?.doc?.blocks && d.base){
      const fresh = base;
      base = d.base; doc = d.doc;
      if(changed()){ past = [snap]; snap = JSON.stringify(doc); render(); say('Picked up where you left off'); }
      else { store.del(DRAFT); load(fresh); }
    }
  }catch(e){ say('Couldn\'t load the page. ' + e.message); }
})();
addEventListener('pagehide', () => { if(typing) commit(); });
