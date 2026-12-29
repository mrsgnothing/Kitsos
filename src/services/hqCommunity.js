import { PermissionFlagsBits as P, SlashCommandBuilder, MessageFlags, ChannelType } from 'discord.js';
import { createHash } from 'node:crypto';
import { Mutex } from '../utils/mutex.js';
import { logger } from '../utils/logger.js';
import { HQ, COMMUNITY, isHQ } from './hqAccess.js';
import { severe, spam, normalize } from './hqFilter.js';

const tiers = [['Rookie',0,0x95a5bf],['Grinder',3,0x22c9a5],['Veteran',7,0x459aff],
  ['MVP',12,0xb678ff],['Legend',20,0xffb12b]];
const picks = ['PC','Mobile','Console','Gaming Pings','Stream Alerts'];
const panelId = '1551089326488686702';
const clips = '1550912520464891920';
const base = 'temp:hq:hub:';
const histories = new Map(), voice = new Map();
const muted = {parse:[]};
const room = (g,n) => g.channels.cache.find(c=>c.name.endsWith('・'+n));
const memberOK = m => m && !m.user.bot && m.roles.cache.has(COMMUNITY) && !m.isCommunicationDisabled();
const row = (...buttons) => [{type:1, components:buttons.map(([label,id])=>({
  type:2, label, custom_id:'hub:'+id, style:1
}))}];
const failed = e => logger.warn('HQ community operation failed '+(e.code || e.name)+' '+e.stack?.split('\n').find(l=>l.includes('hqCommunity.js')));
let state;
async function save(g) {
  if (!await g.client.db.set(base+'config',state)) throw new Error('Settings unavailable');
}
function safe(g,r) {
  return r?.editable && !r.managed && r.permissions.bitfield===0n &&
    !g.channels.cache.some(c=>c.permissionOverwrites?.cache.get(r.id)?.allow.bitfield);
}
async function panel(c,content,buttons) {
  const old = (await c.messages.fetch({limit:50})).find(m=>m.author.id===c.client.user.id &&
    m.components.some(r=>r.components.some(b=>b.customId?.startsWith('hub:'))));
  const payload = {content,components:row(...buttons),allowedMentions:muted};
  if (old) await old.edit(payload);
  else await c.send(payload);
}
async function archive(g,c) {
  if (!c || c.members?.some(m=>m.voice.channelId===c.id)) return;
  if ((await c.messages.fetch({limit:1})).size) return;
  await c.permissionOverwrites.edit(g.roles.everyone,{ViewChannel:false});
  await c.permissionOverwrites.edit(g.roles.cache.get(COMMUNITY),{ViewChannel:false});
  await c.setName('📦・archived-'+c.name.split('・').at(-1));
  return true;
}
const staffIds=new Set(['1551108318083158076','155110858307522164','1551109090560704542']);
const entrance=['1550911294725689425','967751045168107552','1587333026042347641'];
const trusted = r=>r && (staffIds.has(r.id) || /(?:Co-Owner|Administrator|Moderator)$/.test(r.name) || r.managed && r.tags?.botId || r.permissions.has(P.Administrator));
const internal = c=>c.permissionOverwrites && (c.parent?.name==='🛡️ STAFF' || c.name==='🛡️ STAFF' ||
  ['private','commands','moderator-only','staff-chat','staff-room','reports','mod-logs'].includes(
    c.name.split('・').at(-1).normalize('NFKC').toLowerCase()));
