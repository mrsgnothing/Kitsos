import {test} from 'node:test';
import assert from 'node:assert/strict';
import { severe, spam } from '../src/services/hqFilter.js';
import { arcadePermissions, tierFor, active, streamURL } from '../src/services/hqCommunity.js';
import { COMMUNITY } from '../src/services/hqAccess.js';

test('filter tolerates banter and targets disguised abuse',()=>{
  for (const t of ['gg ez noob','fuck that boss','a chink in the armor','snigger','kill the boss','shit aim','bigger','Niger','assassin']) assert.equal(severe(t),false,t);
  for (const t of ['k1ll y0urself','n.1.g.g.3.r','n\u200biggeR','GAS THE JEWS','you should die in real life']) assert.equal(severe(t),true,t);
});
test('spam windows expire',()=>{
  const h=[];
  assert.ok(!spam(h,'discord.gg/a',0));
  assert.ok(spam(h,'discord.gg/b',1000));
  assert.ok(!spam(h,'discord.gg/b',61001));
  assert.ok(!spam(h,'gg',62000));
  assert.ok(!spam(h,'gg',63000));
  assert.ok(spam(h,'gg',64000));
});
test('ranks and active voice eligibility',()=>{
  assert.deepEqual([0,2,3,7,12,20].map(tierFor),['Rookie','Rookie','Grinder','Veteran','MVP','Legend']);
  const v={guild:{afkChannelId:'a'},channelId:'b',channel:{name:'party'},member:{user:{},roles:{cache:new Set([COMMUNITY])},isCommunicationDisabled:()=>false}};
  assert.ok(active(v));
  for(const patch of [{mute:true},{deaf:true},{channelId:'a'},{suppress:true}]) assert.ok(!active({...v,...patch}));
});
test('only approved stream providers',()=>{
  assert.ok(streamURL('https://www.twitch.tv/player'));
  assert.ok(!streamURL('https://youtube.com.example.org/'));
  assert.ok(!streamURL('https://example.org@youtube.com/channel'));
});

test('arcade keeps the other game and unverified members out',async()=>{
  const {PermissionFlagsBits:P}=await import('discord.js');
  const [all,players,game,other]=arcadePermissions('guild','community','game','other','hq');
  assert.ok(all.deny.includes(P.ViewChannel));
  assert.ok(players.allow.includes(P.UseApplicationCommands));
  assert.ok(players.allow.includes(P.SendMessages));
  assert.ok(game.allow.includes(P.EmbedLinks));
  assert.ok(other.deny.includes(P.ViewChannel));
  assert.ok(!game.allow.includes(P.Administrator));
});
