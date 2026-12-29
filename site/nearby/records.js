// An item is a set of concurrent revisions. Only a deliberate edit that has
// seen a revision can supersede it. Deleted items retain clocks, not content.
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const invalid = () => { throw new Error('Invalid calendar data. No changes were saved.'); };
export const maxBytes = 8 * 1024 * 1024;
export const dayKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part,i) => String(part).padStart(i ? 2 : 4, '0')).join('-');
export const asDate = key => new Date(key + 'T12:00:00');
const validDate = day => typeof day === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(day) && dayKey(asDate(day)) === day;
export function monthGrid(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  const offset = (d.getDay() + 6) % 7;
  const length = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return Array.from({length: Math.ceil((length + offset) / 7) * 7},
    (_,i) => new Date(d.getFullYear(), d.getMonth(), 1 + i - offset, 12));
}
function cleanValue(v) {
  if (v === null) return null;
  if (!v || typeof v.title !== 'string' || !v.title.trim() || v.title.length > 160 ||
      typeof v.notes !== 'string' || v.notes.length > 2000 ||
      !['event','task'].includes(v.kind) || (!validDate(v.day) && !(v.kind === 'task' && v.day === '')) ||
      typeof v.time !== 'string' || (v.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) ||
      typeof v.done !== 'boolean' || !['blue','pink','green','gold'].includes(v.color) ||
      (v.kind === 'event' ? v.done : !!v.time)) invalid();
  return {kind:v.kind, title:v.title.trim(), day:v.day, time:v.time, notes:v.notes, color:v.color, done:v.done};
}
function cleanRevision(r) {
  if (!r || !r.clock || typeof r.clock !== 'object' || Array.isArray(r.clock)) invalid();
  const keys = Object.keys(r.clock).sort();
  if (!keys.length || keys.length > 128 || keys.some(k => !uuid.test(k) ||
      !Number.isSafeInteger(r.clock[k]) || r.clock[k] < 1 || r.clock[k] > 1e12)) invalid();
  return {clock:Object.fromEntries(keys.map(k => [k, r.clock[k]])), value:cleanValue(r.value)};
}
const covers = (a,b) => Object.entries(b.clock).every(([k,n]) => a.clock[k] >= n);
function union(left, right) {
  const heads = [...left];
  for (const raw of right) {
    const next = cleanRevision(raw);
    const known = heads.find(r => covers(r, next));
    if (known) {
      if (covers(next, known) && JSON.stringify(next.value) !== JSON.stringify(known.value)) invalid();
      continue;
    }
    for (let i = heads.length - 1; i >= 0; i--) if (covers(next,heads[i])) heads.splice(i,1);
    heads.push(next);
  }
  if (heads.length > 16) invalid();
  return heads.sort((a,b) => {
    const x = JSON.stringify(a.clock), y = JSON.stringify(b.clock);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}
export function merge(current, incoming) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) invalid();
  const result = {...current};
  for (const [id, heads] of Object.entries(incoming)) {
    if (!uuid.test(id) || !Array.isArray(heads) || !heads.length || heads.length > 16) invalid();
    result[id] = union(current[id] || [], heads);
  }
  return result;
}
export function revise(records, actor, id, value, expected) {
  const heads = records[id] || [];
  if (JSON.stringify(heads) !== JSON.stringify(expected)) {
    throw new Error('This item changed. Close and reopen it to see the latest version.');
  }
  const clock = {};
  for (const head of heads) for (const [key,n] of Object.entries(head.clock)) clock[key] = Math.max(clock[key] || 0,n);
  clock[actor] = (clock[actor] || 0) + 1;
  return merge(records, {[id]:[{clock,value}]});
}
export function view(records) {
  const events = [], tasks = [], conflicts = [];
  for (const [id,heads] of Object.entries(records)) {
    const value = heads.find(h => h.value)?.value;
    if (!value) continue;
    if (heads.some(r => JSON.stringify(r.value) !== JSON.stringify(value))) conflicts.push({id,heads});
    (value.kind === 'event' ? events : tasks).push({...value,id});
  }
  return {events,tasks,conflicts};
}
