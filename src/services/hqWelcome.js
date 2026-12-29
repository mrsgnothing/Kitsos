import { PermissionFlagsBits as P } from 'discord.js';
import { RULES, VERIFY, WELCOME } from './hqAccess.js';
import { logger } from '../utils/logger.js';

const recovery = 'Use /passport for a private copy of your Gaming Passport.';

export async function sendHQWelcome(member, { welcomePing = false } = {}) {
    const { guild, user } = member;
    if (user.bot) return;

    const channel = guild.channels.cache.get(WELCOME) ?? await guild.channels.fetch(WELCOME);
    const permissions = channel?.isTextBased() && guild.members.me
        ? channel.permissionsFor(guild.members.me)
        : null;

    if (!permissions?.has([P.ViewChannel, P.SendMessages])) {
        logger.warn('KITSOS HQ welcome channel is unavailable or missing send permissions.');
        return;
    }

    const content = [
        '🎮 **Welcome to KITSOS HQ, <@' + user.id + '>!**',
        'Read <#' + RULES + '>, then tap **I accept the rules** in <#' + VERIFY + '>.',
        'Your Discord account must be at least **7 days old** to unlock Community access.',
    ].join('\n');
    const payload = { content, allowedMentions: { parse: [], users: welcomePing ? [user.id] : [] } };
    let passport;

    if (permissions.has(P.AttachFiles)) {
        try {
            const { passportFor } = await import('./passport.js');
            passport = await passportFor(member);
        } catch {
            logger.warn('KITSOS HQ welcome passport could not be rendered.');
        }
    } else {
        logger.warn('KITSOS HQ welcome channel is missing Attach Files permission.');
    }

    if (passport) {
        try {
            return await channel.send({ ...payload,
                content: content + '\nYour Gaming Passport is attached.',
                files: [passport] });
        } catch (error) {
            // A network error can leave delivery uncertain. Retry only definite rejections.
            if (![40005, 50013, 50035].includes(error.code)) throw error;
            logger.warn('Discord rejected the KITSOS HQ welcome passport attachment.');
        }
    }
    return channel.send({ ...payload, content: content + '\n' + recovery });
}

