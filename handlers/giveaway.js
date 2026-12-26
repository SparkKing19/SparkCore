const { EmbedBuilder } = require('discord.js');
const mongoose = require('mongoose');
const Giveaway = require('../models/giveaway');

const E = {
    GIFT_BOX: '<a:GIFT_BOX:1583476416266375351>',
    ARROW: '<a:ARROW:1583476425548370051>',
    PARTY_ID: '1583476412684177590',
    CELEBRATE: '<a:CELEBRATE:1583476430627536926>',
    TROPHY: '<a:TROPHY:1583476419495985192>'
};

async function endGiveaway(client, g) {
    const locked = await Giveaway.findOneAndUpdate(
        { _id: g._id, ended: false },
        { $set: { ended: true } },
        { new: true }
    );
    if (!locked) return;

    const guild = client.guilds.cache.get(locked.guildId);
    if (!guild) return;

    const channel = guild.channels.cache.get(locked.channelId);
    if (!channel) return;

    const message = await channel.messages.fetch(locked.messageId).catch(() => null);
    if (!message) return;

    const reaction = message.reactions.cache.get(E.PARTY_ID) || message.reactions.cache.get('🎉');
    let validUsers = [];
    if (reaction) {
        const users = await reaction.users.fetch().catch(() => null);
        if (users) validUsers = users.filter(u => !u.bot).map(u => u.id);
    }

    const winners = [];
    if (Array.isArray(locked.forcedWinners) && locked.forcedWinners.length > 0) {
        winners.push(...locked.forcedWinners.slice(0, locked.winnerCount));
    }

    const remainingNeeded = Math.max(0, locked.winnerCount - winners.length);
    if (remainingNeeded > 0 && validUsers.length > 0) {
        const pool = validUsers.filter(id => !winners.includes(id)).sort(() => 0.5 - Math.random());
        winners.push(...pool.slice(0, remainingNeeded));
    }

    const winnersText = winners.length > 0
        ? winners.map(w => `▸ <@${w}>`).join('\n')
        : '▸ No valid entries found.';

    const endedEmbed = new EmbedBuilder()
        .setColor('#ED4245')
        .setDescription(
`${E.GIFT_BOX} **GIVEAWAY ENDED** ${E.GIFT_BOX}

${E.ARROW} **Reward**       : ${locked.prize}
${E.ARROW} **Total Winners**: ${locked.winnerCount}

────────────────────

${E.TROPHY} **WINNERS**
${winnersText}

────────────────────

${E.CELEBRATE} Congratulations to all the winners!`
        );

    await message.edit({ embeds: [endedEmbed], components: [] }).catch(() => {});

    if (winners.length > 0) {
        await channel.send({
            content: `${E.CELEBRATE} Congratulations ${winners.map(w => `<@${w}>`).join(', ')}! You won **${locked.prize}**!`
        }).catch(() => {});
    } else {
        await channel.send({
            content: `⚠️ Giveaway for **${locked.prize}** ended with no valid entries.`
        }).catch(() => {});
    }
}

module.exports = (client) => {
    let running = false;
    setInterval(async () => {
        if (running || mongoose.connection.readyState !== 1) return;
        running = true;
        try {
            const dueGiveaways = await Giveaway.find({ ended: false, endsAt: { $lte: new Date() } });
            for (const g of dueGiveaways) {
                await endGiveaway(client, g);
            }
        } catch (err) {
            console.error('[GIVEAWAY TICK ERROR]:', err.message || err);
        } finally {
            running = false;
        }
    }, 2000);

    console.log('✔ Original Giveaway handler updated.');
};
