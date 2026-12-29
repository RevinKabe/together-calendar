import {dayKey,asDate,monthGrid,view,merge,revise} from './records.js';
import {openPlanner} from './storage.js';
import {pairing} from './pair.js';
import {androidPlanner,automaticPairing} from './android.js';

if (window.top !== window.self) throw new Error('Open Together directly.');
const $ = id => document.getElementById(id);
const icons = {
  wifi:'<path d="M2 8a16 16 0 0 1 20 0M5.5 12a11 11 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r=".65" fill="currentColor"/>',
  settings:'<path d="M4 7h6m4 0h6M4 17h2m4 0h10"/><circle cx="12" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  auto:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  moon:'<path d="M20 14A8.5 8.5 0 0 1 10 4 8.5 8.5 0 1 0 20 14Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  left:'<path d="m15 6-6 6 6 6"/>',right:'<path d="m9 6 6 6-6 6"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',x:'<path d="m6 6 12 12M6 18 18 6"/>',
  date:'<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4m8-4v4M4 10h16m-12 5h2"/>',
  qr:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 0v4h3m4 0h.01M21 14h.01"/>',
  scan:'<path d="M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4M3 15v4q0 2 2 2h4m6 0h4q2 0 2-2v-4M3 12h18"/>'
};
for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+icons[el.dataset.icon]+'</svg>';
}
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();
function make(tag,text,className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
const fmt = (date,options) => date.toLocaleDateString('en-GB',options);
const short = key => fmt(asDate(key),{day:'numeric',month:'short',...(asDate(key).getFullYear() === new Date().getFullYear() ? {} : {year:'numeric'})});
let today = dayKey(new Date()), selected = today, records = {}, data = view(records);
let showDone = false, editor, timer, db, sync, tabs;
const quick = $('quick').querySelector('input');
let queue = Promise.resolve();
function run(job) {
  const next = queue.then(job);
  queue = next.catch(() => {});
  return next;
}
function notify(text) {
  clearTimeout(timer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  timer = setTimeout(()=> { $('toast').hidden = true; },4000);
}
function warn(error) {
  $('warning').textContent = error instanceof DOMException ? 'Can’t access local storage. Check browser permissions and free space. Reopen the app before continuing.' : error.message;
  $('warning').hidden = false;
}
function show(next) {
  records = next; data = view(records);
  render();
  if ($('resolve').open) review();
}
function update(transform,remote=false) {
  return run(async () => {
    const {records:next,changed} = await db.update(transform);
    show(next);
    if (changed) {
      tabs?.postMessage('changed');
      if (!remote) sync.publish();
    }
    $('warning').hidden = true;
  });
}
function change(id,value,expected) {
  return update((all,actor) => revise(all,actor,id,value,expected));
}
function render() {
  const date = asDate(selected);
  $('month').replaceChildren(fmt(date,{month:'long'})+' ',make('span',date.getFullYear()));
  $('prev').disabled = selected.startsWith('1000-01');
  $('next').disabled = selected.startsWith('9999-12');
  const grouped = new Map();
  for (const event of data.events) {
    if (!grouped.has(event.day)) grouped.set(event.day,[]);
    grouped.get(event.day).push(event);
  }
  const days = monthGrid(date).map(d => {
    const key = dayKey(d), events = grouped.get(key) || [];
    const el = make('button',undefined,'date');
    const marks = make('span',undefined,'marks');
    for (const event of events.slice(0,4)) {
      const dot = make('i'); dot.dataset.color = event.color; marks.append(dot);
    }
    el.append(make('span',d.getDate(),'number'),marks);
    el.classList.toggle('outside',d.getMonth() !== date.getMonth());
    el.setAttribute('aria-pressed',String(selected === key));
    if (today === key) el.setAttribute('aria-current','date');
    el.setAttribute('aria-label',fmt(d,{dateStyle:'full'})+', '+events.length+(events.length === 1?' event':' events'));
    el.disabled = d.getFullYear() < 1000 || d.getFullYear() > 9999;
    el.onclick = () => {
      selected = key; render();
      $('grid').querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    };
    return el;
  });
  const calendarFocused = $('grid').contains(document.activeElement);
  $('grid').replaceChildren(...days);
  if (calendarFocused) $('grid').querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  $('day').replaceChildren(selected === today ? 'Today' : fmt(date,{weekday:'long'}),make('span',fmt(date,{day:'numeric',month:'long'})));
  const events = (grouped.get(selected)||[]).sort((a,b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
  $('empty').hidden = events.length > 0;
  $('events').replaceChildren(...events.map(item => {
    const btn = make('button',undefined,'event'), body = make('div');
    btn.dataset.color = item.color;
    body.append(make('strong',item.title),make('small',item.time || 'All day'));
    if (item.notes) body.append(make('small',item.notes,'note'));
    btn.append(body);
    btn.onclick = () => edit('event',item);
    return btn;
  }));
  const done = data.tasks.filter(t => t.done).length;
  $('finished').hidden = !done;
  if (!done) showDone = false;
  $('finished').textContent = showDone ? 'Hide completed' : 'Completed ('+done+')';
  $('finished').setAttribute('aria-pressed',String(showDone));
  $('count').textContent = data.tasks.length - done;
  const tasks = data.tasks.filter(t => showDone || !t.done).sort((a,b) =>
    Number(a.done) - Number(b.done) || (a.day || 'z').localeCompare(b.day || 'z') || a.title.localeCompare(b.title));
  $('items').replaceChildren(...tasks.map(item => {
    const row = make('div',undefined,item.done?'row complete':'row');
    const label = make('label'), box = make('input'), expected = records[item.id];
    box.type = 'checkbox'; box.checked = item.done;
    box.setAttribute('aria-label',(item.done ? 'Reopen ' : 'Complete ')+item.title);
    box.onchange = async () => {
      box.disabled = true;
      if (conflicted(item.id)) { box.checked = item.done; box.disabled = false; review(item.id); return; }
      try { await change(item.id,{...item,done:box.checked},expected); }
      catch (e) { box.disabled = false; box.checked = item.done; warn(e); }
    };
    label.append(box);
    const btn = make('button',undefined,'item');
    btn.append(make('strong',item.title));
    if (item.day) btn.append(make('small',item.day === today ? 'Today' : short(item.day),!item.done && item.day < today ? 'late' : ''));
    btn.onclick = () => edit('task',item);
    row.append(label,btn); return row;
  }));
  const n = data.conflicts.length;
  $('conflicts').hidden = n === 0;
  $('conflict-label').textContent = n + (n === 1 ? ' item has conflicting edits' : ' items have conflicting edits');
}
function move(delta) {
  const date = asDate(selected), day = date.getDate();
  date.setDate(1); date.setMonth(date.getMonth()+delta);
  date.setDate(Math.min(day,new Date(date.getFullYear(),date.getMonth()+1,0).getDate()));
  selected = dayKey(date); render();
}
$('prev').onclick = () => move(-1);
$('next').onclick = () => move(1);
$('today').onclick = () => { selected = today = dayKey(new Date()); render(); };
$('finished').onclick = () => { showDone = !showDone; render(); };
$('info').onclick = () => $('about').showModal();
const conflicted = id => data.conflicts.some(c=>c.id === id);
function review(id) {
  const conflict = data.conflicts.find(c=>c.id === id) || data.conflicts[0];
  if (!conflict) { $('resolve').close(); return; }
  $('versions').replaceChildren(...conflict.heads.map(({value}) => {
    const button = make('button',value?.title || 'Keep deleted','version');
    if (value) {
      button.dataset.color = value.color;
      button.append(make('small',[value.day && short(value.day),value.time,value.kind === 'task' ? (value.done?'Completed':'To do') : value.color, value.notes].filter(Boolean).join(' · ')));
    }
    button.onclick = async () => {
      try { await change(conflict.id,value,conflict.heads); }
      catch (e) { $('resolve').close(); warn(e); }
    };
    return button;
  }));
  if (!$('resolve').open) $('resolve').showModal();
}
$('review').onclick = () => review();
for (const color of ['blue','pink','green','gold']) {
  const label = make('label'), input = make('input');
  input.type = 'radio'; input.name = 'color'; input.value = color; input.dataset.color = color;
  input.setAttribute('aria-label',color);
  label.append(input); $('colors').append(label);
}
function edit(kind,item) {
  if (item && conflicted(item.id)) { review(item.id); return; }
  const event = kind === 'event';
  editor = {id:item?.id || crypto.randomUUID(),expected:item ? records[item.id] : [],kind,done:item?.done || false};
  $('edit-title').textContent = (item ? 'Edit ' : 'New ')+kind;
  $('edit-error').textContent = '';
  $('delete').hidden = !item;
  $('title').value = item?.title ?? (event ? '' : quick.value);
  $('date-label').textContent = event ? 'Date' : 'Due date (optional)';
  $('date').value = item?.day ?? (event ? selected : '');
  $('date').required = event;
  $('time-label').hidden = $('colors').hidden = !event;
  $('time').value = item?.time || '';
  $('edit-form').elements.color.value = item?.color || 'blue';
  $('notes').value = item?.notes || '';
  $('editor').showModal(); $('title').focus();
}
$('add-event').onclick = $('first-event').onclick = () => edit('event');
$('task-details').onclick = () => edit('task');
$('quick').onsubmit = async e => {
  e.preventDefault();
  const draft = quick.value, title = draft.trim();
  if (!title || quick.disabled) return;
  quick.disabled = true;
  try {
    await change(crypto.randomUUID(),{kind:'task',title,notes:'',day:'',time:'',color:'blue',done:false},[]);
    quick.value = '';
  } catch (e) { warn(e); }
  finally { quick.disabled = false; quick.focus(); }
};
async function submit(value) {
  if ($('save').disabled) return;
  $('save').disabled = $('delete').disabled = true;
  const current = editor;
  try {
    await change(current.id,value,current.expected);
    if (current !== editor) return;
    if (value?.kind === 'event') { selected = value.day; render(); }
    if (value?.kind === 'task' && !current.expected.length) quick.value = '';
    $('editor').close();
  } catch (e) { $('edit-error').textContent = e instanceof DOMException ? 'Unable to save. Check device storage.' : e.message; }
  finally { $('save').disabled = $('delete').disabled = false; }
}
$('edit-form').onsubmit = e => {
  e.preventDefault();
  const title = $('title').value.trim();
  if (!title) { $('edit-error').textContent = 'Enter a title.'; return; }
  submit({kind:editor.kind,title,day:$('date').value,time:$('time').value,notes:$('notes').value.trim(),
    color:$('edit-form').elements.color.value,done:editor.done});
};
$('delete').onclick = () => $('confirm').showModal();
$('remove').onclick = () => { $('confirm').close(); submit(null); };
function updateToday() {
  const key = dayKey(new Date());
  if (today !== key) { if (selected === today) selected = key; today = key; render(); }
}
async function boot() {
  const native = window.TogetherAndroid;
  db = native ? androidPlanner(native) : await openPlanner();
  const callbacks = {snapshot:() => records, receive:input => update(current=>merge(current,input),true), notify};
  if (native) {
    $('web-info').hidden = true;
    $('native-info').hidden = false;
    sync = pairing(callbacks,'browser-transfer');
    automaticPairing(native,() => run(async () => { show(await db.read()); sync.publish(); }).catch(warn));
  } else sync = pairing(callbacks);
  if ('BroadcastChannel' in window) {
    tabs = new BroadcastChannel('together-nearby-changes');
    tabs.onmessage = () => run(async () => { show(await db.read()); sync.publish(); }).catch(warn);
  }
  show(await db.read());
  document.querySelector('main').inert = false;
  native?.loaded();
  document.addEventListener('visibilitychange',() => {
    if (!document.hidden) {
      updateToday();
      run(async () => {
        const latest = await db.read();
        if (JSON.stringify(latest) !== JSON.stringify(records)) { show(latest); sync.publish(); }
      }).catch(warn);
    }
  });
  setInterval(updateToday,60000);
}
boot().catch(error => { $('sync').disabled = true; warn(error); });
if (window.TogetherAndroid) {
  $('offline').textContent = 'Available offline.';
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./offline.js').then(() => navigator.serviceWorker.ready)
    .then(() => { $('offline').textContent = 'Ready to use offline.'; })
    .catch(() => { $('offline').textContent = 'Offline access unavailable. Open in Chrome and try again.'; });
} else $('offline').textContent = 'Offline access is unavailable in this browser.';
