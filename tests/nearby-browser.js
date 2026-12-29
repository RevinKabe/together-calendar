import {createPeer} from '/nearby/peer.js';
import {openPlanner} from '/nearby/storage.js';
import {revise,merge,view} from '/nearby/records.js';
import {makeCode} from '/nearby/pair.js';
import '/nearby/vendor/jsQR.js';
const status = document.getElementById('status');
const log = msg => status.textContent += '\n' + msg;
function assert(ok,msg) {
  if (!ok) throw new Error(msg);
  log('PASS ' + msg);
}
async function scan(packet) {
  const img = new Image();
  img.src = makeCode(packet).createDataURL(7,28);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 550;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img,0,0,550,550);
  const decoded = window.jsQR(ctx.getImageData(0,0,550,550).data,550,550,{inversionAttempts:'dontInvert'});
  assert(decoded?.data === packet,'QR image recovery');
  return decoded.data;
}
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
let failure;
async function until(check) {
  for (let n=0; n<250; n++) {
    if (failure) throw failure;
    if (check()) return;
    await pause(80);
  }
  throw new Error('Timed out waiting for both peers.');
}
const key = crypto.randomUUID();
const first = crypto.randomUUID(), second = crypto.randomUUID();
const task = {title:'Fictional test',kind:'task',day:'',time:'',notes:'',color:'pink',done:false};
const event = {...task,kind:'event',title:'Test event',day:'2028-02-29',time:'15:45'};
const names = [0,1].map(n => 'test-only-nearby-' + key + n);
const stores = [], peers = [], records = [{},{}], saved = [false,false];
async function write(n,id,value) {
  const row = await stores[n].update((all,actor) => revise(all,actor,id,value,all[id]||[]));
  records[n] = row.records;
  peers[n]?.publish();
}
async function pair() {
  saved.fill(false);
  for (const n of [0,1]) {
    peers[n] = createPeer({
      snapshot:() => records[n],
      async receive(incoming) {
        records[n] = (await stores[n].update(all=>merge(all,incoming))).records;
      },
      connected:() => log('Connected peer '+(n+1)),
      progress:ok => saved[n] = ok,
      error:e => {failure = e;}
    });
  }
  const offer = await scan(await peers[0].offer());
  const answer = await scan(await peers[1].answer(offer));
  await peers[0].finish(answer);
  await until(() => saved.every(Boolean));
}
function disconnect() { for (const peer of peers) peer.close(); peers.length=0; }
try {
  for (const name of names) stores.push(await openPlanner(name));
  await write(0,first,event); await write(1,second,task);
  assert(!records[0][second] && !records[1][first],'Independent initial data');
  await pair();
  assert(records.every(r => r[first] && r[second]),'Two-way merge');
  await write(0,second,{...task,done:true});
  await until(() => saved.every(Boolean) && view(records[1]).tasks[0].done);
  assert(view(await stores[1].read()).tasks[0].done,'Remote completion persisted');
  await write(1,first,null);
  await until(() => saved.every(Boolean) && !view(records[0]).events.length);
  assert(!view(await stores[0].read()).events.length,'Remote removal persisted');
  disconnect();
  await write(0,second,{...task,title:'A'}); await write(1,second,{...task,title:'B'});
  await pair();
  assert(records.every(r=>view(r).conflicts.length === 1),'Conflicting offline edits retained after reconnecting');
  await write(1,second,{...task,title:'B'});
  await until(() => saved.every(Boolean) && !view(records[0]).conflicts.length);
  assert(view(records[0]).tasks[0].title === 'B','Conflict resolution synced');
  disconnect();
  stores[0].close(); stores[0] = await openPlanner(names[0]);
  assert(view(await stores[0].read()).tasks[0].title === 'B','Encrypted data survived reopen');
  log('ALL PASSED');
} catch (error) { log('FAIL ' + error.message); }
finally {
  disconnect();
  stores.forEach(s=>s.close());
  names.forEach(name => indexedDB.deleteDatabase(name));
}
