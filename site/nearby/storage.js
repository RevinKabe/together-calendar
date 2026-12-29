import { merge, maxBytes } from './records.js';

const request = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8',{fatal:true});
const context = encoder.encode('together-nearby/v1');
export async function openPlanner(name = 'together-nearby-v1') {
  const opening = indexedDB.open(name,1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('local');
  const db = await request(opening);
  db.onversionchange = () => db.close();
  const read = () => request(db.transaction('local').objectStore('local').get('planner'));
  // Crypto runs outside the transaction. Compare the version before committing
  // so two open tabs cannot accidentally discard one another's changes.
  function commit(expected, replacement) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction('local','readwrite');
      const store = tx.objectStore('local');
      let changed = false;
      const query = store.get('planner');
      query.onsuccess = () => {
        if (query.result?.version !== expected) return;
        store.put(replacement,'planner');
        changed = true;
      };
      tx.oncomplete = () => resolve(changed);
      tx.onabort = () => reject(tx.error || new Error('Storage unavailable.'));
    });
  }
  if (!await read()) {
    const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    await commit(undefined,{key,actor:crypto.randomUUID(),version:0});
  }
  async function load(row) {
    if (!row) throw new Error('Local data was cleared. Reopen Together.');
    if (row.version === 0) return {};
    const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:context},row.key,row.data);
    return merge({}, JSON.parse(decoder.decode(bytes)));
  }
  async function update(transform) {
    for (let attempt=0; attempt<12; attempt++) {
      const row = await read(), records = await load(row);
      const next = transform(records,row.actor);
      const json = JSON.stringify(next);
      if (json === JSON.stringify(records)) return {records,changed:false};
      const bytes = encoder.encode(json);
      if (bytes.length > maxBytes) throw new Error('Calendar is too large to save. Changes were not applied.');
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context},row.key,bytes);
      if (await commit(row.version,{...row,version:row.version+1,iv,data})) return {records:next,changed:true};
    }
    throw new Error('Another tab is saving. Please try again.');
  }
  return {read:async () => load(await read()),update,close:() => db.close()};
}
