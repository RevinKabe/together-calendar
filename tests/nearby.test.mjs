import test from 'node:test';
import assert from 'node:assert/strict';
import {monthGrid,asDate,dayKey,view,merge,revise,maxBytes} from '../site/nearby/records.js';
import {encodeSignal,decodeSignal,localHost} from '../site/nearby/signal.js';
import {replicate} from '../site/nearby/peer.js';
const a = crypto.randomUUID(), b = crypto.randomUUID(), id = crypto.randomUUID();
const value = {kind:'task',title:'Tea',day:'',time:'',notes:'',color:'blue',done:false};
const original = revise({},a,id,value,[]);
const change = (current,actor,patch) => revise(current,actor,id,patch && {...value,...patch},current[id]);

test('Offline changes converge regardless of device clocks, replay, or the order of pairing', () => {
  const x = change(original,a,{title:'A'}), y = change(original,b,{title:'B'});
  const both = merge(x,y);
  assert.deepEqual(both,merge(y,x));
  assert.deepEqual(merge(both,x),both);
  assert.deepEqual(merge(both,original),both);
  assert.equal(view(both).conflicts.length,1);
  const resolved = change(both,b,{title:'B'});
  assert.deepEqual(merge(both,resolved),resolved);
  assert.deepEqual(merge(resolved,x),resolved);
  assert.equal(view(resolved).conflicts.length,0);
  assert.throws(()=>revise(both,a,id,value,x[id]),/changed/);
});
test('Deletion cannot resurrect stale data, and a concurrent edit can still be recovered', () => {
  const removed = change(original,b,null);
  assert.equal(view(merge(removed,original)).tasks.length,0);
  assert.ok(!JSON.stringify(removed).includes('Tea'));
  const both = merge(removed,change(original,a,{title:'Cocoa'}));
  assert.equal(view(both).conflicts.length,1);
  assert.equal(view(both).tasks[0].title,'Cocoa');
  const resolved = change(both,a,null);
  assert.deepEqual(merge(resolved,both),resolved);
  assert.deepEqual(view(resolved).tasks,[]);
});
test('Equal concurrent edits need no user choice and later edits supersede both', () => {
  const both = merge(change(original,a,{done:true}),change(original,b,{done:true}));
  assert.equal(view(both).conflicts.length,0);
  assert.equal(view(both).tasks.length,1);
  const reopened = change(both,a,{done:false});
  assert.equal(view(merge(both,reopened)).tasks[0].done,false);
});
test('Malformed remote records cannot partially apply or replace a local version', () => {
  const fake = structuredClone(original);
  fake[id][0].value.title = 'Replaced';
  assert.throws(()=>merge(original,fake));
  assert.throws(()=>merge(original,{[crypto.randomUUID()]:[{clock:{[a]:1},value:{...value,day:'2025-02-29'}}]}));
  assert.throws(()=>merge(original,JSON.parse('{"__proto__":[]}')));
  assert.equal(view(original).tasks[0].title,'Tea');
});
test('Month grid includes precisely the full Monday-to-Sunday weeks in the month', () => {
  for (const [month,first,last,count] of [['2027-02','2027-02-01','2027-02-28',28],['2028-02','2028-01-31','2028-03-05',35],['2026-08','2026-07-27','2026-09-06',42]]) {
    const grid = monthGrid(asDate(month+'-15'));
    assert.equal(dayKey(grid[0]),first); assert.equal(dayKey(grid.at(-1)),last);
    assert.equal(grid.length,count);
  }
});
const sid = 'cd'.repeat(16);
const sdp = ['a=ice-ufrag:abcd','a=ice-pwd:'+'Q'.repeat(24),'a=fingerprint:sha-256 '+Array(32).fill('AB').join(':'),'a=setup:actpass',
  'a=candidate:1 1 udp 100 192.168.10.3 50000 typ host',
  'a=candidate:2 1 udp 100 203.0.113.1 50001 typ host',
  'a=candidate:3 1 udp 100 10.1.1.1 50000 typ relay',
  'a=candidate:4 1 udp 100 10.1.1.2 50000 typ srflx',
  'a=candidate:5 1 udp 100 example-1.local 50001 typ host'].join('\r\n');
test('Pairing restricts SDP to local host candidates and the expected session and direction', () => {
  const qr = encodeSignal({sdp,type:'offer'},sid);
  const result = decodeSignal(qr,'offer',sid);
  assert.match(result.description.sdp,/192\.168\.10\.3/);
  assert.match(result.description.sdp,/example-1\.local/);
  assert.doesNotMatch(result.description.sdp,/relay|srflx|203\.0\.113|10\.1\.1/);
  assert.throws(()=>decodeSignal(qr,'answer',sid));
  assert.throws(()=>decodeSignal(qr,'offer','ab'.repeat(16)));
  for (const host of ['example.com','127.0.0.1','192.168.1.22\r\na=ice-options:trickle','8.8.8.8','172.32.0.1','::1','::ffff:8.8.8.8','2001:db8::1','192.168.0.999']) {
    assert.equal(localHost(host),false);
    const forged = JSON.parse(qr); forged[7][0][0] = host;
    assert.throws(()=>decodeSignal(JSON.stringify(forged),'offer'));
  }
  for (const host of ['phone.local','10.1.1.2','172.31.0.1','192.168.2.1','fd00::7','fe80::2']) assert.equal(localHost(host),true);
  assert.throws(()=>encodeSignal({sdp:sdp.split('a=candidate:')[0],type:'offer'},sid),/No local/);
});
test('Split transfers wait for durable acknowledgement and coalesce new edits while blocked', async () => {
  const packets=[], progress=[];
  const dc={readyState:'open',bufferedAmount:0,send:m=>packets.push(m)};
  let release, current = {title:'🌻'.repeat(8000)};
  const hold = new Promise(resolve=>{release=resolve;});
  const session=replicate(dc,{snapshot:()=>current, receive:()=>hold, progress:s=>progress.push(s), fail:assert.fail});
  assert.equal(packets.length,3);
  assert.ok(packets.slice(1).every(p=>p.length<=16384));
  await dc.onmessage({data:'size:2'});
  const pending = dc.onmessage({data:new TextEncoder().encode('{}').buffer});
  current = {title:'Intermediate'}; session.publish();
  current = {title:'Latest'}; session.publish();
  assert.equal(packets.length,3);
  release(); await pending;
  assert.equal(packets.pop(),'saved');
  await dc.onmessage({data:'saved'});
  assert.deepEqual(JSON.parse(new TextDecoder().decode(packets.at(-1))),current);
  assert.ok(!progress.includes(true));
  await dc.onmessage({data:'saved'});
  assert.equal(progress.at(-1),true);
  session.stop();
});
test('Unexpected lengths and oversized sync frames are rejected before writes', async () => {
  const dc={readyState:'open',bufferedAmount:0,send:()=>{}};
  const errors = [];
  const session = replicate(dc,{snapshot:()=>({}),receive:assert.fail,progress:()=>{},fail:e=>errors.push(e)});
  await dc.onmessage({data:'size:'+(maxBytes+1)});
  await dc.onmessage({data:'size:10'});
  await dc.onmessage({data:new ArrayBuffer(11)});
  assert.equal(errors.length,2);
  session.stop();
});
