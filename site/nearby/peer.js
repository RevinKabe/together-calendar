import {encodeSignal,decodeSignal} from './signal.js';
import {maxBytes} from './records.js';

const label = 'together-v1';
const chunkSize = 16384;
const timeoutMessage = 'Couldn’t connect. Check both phones are on the same Wi-Fi and allow local network access. Guest networks may block pairing.';
async function gather(pc) {
  await pc.setLocalDescription();
  if (pc.iceGatheringState === 'complete') return;
  await new Promise((resolve,reject) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange',check);
      if (pc.signalingState === 'closed') reject(new Error('Pairing ended.'));
      else resolve();
    };
    const check = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const timer = setTimeout(finish,5500);
    pc.addEventListener('icegatheringstatechange',check);
    check();
  });
}

// Ordered, reliable, bounded messages with flow control. Acknowledge a
// snapshot only after the receiving device commits it to local storage.
export function replicate(channel, {snapshot,receive,progress,fail}) {
  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = 65536;
  let active = true, dirty = true, outbound = null, awaiting = false, received = false;
  let incoming = null, used = 0, processing = false;
  function send() {
    if (!active || awaiting || channel.readyState !== 'open') return;
    try {
      if (dirty && !outbound) {
        const bytes = new TextEncoder().encode(JSON.stringify(snapshot()));
        if (bytes.length > maxBytes) throw new Error('Calendar is too large to sync.');
        outbound = {bytes,offset:0};
        dirty = false;
        channel.send('size:'+bytes.length);
      }
      while (outbound && channel.bufferedAmount < 256 * 1024) {
        const {bytes,offset} = outbound;
        const chunk = bytes.subarray(offset,offset+chunkSize);
        channel.send(chunk);
        outbound.offset += chunk.length;
        if (outbound.offset === bytes.length) { outbound = null; awaiting = true; }
      }
    } catch (e) { fail(e); }
  }
  const status = () => progress(received && !processing && !incoming && !outbound && !dirty && !awaiting);
  channel.onbufferedamountlow = send;
  channel.onmessage = async ({data}) => {
    if (!active) return;
    try {
      if (data === 'saved' && awaiting) { awaiting = false; send(); status(); return; }
      if (!processing && !incoming && typeof data === 'string' && /^size:[1-9]\d{0,6}$/.test(data)) {
        const length = Number(data.slice(5));
        if (length <= maxBytes) {
          incoming = new Uint8Array(length); used = 0; status(); return;
        }
      }
      if (!incoming || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > chunkSize ||
          used + data.byteLength > incoming.length) throw new Error('Unexpected sync data.');
      incoming.set(new Uint8Array(data),used);
      used += data.byteLength;
      if (used === incoming.length) {
        processing = true;
        const records = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(incoming));
        incoming = null;
        await receive(records);
        if (!active) return;
        processing = false; received = true;
        channel.send('saved'); status();
      }
    } catch (e) { if (active) fail(e); }
  };
  send();
  return {
    publish() { if (active) { dirty = true; status(); send(); } },
    stop() { active = false; incoming = outbound = null; channel.onmessage = channel.onbufferedamountlow = null; }
  };
}
export function createPeer(callbacks) {
  const pc = new RTCPeerConnection({iceServers:[]});
  let session, channel, stream, timer, ended = false;
  function close() {
    ended = true; clearTimeout(timer); stream?.stop();
    channel?.close(); pc.close();
  }
  function fail(error) {
    if (ended) return;
    close(); callbacks.error(error);
  }
  function deadline(ms,message) {
    clearTimeout(timer);
    timer = setTimeout(() => fail(new Error(message)),ms);
  }
  function attach(dc) {
    if (ended || channel || dc.label !== label) { dc.close(); return; }
    channel = dc;
    dc.onclose = () => fail(new Error('The other phone disconnected. Pair again to resume syncing.'));
    dc.onerror = () => fail(new Error('Connection interrupted. Pair again to resume syncing.'));
    const open = () => {
      if (ended || stream) return;
      clearTimeout(timer);
      callbacks.connected();
      stream = replicate(dc,{...callbacks,fail});
    };
    dc.onopen = open;
    if (dc.readyState === 'open') open();
  }
  pc.onconnectionstatechange = () => {
    if (['closed','failed','disconnected'].includes(pc.connectionState)) fail(new Error(stream ? 'Connection lost. Pair again to sync.' : timeoutMessage));
  };
  deadline(180000,'The pairing code expired. Start a new session.');
  return {
    async offer() {
      session = crypto.randomUUID().replaceAll('-','');
      attach(pc.createDataChannel(label));
      await gather(pc);
      return encodeSignal(pc.localDescription,session);
    },
    async answer(packet) {
      const offer = decodeSignal(packet,'offer');
      session = offer.session;
      pc.ondatachannel = event => attach(event.channel);
      await pc.setRemoteDescription(offer.description);
      await gather(pc);
      return encodeSignal(pc.localDescription,session);
    },
    async finish(packet) {
      const reply = decodeSignal(packet,'answer',session);
      deadline(25000,timeoutMessage);
      await pc.setRemoteDescription(reply.description);
    },
    publish() { stream?.publish(); }, close
  };
}
