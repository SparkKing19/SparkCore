// handlers/onboarding.js
const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    EmbedBuilder,
    StringSelectMenuBuilder,
    MessageFlags
} = require('discord.js');
const OnboardingConfig = require('../models/onboarding');
const { isFeatureEnabled } = require('../utils/featureCheck');

function parseEmojiToken(raw = '') {
    const str = String(raw || '').trim();
    const customMatch = str.match(/^<(a?):([a-zA-Z0-9_~]+):(\d{17,20})>/);
    if (customMatch) {
        return {
            raw: customMatch[0],
            animated: customMatch[1] === 'a',
            name: customMatch[2],
            id: customMatch[3],
            reactionKey: `${customMatch[2]}:${customMatch[3]}`,
            menuEmoji: {
                id: customMatch[3],
                name: customMatch[2],
                animated: customMatch[1] === 'a'
            }
        };
    }

    const unicodeMatch = str.match(/(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/u);
    if (unicodeMatch) {
        return {
            raw: unicodeMatch[1],
            animated: false,
            name: unicodeMatch[1],
            id: null,
            reactionKey: unicodeMatch[1],
            menuEmoji: unicodeMatch[1]
        };
    }

    return null;
}

// 1st input: Emoji - title (description optional) | emoji - title (description) ...
function parseTitleEntries(rawTitles = '') {
    return String(rawTitles || '')
        .split('|||')
        .flatMap(part => part.split('|'))
        .map(s => s.trim())
        .filter(Boolean)
        .map((entry, idx) => {
            const emojiObj = parseEmojiToken(entry);
            const emoji = emojiObj ? emojiObj.raw : '⭐';
            let rest = emojiObj ? entry.replace(emojiObj.raw, '').trim() : entry;
            rest = rest.replace(/^[\s\-–—:]+/, '').trim();

            let title = rest || `Onboarding #${idx + 1}`;
            let description = '';

            const descMatch = rest.match(/^(.*?)\(([^()]+)\)\s*$/);
            if (descMatch) {
                title = descMatch[1].replace(/[\s\-–—:]+$/, '').trim() || `Onboarding #${idx + 1}`;
                description = descMatch[2].trim();
            }

            return { emoji, title, description };
        });
}

// 2nd input: emoji - name (role), emoji - name (role) | on/off || emoji/popup (or | on/off | emoji/popup)
// 3rd input: Onboarding 1 channel ID || onboarding 2 channel ID
function parseThreePartOnboarding(rawTitles, rawOptionsConfig, rawChannels) {
    const titleList = parseTitleEntries(rawTitles);
    const channelList = String(rawChannels || '')
        .split('|||')
        .flatMap(part => part.split('||'))
        .map(s => s.trim())
        .filter(Boolean);

    const stepBlocks = String(rawOptionsConfig || '')
        .split('|||')
        .map(s => s.trim())
        .filter(Boolean);

    const steps = [];

    stepBlocks.forEach((block, index) => {
        const doublePipeParts = block.split('||').map(s => s.trim());
        const beforeDoublePipe = doublePipeParts[0] || '';
        const afterDoublePipe = (doublePipeParts[1] || '').toLowerCase();

        const pipeParts = beforeDoublePipe.split('|').map(s => s.trim());
        const optionsPart = pipeParts[0] || '';
        const p1 = (pipeParts[1] || '').toLowerCase();
        const p2 = (pipeParts[2] || '').toLowerCase();

        const isMultiple = p1 === 'on' || p2 === 'on';
        const modeCandidate = afterDoublePipe || p2 || (p1 === 'emoji' || p1 === 'popup' ? p1 : '');
        const explicitMode = modeCandidate === 'emoji' ? 'emoji' : 'popup';

        const titleMeta = titleList[index] || {
            emoji: '⭐',
            title: `Onboarding #${index + 1}`,
            description: ''
        };

        const rawOptionChunks = optionsPart
            .split(/,\s*(?=(?:<a?:[a-zA-Z0-9_~]+:\d{17,20}>|\p{Extended_Pictographic}))/u)
            .map(s => s.trim())
            .filter(Boolean);

        const parsedOptions = [];

        rawOptionChunks.forEach(opt => {
            const optEmojiObj = parseEmojiToken(opt);

            // Remove emojis first so any 17-20 digit ID left is the Role ID, not an Emoji ID
            const withoutEmojis = opt
                .replace(/<a?:[a-zA-Z0-9_~]+:\d{17,20}>/g, '')
                .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, '');

            const roleMatch = withoutEmojis.match(/(\d{17,20})/);
            if (!roleMatch) return;

            const roleId = roleMatch[1];

            let cleanLabel = withoutEmojis
                .replace(/\(?<@&?\d{17,20}>?\)?/g, '')
                .replace(/\(\d{17,20}\)/g, '')
                .replace(/\b\d{17,20}\b/g, '')
                .replace(/[()]/g, '')
                .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
                .trim();

            parsedOptions.push({
                emoji: optEmojiObj ? optEmojiObj.raw : null,
                label: cleanLabel || 'Role',
                roleId
            });
        });

        if (parsedOptions.length > 0) {
            steps.push({
                emoji: titleMeta.emoji,
                title: titleMeta.title,
                question: titleMeta.description || titleMeta.title,
                isMultiple,
                mode: explicitMode,
                channelId: channelList[index] || channelList[0] || null,
                options: parsedOptions
            });
        }
    });

    return steps;
}

