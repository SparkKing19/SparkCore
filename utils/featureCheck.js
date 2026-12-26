// utils/featureCheck.js
const ServerSettings = require('../models/serverSettings');

async function isFeatureEnabled(guildId, featureName) {
    if (!guildId) return false;
    
    const settings = await ServerSettings.findOne({ guildId });
    if (!settings || !settings.features) return false; // Default disabled if not configured
    
    return Boolean(settings.features[featureName]);
}

async function isNormalFeatureEnabled(guildId) {
    if (!guildId) return true;
    
    const settings = await ServerSettings.findOne({ guildId });
    if (!settings) return true;
    
    return settings.normalFeatures ?? true;
}

module.exports = { 
    isFeatureEnabled, 
    isNormalFeatureEnabled 
};
