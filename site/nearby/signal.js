// Exchange the minimum needed for one WebRTC data channel. Never accept
// arbitrary SDP from a QR code or advertise public, server or relay candidates.
const bad = () => { throw new Error('That isn’t the expected Together code. Try scanning again.'); };
export function localHost(host) {
  if (typeof host !== 'string') return false;
  if (/^[a-z0-9][a-z0-9-]{0,62}\.local$/i.test(host)) return true;
  if (/^(?:fc[0-9a-f]{2}|fd[0-9a-f]{2}|fe[89ab][0-9a-f]):[a-f0-9:]+$/i.test(host)) {
    try { return new URL('http://[' + host + ']/').hostname.length > 2; } catch { return false; }
  }
  const ip = host.split('.');
  if (ip.length !== 4 || ip.some(s => !/^(?:0|[1-9]\d{0,2})$/.test(s) || +s > 255)) return false;
  const [a,b] = ip.map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}
export function encodeSignal(description, session) {
  const {sdp,type} = description;
  const field = name => sdp.split(/\r?\n/).find(line => line.startsWith('a='+name+':'))?.slice(name.length+3);
  const candidates = [];
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=candidate:')) continue;
    const [,component,protocol,priority,host,port,typ,kind] = line.split(' ');
    if (component !== '1' || protocol.toLowerCase() !== 'udp' || typ !== 'typ' ||
        kind !== 'host' || !localHost(host)) continue;
    if (!candidates.some(c => c[0] === host && c[1] === Number(port))) candidates.push([host,+port,+priority]);
  }
  if (!candidates.length) throw new Error('No local connection found. Join the same Wi-Fi, allow local network access and try again.');
  const packet = JSON.stringify(['together-1',type,session,field('ice-ufrag'),field('ice-pwd'),
    field('fingerprint')?.replace(/^sha-256 /i,'').replaceAll(':',''),field('setup'),candidates.slice(0,6)]);
  decodeSignal(packet,type,session);
  return packet;
}
export function decodeSignal(packet, expectedType, expectedSession) {
  if (typeof packet !== 'string' || packet.length > 1200) bad();
  let payload;
  try { payload = JSON.parse(packet); } catch { bad(); }
  if (!Array.isArray(payload) || payload.length !== 8) bad();
  const [tag,type,session,user,pass,hash,setup,candidates] = payload;
  if (![tag,type,session,user,pass,hash,setup].every(s => typeof s === 'string') ||
      tag !== 'together-1' || type !== expectedType || !['offer','answer'].includes(type) ||
      !/^[a-f0-9]{32}$/.test(session) || (expectedSession && expectedSession !== session) ||
      !/^[a-zA-Z0-9+/]{4,64}$/.test(user) || !/^[a-zA-Z0-9+/]{22,128}$/.test(pass) ||
      !/^[0-9a-f]{64}$/i.test(hash) || (type === 'offer' ? setup !== 'actpass' : !['active','passive'].includes(setup)) ||
      !Array.isArray(candidates) || !candidates.length || candidates.length > 6) bad();
  const lines = ['v=0','o=- 1 1 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel','c=IN IP4 0.0.0.0','a=mid:0',
    'a=ice-ufrag:'+user,'a=ice-pwd:'+pass,'a=fingerprint:sha-256 '+hash.match(/../g).join(':'),
    'a=setup:'+setup,'a=sctp-port:5000','a=max-message-size:65536'];
  candidates.forEach((c,i) => {
    if (!Array.isArray(c) || c.length !== 3 || !localHost(c[0]) || !Number.isInteger(c[1]) ||
        c[1] < 1024 || c[1] > 65535 || !Number.isInteger(c[2]) || c[2] < 1 || c[2] > 2147483647) bad();
    lines.push('a=candidate:'+(i+1)+' 1 udp '+c[2]+' '+c[0]+' '+c[1]+' typ host');
  });
  return {session, description:{type,sdp:lines.join('\r\n')+'\r\na=end-of-candidates\r\n'}};
}
