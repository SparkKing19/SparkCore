const mongoose = require('mongoose');

const giveawaySchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    messageId: { type: String, required: true, unique: true },
    prize: { type: String, required: true },
    winnerCount: { type: Number, default: 1 },
    endsAt: { type: Date, required: true },
    hostedBy: { type: String, required: true },
    forcedWinners: { type: [String], default: [] },
    participants: { type: [String], default: [] },
    ended: { type: Boolean, default: false }
});

giveawaySchema.index({ ended: 1, endsAt: 1 });

module.exports = mongoose.models.Giveaway || mongoose.model('Giveaway', giveawaySchema);
