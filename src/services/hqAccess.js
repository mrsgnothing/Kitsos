import { startHub, hubInteraction } from './hqCommunity.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags,
  PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { logger } from '../utils/logger.js';

export const HQ = '967750798064881664';
export const COMMUNITY = '1551088236015648828';
const BOT_ROLE = '1560606443919380523';
export const VERIFY = '1587333026042347641';
export const RULES = '967751045168107552';
export const WELCOME = '1550911294725689425';
const BUTTON = 'kitsos:hq:accept:v1';
const PREFIX = 'temp:hq:accepted:';
const WEEK = 7 * 86400000;
const ephemeral = { flags: MessageFlags.Ephemeral };
const rooms = new Map([
  ['🎮 COMMUNITY', 'announcements news notification-roles invite'],
  ['💬 SOCIAL', 'memes shitpost general media music movies off-topic introductions'],
  ['🎮 GAMING', 'gaming looking-for-group gaming-clips valorant minecraft gta roblox chess other-games'],
  ['🎉 FUN', 'events giveaways polls suggestions'],
  ['📺 CREATOR', 'live-notifications youtube stream-clips'],
  ['🔊 VOICE', 'gaming-lounge chill-lounge music-lounge AFK DND'],
  ['TEMPVOICE CATEGORY', 'interface create-gaming create-chill'],
  ['🎫 SUPPORT', 'open-a-ticket']
]);

export function isHQ(guild) {
  return guild?.id === HQ && guild.members.me?.roles.cache.has(BOT_ROLE);
}

export function eligible(member, now = Date.now()) {
  if (member.user.bot || member.user.system || member.pending !== false ||
      member.communicationDisabledUntilTimestamp > now ||
      !Number.isSafeInteger(member.user.createdTimestamp) || member.user.createdTimestamp <= 0 ||
      !member.joinedTimestamp) return 'review';
  if (member.roles.cache.has(COMMUNITY)) return 'existing';
  return now - member.user.createdTimestamp >= WEEK ? 'ready' : 'young';
}

async function accept(guild, id, db, queued = null) {
  const key = PREFIX + id;
  const member = await guild.members.fetch({ user: id, force: true });
  if (queued && queued.joined !== member.joinedTimestamp) {
    await db.delete(key);
    return 'Please accept the rules again after rejoining.';
  }
  const status = eligible(member);
  if (status === 'review') return 'Finish Discord screening first. If you still need help, contact a moderator.';
  if (status === 'existing') {
    if (queued) await db.delete(key);
    return 'You already have Community access.';
  }
  if (status === 'young') {
    const due = member.user.createdTimestamp + WEEK;
    if (!await db.set(key, { due, joined: member.joinedTimestamp }, 9 * 86400)) {
      throw new Error('Could not save pending verification');
    }
    return 'Rules accepted. Your account reaches seven days <t:' + Math.ceil(due / 1000) +
      ':R>. KITSOS will check again automatically.';
  }
  const role = guild.roles.cache.get(COMMUNITY);
  if (!role?.editable || role.permissions.has(P.Administrator)) throw new Error('Check Community role permissions');
  await member.roles.add(role, 'KITSOS HQ | Rules accepted and account age verified');
  if (queued) await db.delete(key);
  return 'Welcome to KITSOS HQ! Introduce yourself in <#1587327615390458008> or find a squad in <#1550912423492325387>.';
}

let checking = false;
async function recheck(guild) {
  if (checking || !isHQ(guild)) return;
  checking = true;
  const db = guild.client.db;
  try {
    for (const key of await db.list(PREFIX)) {
      const id = key.slice(PREFIX.length);
      if (!/^\d{17,20}$/.test(id)) continue;
      const record = await db.get(key);
      if (!record?.joined || record.due > Date.now()) continue;
      try { await accept(guild, id, db, record); }
      catch (error) {
        if (error.code === 10007) await db.delete(key);
        else logger.warn('HQ verification retry failed: ' + error.message);
      }
    }
  } catch (error) {
    logger.warn('HQ queue unavailable: ' + error.message);
  } finally { checking = false; }
}

