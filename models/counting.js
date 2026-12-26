// models/counting.js
const mongoose = require('mongoose');

const countingSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    channelId: { type: String, default: null },
    currentCount: { type: Number, default: 0 },
    lastUserId: { type: String, default: null }
});

module.exports = mongoose.model('CountingConfig', countingSchema);