const lounge = c=>c.type===ChannelType.GuildVoice && c.name.normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu,'').endsWith('・music-lounge');
async function finishAccess(g) {
  const all=g.channels.cache;
  const music=all.filter(lounge).sort((a,b)=>b.createdTimestamp-a.createdTimestamp);
  if (music.size===2 && music.every(c=>c.permissionsFor(g.roles.cache.get(COMMUNITY)).has(P.ViewChannel))) {
    for (const c of music.values()) {
      if (!c.parent?.name.includes('VOICE') || !c.permissionsFor(g.roles.cache.get(COMMUNITY)).has(P.ViewChannel)) continue;
      if (await archive(g,c)) break;
    }
  }
  for (const c of all.filter(internal).values()) {
    for (const o of [...c.permissionOverwrites.cache.values()]) {
      if (!o.allow.has(P.ViewChannel)) continue;
      const target=o.type===0?g.roles.cache.get(o.id):g.members.cache.get(o.id);
      if (!target || (o.type===0 ? trusted(target) :
        target.user.bot || target.id===g.ownerId || target.roles.cache.some(trusted))) continue;
      await c.permissionOverwrites.edit(target,{ViewChannel:null},{reason:'HQ staff visibility'});
    }
    if (c.permissionsFor(g.roles.everyone).has(P.ViewChannel))
      await c.permissionOverwrites.edit(g.roles.everyone,{ViewChannel:false});
  }
  for (const id of entrance) {
    const c=all.get(id);
    if (!c) continue;
    for (const role of [g.roles.everyone,g.roles.cache.get(COMMUNITY)]) {
      const p=c.permissionsFor(role);
      if (!p.has([P.ViewChannel,P.ReadMessageHistory]) || p.any([P.SendMessages,P.CreatePublicThreads,P.CreatePrivateThreads,P.SendMessagesInThreads])) {
        await c.permissionOverwrites.edit(role,{ViewChannel:true,ReadMessageHistory:true,SendMessages:false,
          CreatePublicThreads:false,CreatePrivateThreads:false,SendMessagesInThreads:false});
      }
    }
  }
  state.accessChecked=true;
  await save(g);
}
async function report(g) {
  const members=g.members.cache.size>=g.memberCount ? g.members.cache : await g.members.fetch();
  const users=members.filter(memberOK);
  const ranked=users.filter(m=>tiers.filter(([n])=>m.roles.cache.has(state.roles[n])).length===1);
  const rooms=g.channels.cache.filter(internal);
  const leaks=rooms.filter(c=>g.roles.cache.some(r=>!trusted(r) && c.permissionsFor(r).has(P.ViewChannel)) ||
    members.some(m=>!m.user.bot && m.id!==g.ownerId && !m.roles.cache.some(trusted) && c.permissionsFor(m).has(P.ViewChannel)));
  const readOnly=entrance.filter(id=>{
    const p=g.channels.cache.get(id)?.permissionsFor(g.roles.everyone);
    return p?.has([P.ViewChannel,P.ReadMessageHistory]) && !p.has(P.SendMessages);
  });
  const archived=g.channels.cache.filter(c=>c.name.includes('archived-')).map(c=>c.name);
  return ['Setup '+(state?.ready?'complete':'incomplete')+' · roles '+Object.keys(state.roles).length+
    ' · private log '+(logs(g)?.name||'unavailable')+' · ranks '+state.ranks,
    'Ranked '+ranked.size+'/'+users.size+' · entry read-only '+readOnly.length+'/3',
    'Staff rooms '+rooms.size+' · unexpected access '+(leaks.map(c=>c.name).join(', ')||'none'),
    'Active music lounges '+g.channels.cache.filter(lounge).size+' · archived '+archived.join(', ')].join('\n');
}

