import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { renderPassport, playerCode } from '../src/services/passport.js';
import { handleHQ, HQ } from '../src/services/hqAccess.js';
import { MessageFlags } from 'discord.js';

const card = { name: 'pixelnova'.repeat(4), joined: '2026-12-29', count: 62, code: '9A26C-01F4B' };
test('player codes are stable and server specific', () => {
  assert.match(playerCode(HQ,'123'), /^[0-9A-F]{5}-[0-9A-F]{5}$/);
  assert.equal(playerCode(HQ,'123'), playerCode(HQ,'123'));
  assert.notEqual(playerCode('another','123'), playerCode(HQ,'123'));
});
test('passport uses avatar pixels and falls back on broken images', async () => {
  const c = createCanvas(10,10);
  const g = c.getContext('2d');
  g.fillStyle = '#ff0000';
  g.fillRect(0,0,10,10);
  const avatar = await c.encode('png');
  const photo = await loadImage(await renderPassport({ ...card, avatar }));
  assert.deepEqual([photo.width, photo.height], [1200,540]);
  g.drawImage(photo, -203, -278);
  assert.deepEqual([...g.getImageData(0,0,1,1).data], [255,0,0,255]);
  const fallback = await renderPassport({ ...card, avatar: Buffer.from('broken') });
  assert.deepEqual(fallback, await renderPassport(card));
});
test('passport replies privately for the requesting user and never posts to the channel', async () => {
  const guild = { id: HQ, memberCount: 62, members: {
    me: { roles: { cache: new Set(['1560606443919380523']) } },
    fetch: async id => ({ guild, user: { id, username: 'Pixel' }, joinedTimestamp: 1800000000000 })
  }};
  let payload, flags;
  const handled = await handleHQ({ guild, isChatInputCommand: () => true,
    commandName: 'passport', user: { id: '123' },
    deferReply: async data => { flags = data.flags; }, editReply: async data => { payload = data; } });
  assert.equal(handled, true);
  assert.equal(flags, MessageFlags.Ephemeral);
  assert.equal(payload.files[0].name,'kitsos-passport.png');
  assert.ok(payload.files[0].description.includes(playerCode(HQ,'123')));
});

test('HQ welcome sends one message with the personalized passport and verification links', async () => {
  const { sendHQWelcome } = await import('../src/services/hqWelcome.js');
  const sent = [];
  const channel = {
    isTextBased: () => true,
    permissionsFor: () => ({ has: () => true }),
    send: async payload => { sent.push(payload); },
  };
  const guild = { id: HQ, memberCount: 62,
    members: { me: {} },
    channels: { cache: new Map(), fetch: async () => channel },
  };
  const member = { guild, user: { id: '123', username: 'Pixel' }, joinedTimestamp: 1800000000000 };

  await sendHQWelcome(member);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].content.includes('<#967751045168107552>'));
  assert.ok(sent[0].content.includes('<#1587333026042347641>'));
  assert.equal(sent[0].files[0].name, 'kitsos-passport.png');
  assert.ok(sent[0].files[0].description.includes(playerCode(HQ, '123')));
  assert.deepEqual(sent[0].allowedMentions, { parse: [], users: [] });
});

test('HQ welcome offers private recovery when Discord rejects the attachment', async () => {
  const { sendHQWelcome } = await import('../src/services/hqWelcome.js');
  const sent = [];
  const channel = {
    isTextBased: () => true,
    permissionsFor: () => ({ has: () => true }),
    send: async payload => {
      if (payload.files) throw Object.assign(new Error('Attachment too large'), { code: 40005 });
      sent.push(payload);
    },
  };
  const guild = { id: HQ, memberCount: 62, members: { me: {} },
    channels: { cache: new Map([['1550911294725689425', channel]]) } };
  const member = { guild, user: { id: '123', username: 'Pixel' }, joinedTimestamp: 1800000000000 };

  await sendHQWelcome(member, { welcomePing: true });
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /\/passport/);
  assert.deepEqual(sent[0].allowedMentions.users, ['123']);
});
