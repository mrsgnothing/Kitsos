import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType } from 'discord.js';
import { HQ, COMMUNITY, eligible, targetRoom, policy, handleHQ } from '../src/services/hqAccess.js';
import { autoVerifyOnJoin } from '../src/services/verificationService.js';

const now = 1800000000000;
const week = 604800000;
const member = { pending: false, joinedTimestamp: now - 1, user: { createdTimestamp: now - week },
  roles: { cache: new Set() } };
const guild = { id: HQ, ownerId: 'owner', members: { me: { roles: { cache: new Set(['1560606443919380523']) } } } };

test('seven full days, including the exact boundary', () => {
  assert.equal(eligible(member, now - 1), 'young');
  assert.equal(eligible(member, now), 'ready');
  assert.equal(eligible({ ...member, pending: true }, now), 'review');
  assert.equal(eligible({ ...member, user: { ...member.user, bot: true } }, now), 'review');
  assert.equal(eligible({ ...member, user: {} }, now), 'review');
  assert.equal(eligible({ ...member, roles: { cache: new Set([COMMUNITY]) } }, now), 'existing');
});
test('HQ age-only setting cannot grant Community on arrival', async () => {
  const result = await autoVerifyOnJoin({}, guild, member, { autoVerify: { enabled: true, roleId: COMMUNITY } });
  assert.equal(result.reason, 'requires_rules_acceptance');
});
test('setup is owner-only and scoped to HQ', async () => {
  let reply;
  const i = { guild, user: { id: 'other' }, commandName: 'hq-access', isButton: () => false,
    isChatInputCommand: () => true, deferReply: async () => {}, editReply: async body => { reply = body; } };
  assert.equal(await handleHQ(i), true);
  assert.match(reply.content, /Only the server owner/);
  assert.equal(await handleHQ({ ...i, guild: { ...guild, id: 'other' } }), false);
});
test('staff and entry channels are outside the channel policy', () => {
  const room = { name: '💬・general', parent: { name: '💬 SOCIAL' }, type: ChannelType.GuildText };
  assert.equal(targetRoom(null), false);
  assert.equal(targetRoom({ parent: null }), false);
  assert.equal(targetRoom(room), true);
  assert.equal(targetRoom({ ...room, parent: { name: '🛡️ STAFF' } }), false);
  assert.equal(targetRoom({ ...room, name: '✅・verify' }), false);
  assert.equal(policy(room).common.AttachFiles, false);
  assert.equal(policy({ ...room, name: '😂・memes' }).common.AttachFiles, true);
  assert.equal(policy({ ...room, name: '🎫・open-a-ticket' }).common.SendMessages, false);
});
test('only a real panel click can grant a fresh eligible member access', async () => {
  let grants = 0;
  const roles = { cache: new Map([[COMMUNITY, { editable: true, permissions: { has: () => false } }]]) };
  const user = { id: '123', createdTimestamp: Date.now() - week - 1 };
  const fetch = async () => ({ ...member, user, roles: { cache: new Set(), add: async () => grants++ } });
  const i = { guild: { ...guild, roles, members: { ...guild.members, fetch } }, user,
    client: { user: { id: 'bot' }, db: {} }, message: { author: { id: 'bot' } },
    customId: 'kitsos:hq:accept:v1', isButton: () => true, isChatInputCommand: () => false,
    deferReply: async () => {}, editReply: async () => {} };
  await handleHQ(i);
  assert.equal(grants, 0);
  await handleHQ({ ...i, channelId: '1587333026042347641' });
  assert.equal(grants, 1);
});
