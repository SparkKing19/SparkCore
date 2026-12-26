// handlers/ownerGuildPanel.js
const {
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
    MessageFlags
} = require('discord.js');
const ServerSettings = require('../models/serverSettings');

const BOT_OWNERS = [
    '1549995551288852584', // FZBOY
    '1474216218792558735'  // DAREQUEEN
];

const ALL_FEATURE_KEYS = [
    { label: 'AI System', value: 'ai' },
    { label: 'Anti-Nuke', value: 'antinuke' },
    { label: 'Moderation', value: 'moderation' },
    { label: 'Music System', value: 'music' },
    { label: 'Giveaway', value: 'giveaway' },
    { label: 'Ticket System', value: 'ticket' },
    { label: 'Welcome', value: 'welcome' },
    { label: 'Goodbye', value: 'goodbye' },
    { label: 'Leveling System', value: 'leveling' },
    { label: 'Invite Tracker', value: 'invite' },
    { label: 'Temp Voice Channels', value: 'voicegen' },
    { label: 'Store System', value: 'store' },
    { label: 'Application System', value: 'apply' },
    { label: 'YouTube Notifications', value: 'youtube' },
    { label: 'Auto Response', value: 'autoresponse' },
    { label: 'Bot Profile', value: 'botprofile' },
    { label: 'Media Manager', value: 'mediamanager' },
    { label: 'Nitro Emoji', value: 'nitroemoji' },
    { label: 'Onboarding', value: 'onboarding' },
    { label: 'Server Statistics', value: 'stats' }
];

