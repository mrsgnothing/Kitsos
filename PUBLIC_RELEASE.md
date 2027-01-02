# KITSOS public release guide

KITSOS is a Discord community bot for welcome messages, tickets, leveling, giveaways and server utilities. Music is temporarily unavailable. Features and settings are managed per server, while KITSOS HQ has its own home-server behavior.

## For server owners

1. Install KITSOS using the installation link provided on its Discord app profile once the public release is enabled.
2. Run `/configwizard` to review the server settings. The wizard uses DMs; if DMs are unavailable, use the configuration dashboard where available.
3. Run `/help` to browse the commands loaded by the bot. Use `/commands dashboard` to review feature availability for your server.
4. Set up the welcome channel, ticket panel and leveling features you want to use. Test each feature with a regular member account before announcing it.
5. Visit the support server linked from `/help` to report a problem. Include the command, what happened and the approximate time. Do not include private credentials or member data.

## For operators

Use Node.js 20.10 or later and PostgreSQL for production. Follow the installation steps in [README.md](README.md) and the variable names in `.env.example`. Production startup requires PostgreSQL; the temporary in-memory fallback is for development.

Before releasing a new version, run `npm ci` and `npm test`, check migrations with `npm run migrate:check` against a staging database, and test onboarding in a separate Discord server. Verify welcome messages, tickets, leveling and help there. Check Railway logs and the database connection after deployment. Keep a rollback to the previous working deployment.

Music is disabled in `src/config/bot.js`. Re-enable it only after testing playback and playlist handling with a configured Lavalink node. The bot registers global slash commands on startup, so command changes may take time to appear in Discord.

## Before inviting the public

- The app owner must finish the Discord Developer Portal profile, installation link and public availability settings.
- Publish a support destination, privacy policy and terms appropriate to the bot's actual data handling and operation.
- Complete any app verification and privileged-intent review requested by Discord in the portal. See [Discord's current guidance](https://support-dev.discord.com/hc/en-us/articles/40281523410967-Changes-to-Privileged-Intent-Access-for-Discord-Apps).
- Test installation and first-time setup in a second server. Confirm that KITSOS HQ-specific behavior stays in the home server.
- Confirm the production Railway deployment and database backups are working before sharing the install link widely.
