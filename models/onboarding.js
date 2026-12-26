// models/onboarding.js
const mongoose = require('mongoose');

const onboardingOptionSchema = new mongoose.Schema({
    emoji: { type: String, default: null },
    label: { type: String, required: true },
    roleId: { type: String, required: true }
});

const onboardingStepSchema = new mongoose.Schema({
    emoji: { type: String, default: '⭐' },
    title: { type: String, required: true },
    question: { type: String, required: true },
    isMultiple: { type: Boolean, default: false },
    mode: { type: String, enum: ['emoji', 'popup'], default: 'popup' },
    channelId: { type: String, default: null },
    options: [onboardingOptionSchema]
});

const onboardingSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    rawTitles: { type: String, default: '' },
    rawConfig: { type: String, default: '' },
    rawChannels: { type: String, default: '' },
    messageIds: [{ type: String }],
    steps: [onboardingStepSchema]
});

module.exports = mongoose.model('OnboardingConfig', onboardingSchema);
