// models/music.js
const mongoose = require('mongoose');

const musicSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  permanentVcId: { type: String, default: null },
  voiceChannelId: { type: String, default: null },
  musicChannelId: { type: String, default: null },
  textChannelId: { type: String, default: null },
  panelMessageId: { type: String, default: null },
  enabled247: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('MusicConfig', musicSchema);
