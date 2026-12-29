import qrcode from './vendor/qrcode.js';
import {createPeer} from './peer.js';
import {decodeSignal} from './signal.js';

export function makeCode(packet) {
  const qr = qrcode(0,'M');
  qr.addData(packet,'Byte');
  qr.make();
  return qr;
}

export function pairing({snapshot,receive,notify}, button = 'sync') {
  const $ = id => document.getElementById(id);
  const dialog = $('pair'), video = $('camera');
  let peer, connected = false, synced = false, cameraRun = 0, attempt = 0, lastError = '';
  function stopCamera() {
    cameraRun++;
    video.srcObject?.getTracks().forEach(t => t.stop());
    video.srcObject = null; video.hidden = true;
  }
  function show(text,buttons,hint='') {
    $('pair-text').textContent = text;
    $('pair-hint').textContent = hint;
    $('sync-error').textContent = '';
    for (const id of ['choices','code','camera','reply','retry','done','disconnect']) $(id).hidden = !buttons.includes(id);
    if ($('code').hidden) $('code').removeAttribute('src');
  }
  function end() {
    attempt++; stopCamera();
    peer?.close(); peer = null; connected = synced = false;
    if (button === 'sync') {
      $('sync-label').textContent = 'Sync phones';
      $('sync').classList.remove('live');
    }
    $('code').removeAttribute('src');
  }
  function fail(error) {
    end();
    lastError = error instanceof DOMException ? 'Couldn’t connect. Check Wi-Fi and local network permissions, then try again.' : error.message;
    show('Sync stopped. Your saved plans are still on this device.',['retry']);
    $('sync-error').textContent = lastError;
    if (!dialog.open) notify('Disconnected. Open Sync phones to pair again.');
  }
  function progress(saved) {
    synced = saved;
    if (button === 'sync') {
      $('sync').classList.add('live');
      $('sync-label').textContent = saved ? 'Synced' : 'Syncing…';
    }
    show(saved ? 'Both phones have saved the latest changes.' : 'Connected. Saving changes on both phones…',
      ['done','disconnect'],button === 'sync' ? 'Keep both apps open. Edits sync automatically until you disconnect.' :
        'Wait for both calendars to finish saving. Closing this window ends the browser transfer.');
  }
  function start() {
    end(); lastError = '';
    show(button === 'sync' ? 'Connect both phones to the same Wi-Fi. Show a code on one phone and scan it on the other. Then scan the reply.' :
      'On the other phone, open Together in Chrome and tap Sync phones. Show a code here, scan it there, then scan the reply here.',
      ['choices'],'Only pair with someone you trust. Both phones will share all events and tasks, including future edits during this session.');
  }
  function begin() {
    if (!window.RTCPeerConnection) throw new Error('Open this page in Chrome on Android to pair.');
    const token = ++attempt;
    peer = createPeer({
      snapshot, receive, progress, error:fail,
      connected() {
        if (token !== attempt) return;
        stopCamera(); connected = true; progress(false);
      }
    });
    return token;
  }
  function display(packet,isReply) {
    const qr = makeCode(packet);
    $('code').src = qr.createDataURL(7,28);
    show(isReply ? 'Show this reply to the first phone. On that phone, tap Scan reply code.' :
      'On the second phone, open Sync phones and tap Scan a code.',
      isReply ? ['code'] : ['code','reply'],'Keep this code private. It expires in three minutes.');
  }
  async function scan(isReply) {
    stopCamera();
    const run = cameraRun;
    const valid = () => cameraRun === run && dialog.open;
    show(isReply ? 'Scan the reply displayed on the second phone.' : 'Scan the code displayed on the first phone.',
      ['camera'],'Camera images are processed here and never saved.');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser.');
      const media = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
      if (!valid()) { media.getTracks().forEach(t=>t.stop()); return; }
      video.srcObject = media;
      await video.play();
      // Keep QR decoding local, including on phones without BarcodeDetector.
      await import('./vendor/jsQR.js');
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d',{willReadFrequently:true});
      const frame = async () => {
        if (!valid()) return;
        try {
          const side = Math.min(video.videoWidth,video.videoHeight);
          if (side && video.readyState >= 2) {
            const size = Math.min(960,side);
            if (canvas.width !== size) canvas.width = canvas.height = size;
            ctx.drawImage(video,(video.videoWidth-side)/2,(video.videoHeight-side)/2,side,side,0,0,size,size);
            const qr = window.jsQR(ctx.getImageData(0,0,size,size).data,size,size,{inversionAttempts:'dontInvert'});
            if (qr) {
              try { decodeSignal(qr.data,isReply ? 'answer' : 'offer'); }
              catch { $('sync-error').textContent = 'Point at the correct Together code.'; setTimeout(frame,250); return; }
              stopCamera();
              show('Connecting to the other phone…',[]);
              const token = isReply ? attempt : begin();
              try {
                if (isReply) await peer.finish(qr.data);
                else {
                  const packet = await peer.answer(qr.data);
                  if (token === attempt && !connected) display(packet,true);
                }
              } catch (error) { if (token === attempt) fail(error); }
              return;
            }
          }
          setTimeout(frame,160);
        } catch { if (valid() || (dialog.open && !connected && !peer)) fail(new Error('Couldn’t read this code. Try again in good light.')); }
      };
      frame();
    } catch { if (valid()) fail(new Error('Allow camera access in Chrome, then try again. Close any other app using the camera.')); }
  }
  $(button).onclick = () => {
    if (button !== 'sync') $('about').close();
    if (connected) progress(synced);
    else if (!lastError) start();
    dialog.showModal();
  };
  $('show-code').onclick = async () => {
    show('Preparing your private code…',[]);
    let token;
    try {
      token = begin();
      const packet = await peer.offer();
      if (token === attempt) display(packet,false);
    } catch (error) { if (token === undefined || token === attempt) fail(error); }
  };
  $('scan-code').onclick = () => scan(false);
  $('reply').onclick = () => scan(true);
  $('retry').onclick = start;
  $('done').onclick = () => dialog.close();
  $('disconnect').onclick = () => { end(); dialog.close(); notify('Disconnected. Plans are saved on this phone.'); };
  dialog.addEventListener('close',() => {
    if (!connected || button !== 'sync') end();
    lastError = '';
  });
  document.addEventListener('visibilitychange',() => {
    if (document.hidden && !connected && dialog.open && (!video.hidden || peer)) {
      end(); start();
    }
  });
  window.addEventListener('pagehide',() => { end(); dialog.close(); });
  return {publish:() => peer?.publish()};
}
