import {makeCode} from './pair.js';
import {merge} from './records.js';

// The Android service owns the database even while the screen is off.
// Retry a concurrent write against the latest snapshot. The editor keeps
// its original revision so this cannot silently overwrite a remote edit.
export function androidPlanner(bridge) {
  const load = () => {
    const row = JSON.parse(bridge.read());
    row.records = merge({},row.records);
    return row;
  };
  return {
    read:async () => load().records,
    async update(transform) {
      for (let i=0;i<8;i++) {
        const {records,version,actor} = load();
        const next = transform(records,actor);
        const json = JSON.stringify(next);
        if (json===JSON.stringify(records)) return {records,changed:false};
        const outcome = bridge.write(String(version),json);
        if (outcome===1) return {records:next,changed:true};
        if (outcome===-1) throw new Error('Couldn’t save this change. Check phone storage and calendar size.');
      }
      throw new Error('Another change arrived. Please try again.');
    }
  };
}
export function automaticPairing(bridge,reload) {
  const $ = id=>document.getElementById(id);
  const dialog=$('automatic'), video=$('scanner'), qr=$('invite');
  let previous='', revision, mode='', scan=0, previousCode='';
  function stop() {
    scan++;
    video.srcObject?.getTracks().forEach(track=>track.stop());
    video.srcObject=null; video.hidden=true;
  }
  function display(text,actions,hint='') {
    $('auto-message').textContent=text;
    $('auto-hint').textContent=hint;
    $('auto-actions').replaceChildren(...actions.map(([label,action,style='soft'])=>{
      const btn=document.createElement('button');
      btn.className=style; btn.textContent=label;
      btn.onclick=()=>choose(action);
      return btn;
    }));
  }
  function refresh(force=false) {
    const raw=bridge.status(), state=JSON.parse(raw);
    if (revision !== undefined && state.version !== revision) reload();
    revision=state.version;
    if (!force && previous===raw) return;
    previous=raw;
    const {paired,paused,invite,pending}=state;
    const synced=state.state==='synced', busy=state.state==='syncing', wifi=state.state==='wifi';
    $('sync-label').textContent=paused?'Paused':synced?'Synced':busy?'Syncing…':paired?'Paired':'Sync phones';
    $('sync').classList.toggle('live',synced||busy);
    if (!dialog.open || mode==='scan' || mode==='forget' || mode==='error') return;
    qr.hidden=true;
    if (state.state==='error' || state.state==='expired') {
      display(state.state==='expired'?'Pairing expired. Start again with a fresh code.':'Sync could not start. Check Wi-Fi and reopen Together.',
        [[paired?'Resume sync':'Start over',paired?'resume':'cancel']]);
    } else if (paired) {
      mode='';
      display(paused?'Automatic sync is paused. Your pairing is saved.':synced?'Both phones have saved the latest changes.':
        busy?'Saving changes on both phones…':wifi?'Paired. Waiting for Wi-Fi.':'Paired. Looking for the other phone on this Wi-Fi.',
        [['Back to calendar','close','primary'],[paused?'Resume sync':'Pause sync',paused?'resume':'pause'],['Forget phone','forget','danger']],
        'Sync runs while the Android service is active on both phones. Guest Wi-Fi and network isolation can prevent a connection.');
    } else if (pending || mode==='join') {
      display(wifi?'Join the same Wi-Fi on both phones.':'Finding the first phone on Wi-Fi…',[['Cancel','cancel']],'Keep both phones nearby until pairing finishes.');
    } else if (mode==='invite' || invite) {
      if (invite && !wifi) {
        if (previousCode!==invite) { qr.src=makeCode(invite).createDataURL(7,28); previousCode=invite; }
        qr.hidden=false;
        display('On the other Android phone, open Sync phones and tap Scan a code.',[['Cancel','cancel']],
          'Keep this one-time code private. It expires in three minutes.');
      } else display(wifi?'Join Wi-Fi to show your code.':'Preparing the pairing code…',[['Cancel','cancel']]);
    } else {
      display('Connect both Android phones to the same Wi-Fi. Show a code on one and scan it on the other.',
        [['Show my code','invite','primary'],['Scan a code','scan']],
        'Pair once to automatically share all events and tasks over Wi-Fi. Android will run a sync service with a notification. You can pause or forget the phone here.');
    }
  }
  function error(text) {
    stop(); mode='error'; qr.hidden=true;
    display(text,[['Try again','cancel']]);
  }
  async function camera() {
    const run=++scan;
    display('Scan the code shown in Together on the other Android phone.',[['Cancel','cancel']],'The camera is used only for this scan.');
    video.hidden=false;
    try {
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
      if (run!==scan) { media.getTracks().forEach(t=>t.stop()); return; }
      video.srcObject=media; await video.play();
      await import('./vendor/jsQR.js');
      const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
      const read=()=>{
        if (run!==scan) return;
        try {
          const side=Math.min(video.videoWidth,video.videoHeight), size=Math.min(side,900);
          if (side && video.readyState>=2) {
            if (canvas.width!==size) canvas.width=canvas.height=size;
            ctx.drawImage(video,(video.videoWidth-side)/2,(video.videoHeight-side)/2,side,side,0,0,size,size);
            const found=window.jsQR(ctx.getImageData(0,0,size,size).data,size,size,{inversionAttempts:'dontInvert'});
            if (found) {
              if (bridge.action('join',found.data)) { stop(); mode='join'; refresh(true); return; }
              $('auto-message').textContent='Use the code from the other Android app. Browser codes are different.';
            }
          }
          setTimeout(read,180);
        } catch { error('Couldn’t read this code. Try again in good light.'); }
      };
      read();
    } catch { if (run===scan) error('Allow camera access for Together, then try again.'); }
  }
  function choose(action) {
    stop();
    if (action==='close') { dialog.close(); return; }
    if (action==='forget') {
      mode='forget';
      display('Forget this phone? Both calendars will keep their saved plans. Pairing again requires a new scan.',
        [['Keep paired','back'],['Forget phone','confirm','danger']]);
      return;
    }
    mode=action==='invite'||action==='scan'?action:'';
    if (action==='scan') { camera(); return; }
    if (action!=='back' && !bridge.action(action==='confirm'?'forget':action,'')) {
      error('Couldn’t change sync settings. Please try again.'); return;
    }
    refresh(true);
  }
  $('sync').onclick=()=>{ mode=''; dialog.showModal(); refresh(true); };
  dialog.addEventListener('close',()=>{
    stop(); qr.hidden=true; qr.removeAttribute('src'); previousCode='';
    if (mode==='invite'||mode==='join') bridge.action('cancel','');
    mode='';
  });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && mode==='scan' && video.srcObject) { stop(); mode=''; }
    if (!document.hidden) refresh(true);
  });
  refresh(true);
  setInterval(()=>{if (!document.hidden) refresh();},1200);
}