async function setup(g) {
  const roles = await g.roles.fetch();
  await g.channels.fetch();
  const community = roles.get(COMMUNITY);
  if (!community?.editable) throw new Error('Hierarchy');
  const members = await g.members.fetch();
  const unused = roles.filter(r=>r.name==='new role' && !r.members.size && safe(g,r) &&
    !g.channels.cache.some(c=>c.permissionOverwrites?.cache.has(r.id)));
  if (unused.size===1) await unused.first().setName('Archived · unused');
  const junk = g.channels.cache.get('1550911799136755794');
  if (junk?.name==='🤡・shitpost') await archive(g,junk).catch(failed);
  const notify = g.channels.cache.get(panelId);
  for (const c of [notify,room(g,'stream-clips'),room(g,'live-notifications')].filter(Boolean)) {
    await c.permissionOverwrites.edit(community,{SendMessages:false,CreatePublicThreads:false,
      CreatePrivateThreads:false,SendMessagesInThreads:false});
  }
  for (const [name,level,color] of [...tiers,...picks.map(n=>[n])]) {
    let r = g.roles.cache.get(state.roles[name]);
    if (!r) {
      const label = level===undefined ? name : '🎮 '+name;
      r = await g.roles.create({name:label,permissions:[],hoist:!!color,...(color?{colors:{primaryColor:color}}:{})});
      state.roles[name]=r.id;
      await save(g);
    }
    if (!safe(g,r)) throw new Error('Unexpected permission');
    if (color && r.position<g.roles.cache.get(COMMUNITY).position) await r.setPosition(Math.max(...[COMMUNITY,...tiers.map(([n])=>state.roles[n])].map(id=>g.roles.cache.get(id)?.position||0)));
  }
  const ranks = g.channels.cache.get(state.ranks) || room(g,'ranks') || await g.channels.create({
    name:'🏅・ranks',type:ChannelType.GuildText,parent:notify.parentId,
    permissionOverwrites:[{id:g.id,deny:[P.ViewChannel,P.SendMessages,P.CreatePublicThreads,P.CreatePrivateThreads,P.SendMessagesInThreads]},
      {id:COMMUNITY,allow:[P.ViewChannel,P.ReadMessageHistory,P.UseApplicationCommands],deny:[P.SendMessages,P.SendMessagesInThreads,P.CreatePublicThreads,P.CreatePrivateThreads]},
      {id:g.members.me.id,allow:[P.ViewChannel,P.SendMessages]}]
  });
  state.ranks=ranks.id;
  await save(g);
  await panel(ranks,'**🏅 KITSOS HQ  /  Player standings**\nUse **/rank** for your progress or **/leaderboard** for the top players.\n\n'+
    tiers.map(([n,l])=>'Lv '+l+' · '+n).join('   →   ')+'\n\nEarn 15 XP per minute for original messages or 5 XP per full minute in an active voice group. Muted, deafened and AFK time doesn’t count.\n\nThanks for being part of HQ! Tap below to receive your personal Gaming Passport by DM.',
    [['DM my Gaming Passport','passport']]);
  await panel(notify,'**Choose your loadout**\nTap a platform or alert to opt in. Tap it again to remove it. See your progress in <#'+ranks.id+'>.',picks.map((n,i)=>[n,String(i)]));
  for (const m of members.values()) if (memberOK(m)) await sync(m).catch(failed);
  state.ready=true;
  await save(g);
  logger.info('KITSOS HQ community setup complete');
}

export const tierFor = level=>tiers.findLast(([,min])=>level>=min)[0];
async function sync(m,level) {
  if (!memberOK(m) || !state?.ranks) return;
  const {getUserLevelData}=await import("./leveling/leveling.js");
  level ??= (await getUserLevelData(m.client,HQ,m.id)).level;
  const id = state.roles[tierFor(level)];
  if (!safe(m.guild,m.guild.roles.cache.get(id))) return;
  if (!m.roles.cache.has(id)) await m.roles.add(id);
  for (const [n] of tiers) {
    const old = state.roles[n];
    if (old!==id && m.roles.cache.has(old) && safe(m.guild,m.guild.roles.cache.get(old))) await m.roles.remove(old);
  }
}
async function earn(m,amount) {
  if (!memberOK(m)) return;
  const {addXp}=await import("./leveling/xpSystem.js");
  const data = await addXp(m.client,m.guild,m,amount);
  if (data) await sync(m,data.level);
}
export function active(v) {
  return v.channelId && v.channelId!==v.guild.afkChannelId && !v.mute && !v.deaf && !v.suppress &&
    !/・(afk|dnd)$/i.test(v.channel.name) && memberOK(v.member);
}
function sample(g,award=false) {
  const now=Date.now(), groups=new Map();
  for (const v of g.voiceStates.cache.values()) if (active(v)) {
    if (!groups.has(v.channelId)) groups.set(v.channelId,[]);
    groups.get(v.channelId).push(v.member);
  }
  const present=new Set();
  for (const [id,group] of groups) if (group.length>=2) for (const m of group) {
    present.add(m.id);
    const last=voice.get(m.id);
    if (last?.id!==id) voice.set(m.id,{id,start:now});
    else if (award && now-last.start>=60000) {
      last.start+=60000;
      earn(m,5).catch(failed);
    }
  }
  for (const id of voice.keys()) if (!present.has(id)) voice.delete(id);
}