export function targetRoom(channel) {
  if (!channel) return false;
  const names = rooms.get(channel.parent?.name);
  return !!names && ![VERIFY, RULES, WELCOME].includes(channel.id) &&
    [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice].includes(channel.type) &&
    channel.name.includes('・') && names.split(' ').includes(channel.name.split('・').at(-1));
}

export function policy(channel) {
  const name = channel.name.split('・').at(-1);
  const common = { ViewChannel: true };
  const base = { ViewChannel: false };
  if (channel.type !== ChannelType.GuildVoice) {
    const media = ['memes','media','gaming-clips','suggestions'].includes(name);
    const text = ['general','introductions','music','movies','off-topic','shitpost','looking-for-group'].includes(name)
      || channel.parent.name === '🎮 GAMING';
    if (media || text) {
      common.AttachFiles = media;
      if (!media) common.EmbedLinks = false;
    }
    if (name === 'open-a-ticket') {
      Object.assign(common, { SendMessages: false, AttachFiles: false, CreatePublicThreads: false,
        CreatePrivateThreads: false, SendMessagesInThreads: false });
    }
  }
  const delay = { general: 3, introductions: 60, memes: 30, media: 15,
    'looking-for-group': 60, 'gaming-clips': 30, suggestions: 300 }[name];
  return { common, base, delay };
}

async function panel(guild) {
  const channel = await guild.channels.fetch(VERIFY);
  const recent = await channel.messages.fetch({ limit: 25 });
  const existing = recent.find(m => m.author.id === guild.client.user.id &&
    m.components.some(row => row.components.some(c => c.customId === BUTTON)));
  if (existing) return existing;
  return channel.send({
    content: '**🎮 Welcome to KITSOS HQ**\nRead <#' + RULES + '>, finish Discord screening, then confirm below. ' +
      'Your Discord account must be at least **7 days old**. Younger accounts can accept now and will be checked again automatically.\n\n' +
      'Already have Community? You’re all set. KITSOS never asks for your password or login codes.',
    allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
      .setCustomId(BUTTON).setLabel('I accept the rules').setStyle(ButtonStyle.Success))]
  });
}

let applying = false;
async function configure(guild, apply) {
  if (applying) return 'A configuration pass is already running.';
  applying = true;
  try {
    const role = await guild.roles.fetch(COMMUNITY);
    if (!role?.editable || role.permissions.has(P.Administrator)) throw new Error('Community is not assignable');
    const channels = await guild.channels.fetch();
    const targets = [...channels.values()].filter(targetRoom);
    const count = targets.length;
    const summary = [...rooms.keys()].map(category => category + ' ' +
      targets.filter(c => c.parent.name === category).length).join(' · ');
    const issues = [];
    for (const c of targets) {
      const overwrites = c.permissionOverwrites.cache;
      if (!c.permissionsFor(guild.members.me).has([P.ManageChannels, P.ManageRoles])) issues.push(c.name);
      if (overwrites.get(COMMUNITY)?.deny.has(P.ViewChannel)) issues.push(c.name);
      if (!c.permissionsFor(guild.roles.everyone).has(P.ViewChannel) &&
          !overwrites.get(COMMUNITY)?.allow.has(P.ViewChannel)) issues.push(c.name);
      if (!c.permissionsFor(guild.members.me).has(P.ViewChannel)) issues.push(c.name);
    }
    if (issues.length || !count) return 'Check channel permissions: ' + (issues.join(', ') || 'no matching rooms');
    if (!apply) return 'Ready: ' + count + ' matching rooms. Community is assignable. No changes made. ' + summary;
    await panel(guild);
    const db = guild.client.db;
    const report = [];
    for (const c of targets) {
      const { common, base, delay } = policy(c);
      const key = 'temp:hq:before:' + c.id;
      const before = [...c.permissionOverwrites.cache.values()].map(o => ({ id: o.id, type: o.type,
        allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() }));
      if (!await db.get(key) && !await db.set(key, { before, delay: c.rateLimitPerUser })) {
        throw new Error('Snapshot unavailable for ' + c.name);
      }
      // Preserve unrelated permissions and grant member access before restricting defaults.
      const reason = { reason: 'KITSOS HQ | member access and channel policy' };
      if (!guild.members.me.permissions.has(P.Administrator)) {
        await c.permissionOverwrites.edit(guild.members.me, { ViewChannel: true }, reason);
      }
      await c.permissionOverwrites.edit(role, common, reason);
      await c.permissionOverwrites.edit(guild.roles.everyone, base, reason);
      if (delay && (c.rateLimitPerUser || 0) < delay) await c.setRateLimitPerUser(delay, reason.reason);
      const fresh = await guild.channels.fetch(c.id, { force: true });
      if (fresh.permissionsFor(guild.roles.everyone).has(P.ViewChannel) ||
          !fresh.permissionsFor(role).has(P.ViewChannel)) report.push(c.name);
    }
    return 'Processed ' + count + ' channels. Visibility checks: ' + (report.join(', ') || 'passed');
  } finally { applying = false; }
}

