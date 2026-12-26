// commands/purge.js
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, MessageFlags } = require('discord.js');
const ModerationConfigModel = require('../models/moderation');
const ModerationConfig = ModerationConfigModel.ModerationConfig || ModerationConfigModel;

const BOT_OWNERS = ['1549995551288852584', '1474216218792558735'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purge')
        .setDescription('Channel se messages bulk delete karein')
        .addIntegerOption(opt =>
            opt.setName('amount')
                .setDescription('Delete karne wale messages ki sankhya (1-100)')
                .setMinValue(1)
                .setMaxValue(100)
                .setRequired(true)
        ),

    async execute(interaction) {
        if (!interaction.guild || !interaction.channel) {
            return interaction.reply({
                content: '❌ Ye command sirf kisi server ke text channel me kaam karti hai.',
                flags: MessageFlags.Ephemeral
            }).catch(() => {});
        }

        const config = await ModerationConfig.findOne({ guildId: interaction.guild.id }).catch(() => null);
        const userId = interaction.user?.id;
        const memberPermissions = interaction.member?.permissions;

        const isBotOwner = Boolean(userId && BOT_OWNERS.includes(userId));
        const isOwner = Boolean(userId && userId === interaction.guild.ownerId);
        const isExtraOwner = Boolean(userId && Array.isArray(config?.extraOwners) && config.extraOwners.includes(userId));
        const isAdmin = Boolean(memberPermissions && typeof memberPermissions.has === 'function' && memberPermissions.has(PermissionFlagsBits.Administrator));

        const rawUserPerms = config?.userModPerms;
        const userGrantedPerms = userId
            ? (rawUserPerms instanceof Map ? rawUserPerms.get(userId) : rawUserPerms?.[userId]) || []
            : [];

        const hasPerm = isBotOwner || isOwner || isExtraOwner || isAdmin || userGrantedPerms.includes('purge');

        if (!hasPerm) {
            return interaction.reply({
                content: '❌ You do not have permission to execute `/purge`.',
                flags: MessageFlags.Ephemeral
            }).catch(() => {});
        }

        if (typeof interaction.channel.bulkDelete !== 'function') {
            return interaction.reply({
                content: '❌ Is channel me bulk delete supported nahi hai.',
                flags: MessageFlags.Ephemeral
            }).catch(() => {});
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const amount = interaction.options.getInteger('amount');

        try {
            const deleted = await interaction.channel.bulkDelete(amount, true);

            const logEmbed = new EmbedBuilder()
                .setColor('#F39C12')
                .setTitle('🧹 Messages Purged')
                .addFields(
                    { name: 'Channel', value: `<#${interaction.channel.id}>`, inline: true },
                    { name: 'Moderator', value: `<@${userId}>`, inline: true },
                    { name: 'Deleted Count', value: `\`${deleted.size}\``, inline: true }
                )
                .setTimestamp();

            if (config?.modLogsChannelId) {
                const logsChannel = interaction.guild.channels.cache.get(config.modLogsChannelId);
                if (logsChannel && logsChannel.isTextBased()) {
                    await logsChannel.send({ embeds: [logEmbed] }).catch(() => {});
                }
            }

            return interaction.editReply(`🧹 **${deleted.size}** messages successfully delete kar diye gaye.`);
        } catch (err) {
            return interaction.editReply(`❌ Purge error: \`${err.message}\``);
        }
    }
};