const staff = m=>m?.permissions.has(P.ManageMessages) || m?.permissions.has(P.ModerateMembers);
const logs = g=>{
  const c=room(g,'mod-logs');
  if (c && ![g.roles.everyone,g.roles.cache.get(COMMUNITY)].some(r=>c.permissionsFor(r).has(P.ViewChannel))) return c;
};
async function incident(msg,reason) {
  const {member:m,guild:g}=msg;
  const db=g.client.db, key=base+'strike:'+m.id;
  const removed=await msg.delete().then(()=>true,()=>false);
  await Mutex.runExclusive(key,async()=>{
    const old=await db.get(key);
    const now=Date.now();
    if (old?.message===msg.id) return;
    const strike={count:(old?.count||0)+1,message:msg.id,time:now};
    const log=logs(g);
    let action='Warning';
    if (strike.count>=2 && log && m.moderatable && !m.isCommunicationDisabled()) {
      try {
        const updated=await m.timeout(300000,'HQ repeated violations');
        strike.until=updated.communicationDisabledUntilTimestamp;
        action='5 min timeout';
      } catch { action='Timeout unavailable'; }
    }
    await db.set(key,strike,86400);
    if (log) await log.send({content:'**'+action+' · '+reason+'** · '+(removed?'removed':'deletion failed')+
      '\n<@'+m.id+'> in <#'+msg.channelId+'> · '+strike.count+' in the current case · message '+msg.id+
      (strike.count>=3?' · **Moderator review needed**':''),allowedMentions:muted,
      components:row(['Clear false positive','clear:'+m.id+':'+msg.id])});
    else logger.warn('HQ private moderation log unavailable');
    if (!old || now-old.time>15000 || strike.count===2) {
      const notice=await msg.channel.send({content:'<@'+m.id+'> '+action+' for '+reason+
        '. Please check the rules. Contact a moderator if this was a mistake.',allowedMentions:muted});
      setTimeout(()=>notice.delete().catch(()=>{}),20000).unref();
    }
  });
}
export function blocked(name,id) {
  return !!state?.ranks && (['rank','leaderboard'].includes(name)!==(id===state.ranks));
}
export async function chat(msg,edit=false) {
  const m=msg.member;
  if (!m || m.user.bot || !isHQ(msg.guild)) return false;
  const channel=msg.channel.isThread()?msg.channel.parent:msg.channel;
  if (!channel || internal(channel) || !channel.permissionsFor(msg.guild.roles.cache.get(COMMUNITY)).has(P.ViewChannel)) return false;
  if (channel.id===state?.ranks) {
    if (!staff(m)) await msg.delete().catch(failed);
    return true;
  }
  const now=Date.now();
  let h=histories.get(m.id);
  if (!h) histories.set(m.id,h={messages:[],rewards:new Map(),last:0});
  h.time=now;
  if (!staff(m)) {
    const reason=severe(msg.content)?'severe abuse':spam(h.messages,msg.content,now);
    if (reason) {
      await incident(msg,reason).catch(failed);
      return true;
    }
  }
  if (edit || !memberOK(m) || !['💬 SOCIAL','🎮 GAMING','🎉 FUN'].includes(channel.parent?.name)) return false;
  const text=normalize(msg.content).replace(/https?:\/\/\S+/g,'').replace(/[^\p{L}\p{N}]/gu,'');
  if (text.length<5 || /^[^\p{L}\p{N}]/u.test(msg.content.trim()) || new Set(text).size<3 || now-h.last<60000) return false;
  const hash=createHash('sha256').update(text).digest('hex');
  for (const [k,time] of h.rewards) if (now-time>=600000) h.rewards.delete(k);
  if (!h.rewards.has(hash)) {
    h.last=now;
    h.rewards.set(hash,now);
    await earn(m,15).catch(failed);
  }
  return false;
}
async function button(i,id,arg,version) {
  const g=i.guild, db=g.client.db;
  const m=await g.members.fetch(i.user.id);
  if (i.message.author.id!==i.client.user.id) return 'Use the KITSOS panel.';
  if (id==='clear' && i.channelId===logs(g)?.id && m.permissions.has(P.ModerateMembers)) {
    const key=base+'strike:'+arg;
    return Mutex.runExclusive(key,async()=>{
      const current=await db.get(key);
      if (current?.message!==version) return 'Use the latest case for this member.';
      const target=await g.members.fetch({user:arg,force:true}).catch(()=>null);
      if (current.until && target?.communicationDisabledUntilTimestamp===current.until && target.isCommunicationDisabled())
        await target.timeout(null,'HQ case cleared by '+m.id);
      await db.delete(key);
      await i.message.edit({content:i.message.content+'\nCleared by <@'+m.id+'>',components:[],allowedMentions:muted});
      return 'Case cleared.';
    });
  }
  if (!memberOK(m)) return 'Verify your membership first.';
  if (id==='passport' && i.channelId===state.ranks) {
    const key=base+'passport:'+m.id;
    return Mutex.runExclusive(key,async()=>{
      if (await db.get(key)) return 'Already sent today. Use /passport outside this channel for a private copy.';
      const {passportFor}=await import('./passport.js');
      const files=[await passportFor(m)];
      try { await m.send({content:'Thanks for being part of **KITSOS HQ**! Here’s your digital Gaming Passport. See you in the next match 🎮',files}); }
      catch { return {content:'DM delivery unavailable. Here’s your private copy.',files}; }
      await db.set(key,true,86400);
      return 'Check your DMs for your Gaming Passport.';
    });
  }
  if (i.channelId!==panelId || !picks[id]) return 'Use the notification roles panel.';
  const r=g.roles.cache.get(state.roles[picks[id]]);
  if (!safe(g,r)) return 'This role needs staff review.';
  const has=m.roles.cache.has(r.id);
  if (has) await m.roles.remove(r);
  else await m.roles.add(r);
  return (has?'Removed ':'Added ')+r.name;
}
export function streamURL(value) {
  try {
    const u=new URL(value);
    if (u.protocol==='https:' && !u.username && !u.password && !u.port &&
        /^(www\.)?(twitch\.tv|youtube\.com|youtu\.be)$/.test(u.hostname) && u.pathname.length>1) return u.href;
  } catch {}
}
async function promote(i) {
  const g=i.guild;
  if (!i.memberPermissions.has(P.ManageMessages)) return 'Moderator access required.';
  const input=i.options.getString('link',true);
  if (i.commandName==='hq-live') {
    const url=streamURL(input);
    if (!url) return 'Use a Twitch or YouTube HTTPS link.';
    const role=state.roles['Stream Alerts'];
    const key=base+'live';
    if (await g.client.db.get(key)) return 'Wait 15 minutes between stream alerts.';
    await room(g,'live-notifications').send({content:'<@&'+role+'> 🔴 **Live now**\n'+url,allowedMentions:{roles:[role]}});
    await g.client.db.set(key,true,900);
  } else {
    const match=input.match(/^https:\/\/discord\.com\/channels\/(\d+)\/(\d+)\/(\d+)$/);
    if (match?.[1]!==HQ || match[2]!==clips) return 'Paste a message link from gaming-clips.';
    const msg=await g.channels.cache.get(clips).messages.fetch(match[3]);
    const key=base+'highlight:'+msg.id;
    if (await g.client.db.get(key)) return 'Already highlighted.';
    await room(g,'stream-clips').send({content:'🎬 **Community spotlight** · <@'+msg.author.id+'>\n'+msg.url,allowedMentions:muted});
    await g.client.db.set(key,true,86400*30);
  }
  return 'Posted.';
}
export async function hubInteraction(i) {
  const cmd=i.isCommand?.() || i.isChatInputCommand();
  const click=i.isButton?.() && i.customId?.startsWith('hub:');
  const denied=cmd && (blocked(i.commandName,i.channelId) || (state?.ranks && i.channel?.parentId===state.ranks));
  if (!denied && !click && !(cmd && ['hq-live','hq-clip','hq-status'].includes(i.commandName))) return false;
  await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    let value;
    if (denied) value='Use only /rank and /leaderboard in <#'+state.ranks+'>. Other commands belong outside it.';
    else if (click) value=await button(i,...i.customId.split(':').slice(1));
    else if (i.commandName==='hq-status') value=i.user.id===i.guild.ownerId?
      await report(i.guild):'Owner only.';
    else value=await Mutex.runExclusive('hq-promote',()=>promote(i));
    await i.editReply(value);
  } catch(e) {
    failed(e);
    await i.editReply('Could not finish. Please ask a moderator to check the setup.');
  }
  return true;
}
export function arcadePermissions(server, community, bot, other, kitsos) {
  const play = [P.ViewChannel,P.SendMessages,P.ReadMessageHistory];
  return [
    {id:server,deny:[P.ViewChannel]},
    {id:community,allow:[...play,P.UseApplicationCommands,P.AddReactions],
      deny:[P.MentionEveryone,P.CreatePublicThreads,P.CreatePrivateThreads,P.SendMessagesInThreads,P.AttachFiles]},
    {id:bot,allow:[...play,P.EmbedLinks,P.AttachFiles,P.AddReactions]},
    {id:other,deny:[P.ViewChannel]},
    {id:kitsos,allow:[...play,P.EmbedLinks,P.ManageMessages]}
  ];
}