export async function startHQ(client) {
  const guild = client.guilds.cache.get(HQ);
  if (!isHQ(guild)) return;
  startHub(guild).catch(e=>logger.warn("HQ startup failed "+e.name));
  const command = new SlashCommandBuilder().setName('hq-access')
    .setDescription('KITSOS HQ owner only: inspect or apply the member access policy')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addBooleanOption(o => o.setName('apply').setDescription('Apply permissions after the preview'));
  await guild.commands.create(command).catch(error => logger.warn('HQ command unavailable: ' + error.message));
  await guild.commands.create(new SlashCommandBuilder().setName('passport')
    .setDescription('Get your personal KITSOS gaming passport privately'))
    .catch(error => logger.warn('Passport command unavailable: ' + error.message));
  await panel(guild);
  await recheck(guild);
  setInterval(() => recheck(guild), 300000).unref();
}

export async function handleHQ(interaction) {
  if (!isHQ(interaction.guild)) return false;
  if (await hubInteraction(interaction)) return true;
  if (interaction.isChatInputCommand() && interaction.commandName === 'passport') {
    await interaction.deferReply(ephemeral);
    try {
      const { passportFor } = await import('./passport.js');
      const member = await interaction.guild.members.fetch(interaction.user.id);
      await interaction.editReply({ files: [await passportFor(member)] });
    } catch (error) {
      logger.warn('Passport unavailable: ' + error.message);
      await interaction.editReply('Your passport could not be generated. Please try again later.');
    }
    return true;
  }
  const setup = interaction.isChatInputCommand() && interaction.commandName === 'hq-access';
  const button = interaction.isButton() && interaction.customId === BUTTON;
  if (!setup && !button) return false;
  await interaction.deferReply(ephemeral);
  try {
    let content;
    if (setup) {
      content = interaction.user.id === interaction.guild.ownerId
        ? await configure(interaction.guild, interaction.options.getBoolean('apply') === true)
        : 'Only the server owner can use this command.';
    } else if (interaction.channelId === VERIFY && interaction.message.author.id === interaction.client.user.id) {
      content = await accept(interaction.guild, interaction.user.id, interaction.client.db);
    } else content = 'Use <#' + VERIFY + '> to verify.';
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  } catch (error) {
    logger.error('HQ setup or verification failed: ' + error.message);
    await interaction.editReply(setup ? 'Stopped. Check the current permissions. ' + error.message.slice(0,250)
      : 'Verification could not finish. Please try again or contact a moderator.');
  }
  return true;
}
