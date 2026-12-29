import test from 'node:test';
import assert from 'node:assert/strict';
import {androidPlanner} from '../site/nearby/android.js';
import {makeCode} from '../site/nearby/pair.js';
import {revise, view} from '../site/nearby/records.js';

const actor = crypto.randomUUID(), other = crypto.randomUUID();
const value = {kind:'task',title:'Tea',day:'',time:'',notes:'',color:'blue',done:false};

function fixture() {
  const id = crypto.randomUUID();
  let version = 0, records = {};
  const bridge = {
    read:() => JSON.stringify({actor,version,records}),
    write(expected,data) {
      if (String(version) !== expected) return 0;
      records = JSON.parse(data);
      version++;
      return 1;
    }
  };
  return {id, db:androidPlanner(bridge), bridge, arrive() {
    records=revise(records,other,id,{...value,title:'Milk'},records[id] ?? []);
    version++;
  }};
}
test('An Android save racing a background update keeps both tasks', async () => {
  const {db,arrive} = fixture();
  let attempts = 0;
  const result = await db.update((records,key) => {
    if (!attempts++) arrive();
    return revise(records,key,crypto.randomUUID(),value,[]);
  });
  assert.equal(attempts,2);
  assert.deepEqual(result.records,await db.read());
  assert.deepEqual(view(result.records).tasks.map(t=>t.title).sort(),['Milk','Tea']);
  assert.equal((await db.update(current=>current)).changed,false);
});
test('A stale Android editor cannot overwrite the paired phone’s change', async () => {
  const {db,id,arrive} = fixture();
  await assert.rejects(db.update((records,key) => {
    arrive();
    return revise(records,key,id,value,[]);
  }),/changed/);
  assert.equal(view(await db.read()).tasks[0].title,'Milk');
});
test('A failed Android storage write is reported to the editor', async () => {
  const {db,id,bridge} = fixture();
  bridge.write=()=>-1;
  await assert.rejects(db.update((records,key)=>revise(records,key,id,value,[])),/storage/);
  assert.deepEqual(await db.read(),{});
});
test('The bundled scanner can read a one-scan Android invitation', async () => {
  const packet = JSON.stringify({type:'together-android-1',server:'x'.repeat(43),ticket:'y'.repeat(43),address:'192.168.10.100',port:48756});
  const qr = makeCode(packet);
  assert.match(qr.createDataURL(7,28),/^data:image\/gif/);
  const count=qr.getModuleCount(), size=(count+8)*5;
  const data = new Uint8ClampedArray(size*size*4).fill(255);
  for (let y=0;y<count*5;y++) for (let x=0;x<count*5;x++) {
    if (qr.isDark(Math.floor(y/5),Math.floor(x/5))) {
      const i=((y+20)*size+x+20)*4;
      data.fill(0,i,i+3);
    }
  }
  globalThis.self = globalThis;
  try {
    await import('../site/nearby/vendor/jsQR.js');
    assert.equal(globalThis.jsQR(data,size,size,{inversionAttempts:'dontInvert'}).data,packet);
  } finally { delete globalThis.self; delete globalThis.jsQR; }
});
