const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const Giveaway = require('../models/giveaway');

const BOT_OWNERS = ['1549995551288852584', '1474216218792558735'];

const E = {
    GIFT_BOX: '<a:GIFT_BOX:1583476416266375351>',
    ARROW: '<a:ARROW:1583476425548370051>',
    PARTY: '<a:PARTY:1583476412684177590>',
    CELEBRATE: '<a:CELEBRATE:1583476430627536926>',
    TROPHY: '<a:TROPHY:1583476419495985192>'
};

function parseDuration(durationStr) {
    const regex = /(\d+)([dhms])/g;
    let totalMs = 0;
    let match;

    while ((match = regex.exec(durationStr)) !== null) {
        const value = parseInt(match[1], 10);
        const unit = match[2];
        switch (unit) {
            case 'd': totalMs += value * 24 * 60 * 60 * 1000; break;
            case 'h': totalMs += value * 60 * 60 * 1000; break;
            case 'm': totalMs += value * 60 * 1000; break;
            case 's': totalMs += value * 1000; break;
        }
    }
    return totalMs;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('Host or check real-time giveaways')
        .addSubcommand(sub =>
            sub.setName('start')
                .setDescription('Host a new giveaway')
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Channel where giveaway will be posted')
                        .setRequired(true)
                )
                .addStringOption(option =>
                    option.setName('prize')
                        .setDescription('Prize / Reward for the giveaway')
                        .setRequired(true)
                )
                .addIntegerOption(option =>
                    option.setName('winners')
                        .setDescription('Number of winners')
                        .setMinValue(1)
                        .setMaxValue(20)
                        .setRequired(true)
                )
                .addStringOption(option =>
                    option.setName('duration')
                        .setDescription('Duration (e.g. 1d, 2h, 30m)')
                        .setRequired(true)
                )
                .addStringOption(option =>
                    option.setName('winner_override')
                        .setDescription('Optional: Final winner user IDs (comma/space separated)')
                        .setRequired(false)
                )
        )
        .addSubcommand(sub =>
            sub.setName('list')
                .setDescription('Check currently active giveaways in this server')
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const isBotOwner = typeof interaction.client?.isBotOwner === 'function'
            ? interaction.client.isBotOwner(interaction.user.id)
            : BOT_OWNERS.includes(interaction.user.id);
        const hasPerm = interaction.member?.permissions?.has(PermissionFlagsBits.ManageGuild);

        if (sub === 'list') {
            const active = await Giveaway.find({ guildId: interaction.guild.id, ended: false })
                .sort({ endsAt: 1 })
                .lean();

            if (!active.length) {
                return interaction.reply({
                    content: 'ℹ️ Is server mein abhi koi active giveaway nahi hai.',
                    flags: MessageFlags.Ephemeral
                });
            }

            const lines = active.map((g, i) => {
                const ts = Math.floor(new Date(g.endsAt).getTime() / 1000);
                return `**${i + 1}.** ${E.GIFT_BOX} **${g.prize}**\n` +
                    `${E.ARROW} Channel: <#${g.channelId}> | Winners: \`${g.winnerCount}\` | Ends: <t:${ts}:R>\n` +
                    `${E.ARROW} Message ID: \`${g.messageId}\``;
            });

            const embed = new EmbedBuilder()
                .setColor('#5865F2')
                .setTitle(`${E.TROPHY} Active Giveaways (${active.length})`)
                .setDescription(lines.join('\n\n'))
                .setTimestamp();

            return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
        }

        if (!isBotOwner && !hasPerm) {
            return interaction.reply({
                content: '❌ You do not have permission to host giveaways.',
                flags: MessageFlags.Ephemeral
            });
        }

        const channel = interaction.options.getChannel('channel');
        const prize = interaction.options.getString('prize');
        const winnerCount = interaction.options.getInteger('winners');
        const durationStr = interaction.options.getString('duration');
        const rawOverride = interaction.options.getString('winner_override') || '';

        const durationMs = parseDuration(durationStr);
        if (durationMs <= 0) {
            return interaction.reply({
                content: '❌ Invalid duration format! Use format like `1d`, `2h`, `30m`, or `45s`.',
                flags: MessageFlags.Ephemeral
            });
        }

        const forcedWinners = Array.from(new Set(rawOverride.match(/\d{17,20}/g) || []));
        const endsAt = new Date(Date.now() + durationMs);
        const endTimestamp = Math.floor(endsAt.getTime() / 1000);

        const giveawayEmbed = new EmbedBuilder()
            .setColor('#5865F2')
            .setDescription(
`${E.GIFT_BOX} **GIVEAWAY STARTED** ${E.GIFT_BOX}

${E.ARROW} **Hosted By**    : <@${interaction.user.id}>
${E.ARROW} **Reward**       : ${prize}
${E.ARROW} **Winners**      : ${winnerCount}
${E.ARROW} **Ends**         : <t:${endTimestamp}:R>

────────────────────

➥ React with ${E.PARTY} to enter the giveaway!`
            );

        const giveawayMsg = await channel.send({ embeds: [giveawayEmbed] });
        await giveawayMsg.react(E.PARTY).catch(async () => {
            await giveawayMsg.react('🎉').catch(() => {});
        });

        await Giveaway.create({
            guildId: interaction.guild.id,
            channelId: channel.id,
            messageId: giveawayMsg.id,
            prize,
            winnerCount,
            endsAt,
            hostedBy: interaction.user.id,
            forcedWinners,
            participants: [],
            ended: false
        });

        const overrideNote = forcedWinners.length
            ? `\n🎯 Manual final winner(s): ${forcedWinners.map(id => `<@${id}>`).join(', ')}`
            : '';

        return interaction.reply({
            content: `✅ Giveaway started in <#${channel.id}>!${overrideNote}`,
            flags: MessageFlags.Ephemeral
        });
    }
};
