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
