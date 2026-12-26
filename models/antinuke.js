const mongoose = require('mongoose');

const antinukeSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    antiNukeEnabled: { type: Boolean, default: false },
    extraOwners: { type: [String], default: [] },
    whitelistedUsers: { type: [String], default: [] },
    whitelistedBots: { type: [String], default: [] },
    antinukeLogsChannelId: { type: String, default: null }
});

module.exports = mongoose.model('AntinukeConfig', antinukeSchema);
