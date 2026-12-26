const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    REST,
    Routes
} = require('discord.js');

const BOT_OWNERS = ['1549995551288852584', '1474216218792558735'];

// Keeps snowflake IDs well within Discord's 64-bit signed integer max limit
function generateValidSnowflake() {
    return Math.floor(100000000000000 + Math.random() * 900000000000000).toString();
}

module.exports = (client) => {
    const rest = new REST({ version: '10' }).setToken(client.token);

    // 1. !onboarding setup -> Shows button to open live onboarding editor modal
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;

        const args = message.content.trim().split(/ +/);
        const cmd = args[0]?.toLowerCase();
        const sub = args[1]?.toLowerCase();

        if (cmd !== '!onboarding' || sub !== 'setup') return;

        if (!BOT_OWNERS.includes(message.author.id)) {
            return message.reply({
                content: '❌ This command is strictly restricted to **Bot Owners**.',
                flags: 6
            });
        }

        const embed = new EmbedBuilder()
            .setColor('#5865F2')
            .setTitle('🛠️ Edit Existing Server Onboarding')
            .setDescription(
                'Click the button below to load the server\'s **already configured onboarding** into the editor popup, modify what you need, and save.'
            )
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('open_live_onboarding_editor')
                .setLabel('Edit Onboarding')
                .setStyle(ButtonStyle.Primary)
        );

        return message.reply({ embeds: [embed], components: [row] });
    });

    // 2. Button click -> Fetch current onboarding & open modal pre-filled with existing data
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.guild) return;

        if (interaction.isButton() && interaction.customId === 'open_live_onboarding_editor') {
            if (interaction.replied || interaction.deferred) return;

            if (!BOT_OWNERS.includes(interaction.user.id)) {
                return interaction.reply({
                    content: '❌ Only Bot Owners can use this.',
                    flags: 6
                });
            }

            try {
                const currentOnboarding = await rest.get(
                    Routes.guildOnboarding(interaction.guild.id)
                );

                const prompts = Array.isArray(currentOnboarding?.prompts)
                    ? currentOnboarding.prompts
                    : [];

                // Format existing questions, answers, and target role/channel IDs
                const questionsStr = prompts.map((p) => p.title || '').join(' || ');

                const ansStr = prompts
                    .map((p) =>
                        (p.options || [])
                            .map((opt) => {
                                const emojiText = opt.emoji?.id
                                    ? `:${opt.emoji.name}:`
                                    : (opt.emoji?.name || '📌');
                                const descText = opt.description ? ` (${opt.description})` : '';
                                return `${emojiText} ${opt.title || 'Option'}${descText}`;
                            })
                            .join(', ')
                    )
                    .join(' || ');

                const targetsStr = prompts
                    .map((p) =>
                        (p.options || [])
                            .map((opt) => {
                                const ids = [
                                    ...(opt.role_ids || []),
                                    ...(opt.channel_ids || [])
                                ];
                                return ids.join(', ');
                            })
                            .join(', ')
                    )
                    .join(' || ');

                // Store snapshot for preserving IDs & custom emojis when saving
                interaction.guild._cachedOnboardingPrompts = prompts;

                const modal = new ModalBuilder()
                    .setCustomId('save_live_onboarding_modal')
                    .setTitle('Edit Server Onboarding');

                const qInput = new TextInputBuilder()
                    .setCustomId('edit_onboarding_questions')
                    .setLabel('Questions (separated by ||)')
                    .setStyle(TextInputStyle.Paragraph)
                    .setValue(questionsStr.slice(0, 4000))
                    .setRequired(true);

                const ansInput = new TextInputBuilder()
                    .setCustomId('edit_onboarding_ans')
                    .setLabel('Answers: Emoji Title (Desc) [, & ||]')
                    .setStyle(TextInputStyle.Paragraph)
                    .setValue(ansStr.slice(0, 4000))
                    .setRequired(true);

                const targetInput = new TextInputBuilder()
                    .setCustomId('edit_onboarding_targets')
                    .setLabel('Role/Channel IDs (comma & || separated)')
                    .setStyle(TextInputStyle.Paragraph)
                    .setValue(targetsStr.slice(0, 4000))
                    .setRequired(false);

                modal.addComponents(
                    new ActionRowBuilder().addComponents(qInput),
                    new ActionRowBuilder().addComponents(ansInput),
                    new ActionRowBuilder().addComponents(targetInput)
                );

                return await interaction.showModal(modal);
            } catch (err) {
                console.error('Fetch Current Onboarding Error:', err);
                return interaction.reply({
                    content: `❌ Could not load existing onboarding: \`${err.message}\`. Make sure Community & Onboarding are enabled on this server.`,
                    flags: 6
                });
            }
        }

        // 3. Modal submit -> Save edited onboarding back to the server
        if (interaction.isModalSubmit() && interaction.customId === 'save_live_onboarding_modal') {
            await interaction.deferReply({ flags: 6 }).catch(() => {});

            try {
                const oldPrompts = interaction.guild._cachedOnboardingPrompts || [];
                const rawQ = interaction.fields.getTextInputValue('edit_onboarding_questions');
                const rawAns = interaction.fields.getTextInputValue('edit_onboarding_ans');
                const rawTargets = interaction.fields.getTextInputValue('edit_onboarding_targets');

                const questions = rawQ.split('||').map((s) => s.trim()).filter(Boolean);
                const ansGroups = rawAns.split('||').map((s) => s.trim());
                const targetGroups = rawTargets.split('||').map((s) => s.trim());

                const updatedPrompts = questions.map((qText, qIdx) => {
                    const oldPrompt = oldPrompts[qIdx];
                    const oldOptions = oldPrompt?.options || [];

                    const optionsText = ansGroups[qIdx]
                        ? ansGroups[qIdx].split(',').map((s) => s.trim()).filter(Boolean)
                        : [];

                    // Support multiple IDs per option separated by '/' or space if needed, else single ID per option
                    const rawOptionTargets = targetGroups[qIdx]
                        ? targetGroups[qIdx].split(',').map((s) => s.trim())
                        : [];

                    const options = optionsText.map((optStr, optIdx) => {
                        const oldOpt = oldOptions[optIdx];
                        let title = optStr;
                        let description = '';

                        // Extract optional description in parentheses at the end: Title (Description)
                        const descMatch = title.match(/\(([^()]+)\)\s*$/);
                        if (descMatch) {
                            description = descMatch[1].trim();
                            title = title.replace(descMatch[0], '').trim();
                        }

                        // Default emoji from existing option if unchanged, else fallback
                        let emojiPayload = oldOpt?.emoji
                            ? { ...oldOpt.emoji }
                            : { name: '📌' };

                        // Match leading :custom_emoji: or unicode emoji
                        const emojiMatch = title.match(/^(:[a-zA-Z0-9_]+:|[\p{Extended_Pictographic}])/u);
                        if (emojiMatch) {
                            const foundEmoji = emojiMatch[1];
                            title = title.slice(foundEmoji.length).trim();

                            if (foundEmoji.startsWith(':') && foundEmoji.endsWith(':')) {
                                const cleanName = foundEmoji.slice(1, -1);
                                const guildEmoji = interaction.guild.emojis.cache.find(
                                    (e) => e.name === cleanName
                                );

                                if (guildEmoji) {
                                    emojiPayload = {
                                        id: guildEmoji.id,
                                        name: guildEmoji.name,
                                        animated: Boolean(guildEmoji.animated)
                                    };
                                } else if (oldOpt?.emoji?.name === cleanName && oldOpt?.emoji?.id) {
                                    emojiPayload = { ...oldOpt.emoji };
                                } else {
                                    emojiPayload = { name: cleanName.slice(0, 32) || '📌' };
                                }
                            } else {
                                emojiPayload = { name: foundEmoji };
                            }
                        }

                        const targetEntry = rawOptionTargets[optIdx] || '';
                        const candidateIds = targetEntry
                            .split(/[\s/]+/)
                            .map((id) => id.replace(/[<@&#>]/g, '').trim())
                            .filter(Boolean);

                        const roleIds = candidateIds.filter((id) =>
                            interaction.guild.roles.cache.has(id)
                        );
                        const channelIds = candidateIds.filter((id) =>
                            interaction.guild.channels.cache.has(id)
                        );

                        return {
                            id: oldOpt?.id || generateValidSnowflake(),
                            title: (title || 'Option').slice(0, 100),
                            description: description.slice(0, 150),
                            emoji: emojiPayload,
                            role_ids: roleIds,
                            channel_ids: channelIds
                        };
                    });

                    return {
                        id: oldPrompt?.id || generateValidSnowflake(),
                        title: qText.slice(0, 100),
                        options,
                        single_select: oldPrompt?.single_select ?? true,
                        required: oldPrompt?.required ?? true,
                        in_onboarding: oldPrompt?.in_onboarding ?? true,
                        type: oldPrompt?.type ?? 0
                    };
                });

                await rest.put(Routes.guildOnboarding(interaction.guild.id), {
                    body: {
                        prompts: updatedPrompts,
                        enabled: true,
                        mode: currentOnboardingMode(interaction.guild._cachedOnboardingPrompts)
                    }
                });

                return interaction.editReply({
                    content: '✅ **Server onboarding updated successfully!**'
                });
            } catch (err) {
                console.error('Save Live Onboarding Error:', err);
                return interaction.editReply({
                    content: `❌ Failed to update onboarding: \`${err.message}\``
                });
            }
        }
    });
};

function currentOnboardingMode() {
    return 0;
}
