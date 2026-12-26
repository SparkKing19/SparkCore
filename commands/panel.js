// commands/panel.js
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const ServerSettings = require('../models/serverSettings');

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

const ON_EMOJI_ID = '1583476597111914648';

const PAGE_TO_FEATURE = {
    1: { key: 'welcome', name: 'Welcome System' },
    2: { key: 'ticket', name: 'Ticket System' },
    3: { key: 'onboarding', name: 'Onboarding System' },
    4: { key: 'stats', name: 'Server Stats' },
    5: { key: 'store', name: 'Store System' },
    6: { key: 'moderation', name: 'Moderation System' },
    7: { key: 'autoresponse', name: 'Auto Response' },
    8: { key: 'voicegen', name: 'Voice Generator' },
    9: { key: 'apply', name: 'Staff Application' },
    10: { key: 'youtube', name: 'YouTube Notifier' },
    11: { key: 'invite', name: 'Invite Tracker' },
    12: { key: 'goodbye', name: 'Goodbye System' },
    13: { key: 'leveling', name: 'Leveling System' },
    14: { key: 'botprofile', name: 'Bot Profile System' },
    15: { key: 'staff', name: 'Staff Board & Auto Promotion' }
};

module.exports = {
    data: new SlashCommandBuilder()
        .setName('panel')
        .setDescription('Advanced bot configuration control panel organized by Books')
        .addIntegerOption(option =>
            option.setName('book')
                .setDescription('Select configuration book')
                .setRequired(true)
                .addChoices(
                    { name: 'Book 1 (Pages 1 - 5)', value: 1 },
                    { name: 'Book 2 (Pages 6 - 10)', value: 2 },
                    { name: 'Book 3 (Pages 11 - 15)', value: 3 }
                )
        )
        .addIntegerOption(option =>
            option.setName('page')
                .setDescription('Select specific page number')
                .setRequired(true)
                .addChoices(
                    // Book 1
                    { name: 'Page 1 - Welcome System (Book 1)', value: 1 },
                    { name: 'Page 2 - Ticket System (Book 1)', value: 2 },
                    { name: 'Page 3 - Onboarding System (Book 1)', value: 3 },
                    { name: 'Page 4 - Stats System (Book 1)', value: 4 },
                    { name: 'Page 5 - Store System (Book 1)', value: 5 },
                    // Book 2
                    { name: 'Page 6 - Moderation System (Book 2)', value: 6 },
                    { name: 'Page 7 - Auto Response (Book 2)', value: 7 },
                    { name: 'Page 8 - Voice Generator (Book 2)', value: 8 },
                    { name: 'Page 9 - Staff Application (Book 2)', value: 9 },
                    { name: 'Page 10 - YouTube Notifier (Book 2)', value: 10 },
                    // Book 3
                    { name: 'Page 11 - Invite System (Book 3)', value: 11 },
                    { name: 'Page 12 - Goodbye System (Book 3)', value: 12 },
                    { name: 'Page 13 - Leveling System (Book 3)', value: 13 },
                    { name: 'Page 14 - Bot Profile System (Book 3)', value: 14 },
                    { name: 'Page 15 - Staff Board & Auto Promotion (Book 3)', value: 15 }
                )
        ),

    async execute(interaction) {
        const isBotOwner = BOT_OWNERS.includes(interaction.user.id);
        const book = interaction.options.getInteger('book');
        const page = interaction.options.getInteger('page');

        if (book === 1 && (page < 1 || page > 5)) {
            return interaction.reply({ content: '❌ Only **Pages 1 to 5** are available within Book 1.', ephemeral: true });
        }
        if (book === 2 && (page < 6 || page > 10)) {
            return interaction.reply({ content: '❌ Only **Pages 6 to 10** are available within Book 2.', ephemeral: true });
        }
        if (book === 3 && (page < 11 || page > 15)) {
            return interaction.reply({ content: '❌ Only **Pages 11 to 15** are available within Book 3.', ephemeral: true });
        }

        const featureInfo = PAGE_TO_FEATURE[page];
        if (featureInfo && featureInfo.key && page !== 15 && !isBotOwner) {
            const settings = await ServerSettings.findOne({ guildId: interaction.guild.id });
            if (!settings || !settings.features || !settings.features[featureInfo.key]) {
                return interaction.reply({
                    content: `🔒 Access Restricted: The **${featureInfo.name}** module is currently **DISABLED** for this server.\nPlease reach out to the Bot Owner to unlock or enable this feature.`,
                    ephemeral: true
                });
            }
        }

        // BOOK 1
        if (page === 1) {
            const embed = new EmbedBuilder()
                .setTitle('✨ [Book 1] Welcome Management')
                .setDescription('Establish an engaging first impression for new members with custom greetings, media cards, and designated channels.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_welcome_modal').setLabel('Setup Welcome').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 2) {
            const embed = new EmbedBuilder()
                .setTitle('🎫 [Book 1] Ticket Support System')
                .setDescription('Deploy interactive support ticket creation panels, manage staff permissions, and configure transcript logging.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_ticket_modal').setLabel('Setup Ticket').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 3) {
            const embed = new EmbedBuilder()
                .setTitle('🔰 [Book 1] Onboarding Architecture')
                .setDescription('Streamline member integration through step-by-step role assignment menus and interactive verification flows.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_onboarding_modal').setLabel('Setup Onboarding').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 4) {
            const embed = new EmbedBuilder()
                .setTitle('📊 [Book 1] Real-Time Server Stats')
                .setDescription('Configure automated dynamic counter channels to display member counts, bot ratios, and user metrics.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_stats_modal').setLabel('Setup Stats').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 5) {
            const embed = new EmbedBuilder()
                .setTitle('🛒 [Book 1] Store & Economy System')
                .setDescription('Set up in-server store items, pricing tiers, automated role purchases, and catalog categories.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_store_modal').setLabel('Setup Store').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });

        // BOOK 2
        } else if (page === 6) {
            const embed = new EmbedBuilder()
                .setTitle('🛡️ [Book 2] Advanced Moderation Control')
                .setDescription('Protect server integrity by configuring strict automod filters, blacklisted keywords, and staff hierarchies.')
                .setColor('#ED4245');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_mod_modal').setLabel('Setup Moderation').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Danger)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 7) {
            const embed = new EmbedBuilder()
                .setTitle('🤖 [Book 2] Auto Response Intelligence')
                .setDescription('Create automated bot reply triggers triggered by custom keywords, specific phrases, or shared links.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_autoresponse_modal').setLabel('Setup Auto Response').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 8) {
            const embed = new EmbedBuilder()
                .setTitle('🔊 [Book 2] Dynamic Voice Generator')
                .setDescription('Enable join-to-create temporary voice channels with automatic user limit controls and custom channel naming.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_tempvc_modal').setLabel('Setup Voice Generator').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 9) {
            const embed = new EmbedBuilder()
                .setTitle('📝 [Book 2] Staff Application System')
                .setDescription('Deploy structured applicant questionnaires, designated reviewer channels, and automated log archives.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_apply_modal').setLabel('Setup Applications').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 10) {
            const embed = new EmbedBuilder()
                .setTitle('▶️ [Book 2] YouTube Broadcast Notifier')
                .setDescription('Integrate YouTube channel feeds for instant, automated upload alerts sent directly to your announcement channels.')
                .setColor('#FF0000');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_yt_modal').setLabel('Setup YouTube Notifier').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Danger)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });

        // BOOK 3
        } else if (page === 11) {
            const embed = new EmbedBuilder()
                .setTitle('🔗 [Book 3] Invite Tracking Suite')
                .setDescription('Monitor member acquisition sources accurately with custom invite counts, join logs, and analytics.')
                .setColor('#5865F2');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_invite_modal').setLabel('Setup Invite System').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 12) {
            const embed = new EmbedBuilder()
                .setTitle('👋 [Book 3] Goodbye Notification Center')
                .setDescription('Configure personalized departure alerts and exit logs to keep track of member retention gracefully.')
                .setColor('#ED4245');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_goodbye_modal').setLabel('Setup Goodbye').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Danger)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 13) {
            const embed = new EmbedBuilder()
                .setTitle('🏆 [Book 3] Leveling & XP Progression')
                .setDescription('Reward community engagement with text and voice XP gain models, interactive rank-up notifications, and role prizes.')
                .setColor('#F1C40F');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_leveling_modal').setLabel('Setup Leveling').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 14) {
            const embed = new EmbedBuilder()
                .setTitle('👤 [Book 3] Bot Profile Customizer')
                .setDescription('Personalize the bot identity specifically for this server by overriding nicknames, banners, and statuses.')
                .setColor('#9B59B6');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_botprofile_modal').setLabel('Setup Bot Profile').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        } else if (page === 15) {
            const embed = new EmbedBuilder()
                .setTitle('📊 [Book 3] Staff Board & Auto Promotion')
                .setDescription('Configure live staff activity leaderboards, daily chat/VC targets, and automated role promotion/demotion rules.')
                .setColor('#2ECC71');
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('open_staff_system_modal').setLabel('Configure Staff System').setEmoji(ON_EMOJI_ID).setStyle(ButtonStyle.Primary)
            );
            return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        }
    }
};
