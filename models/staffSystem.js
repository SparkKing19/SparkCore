const mongoose = require('mongoose');

const staffMemberStatSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    messagesToday: { type: Number, default: 0 },
    vcSecondsToday: { type: Number, default: 0 },
    totalMessages: { type: Number, default: 0 },
    totalVcSeconds: { type: Number, default: 0 },
    points: { type: Number, default: 0 },
    goodStreak: { type: Number, default: 0 },
    badStreak: { type: Number, default: 0 },
    lastEvaluatedAt: { type: Date, default: null }
}, { _id: false });

const staffSystemSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: true },

    // Channels
    boardChannelId: { type: String, default: null },
    tasksChannelId: { type: String, default: null },
    logsChannelId: { type: String, default: null },

    // Live message IDs for auto-editing
    boardMessageId: { type: String, default: null },
    tasksMessageId: { type: String, default: null },

    // Daily targets
    dailyMessagesTarget: { type: Number, default: 100 },
    dailyVcMinutesTarget: { type: Number, default: 30 },
    cycleDays: { type: Number, default: 7 },

    // Hierarchy: lowest -> highest role IDs
    staffRoles: { type: [String], default: [] },

    // Auto promotion / demotion rules
    promoteStreak: { type: Number, default: 2 },
    demoteStreak: { type: Number, default: 2 },
    minScorePercent: { type: Number, default: 70 },

    // Daily reset & evaluation tracking
    lastResetKey: { type: String, default: '' },
    lastCycleAt: { type: Date, default: null },

    members: { type: [staffMemberStatSchema], default: [] }
});

module.exports = mongoose.models.StaffSystem || mongoose.model('StaffSystem', staffSystemSchema);