async function setupArcade(g) {
  const categories=g.channels.cache.filter(c=>c.type===ChannelType.GuildCategory && c.name==='🕹️ BOT ARCADE');
  if (categories.size!==1) return;
  const parent=categories.first();
  const players=g.roles.cache.get(COMMUNITY);
  const dank=await g.members.fetch('270904126974590976');
  const owo=await g.members.fetch('408785106942164992');
  if (!dank.user.bot || !owo.user.bot || !players) return;
  await parent.permissionOverwrites.edit(g.roles.everyone,{ViewChannel:false});
  await parent.permissionOverwrites.edit(players,{ViewChannel:true});
  const games=[
    ['🐸・dank-memer',dank,owo,'Try /daily for a reward, /fish to go fishing or /help to explore Dank Memer.'],
    ['🐾・owo',owo,dank,'Type owo hunt to find animals, owo zoo to see your collection or owo help for more commands.']
  ];
  for (const [name,bot,other,tip] of games) {
    const channel=parent.children.cache.find(c=>c.name===name) || await g.channels.create({
      name,parent:parent.id,type:ChannelType.GuildText,rateLimitPerUser:5,
      topic:tip+' • Play manually. No macros or spam. Arcade commands do not earn HQ XP.',
      permissionOverwrites:arcadePermissions(g.id,COMMUNITY,bot.id,other.id,g.client.user.id)
    });
    if (channel.permissionsFor(g.roles.everyone).has(P.ViewChannel) ||
      !channel.permissionsFor(players).has([P.ViewChannel,P.SendMessages,P.UseApplicationCommands]) ||
      !channel.permissionsFor(bot).has([P.ViewChannel,P.SendMessages,P.EmbedLinks])) throw new Error('Arcade permissions');
    const recent=await channel.messages.fetch({limit:20});
    if (!recent.some(m=>m.author.id===g.client.user.id && m.content.includes('KITSOS Arcade'))) {
      await channel.send({content:'**'+name.split('・')[0]+' KITSOS Arcade  /  '+bot.user.username+'**\n'+tip+
        '\n\nKeep your game commands here. Play manually and give others a turn. This room has a 5-second slowmode and awards no HQ XP.',allowedMentions:muted});
    }
  }
  state.arcade=parent.id;
  await save(g);
}

