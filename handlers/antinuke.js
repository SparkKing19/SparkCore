// handlers/antinuke.js
const {
    AuditLogEvent,
    PermissionFlagsBits,
    EmbedBuilder
} = require('discord.js');
const AntinukeConfig = require('../models/antinuke');

const BOT_OWNERS = [
    '1549995551288852584', // FZBOY
    '1474216218792558735'  // DAREQUEEN
];

const DANGEROUS_PERMS = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.MentionEveryone,
    PermissionFlagsBits.ManageWebhooks
];

// Anti-Raid Tracker: Tracks actions per user within a rolling time window
const actionTracker = new Map();

function extractUserId(raw) {
    if (!raw) return null;
    const cleaned = raw.replace(/[<@!>]/g, '').trim();
    return /^\d{17,20}$/.test(cleaned) ? cleaned : null;
}

// Helper: Send logs to Antinuke Logs Channel
async function logAntinuke(guild, config, title, description, color = '#ED4245') {
    if (!config?.antinukeLogsChannelId) return;
    const channel = guild.channels.cache.get(config.antinukeLogsChannelId);
    if (!channel || !channel.isTextBased()) return;

    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
    await channel.send({ embeds: [embed] }).catch(() => {});
}

// Helper: Strip Dangerous Permissions
async function stripHarmfulPerms(member, reason) {
    if (!member || member.id === member.guild.ownerId) return;
    const dangerousRoles = member.roles.cache.filter(role =>
        role.id !== member.guild.id && DANGEROUS_PERMS.some(perm => role.permissions.has(perm))
    );
    if (dangerousRoles.size > 0) {
        await member.roles.remove(dangerousRoles, reason).catch(() => {});
    }
}

function clientUserSafeId(guild) {
    return guild.client.user.id;
}

// Helper: Anti-Raid & Action Detector (>2 actions trigger Anti-Raid)
async function registerActionAndCheckRaid(guild, executor, actionName, config) {
    if (!executor || executor.id === clientUserSafeId(guild)) return false;

    const now = Date.now();
    let userActions = actionTracker.get(executor.id) || [];
    userActions = userActions.filter(timestamp => now - timestamp < 10000); // 10 seconds window
    userActions.push(now);
    actionTracker.set(executor.id, userActions);

    if (userActions.length > 2) {
        const member = await guild.members.fetch(executor.id).catch(() => null);
        if (member) {
            await stripHarmfulPerms(member, 'Anti-Raid: Multiple Dangerous Actions Detected');
        }
        await logAntinuke(
            guild,
            config,
            '🚨 Anti-Raid Protection Triggered',
            `**User:** <@${executor.id}> (\`${executor.id}\`)\n**Trigger:** Exceeded 2+ actions (${actionName}) within 10 seconds.\n**Action:** Harmful permissions/roles stripped immediately.`
        );
        return true;
    }
    return false;
}

