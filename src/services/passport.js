import { COMMUNITY } from './hqAccess.js';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';

const resolve = createRequire(import.meta.url).resolve;
for (const [font, alias] of [['barlow-condensed','DisplayHQ'], ['space-grotesk','BodyHQ'], ['ibm-plex-mono','MonoHQ']]) {
  const path = resolve('@fontsource/' + font + '/files/' + font + '-latin-700-normal.woff2');
  if (!GlobalFonts.registerFromPath(path, alias)) throw new Error('Failed to load ' + font);
}

export function playerCode(guildId, id) {
  const hex = createHash('sha256').update(guildId + '/' + id).digest('hex').slice(0, 10).toUpperCase();
  return hex.slice(0,5) + '-' + hex.slice(5);
}

export async function renderPassport({ name, code, joined, avatar, count, badge = 'ROOKIE' }) {
  const canvas = createCanvas(1200, 540);
  const ctx = canvas.getContext('2d');
  const ink = '#0d0c1c', mint = '#c4ff54', frost = '#f8f7ff', lilac = '#bfb2ff';
  const rect = (x,y,w,h,c) => { ctx.fillStyle = c; ctx.fillRect(x,y,w,h); };
  function text(str,x,y,size,color,font='MonoHQ',max=1200) {
    ctx.font = size + 'px "' + font + '"';
    ctx.fillStyle = color;
    ctx.fillText(str,x,y,max);
  }
  function line(x,y,u,v,c,width=1) {
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(u,v);
    ctx.lineWidth = width; ctx.strokeStyle = c; ctx.stroke();
  }
  function circle(x,y,r,c) {
    ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); ctx.fillStyle = c; ctx.fill();
  }
  ctx.beginPath(); ctx.roundRect(0,0,1200,540,32); ctx.clip();
  const gradient = ctx.createLinearGradient(0,0,1000,500);
  gradient.addColorStop(0,'#342469'); gradient.addColorStop(0.55,'#17132e'); gradient.addColorStop(1,ink);
  rect(0,0,1200,540,gradient);
  for (let i=0;i<70;i++) {
    ctx.beginPath();
    ctx.ellipse(200,275,158+i*2.2,112+i*1.5,i*0.055,0,Math.PI*2);
    ctx.strokeStyle='#9881ff58'; ctx.lineWidth=1.1; ctx.stroke();
  }
  const veil = ctx.createLinearGradient(350,0,490,0);
  veil.addColorStop(0,'#17132e00'); veil.addColorStop(1,'#17132e');
  rect(350,99,140,359,veil);
  rect(490,99,550,359,'#17132e');
  rect(0,0,1040,99,ink); rect(0,458,1040,82,ink);
  line(0,99,1040,99,'#8375b8'); line(0,458,1040,458,'#8375b8');
  // Pixel K and card heading
  for (const [i,row] of ['110011','110110','111100','111100','110110','110011'].entries()) {
    [...row].forEach((bit,j)=>{ if (bit==='1') rect(45+j*7,29+i*7,7,7,mint); });
  }
  text('KITSOS HQ',105,64,40,frost,'BodyHQ');
  text('GAMING PASSPORT',695,64,43,lilac,'DisplayHQ',306);
  circle(203,278,143,mint); circle(203,278,139,ink);
  ctx.save(); circle(203,278,129,'#7954f9'); ctx.clip();
  let photo;
  if (avatar) {
    try { photo = await loadImage(avatar); } catch { /* Keep the pixel mascot. */ }
  }
  if (photo) ctx.drawImage(photo,74,149,258,258);
  else {
    const art=['00100000100','00010001000','00111111100','01111111110','11100100111','11111111111','10111111101','10100000101','00011011000'];
    art.forEach((row,i)=>[...row].forEach((bit,j)=>{
      if(bit==='1') rect(115+j*16,206+i*16,16,16,frost);
    }));
  }
  ctx.restore();
  ctx.beginPath(); ctx.roundRect(122,388,162,42,21); ctx.fillStyle = mint; ctx.fill();
  ctx.textAlign = 'center';
  text(badge,203,417,23,ink);
  ctx.textAlign = 'left';
  text('PLAYER',405,161,22,lilac);
  const safeName = String(name).replace(/[^ -~À-ÿ]/gu,'').trim() || 'Player';
  let size = 82;
  while (size > 40) {
    ctx.font = size + 'px "BodyHQ"';
    if (ctx.measureText(safeName).width <= 588) break;
    size -= 2;
  }
  text(safeName,401,246,size,frost,'BodyHQ',594);
  line(405,277,991,277,'#52466f',2);
  text('PLAYER ID',405,326,21,lilac);
  text('JOINED  /  UTC',734,326,21,lilac);
  text(code,405,377,36,mint);
  const date = new Date(joined).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).toUpperCase();
  text(date,734,377,34,frost,'BodyHQ',260);
  circle(54,498,8,mint); text('LOBBY  /  ' + count + ' MEMBERS',79,506,23,frost);
  text('PLAY  +  CONNECT  +  COMPETE',618,506,23,lilac);
  rect(1040,0,160,540,mint);
  for(let y=7;y<540;y+=18) rect(1039,y,3,9,ink);
  ctx.save(); ctx.translate(1040,540); ctx.rotate(-Math.PI/2);
  // Decorative stripes only. No credential or personal data is encoded.
  for(let x=43,i=0;x<497;i++) {
    const w=[3,7,2,5,2,2,9,4,3,5,1][i%11];
    rect(x,37,w,60,ink); x+=w+3+(i%3);
  }
  text('K H Q    /    ' + code,49,130,22,ink);
  ctx.restore();
  return canvas.encode('png');
}

export async function passportFor(member) {
  const { guild, user } = member;
  let avatar;
  try {
    const url = member.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true });
    const response = await fetch(url,{signal:AbortSignal.timeout(3500),redirect:'error'});
    if (response.ok && response.headers.get('content-type')?.startsWith('image/')) {
      avatar = Buffer.from(await response.arrayBuffer());
    }
  } catch { /* Discord CDN unavailable, use the original pixel mascot. */ }
  const code = playerCode(guild.id, user.id);
  const attachment = await renderPassport({ name: user.username, joined: member.joinedTimestamp ?? Date.now(),
    badge: guild.ownerId === user.id ? "OWNER" : member.roles?.cache.has(COMMUNITY) ? "MEMBER" : "ROOKIE",
    count: guild.memberCount, code, avatar });
  return { attachment, name:'kitsos-passport.png', description: 'KITSOS HQ gaming passport for ' +
    user.username + ', player ' + code + '.' };
}
