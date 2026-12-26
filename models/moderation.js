const mongoose = require('mongoose');

const moderationSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    badWords: { type: [String], default: [] },
    modLogsChannelId: { type: String, default: null },
    
    defaultMedia: { type: Boolean, default: false },
    defaultLinks: { type: Boolean, default: false },
    defaultIpDomain: { type: Boolean, default: false },
    defaultCooldown: { type: Boolean, default: false },
    defaultPing: { type: Boolean, default: false },
    defaultSpam: { type: Boolean, default: false },

    channelOverrides: { 
        type: Map, 
        of: new mongoose.Schema({
            media: Boolean,
            links: Boolean,
            ipDomain: Boolean,
            cooldown: Boolean,
            ping: Boolean,
            spam: Boolean
        }, { _id: false }), 
        default: {} 
    }
});

const templateSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true },
    creatorId: String,
    roles: Array,
    channels: Array,
    createdAt: { type: Date, default: Date.now }
});

const ModerationConfig = mongoose.models.ModerationConfig || mongoose.model('ModerationConfig', moderationSchema);
const GlobalTemplate = mongoose.models.GlobalTemplate || mongoose.model('GlobalTemplate', templateSchema);

module.exports = ModerationConfig;
module.exports.ModerationConfig = ModerationConfig;
module.exports.GlobalTemplate = GlobalTemplate;
