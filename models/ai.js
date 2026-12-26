// models/ai.js
const mongoose = require('mongoose');

// ============================================================================
// SPARKCORE AI FEATURE USAGE GUIDE (PER-FEATURE INSTRUCTIONS)
// ============================================================================
// // AI CHANNEL & READER: %ai set (channel bind), %ai off, %ai clear, %ai reader (server info popup button)
// // AI CHAT TRIGGER: AI-only channel me normal chat ya kisi bhi channel me @bot ping karne par reply (@everyone par reply nahi)
// // SERVER MANAGEMENT (%tools - Bot Owner / Server Owner): createchan, delchan, createrole, delrole, kick, ban, unban, timeout, untimeout, purge, dm, announce
// // BOT OWNER DM COMMAND: Bot owner @bot @member ko dm <message> bole to bot us member ko DM bhejega
// // MODERATION & AUTOMOD: Bad words, links, IP/domain, media, cooldown, ping, spam rules; logs-only warnings; %channel allow/deny
// // ANTINUKE & ANTI-RAID: %antinuke enable/disable/status, %set-antinuke logs, %extraowner add/remove, %wl add/remove
// // WELCOME & GOODBYE: !set-welcome toggle, local welcome card renderer, §§welcome demo, join/leave notifications
// // MUSIC SYSTEM (24/7 + YT/SC): +play <name/url/playlist>, +join, +pause, +resume, +skip, +stop, +queue, +autoplay, +247, +panel, 12 audio filters
// // TICKET & MAILBOX: Ticket panels, DM Mail Box support tickets, Bot Owner reply/close modals
// // GIVEAWAY & LEVELING: Reaction giveaways, non-embed XP leveling, invite tracking, stats, custom syntax store, temp VC
// // AUTORESPONSE, ONBOARDING, STATS & UTILS: Auto-responses, onboarding setup, server stats, emoji/soundboard bulk adder, YT notifications
// ============================================================================

const aiSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    channelId: { type: String, default: null },
    enabled: { type: Boolean, default: true },
    serverInfo: { type: String, default: '' },
    readerMessageId: { type: String, default: null },
    readerChannelId: { type: String, default: null }
}, { timestamps: true });

module.exports = mongoose.model('AIConfig', aiSchema);
