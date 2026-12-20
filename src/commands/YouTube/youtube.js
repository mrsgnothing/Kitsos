import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import { createEmbed, successEmbed, infoEmbed, warningEmbed } from '../../utils/embeds.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { logger } from '../../utils/logger.js';
import {
    YoutubeError,
    resolveChannelId,
    setupYoutube,
    disableYoutube,
    getYoutubeConfig,
    fetchFeed,
    buildAnnouncement,
    getPostingWarnings,
} from '../../services/youtubeService.js';

function errorReply(title, description) {
    return { embeds: [createEmbed({ title, description, color: 'error' })] };
}

async function handleSetup(interaction, client) {
    const input = interaction.options.getString('youtube_channel', true);
    const announceChannel = interaction.options.getChannel('announce_channel', true);
    const role = interaction.options.getRole('role');

    let channelId;
    try {
        channelId = await resolveChannelId(input);
    } catch (error) {
        const message = error instanceof YoutubeError ? error.message : 'Something went wrong while looking up that channel.';
        return InteractionHelper.safeEditReply(interaction, errorReply('Could not find the channel', message));
    }

    let result;
    try {
        result = await setupYoutube(client, interaction.guildId, {
            channelId,
            announceChannelId: announceChannel.id,
            roleId: role?.id ?? null,
        });
    } catch (error) {
        const message = error instanceof YoutubeError ? error.message : 'Could not save the YouTube settings.';
        if (!(error instanceof YoutubeError)) logger.error('youtube setup error:', error);
        return InteractionHelper.safeEditReply(interaction, errorReply('Setup failed', message));
    }

    const { config, latestVideo } = result;
    const warnings = getPostingWarnings(announceChannel, role);
    const pingTarget = role ? `${role}` : '@everyone';

    const lines = [
        `Watching **${config.channelName}** for new uploads.`,
        `New videos will be posted in ${announceChannel} and will ping ${pingTarget}.`,
        'The bot checks about every 5 minutes. Videos already on the channel will not be announced.',
    ];
    if (latestVideo) {
        lines.push(`Latest existing video (not announced): ${latestVideo.title}`);
    }
    lines.push('Run `/youtube test` to preview how an announcement looks (it does not ping anyone).');

    const embeds = [successEmbed('YouTube notifications enabled', lines.join('\n\n'))];
    if (warnings.length > 0) {
        embeds.push(warningEmbed('Fix these so announcements work', warnings.map((w) => `- ${w}`).join('\n')));
    }
    return InteractionHelper.safeEditReply(interaction, { embeds });
}

async function handleStatus(interaction, client) {
    const config = await getYoutubeConfig(client, interaction.guildId);
    if (!config) {
        return InteractionHelper.safeEditReply(interaction, {
            embeds: [infoEmbed('YouTube notifications', 'Not set up yet. Use `/youtube setup` to start.')],
        });
    }

    const lastChecked = config.lastCheckedAt ? `<t:${Math.floor(config.lastCheckedAt / 1000)}:R>` : 'never';
    const lines = [
        `**Status:** ${config.enabled ? 'Enabled' : 'Disabled'}`,
        `**YouTube channel:** ${config.channelName} (\`${config.channelId}\`)`,
        `**Announcements go to:** <#${config.announceChannelId}>`,
        `**Pings:** ${config.roleId ? `<@&${config.roleId}>` : '@everyone'}`,
        `**Last checked:** ${lastChecked}`,
    ];
    if (config.lastError) {
        lines.push(`**Last problem:** ${config.lastError}`);
    }
    return InteractionHelper.safeEditReply(interaction, {
        embeds: [infoEmbed('YouTube notifications', lines.join('\n'))],
    });
}

async function handleTest(interaction, client) {
    const config = await getYoutubeConfig(client, interaction.guildId);
    if (!config) {
        return InteractionHelper.safeEditReply(
            interaction,
            errorReply('Not set up', 'Run `/youtube setup` first.'),
        );
    }

    const channel = await interaction.guild.channels.fetch(config.announceChannelId).catch(() => null);
    if (!channel?.isTextBased?.()) {
        return InteractionHelper.safeEditReply(
            interaction,
            errorReply('Channel missing', 'The announcement channel no longer exists. Run `/youtube setup` again.'),
        );
    }

    let video;
    try {
        video = (await fetchFeed(config.channelId)).videos[0];
    } catch (error) {
        const message = error instanceof YoutubeError ? error.message : 'Could not read the YouTube feed.';
        return InteractionHelper.safeEditReply(interaction, errorReply('Test failed', message));
    }
    if (!video) {
        return InteractionHelper.safeEditReply(
            interaction,
            errorReply('No videos yet', 'That YouTube channel has no public videos to preview.'),
        );
    }

    try {
        await channel.send(buildAnnouncement(config, video, { test: true }));
    } catch (error) {
        return InteractionHelper.safeEditReply(
            interaction,
            errorReply('Could not post', `I could not send a message in ${channel}. Check my permissions there.`),
        );
    }

    return InteractionHelper.safeEditReply(interaction, {
        embeds: [successEmbed('Test sent', `Posted a preview of the latest video in ${channel}. No one was pinged.`)],
    });
}

async function handleDisable(interaction, client) {
    const changed = await disableYoutube(client, interaction.guildId);
    const embed = changed
        ? successEmbed('YouTube notifications disabled', 'No more announcements will be posted. Run `/youtube setup` to turn them back on.')
        : infoEmbed('YouTube notifications', 'Nothing to disable. They were never set up.');
    return InteractionHelper.safeEditReply(interaction, { embeds: [embed] });
}

export default {
    data: new SlashCommandBuilder()
        .setName('youtube')
        .setDescription('Announce new YouTube uploads in this server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription('Post a message whenever a YouTube channel uploads a new video')
                .addStringOption((option) =>
                    option
                        .setName('youtube_channel')
                        .setDescription('Channel @handle, channel link, or channel ID (starts with UC)')
                        .setRequired(true),
                )
                .addChannelOption((option) =>
                    option
                        .setName('announce_channel')
                        .setDescription('Where to post the announcements')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(true),
                )
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription('Role to ping instead of @everyone (optional)')
                        .setRequired(false),
                ),
        )
        .addSubcommand((sub) => sub.setName('status').setDescription('Show the current YouTube notification settings'))
        .addSubcommand((sub) => sub.setName('test').setDescription('Post a preview of the latest video (pings no one)'))
        .addSubcommand((sub) => sub.setName('disable').setDescription('Stop YouTube upload announcements')),

    async execute(interaction, config, client) {
        if (!interaction.guildId || !interaction.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
            return InteractionHelper.safeReply(interaction, {
                ...errorReply('Permission Denied', 'You need **Manage Server** permission to manage YouTube notifications.'),
                flags: MessageFlags.Ephemeral,
            });
        }

        await InteractionHelper.safeDefer(interaction);

        try {
            switch (interaction.options.getSubcommand()) {
                case 'setup':
                    return await handleSetup(interaction, client);
                case 'status':
                    return await handleStatus(interaction, client);
                case 'test':
                    return await handleTest(interaction, client);
                case 'disable':
                    return await handleDisable(interaction, client);
                default:
                    return await InteractionHelper.safeEditReply(interaction, errorReply('Unknown subcommand', 'Please pick one of the listed options.'));
            }
        } catch (error) {
            logger.error('youtube command error:', error);
            return InteractionHelper.safeEditReply(
                interaction,
                errorReply('Something went wrong', 'Could not complete that action. Please try again.'),
            );
        }
    },
};