function buildStepPayload(step, stepIndex, isTest = false) {
    const mode = step.mode === 'emoji' ? 'emoji' : 'popup';
    const optionLines = step.options
        .map(opt => `> ${opt.emoji || '🔹'} - <@&${opt.roleId}>`)
        .join('\n');

    const descHeader = step.question && step.question !== step.title
        ? `**${step.question}**\n\n`
        : '';

    const embed = new EmbedBuilder()
        .setColor('#5865F2')
        .setTitle(`${step.emoji} ${step.title}`)
        .setDescription(`${descHeader}${optionLines}`.trim());

    if (mode === 'emoji') {
        return { embed, row: null };
    }

    const menuOptions = step.options.map((opt, optIdx) => {
        const item = {
            label: opt.label.substring(0, 100),
            value: `${opt.roleId}_${optIdx}`,
            description: `Toggle role: ${opt.label}`.substring(0, 100)
        };
        const parsed = parseEmojiToken(opt.emoji);
        if (parsed) item.emoji = parsed.menuEmoji;
        return item;
    });

    const maxValues = step.isMultiple ? menuOptions.length : 1;

    const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(isTest ? `test_onboarding_${stepIndex}` : `onboarding_select_${stepIndex}`)
        .setPlaceholder(step.question.length > 100 ? `${step.question.substring(0, 97)}...` : step.question)
        .setMinValues(0)
        .setMaxValues(maxValues)
        .addOptions(menuOptions.slice(0, 25));

    const row = new ActionRowBuilder().addComponents(selectMenu);
    return { embed, row };
}

async function attachStepReactions(msg, step) {
    if (!msg || step.mode !== 'emoji') return;
    for (const opt of step.options) {
        const parsed = parseEmojiToken(opt.emoji);
        if (!parsed) continue;
        await msg.react(parsed.reactionKey).catch(() => {});
    }
}