export async function startHub(g) {
  const client=g.client;
  state=await client.db.get(base+'config') || {roles:{}};
  if (!state.ready) {
    if (!await client.db.set(base+'probe',true,60)) throw new Error('Database offline');
    await setup(g).catch(failed);
  }
  if (state.ready && !state.accessChecked) {
    await g.members.fetch().then(()=>finishAccess(g)).catch(failed);
  }
  for (const [name,description] of [['hq-live','Announce a live stream to subscribers'],['hq-clip','Highlight a gaming-clips post'],['hq-status','Check HQ setup']]) {
    const cmd=new SlashCommandBuilder().setName(name).setDescription(description).setDefaultMemberPermissions(P.ManageMessages);
    if (name!=='hq-status') cmd.addStringOption(o=>o.setName('link').setDescription('HTTPS link').setRequired(true));
    await g.commands.create(cmd).catch(failed);
  }
  if (state.ready && !state.arcade) await setupArcade(g).catch(failed);
  const arrivals=[];
  client.on('guildMemberAdd',m=>{
    if (m.guild.id!==HQ || m.user.bot) return;
    const now=Date.now();
    while (arrivals.length && now-arrivals[0]>60000) arrivals.shift();
    arrivals.push(now);
    if (arrivals.length===8) logs(g)?.send({content:'⚠️ Eight joins in one minute. Review new arrivals and Discord raid controls.',allowedMentions:muted}).catch(failed);
  });
  client.on('messageUpdate',(old,msg)=>{
    if (msg.guildId===HQ && old.content!==msg.content && msg.content) chat(msg,true).catch(failed);
  });
  client.on('guildMemberUpdate',(old,m)=>{
    if (m.guild.id===HQ && !old.roles.cache.has(COMMUNITY) && memberOK(m)) sync(m).catch(failed);
  });
  client.on('voiceStateUpdate',(_,v)=>{if(v.guild.id===HQ) sample(g);});
  sample(g);
  setInterval(()=>{
    sample(g,true);
    for (const [id,h] of histories) if (Date.now()-h.time>600000) histories.delete(id);
  },15000).unref();
}