module.exports = (client) => {
    async function buildFeatureManagerPayload(guildId) {
        let settings = await ServerSettings.findOne({ guildId });
        if (!settings) {
            settings = await ServerSettings.create({
                guildId,
                mode: 'normal',
                normalFeatures: true,
                features: Object.fromEntries(ALL_FEATURE_KEYS.map(k => [k.value, false]))
            });
        }

        const guild = client.guilds.cache.get(guildId);
        const f = settings.features || {};
        const isNormalEnabled = settings.normalFeatures ?? true;

        const embed = new EmbedBuilder()
            .setColor(isNormalEnabled ? '#2ECC71' : '#E74C3C')
            .setTitle(`🛠️ Feature & Tier Manager: ${guild ? guild.name : guildId}`)
            .setDescription(
                `Configure active feature systems for this server (Total 20 Features).\n\n` +
                `🔹 **Normal Features State:** ${isNormalEnabled ? '✅ \`ENABLED (Active)\`' : '❌ \`DISABLED (Inactive)\`'}\n` +
                `*Click button below to toggle all normal features at once.*`
            );

        for (const item of ALL_FEATURE_KEYS) {
            embed.addFields({
                name: item.label,
                value: f[item.value] ? '✅ \`Enabled\`' : '❌ \`Disabled\`',
                inline: true
            });
        }

        embed.setFooter({ text: 'SparkCore Private Guild Control' }).setTimestamp();

        const options = ALL_FEATURE_KEYS.map(item => ({
            label: item.label,
            value: item.value,
            description: `Toggle ${item.label}`,
            default: Boolean(f[item.value])
        }));

        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId(`ogp_multi_toggle_${guildId}`)
            .setPlaceholder('Select active Features (Checklist)...')
            .setMinValues(0)
            .setMaxValues(options.length)
            .addOptions(options);

        const normalToggleBtn = new ButtonBuilder()
            .setCustomId(`ogp_toggle_normal_${guildId}`)
            .setLabel(isNormalEnabled ? 'Disable Normal Features' : 'Enable Normal Features')
            .setEmoji(isNormalEnabled ? '❌' : '✅')
            .setStyle(isNormalEnabled ? ButtonStyle.Danger : ButtonStyle.Success);

        return {
            embeds: [embed],
            components: [
                new ActionRowBuilder().addComponents(selectMenu),
                new ActionRowBuilder().addComponents(normalToggleBtn)
            ],
            flags: MessageFlags.Ephemeral
        };
    }

    async function buildControlPayload(guildId) {
        const targetGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (!targetGuild) {
            return { content: '❌ Guild not found.', flags: MessageFlags.Ephemeral };
        }

        let inviteUrl = null;
        try {
            const textChannel = targetGuild.channels.cache.find(c =>
                c.isTextBased() && c.permissionsFor(targetGuild.members.me)?.has(PermissionFlagsBits.CreateInstantInvite)
            );
            if (textChannel) {
                const invite = await textChannel.createInvite({ maxAge: 86400, maxUses: 5, reason: 'Bot Owner Access' });
                inviteUrl = invite.url;
            }
        } catch (_) {}

        const serverEmbed = new EmbedBuilder()
            .setColor('#F1C40F')
            .setTitle(`🏢 Server: ${targetGuild.name}`)
            .addFields(
                { name: 'Server ID', value: `\`${targetGuild.id}\``, inline: true },
                { name: 'Owner', value: `<@${targetGuild.ownerId}> (\`${targetGuild.ownerId}\`)`, inline: true },
                { name: 'Members', value: `\`${targetGuild.memberCount}\``, inline: true },
                { name: 'Invite Link', value: inviteUrl ? `[Click to Join](${inviteUrl})` : '\`No Invite Permission\`', inline: false }
            )
            .setThumbnail(targetGuild.iconURL() || client.user.displayAvatarURL())
            .setTimestamp();

        const row = new ActionRowBuilder();
        if (inviteUrl) {
            row.addComponents(
                new ButtonBuilder().setLabel('Join Server').setStyle(ButtonStyle.Link).setURL(inviteUrl)
            );
        }
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`ogp_confirm_leave_${targetGuild.id}`)
                .setLabel('Leave This Server')
                .setStyle(ButtonStyle.Danger)
        );

        return {
            embeds: [serverEmbed],
            components: [row],
            flags: MessageFlags.Ephemeral
        };
    }

    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!BOT_OWNERS.includes(message.author.id)) return;

        const args = message.content.trim().split(/\s+/);
        const cmd = (args[0] || '').toLowerCase();

        if (cmd !== '%manage' && cmd !== '%control') return;

        const targetGuildId = (args[1] && /^\d{15,22}$/.test(args[1].trim()))
            ? args[1].trim()
            : message.guild.id;

        await message.delete().catch(() => {});

        const isManage = cmd === '%manage';
        const openBtn = new ButtonBuilder()
            .setCustomId(isManage ? `ogp_open_manage_${targetGuildId}` : `ogp_open_control_${targetGuildId}`)
            .setLabel(isManage ? 'Open Feature Manager (Private)' : 'Open Server Control (Private)')
            .setEmoji(isManage ? '🛠️' : '⚙️')
            .setStyle(ButtonStyle.Secondary);

        const promptMsg = await message.channel.send({
            content: `🔒 <@${message.author.id}> — Tap below to open **${isManage ? '%manage' : '%control'}** (*only you can see the panel*).`,
            components: [new ActionRowBuilder().addComponents(openBtn)]
        }).catch(() => null);

        if (promptMsg) {
            setTimeout(() => promptMsg.delete().catch(() => {}), 25000);
        }
    });

    client.on('interactionCreate', async (interaction) => {
        if (!interaction.customId || !interaction.customId.startsWith('ogp_')) return;

        if (!BOT_OWNERS.includes(interaction.user.id)) {
            return interaction.reply({
                content: '❌ Access Denied: Bot Owners only.',
                flags: MessageFlags.Ephemeral
            });
        }

        if (interaction.isButton() && interaction.customId.startsWith('ogp_open_manage_')) {
            const guildId = interaction.customId.replace('ogp_open_manage_', '');
            const guilds = Array.from(client.guilds.cache.values());

            if (guilds.length > 1) {
                const options = guilds.slice(0, 25).map(g => ({
                    label: (g.name || 'Server').slice(0, 100),
                    value: `ogp_sel_manage_${g.id}`,
                    description: `ID: ${g.id}`.slice(0, 100),
                    default: g.id === guildId
                }));

                const menu = new StringSelectMenuBuilder()
                    .setCustomId('ogp_menu_manage')
                    .setPlaceholder('Switch server or use current...')
                    .addOptions(options);

                const currentPanel = await buildFeatureManagerPayload(guildId);
                return interaction.reply({
                    embeds: currentPanel.embeds,
                    components: [new ActionRowBuilder().addComponents(menu), ...currentPanel.components],
                    flags: MessageFlags.Ephemeral
                });
            }

            const panel = await buildFeatureManagerPayload(guildId);
            return interaction.reply(panel);
        }

        if (interaction.isStringSelectMenu() && interaction.customId === 'ogp_menu_manage') {
            const guildId = interaction.values[0].replace('ogp_sel_manage_', '');
            const guilds = Array.from(client.guilds.cache.values());
            const options = guilds.slice(0, 25).map(g => ({
                label: (g.name || 'Server').slice(0, 100),
                value: `ogp_sel_manage_${g.id}`,
                description: `ID: ${g.id}`.slice(0, 100),
                default: g.id === guildId
            }));
            const menu = new StringSelectMenuBuilder()
                .setCustomId('ogp_menu_manage')
                .setPlaceholder('Switch server...')
                .addOptions(options);

            const panel = await buildFeatureManagerPayload(guildId);
            return interaction.update({
                embeds: panel.embeds,
                components: [new ActionRowBuilder().addComponents(menu), ...panel.components]
            });
        }

        if (interaction.isButton() && interaction.customId.startsWith('ogp_toggle_normal_')) {
            const guildId = interaction.customId.replace('ogp_toggle_normal_', '');
            let settings = await ServerSettings.findOne({ guildId });
            if (!settings) settings = new ServerSettings({ guildId });

            settings.normalFeatures = !(settings.normalFeatures ?? true);
            await settings.save();

            const updated = await buildFeatureManagerPayload(guildId);
            return interaction.update({ embeds: updated.embeds, components: updated.components });
        }

        if (interaction.isStringSelectMenu() && interaction.customId.startsWith('ogp_multi_toggle_')) {
            const guildId = interaction.customId.replace('ogp_multi_toggle_', '');
            const selected = interaction.values;

            let settings = await ServerSettings.findOne({ guildId });
            if (!settings) settings = new ServerSettings({ guildId });
            if (!settings.features) settings.features = {};

            for (const item of ALL_FEATURE_KEYS) {
                settings.features[item.value] = selected.includes(item.value);
            }
            settings.markModified('features');
            await settings.save();

            const updated = await buildFeatureManagerPayload(guildId);
            return interaction.update({ embeds: updated.embeds, components: updated.components });
        }

        if (interaction.isButton() && interaction.customId.startsWith('ogp_open_control_')) {
            const guildId = interaction.customId.replace('ogp_open_control_', '');
            const guilds = Array.from(client.guilds.cache.values());

            if (guilds.length > 1) {
                const options = guilds.slice(0, 25).map(g => ({
                    label: (g.name || 'Server').slice(0, 100),
                    value: `ogp_sel_control_${g.id}`,
                    description: `Members: ${g.memberCount} | ID: ${g.id}`.slice(0, 100),
                    default: g.id === guildId
                }));

                const menu = new StringSelectMenuBuilder()
                    .setCustomId('ogp_menu_control')
                    .setPlaceholder('Select server to inspect/control...')
                    .addOptions(options);

                const ctrl = await buildControlPayload(guildId);
                return interaction.reply({
                    embeds: ctrl.embeds,
                    components: [new ActionRowBuilder().addComponents(menu), ...ctrl.components],
                    flags: MessageFlags.Ephemeral
                });
            }

            const ctrl = await buildControlPayload(guildId);
            return interaction.reply(ctrl);
        }

        if (interaction.isStringSelectMenu() && interaction.customId === 'ogp_menu_control') {
            const guildId = interaction.values[0].replace('ogp_sel_control_', '');
            const guilds = Array.from(client.guilds.cache.values());
            const options = guilds.slice(0, 25).map(g => ({
                label: (g.name || 'Server').slice(0, 100),
                value: `ogp_sel_control_${g.id}`,
                description: `Members: ${g.memberCount} | ID: ${g.id}`.slice(0, 100),
                default: g.id === guildId
            }));

            const menu = new StringSelectMenuBuilder()
                .setCustomId('ogp_menu_control')
                .setPlaceholder('Select server to inspect/control...')
                .addOptions(options);

            const ctrl = await buildControlPayload(guildId);
            return interaction.update({
                embeds: ctrl.embeds,
                components: [new ActionRowBuilder().addComponents(menu), ...ctrl.components]
            });
        }

        if (interaction.isButton() && interaction.customId.startsWith('ogp_confirm_leave_')) {
            const guildId = interaction.customId.replace('ogp_confirm_leave_', '');
            const targetGuild = client.guilds.cache.get(guildId);
            if (!targetGuild) {
                return interaction.update({ content: '❌ Guild not found.', embeds: [], components: [] });
            }

            const name = targetGuild.name;
            await targetGuild.leave();
            return interaction.update({
                content: `✅ Successfully left **${name}** (\`${guildId}\`).`,
                embeds: [],
                components: []
            });
        }
    });
};