module.exports = (client) => {
    client.setMaxListeners(60);

    // ==========================================
    // 1. BOT ADD LOGIC & PUNISHMENTS
    // ==========================================
    client.on('guildMemberAdd', async (member) => {
        if (!member.user.bot) return;

        const config = await AntinukeConfig.findOne({ guildId: member.guild.id });
        if (!config || !config.antiNukeEnabled) return;

        const audit = await member.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.BotAdd }).catch(() => null);
        const entry = audit?.entries.first();
        const executor = entry?.executor;

        const isBotOwner = executor && BOT_OWNERS.includes(executor.id);
        const isServerOwner = executor?.id === member.guild.ownerId;
        const isExtraOwner = config.extraOwners && config.extraOwners.includes(executor?.id);
        const isWhitelistedUser = config.whitelistedUsers && config.whitelistedUsers.includes(executor?.id);
        const isWhitelistedBot = config.whitelistedBots && config.whitelistedBots.includes(member.id);

        const hasBypass = isBotOwner || isServerOwner || isExtraOwner;

        if (hasBypass && isWhitelistedBot) {
            return;
        }

        if (isWhitelistedUser && !hasBypass) {
            await member.kick('Antinuke: Unapproved bot addition by Whitelisted User').catch(() => {});
            await logAntinuke(
                member.guild,
                config,
                'ℹ️ Antinuke: Bot Addition Blocked (WL User)',
                `**Bot:** ${member.user.tag} (\`${member.id}\`)\n**Added By:** <@${executor?.id}>\n**Action:** Bot blocked from entering. No punishment for WL user, logs informed.`
            );
            return;
        }

        if (!hasBypass && !isWhitelistedUser) {
            await member.kick('Antinuke: Unauthorized Bot Addition').catch(() => {});
            if (executor) {
                const offender = await member.guild.members.fetch(executor.id).catch(() => null);
                if (offender && offender.id !== member.guild.ownerId) {
                    await offender.ban({ reason: 'Antinuke: Added an unauthorized bot (3 Days Ban)' }).catch(() => {});
                }
            }
            await logAntinuke(
                member.guild,
                config,
                '🚨 Antinuke: Unauthorized Bot Added (Punished)',
                `**Bot:** ${member.user.tag} (\`${member.id}\`)\n**Added By:** <@${executor?.id}>\n**Action:** Bot kicked & User received instant **3-days ban**.`
            );
            return;
        }

        if (!isWhitelistedBot) {
            await member.kick('Antinuke: Bot not whitelisted').catch(() => {});
        }
    });

    // ==========================================
    // 2. SECURITY RULES & PERMISSION MONITORING
    // ==========================================
    client.on('guildMemberUpdate', async (oldMember, newMember) => {
        const config = await AntinukeConfig.findOne({ guildId: newMember.guild.id });
        if (!config || !config.antiNukeEnabled) return;

        const isBotOwner = BOT_OWNERS.includes(newMember.id);
        const isServerOwner = newMember.id === newMember.guild.ownerId;
        const isExtraOwner = config.extraOwners && config.extraOwners.includes(newMember.id);
        const isWhitelisted = config.whitelistedUsers && config.whitelistedUsers.includes(newMember.id);

        if (isBotOwner || isServerOwner || isExtraOwner) return;
        if (isWhitelisted) return;

        const hasHarmful = DANGEROUS_PERMS.some(perm => newMember.permissions.has(perm));
        if (hasHarmful) {
            await stripHarmfulPerms(newMember, 'Antinuke Security: Unwhitelisted user received dangerous permissions');
            await logAntinuke(
                newMember.guild,
                config,
                '🛡️ Antinuke Security: Harmful Permissions Stripped',
                `**User:** <@${newMember.id}> (\`${newMember.id}\`) received dangerous permissions.\n**Action:** Roles with administrative/harmful permissions instantly removed.`
            );
        }
    });

    // ==========================================
    // 3. AUDIT LOG SECURITY WATCHERS
    // ==========================================
    const watchAction = async (guild, auditType, actionName) => {
        const config = await AntinukeConfig.findOne({ guildId: guild.id });
        if (!config || !config.antiNukeEnabled) return;

        const audit = await guild.fetchAuditLogs({ limit: 1, type: auditType }).catch(() => null);
        const entry = audit?.entries.first();
        if (!entry) return;

        const executor = entry.executor;
        if (!executor || executor.id === clientUserSafeId(guild)) return;

        const isBypassed = BOT_OWNERS.includes(executor.id) || executor.id === guild.ownerId || config.extraOwners?.includes(executor.id);
        if (isBypassed) return;

        const isWlUser = config.whitelistedUsers?.includes(executor.id);

        const isRaid = await registerActionAndCheckRaid(guild, executor, actionName, config);
        if (isRaid) return;

        if (isWlUser) {
            await logAntinuke(
                guild,
                config,
                `⚠️ Antinuke: Whitelisted User Action (${actionName})`,
                `**User:** <@${executor.id}> (\`${executor.id}\`) performed **${actionName}**.\n**Status:** Whitelisted (Logged for review).`
            );
        }
    };

    client.on('channelDelete', ch => ch.guild && watchAction(ch.guild, AuditLogEvent.ChannelDelete, 'Channel Delete'));
    client.on('roleDelete', r => r.guild && watchAction(r.guild, AuditLogEvent.RoleDelete, 'Role Delete'));
    client.on('guildBanAdd', b => b.guild && watchAction(b.guild, AuditLogEvent.MemberBanAdd, 'Member Ban'));
    client.on('guildMemberRemove', async m => {
        if (!m.guild) return;
        const audit = await m.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberKick }).catch(() => null);
        const entry = audit?.entries.first();
        if (entry && entry.target?.id === m.id && Date.now() - entry.createdTimestamp < 3000) {
            watchAction(m.guild, AuditLogEvent.MemberKick, 'Member Kick');
        }
    });

    // ==========================================
    // 4. PREFIX COMMANDS (%extraowner, %wl, %antinuke, %set-antinuke)
    // ==========================================
    client.on('messageCreate', async (message) => {
        if (message.author.bot || !message.guild || !message.content.startsWith('%')) return;

        const args = message.content.slice(1).trim().split(/ +/);
        const cmd = args.shift()?.toLowerCase();

        let config = await AntinukeConfig.findOne({ guildId: message.guild.id });
        if (!config) {
            config = await AntinukeConfig.create({ guildId: message.guild.id });
        }

        const isBotOwner = BOT_OWNERS.includes(message.author.id);
        const isServerOwner = message.author.id === message.guild.ownerId;
        const isExtraOwner = isBotOwner || (config.extraOwners && config.extraOwners.includes(message.author.id));

        if (!isBotOwner && !isServerOwner && !isExtraOwner) return;

        // %antinuke enable/disable/status
        if (cmd === 'antinuke') {
            const sub = args[0]?.toLowerCase();
            if (sub === 'enable') {
                config.antiNukeEnabled = true;
                await config.save();
                return message.reply('✅ Antinuke protection has been **ENABLED**.');
            } else if (sub === 'disable') {
                config.antiNukeEnabled = false;
                await config.save();
                return message.reply('⚠️ Antinuke protection has been **DISABLED**.');
            } else if (sub === 'status') {
                const ownerUser = await message.guild.fetchOwner().catch(() => null);
                const extraOwnersList = config.extraOwners.length > 0 ? config.extraOwners.map(id => `<@${id}>`).join(', ') : 'None';
                const wlUsersList = config.whitelistedUsers.length > 0 ? config.whitelistedUsers.map(id => `<@${id}>`).join(', ') : 'None';
                const wlBotsList = config.whitelistedBots.length > 0 ? config.whitelistedBots.map(id => `<@${id}>`).join(', ') : 'None';

                const statusEmbed = new EmbedBuilder()
                    .setColor(config.antiNukeEnabled ? '#2ECC71' : '#ED4245')
                    .setTitle('🛡️ Antinuke Security Status Chart')
                    .addFields(
                        { name: '🟢 Antinuke State', value: config.antiNukeEnabled ? '`ENABLED`' : '`DISABLED`', inline: true },
                        { name: '👑 Server Owner', value: ownerUser ? `<@${ownerUser.id}>` : 'Unknown', inline: true },
                        { name: '⭐ Extra Owners', value: extraOwnersList, inline: false },
                        { name: '📋 Whitelisted Users', value: wlUsersList, inline: false },
                        { name: '🤖 Whitelisted Bots', value: wlBotsList, inline: false },
                        { name: '📁 Logs Channel', value: config.antinukeLogsChannelId ? `<#${config.antinukeLogsChannelId}>` : '`Not Set`', inline: false }
                    )
                    .setTimestamp();

                return message.reply({ embeds: [statusEmbed] });
            }
        }

        // %set-antinuke logs <#channel/id>
        if (cmd === 'set-antinuke' && args[0]?.toLowerCase() === 'logs') {
            const channel = message.mentions.channels.first() || message.guild.channels.cache.get(args[1]);
            if (!channel) return message.reply('❌ Usage: `%set-antinuke logs <#channel/ID>`');
            config.antinukeLogsChannelId = channel.id;
            await config.save();
            return message.reply(`✅ Antinuke logs channel successfully set to <#${channel.id}>.`);
        }

        // %extraowner add/remove (@user / user id)
        if (cmd === 'extraowner') {
            const action = args[0]?.toLowerCase();
            const targetId = extractUserId(args[1]);

            if (!['add', 'remove'].includes(action) || !targetId) {
                return message.reply('❌ Usage:\n• `%extraowner add <@user / user_id>`\n• `%extraowner remove <@user / user_id>`');
            }

            if (action === 'add') {
                const targetUser = await client.users.fetch(targetId).catch(() => null);
                if (!targetUser) return message.reply('❌ Target user not found.');

                if (!config.extraOwners.includes(targetId)) {
                    config.extraOwners.push(targetId);
                    await config.save();
                }
                return message.reply(`✅ <@${targetId}> has been added as an **Extra Owner**.`);
            } else {
                config.extraOwners = config.extraOwners.filter(id => id !== targetId);
                await config.save();
                return message.reply(`🗑️ <@${targetId}> has been removed from **Extra Owners**.`);
            }
        }

        // %wl add/remove (@user / user id)
        if (cmd === 'wl') {
            const action = args[0]?.toLowerCase();
            const targetId = extractUserId(args[1]);

            if (!['add', 'remove'].includes(action) || !targetId) {
                return message.reply('❌ Usage:\n• `%wl add <@user / user_id>`\n• `%wl remove <@user / user_id>`');
            }

            if (action === 'add') {
                const targetUser = await client.users.fetch(targetId).catch(() => null);
                if (!targetUser) return message.reply('❌ Target user not found.');

                const field = targetUser.bot ? 'whitelistedBots' : 'whitelistedUsers';
                if (!config[field].includes(targetId)) {
                    config[field].push(targetId);
                    await config.save();
                }
                return message.reply(`✅ <@${targetId}> has been added to the **Whitelist**.`);
            } else {
                config.whitelistedUsers = config.whitelistedUsers.filter(id => id !== targetId);
                config.whitelistedBots = config.whitelistedBots.filter(id => id !== targetId);
                await config.save();
                return message.reply(`🗑️ <@${targetId}> has been removed from the **Whitelist**.`);
            }
        }
    });

    console.log('✔ Recreated Advanced Antinuke & Anti-Raid System Loaded.');
};