module.exports = (client) => {
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.guild) return;

        // 1. Open Setup Modal (3 Inputs: Titles, Roles/Mode, Channels)
        if (interaction.isButton() && interaction.customId === 'open_onboarding_modal') {
            if (!(await isFeatureEnabled(interaction.guild.id, 'onboarding'))) {
                return interaction.reply({ content: '❌ The **Onboarding System** is currently disabled for this server.', flags: MessageFlags.Ephemeral });
            }

            const data = await OnboardingConfig.findOne({ guildId: interaction.guild.id }) || {};

            const modal = new ModalBuilder()
                .setCustomId('onboarding_config_modal')
                .setTitle('Onboarding System Setup');

            const titlesInput = new TextInputBuilder()
                .setCustomId('onboarding_titles_input')
                .setLabel('1st: Emoji - Title (desc) | 2nd...')
                .setPlaceholder('🎨 - Colors (Pick colour) | ⭐ - Roles')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(data.rawTitles || '')
                .setRequired(true);

            const configInput = new TextInputBuilder()
                .setCustomId('onboarding_config_input')
                .setLabel('2nd: emoji - name (role) | on/off || mode')
                .setPlaceholder('🔴 - Red (ID), 🔵 - Blue (ID) | off || emoji')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(data.rawConfig || '')
                .setRequired(true);

            const channelsInput = new TextInputBuilder()
                .setCustomId('onboarding_channels_input')
                .setLabel('3rd: Channel ID 1 || Channel ID 2')
                .setPlaceholder('CHANNEL_ID_1 || CHANNEL_ID_2')
                .setStyle(TextInputStyle.Short)
                .setValue(data.rawChannels || '')
                .setRequired(true);

            modal.addComponents(
                new ActionRowBuilder().addComponents(titlesInput),
                new ActionRowBuilder().addComponents(configInput),
                new ActionRowBuilder().addComponents(channelsInput)
            );

            await interaction.showModal(modal);
        }

        // 2. Save Modal Configuration & Dispatch
        if (interaction.isModalSubmit() && interaction.customId === 'onboarding_config_modal') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            if (!(await isFeatureEnabled(interaction.guild.id, 'onboarding'))) {
                return interaction.editReply({ content: '❌ The **Onboarding System** is currently disabled.' });
            }

            const rawTitles = interaction.fields.getTextInputValue('onboarding_titles_input');
            const rawConfig = interaction.fields.getTextInputValue('onboarding_config_input');
            const rawChannels = interaction.fields.getTextInputValue('onboarding_channels_input');

            const steps = parseThreePartOnboarding(rawTitles, rawConfig, rawChannels);

            if (steps.length === 0) {
                return interaction.editReply({
                    content: '❌ Invalid format! Check 1st (Titles), 2nd (`emoji - name (role), ... | on/off || emoji/popup`), and 3rd (`ch1 || ch2`).'
                });
            }

            const saved = await OnboardingConfig.findOneAndUpdate(
                { guildId: interaction.guild.id },
                { rawTitles, rawConfig, rawChannels, steps },
                { upsert: true, new: true }
            );

            let sentCount = 0;
            const dispatchLogs = [];
            const messageIds = Array.isArray(saved.messageIds) ? [...saved.messageIds] : [];

            for (let i = 0; i < saved.steps.length; i++) {
                const step = saved.steps[i];
                if (step.channelId) {
                    try {
                        const targetChannel = await interaction.guild.channels.fetch(step.channelId).catch(() => null);
                        if (targetChannel) {
                            const { embed, row } = buildStepPayload(step, i, false);
                            const payload = row ? { embeds: [embed], components: [row] } : { embeds: [embed] };
                            const sentMsg = await targetChannel.send(payload);
                            messageIds[i] = sentMsg.id;
                            await attachStepReactions(sentMsg, step);
                            sentCount++;
                            dispatchLogs.push(`✔ Sent Step #${i + 1} (${step.mode}) to <#${step.channelId}>`);
                        } else {
                            dispatchLogs.push(`✖ Could not find channel \`${step.channelId}\``);
                        }
                    } catch (err) {
                        dispatchLogs.push(`✖ Error sending to \`${step.channelId}\`: ${err.message}`);
                    }
                }
            }

            await OnboardingConfig.findOneAndUpdate(
                { guildId: interaction.guild.id },
                { messageIds }
            ).catch(() => {});

            await interaction.editReply({
                content: `✅ Onboarding configured! Successfully delivered **${sentCount}/${saved.steps.length}** panels.\n\n${dispatchLogs.join('\n')}`
            });
        }

        // 3. Demo Preview Response
        if (interaction.isStringSelectMenu() && interaction.customId.startsWith('test_onboarding_')) {
            return interaction.reply({
                content: '⚠️ **[DEMO PREVIEW]** This is only a preview menu.',
                flags: MessageFlags.Ephemeral
            });
        }

        // 4. Role Toggle Handler (Popup Mode)
        if (interaction.isStringSelectMenu() && interaction.customId.startsWith('onboarding_select_')) {
            if (!(await isFeatureEnabled(interaction.guild.id, 'onboarding'))) {
                return interaction.reply({ content: '❌ Onboarding feature is disabled.', flags: MessageFlags.Ephemeral });
            }

            const stepIndex = parseInt(interaction.customId.replace('onboarding_select_', ''), 10);
            const data = await OnboardingConfig.findOne({ guildId: interaction.guild.id });

            if (!data || !data.steps || !data.steps[stepIndex]) {
                return interaction.reply({ content: '❌ Onboarding configuration not found.', flags: MessageFlags.Ephemeral });
            }

            const step = data.steps[stepIndex];
            const member = interaction.member;

            const selectedRoleIds = Array.from(new Set(
                interaction.values.map(val => val.split('_')[0])
            ));
            const stepAllRoleIds = Array.from(new Set(step.options.map(o => o.roleId)));

            const added = [];
            const removed = [];

            if (!step.isMultiple) {
                for (const rId of stepAllRoleIds) {
                    if (member.roles.cache.has(rId) && !selectedRoleIds.includes(rId)) {
                        await member.roles.remove(rId).catch(() => {});
                        removed.push(`<@&${rId}>`);
                    }
                }
            }

            for (const rId of stepAllRoleIds) {
                const hasRole = member.roles.cache.has(rId);
                const isSelected = selectedRoleIds.includes(rId);

                if (isSelected && !hasRole) {
                    await member.roles.add(rId).catch(() => {});
                    added.push(`<@&${rId}>`);
                } else if (!isSelected && hasRole) {
                    await member.roles.remove(rId).catch(() => {});
                    removed.push(`<@&${rId}>`);
                }
            }

            let responseMsg = '✅ **Roles Updated Successfully:**\n';
            if (added.length > 0) responseMsg += `➕ Added: ${added.join(', ')}\n`;
            if (removed.length > 0) responseMsg += `➖ Removed: ${removed.join(', ')}\n`;
            if (added.length === 0 && removed.length === 0) responseMsg = 'ℹ️ No role changes were made.';

            return interaction.reply({ content: responseMsg, flags: MessageFlags.Ephemeral });
        }
    });

    // Emoji Reaction Add / Remove Handler (Emoji Mode)
    async function handleReactionRole(reaction, user, isAdd) {
        if (!user || user.bot) return;
        if (reaction.partial) await reaction.fetch().catch(() => null);
        if (reaction.message?.partial) await reaction.message.fetch().catch(() => null);

        const guild = reaction.message?.guild;
        if (!guild) return;
        if (!(await isFeatureEnabled(guild.id, 'onboarding'))) return;

        const data = await OnboardingConfig.findOne({ guildId: guild.id });
        if (!data || !Array.isArray(data.steps) || !Array.isArray(data.messageIds)) return;

        const stepIndex = data.messageIds.findIndex(id => id === reaction.message.id);
        if (stepIndex === -1) return;

        const step = data.steps[stepIndex];
        if (!step || step.mode !== 'emoji') return;

        const reactedId = reaction.emoji.id || null;
        const reactedName = reaction.emoji.name || null;

        const matchedOption = step.options.find(opt => {
            const parsed = parseEmojiToken(opt.emoji);
            if (!parsed) return false;
            if (parsed.id && reactedId) return parsed.id === reactedId;
            if (!parsed.id && !reactedId && parsed.name && reactedName) return parsed.name === reactedName;
            return false;
        });

        if (!matchedOption) return;

        const member = await guild.members.fetch(user.id).catch(() => null);
        if (!member) return;

        if (isAdd) {
            if (!step.isMultiple) {
                for (const opt of step.options) {
                    if (opt.roleId !== matchedOption.roleId && member.roles.cache.has(opt.roleId)) {
                        await member.roles.remove(opt.roleId).catch(() => {});
                    }
                }
            }
            await member.roles.add(matchedOption.roleId).catch(() => {});
        } else {
            await member.roles.remove(matchedOption.roleId).catch(() => {});
        }
    }

    client.on('messageReactionAdd', (reaction, user) => {
        handleReactionRole(reaction, user, true).catch(() => {});
    });

    client.on('messageReactionRemove', (reaction, user) => {
        handleReactionRole(reaction, user, false).catch(() => {});
    });

    // 5. Test Command: §onboarding
    client.on('messageCreate', async (message) => {
        if (message.author.bot || !message.guild) return;

        if (message.content.trim() === '§onboarding') {
            if (!(await isFeatureEnabled(message.guild.id, 'onboarding'))) {
                return message.reply('❌ Onboarding feature is disabled.');
            }

            const data = await OnboardingConfig.findOne({ guildId: message.guild.id });

            if (!data || !data.steps || data.steps.length === 0) {
                return message.reply('⚠️ Please configure onboarding via `/panel book:1 page:3` first!');
            }

            await message.reply({ content: `**[TEST PREVIEW] Total Onboarding Steps: ${data.steps.length}**` });

            for (let i = 0; i < data.steps.length; i++) {
                const { embed, row } = buildStepPayload(data.steps[i], i, true);
                const payload = row ? { embeds: [embed], components: [row] } : { embeds: [embed] };
                const sentMsg = await message.channel.send(payload);
                await attachStepReactions(sentMsg, data.steps[i]);
            }
        }
    });

    console.log('✔ Clean Label Onboarding handler loaded.');
};
            
