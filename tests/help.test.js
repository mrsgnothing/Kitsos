import test from 'node:test';
import assert from 'node:assert/strict';
import { SlashCommandBuilder } from 'discord.js';
import { createInitialHelpMenu } from '../src/commands/Core/help.js';
import { createAllCommandsMenu } from '../src/handlers/help/helpSelectMenus.js';

function makeCommand(name, category) {
  return { category, data: new SlashCommandBuilder().setName(name).setDescription(`Use ${name}`) };
}

test('help lists loaded categories and commands only', async () => {
  const client = {
    user: { username: 'KITSOS' },
    commands: new Map([
      ['ping', makeCommand('ping', 'Core')],
      ['rank', makeCommand('rank', 'Leveling')],
    ]),
  };
  const menu = await createInitialHelpMenu(client);
  const options = menu.components[1].toJSON().components[0].options;
  assert.deepEqual(options.map(option => option.value), ['help-all-commands', 'Core', 'Leveling']);
  const all = await createAllCommandsMenu(1, client);
  const fields = all.embeds[0].toJSON().fields.map(field => field.value).join('\n');
  assert.match(fields, /ping/);
  assert.match(fields, /rank/);
  assert.doesNotMatch(fields, /play|music/i);
});
