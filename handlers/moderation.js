// handlers/moderation.js
const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
    AuditLogEvent
} = require('discord.js');
const { ModerationConfig } = require('../models/moderation');
const { isFeatureEnabled } = require('../utils/featureCheck');

const BOT_OWNERS = ['1549995551288852584', '1474216218792558735'];

const userCooldowns = new Map();
const spamTracker = new Map();
const userWarnings = new Map();

const LINK_REGEX = /(https?:\/\/[^\s]+)|(discord\.(gg|io|me|li)\/[^\s]+)|(discordapp\.com\/invite\/[^\s]+)/i;
const IP_OR_DOMAIN_REGEX = /(?:\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b)|(?:[a-zA-Z0-9-]+\.)+(?:com|net|org|io|me|xyz|gg|in|fun|play|server|site|store|online|tech|info|co)(?::\d{2,5})?/i;

async function sendAuditLog(guild, auditType, title, description, color = '#5865F2', fields = []) {
    try {
        if (!guild) return;
        const config = await ModerationConfig.findOne({ guildId: guild.id });
        if (!config || !config.modLogsChannelId) return;

        const logChannel = guild.channels.cache.get(config.modLogsChannelId);
        if (!logChannel || !logChannel.isTextBased()) return;

        let executorName = 'Unknown / System';
        try {
            if (auditType && guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
                const fetchedLogs = await guild.fetchAuditLogs({ limit: 1, type: auditType });
                const auditEntry = fetchedLogs.entries.first();
                if (auditEntry && (Date.now() - auditEntry.createdTimestamp < 8000) && auditEntry.executor) {
                    executorName = `<@${auditEntry.executor.id}> (${auditEntry.executor.tag})`;
                }
            }
        } catch (_) {}

        const embed = new EmbedBuilder()
            .setColor(color)
            .setTitle(title)
            .setDescription(`${description}\n👤 **Action By:** ${executorName}`)
            .setTimestamp();

        if (fields.length > 0) embed.addFields(fields);
        await logChannel.send({ embeds: [embed] }).catch(() => {});
    } catch (e) {
        console.error('Audit Log Dispatch Error:', e);
    }
}

// Logs-only warning/violation handler (no public chat warning, no timeout punishment for spam/ping/cooldown)
async function handleViolationNoPunishment(message, ruleName, reason) {
    const userId = message.author.id;
    const key = `${message.guild.id}_${userId}_${ruleName}`;
    const warns = (userWarnings.get(key) || 0) + 1;
    userWarnings.set(key, warns);

    await message.delete().catch(() => {});

    await sendAuditLog(
        message.guild,
        null,
        `🛡️ AutoMod Action (${ruleName})`,
        `**User:** <@${userId}> (\`${userId}\`)\n**Channel:** <#${message.channel.id}>\n**Reason:** ${reason}\n**Logged Count:** ${warns}\n**Punishment:** None (Message removed only)`,
        '#3498DB'
    );
}

// Punishable rules (Blocked Words / Media / Links / IP-Domain) - logged only, no public chat warning
async function handleRuleViolation(message, ruleName, maxWarns, timeoutDurationMs, reason) {
    const userId = message.author.id;
    const key = `${message.guild.id}_${userId}_${ruleName}`;
    let warns = (userWarnings.get(key) || 0) + 1;

    await message.delete().catch(() => {});

    if (warns < maxWarns) {
        userWarnings.set(key, warns);
        await sendAuditLog(
            message.guild,
            null,
            `⚠️ AutoMod Warning (${ruleName})`,
            `**User:** <@${userId}> (\`${userId}\`)\n**Channel:** <#${message.channel.id}>\n**Reason:** ${reason}\n**Warning Count:** ${warns}/${maxWarns}`,
            '#F1C40F'
        );
    } else {
        userWarnings.set(key, 0);
        if (message.member?.moderatable) {
            await message.member.timeout(timeoutDurationMs, `AutoMod Escalation: ${ruleName}`).catch(() => {});
        }
        await sendAuditLog(
            message.guild,
            null,
            `🔇 AutoMod Timeout (${ruleName})`,
            `**User:** <@${userId}> (\`${userId}\`)\n**Channel:** <#${message.channel.id}>\n**Action:** Timed out for ${Math.round(timeoutDurationMs / 60000)}m\n**Reason:** ${reason}`,
            '#ED4245'
        );
    }
}

module.exports = (client) => {
    // 1. Channel Overrides Command (%channel)
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot || !message.content.startsWith('%')) return;
        if (!(await isFeatureEnabled(message.guild.id, 'moderation'))) return;

        const args = message.content.slice(1).trim().split(/ +/);
        const cmd = args[0]?.toLowerCase();

        if (cmd === 'channel') {
            const config = await ModerationConfig.findOne({ guildId: message.guild.id }) || await ModerationConfig.create({ guildId: message.guild.id });
            const isBotOwner = BOT_OWNERS.includes(message.author.id);
            const isServerOwner = message.author.id === message.guild.ownerId;
            const isExtraOwner = config.extraOwners?.includes(message.author.id);
            const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);

            if (!isBotOwner && !isServerOwner && !isExtraOwner && !isAdmin) {
                return message.reply('❌ Administrator permission required.');
            }

            const action = args[1]?.toLowerCase();
            const type = args[2]?.toLowerCase();
            const validTypes = ['media', 'links', 'ip-domain', 'cooldown', 'ping', 'spam'];

            if (!['allow', 'deny'].includes(action) || !validTypes.includes(type)) {
                return message.reply('❌ **Usage:** `%channel <allow/deny> <media/links/ip-domain/cooldown/ping/spam>`');
            }

            if (!config.channelOverrides) config.channelOverrides = new Map();
            const rule = config.channelOverrides.get(message.channel.id) || {
                media: false, links: false, ipDomain: false, cooldown: false, ping: false, spam: false
            };

            const ruleKeyMap = {
                media: 'media',
                links: 'links',
                'ip-domain': 'ipDomain',
                cooldown: 'cooldown',
                ping: 'ping',
                spam: 'spam'
            };

            rule[ruleKeyMap[type]] = action === 'allow';
            config.channelOverrides.set(message.channel.id, rule);
            config.markModified('channelOverrides');
            await config.save();

            return message.reply(`✅ Channel rule updated for <#${message.channel.id}>: **${type}** is now **${action.toUpperCase()}**.`);
        }
    });

    // 2. Setup Modal Interaction
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.guild) return;

        if (interaction.isButton() && interaction.customId === 'open_mod_modal') {
            if (!(await isFeatureEnabled(interaction.guild.id, 'moderation'))) {
                return interaction.reply({ content: '❌ Moderation System is disabled.', ephemeral: true });
            }

            const data = await ModerationConfig.findOne({ guildId: interaction.guild.id }).lean() || {};
            const modal = new ModalBuilder().setCustomId('mod_config_modal').setTitle('Moderation Setup');

            const wordsInput = new TextInputBuilder()
                .setCustomId('mod_bad_words')
                .setLabel('Blocked Words (Comma separated)')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(data.badWords?.join(', ') || '')
                .setRequired(false);

            const logsInput = new TextInputBuilder()
                .setCustomId('mod_logs_channel')
                .setLabel('Audit Logs Channel ID')
                .setStyle(TextInputStyle.Short)
                .setValue(data.modLogsChannelId || '')
                .setRequired(false);

            const settingsInput = new TextInputBuilder()
                .setCustomId('mod_default_settings')
                .setLabel('Defaults (media:allow||links:deny...)')
                .setStyle(TextInputStyle.Short)
                .setValue(
                    `media:${data.defaultMedia ? 'allow' : 'deny'}||links:${data.defaultLinks ? 'allow' : 'deny'}||ip-domain:${data.defaultIpDomain ? 'allow' : 'deny'}||cooldown:${data.defaultCooldown ? 'allow' : 'deny'}||ping:${data.defaultPing ? 'allow' : 'deny'}||spam:${data.defaultSpam ? 'allow' : 'deny'}`
                )
                .setRequired(false);

            modal.addComponents(
                new ActionRowBuilder().addComponents(wordsInput),
                new ActionRowBuilder().addComponents(logsInput),
                new ActionRowBuilder().addComponents(settingsInput)
            );

            return await interaction.showModal(modal).catch(() => {});
        }

        if (interaction.isModalSubmit() && interaction.customId === 'mod_config_modal') {
            await interaction.deferReply({ ephemeral: true });

            const rawWords = interaction.fields.getTextInputValue('mod_bad_words');
            const modLogsChannelId = interaction.fields.getTextInputValue('mod_logs_channel').trim() || null;
            const rawSettings = interaction.fields.getTextInputValue('mod_default_settings').trim();

            const badWords = rawWords.split(',').map(w => w.trim()).filter(Boolean);
            const settingsObj = { media: false, links: false, ipDomain: false, cooldown: false, ping: false, spam: false };

            rawSettings.split('||').forEach(item => {
                const [key, val] = item.split(':').map(s => s?.trim().toLowerCase());
                if (key && val) {
                    const isAllow = val === 'allow';
                    if (key.includes('media')) settingsObj.media = isAllow;
                    if (key.includes('link')) settingsObj.links = isAllow;
                    if (key.includes('ip')) settingsObj.ipDomain = isAllow;
                    if (key.includes('cooldown')) settingsObj.cooldown = isAllow;
                    if (key.includes('ping')) settingsObj.ping = isAllow;
                    if (key.includes('spam')) settingsObj.spam = isAllow;
                }
            });

            await ModerationConfig.findOneAndUpdate(
                { guildId: interaction.guild.id },
                {
                    badWords,
                    modLogsChannelId,
                    defaultMedia: settingsObj.media,
                    defaultLinks: settingsObj.links,
                    defaultIpDomain: settingsObj.ipDomain,
                    defaultCooldown: settingsObj.cooldown,
                    defaultPing: settingsObj.ping,
                    defaultSpam: settingsObj.spam
                },
                { upsert: true, new: true }
            );

            return interaction.editReply({ content: '✅ **Moderation System configured successfully!**' });
        }
    });

    // 3. AutoMod Filter Engine (No public chat warnings; no punishment on repeat spam / ping / cooldown)
    client.on('messageCreate', async (message) => {
        if (!message || !message.guild || message.author?.bot) return;
        if (!(await isFeatureEnabled(message.guild.id, 'moderation'))) return;

        const config = await ModerationConfig.findOne({ guildId: message.guild.id });
        if (!config) return;

        const member = message.member;
        if (!member) return;

        const isBotOwner = BOT_OWNERS.includes(member.id);
        const isOwner = member.id === message.guild.ownerId;
        const isExtraOwner = config.extraOwners?.includes(member.id);
        const isAdmin = member.permissions.has(PermissionFlagsBits.Administrator);

        if (isBotOwner || isOwner || isExtraOwner || isAdmin) return;

        const channelRule = config.channelOverrides?.get(message.channel.id) || {};
        const allowMedia = channelRule.media ?? config.defaultMedia ?? false;
        const allowLinks = channelRule.links ?? config.defaultLinks ?? false;
        const allowIpDomain = channelRule.ipDomain ?? config.defaultIpDomain ?? false;
        const allowCooldown = channelRule.cooldown ?? config.defaultCooldown ?? false;
        const allowPing = channelRule.ping ?? config.defaultPing ?? false;
        const allowSpam = channelRule.spam ?? config.defaultSpam ?? false;

        const content = message.content ? message.content.trim() : '';
        const lowerContent = content.toLowerCase();

        // Blocked Words
        if (config.badWords && config.badWords.length > 0) {
            for (const word of config.badWords) {
                const cleanWord = word.trim();
                const bracketMatch = cleanWord.match(/^\((\d{17,20})\)$/);
                if (bracketMatch) {
                    const targetId = bracketMatch[1];
                    if (message.mentions.users.has(targetId) || message.mentions.roles.has(targetId) || content.includes(targetId)) {
                        return await handleRuleViolation(message, 'Restricted Mention', 3, 2 * 60 * 1000, `Restricted target ID ${targetId} mentioned.`);
                    }
                    continue;
                }

                if (cleanWord.endsWith('*')) {
                    const prefix = cleanWord.slice(0, -1).toLowerCase();
                    if (prefix && lowerContent.includes(prefix)) {
                        return await handleRuleViolation(message, 'Blocked Term', 3, 2 * 60 * 1000, `Matched blocked prefix "${prefix}".`);
                    }
                } else {
                    const wordsArray = lowerContent.split(/\s+/);
                    if (wordsArray.includes(cleanWord.toLowerCase())) {
                        return await handleRuleViolation(message, 'Blocked Word', 3, 2 * 60 * 1000, `Used blocked word "${cleanWord}".`);
                    }
                }
            }
        }

        if (!allowMedia && message.attachments.size > 0) {
            return await handleRuleViolation(message, 'Media Upload', 2, 5 * 60 * 1000, 'Media files are not allowed here.');
        }

        if (!allowLinks && LINK_REGEX.test(content)) {
            return await handleRuleViolation(message, 'Links', 2, 5 * 60 * 1000, 'Links are blocked.');
        }

        if (!allowIpDomain && IP_OR_DOMAIN_REGEX.test(content)) {
            return await handleRuleViolation(message, 'IP/Domain', 2, 5 * 60 * 1000, 'IP addresses and web domains are blocked.');
        }

        // Cooldown Spam: No punishment
        if (allowCooldown) {
            const now = Date.now();
            const lastTime = userCooldowns.get(message.author.id) || 0;
            if (now - lastTime < 2000) {
                userCooldowns.set(message.author.id, now);
                return await handleViolationNoPunishment(message, 'Cooldown Spam', 'Sending messages too fast (no punishment applied).');
            }
            userCooldowns.set(message.author.id, now);
        }

        // Ping / Mention: No punishment
        if (!allowPing && (message.mentions.users.size > 0 || message.mentions.roles.size > 0 || message.mentions.everyone)) {
            return await handleViolationNoPunishment(message, 'Ping / Mention', 'Mentions not allowed (no punishment applied).');
        }

        // Repeat Text Spam: No punishment
        if (allowSpam && lowerContent.length > 2) {
            const userSpam = spamTracker.get(message.author.id) || { text: '', count: 0 };
            if (userSpam.text === lowerContent) {
                userSpam.count += 1;
                if (userSpam.count >= 2) {
                    spamTracker.delete(message.author.id);
                    return await handleViolationNoPunishment(message, 'Repeat Text Spam', 'Repeating same message text (no punishment applied).');
                }
            } else {
                spamTracker.set(message.author.id, { text: lowerContent, count: 1 });
            }
        }
    });

    // 4. Audit Logs (Fixed null author & removed duplicate messageDelete)
    client.on('guildUpdate', (oldG, newG) => sendAuditLog(newG, AuditLogEvent.GuildUpdate, '⚙️ Update Server', 'Server settings were updated.', '#3498DB'));
    client.on('channelCreate', (ch) => ch.guild && sendAuditLog(ch.guild, AuditLogEvent.ChannelCreate, '📁 Create Channel', `Channel **#${ch.name}** created.`, '#2ECC71'));
    client.on('channelUpdate', (oldCh, newCh) => {
        if (!newCh.guild) return;
        if (oldCh.name !== newCh.name || oldCh.topic !== newCh.topic) {
            sendAuditLog(newCh.guild, AuditLogEvent.ChannelUpdate, '✏️ Update Channel', `Channel <#${newCh.id}> updated.`, '#F1C40F');
        }
        if (oldCh.parentId !== newCh.parentId || oldCh.rawPosition !== newCh.rawPosition) {
            sendAuditLog(newCh.guild, AuditLogEvent.ChannelMove, '↔️ Move Channel', `Channel <#${newCh.id}> moved.`, '#E67E22');
        }
        if (oldCh.permissionOverwrites.cache.size !== newCh.permissionOverwrites.cache.size) {
            sendAuditLog(newCh.guild, AuditLogEvent.ChannelOverwriteCreate, '🔒 Update Channel Permissions', `Permissions updated for <#${newCh.id}>.`, '#1ABC9C');
        }
    });
    client.on('channelDelete', (ch) => ch.guild && sendAuditLog(ch.guild, AuditLogEvent.ChannelDelete, '🗑️ Delete Channel', `Channel **#${ch.name}** deleted.`, '#ED4245'));
    client.on('guildMemberAdd', (m) => {
        if (!m.guild) return;
        if (m.user.bot) sendAuditLog(m.guild, AuditLogEvent.BotAdd, '🤖 Add Bot', `Bot **${m.user.tag}** added.`, '#3498DB');
    });
    client.on('guildMemberRemove', (m) => m.guild && sendAuditLog(m.guild, AuditLogEvent.MemberKick, '📤 Kick Member', `Member **${m.user?.tag || m.id}** left or kicked.`, '#E67E22'));
    client.on('guildBanAdd', (ban) => sendAuditLog(ban.guild, AuditLogEvent.MemberBanAdd, '🔨 Ban Member', `User **${ban.user?.tag || ban.user?.id}** banned.`, '#C0392B'));
    client.on('guildBanRemove', (ban) => sendAuditLog(ban.guild, AuditLogEvent.MemberBanRemove, '🔓 Unban Member', `User **${ban.user?.tag || ban.user?.id}** unbanned.`, '#2ECC71'));
    client.on('guildMemberUpdate', (oldM, newM) => {
        if (!newM.guild) return;
        if (!oldM.communicationDisabledUntil && newM.communicationDisabledUntil) {
            sendAuditLog(newM.guild, AuditLogEvent.MemberUpdate, '🔇 Player Timeout', `Member <@${newM.id}> timed out.`, '#E74C3C');
        }
        if (oldM.roles.cache.size !== newM.roles.cache.size) {
            sendAuditLog(newM.guild, AuditLogEvent.MemberRoleUpdate, '🏷️ Update Member Roles', `Roles updated for <@${newM.id}>.`, '#3498DB');
        }
    });
    client.on('voiceStateUpdate', (oldState, newState) => {
        if (!newState.guild) return;
        if (oldState.channelId && !newState.channelId) {
            sendAuditLog(newState.guild, AuditLogEvent.MemberDisconnect, '🔌 Disconnect Member', 'Member disconnected from VC.', '#E67E22');
        } else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
            sendAuditLog(newState.guild, AuditLogEvent.MemberMove, '⇄ Move Member', 'Member moved VC channels.', '#3498DB');
        }
        if (!oldState.status && newState.status) {
            sendAuditLog(newState.guild, AuditLogEvent.VoiceChannelStatusCreate, '💬 Create Voice Channel Status', `Voice status created in <#${newState.channelId}>.`, '#2ECC71');
        } else if (oldState.status && !newState.status) {
            sendAuditLog(newState.guild, AuditLogEvent.VoiceChannelStatusDelete, '🗑️ Delete Voice Channel Status', `Voice status deleted in <#${newState.channelId}>.`, '#ED4245');
        }
    });
    client.on('threadCreate', (t) => t.guild && sendAuditLog(t.guild, AuditLogEvent.ThreadCreate, '🧵 Create Thread', `Thread **${t.name}** created.`, '#2ECC71'));
    client.on('threadUpdate', (o, n) => n.guild && sendAuditLog(n.guild, AuditLogEvent.ThreadUpdate, '✏️ Update Thread', `Thread **${n.name}** updated.`, '#F1C40F'));
    client.on('threadDelete', (t) => t.guild && sendAuditLog(t.guild, AuditLogEvent.ThreadDelete, '🗑️ Delete Thread', `Thread **${t.name}** deleted.`, '#ED4245'));
    client.on('roleCreate', (r) => sendAuditLog(r.guild, AuditLogEvent.RoleCreate, '➕ Create Role', `Role **${r.name}** created.`, '#2ECC71'));
    client.on('roleUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.RoleUpdate, '✏️ Update Role', `Role **${n.name}** updated.`, '#F1C40F'));
    client.on('roleDelete', (r) => sendAuditLog(r.guild, AuditLogEvent.RoleDelete, '❌ Delete Role', `Role **${r.name}** deleted.`, '#ED4245'));
    client.on('inviteCreate', (inv) => sendAuditLog(inv.guild, AuditLogEvent.InviteCreate, '🔗 Create Invite', `Invite \`${inv.code}\` created.`, '#2ECC71'));
    client.on('inviteDelete', (inv) => sendAuditLog(inv.guild, AuditLogEvent.InviteDelete, '❌ Delete Invite', `Invite \`${inv.code}\` deleted.`, '#ED4245'));
    client.on('webhookUpdate', (ch) => sendAuditLog(ch.guild, AuditLogEvent.WebhookCreate, '🎣 Webhook Update', `Webhook updated in <#${ch.id}>.`, '#F1C40F'));
    client.on('emojiCreate', (e) => sendAuditLog(e.guild, AuditLogEvent.EmojiCreate, '😀 Create Emoji', `Emoji **:${e.name}:** created.`, '#2ECC71'));
    client.on('emojiUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.EmojiUpdate, '✏️ Update Emoji', `Emoji **:${n.name}:** updated.`, '#F1C40F'));
    client.on('emojiDelete', (e) => sendAuditLog(e.guild, AuditLogEvent.EmojiDelete, '🗑️ Delete Emoji', `Emoji **:${e.name}:** deleted.`, '#ED4245'));

    client.on('messageDelete', (msg) => {
        if (!msg || !msg.guild || msg.author?.bot) return;
        const authorDisplay = msg.author ? `<@${msg.author.id}>` : '*Unknown User*';
        const safeContent = (msg.content || '[Embed/Media / Uncached Message]').substring(0, 300);
        sendAuditLog(
            msg.guild,
            AuditLogEvent.MessageDelete,
            '🗑️ Message Delete Logs',
            `Message by ${authorDisplay} deleted in <#${msg.channel.id}>:\n\`\`\`${safeContent}\`\`\``,
            '#F39C12'
        );
    });

    client.on('messageUpdate', (oldMsg, newMsg) => {
        if (!newMsg || !newMsg.guild || newMsg.author?.bot || oldMsg?.content === newMsg.content) return;
        const authorDisplay = newMsg.author ? `<@${newMsg.author.id}>` : '*Unknown User*';
        sendAuditLog(
            newMsg.guild,
            AuditLogEvent.MessageUpdate,
            '✏️ Message Edit Logs',
            `Message by ${authorDisplay} edited in <#${newMsg.channel.id}>:\n**Before:** \`${(oldMsg?.content || 'Unknown').substring(0, 250)}\`\n**After:** \`${(newMsg.content || '').substring(0, 250)}\``,
            '#3498DB'
        );
    });

    client.on('channelPinsUpdate', (ch) => ch.guild && sendAuditLog(ch.guild, AuditLogEvent.MessagePin, '📌 Pin Message', `Message pinned/unpinned in <#${ch.id}>.`, '#9B59B6'));
    client.on('stickerCreate', (s) => sendAuditLog(s.guild, AuditLogEvent.StickerCreate, '🖼️ Create Sticker', `Sticker **${s.name}** created.`, '#2ECC71'));
    client.on('stickerUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.StickerUpdate, '✏️ Update Sticker', `Sticker **${n.name}** updated.`, '#F1C40F'));
    client.on('stickerDelete', (s) => sendAuditLog(s.guild, AuditLogEvent.StickerDelete, '🗑️ Delete Sticker', `Sticker **${s.name}** deleted.`, '#ED4245'));
    client.on('stageInstanceCreate', (stage) => sendAuditLog(stage.guild, AuditLogEvent.StageInstanceCreate, '🎙️ Start Stage', `Stage started in <#${stage.channelId}>.`, '#2ECC71'));
    client.on('stageInstanceUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.StageInstanceUpdate, '✏️ Update Stage', `Stage updated in <#${n.channelId}>.`, '#F1C40F'));
    client.on('stageInstanceDelete', (stage) => sendAuditLog(stage.guild, AuditLogEvent.StageInstanceDelete, '🛑 End Stage', `Stage ended in <#${stage.channelId}>.`, '#ED4245'));
    client.on('guildScheduledEventCreate', (event) => sendAuditLog(event.guild, AuditLogEvent.GuildScheduledEventCreate, '📅 Create Event', `Event **${event.name}** created.`, '#2ECC71'));
    client.on('guildScheduledEventUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.GuildScheduledEventUpdate, '✏️ Update Event', `Event **${n.name}** updated.`, '#F1C40F'));
    client.on('guildScheduledEventDelete', (event) => sendAuditLog(event.guild, AuditLogEvent.GuildScheduledEventDelete, '❌ Cancel Event', `Event **${event.name}** cancelled.`, '#ED4245'));
    client.on('autoModRuleCreate', (rule) => sendAuditLog(rule.guild, AuditLogEvent.AutoModerationRuleCreate, '🛡️ Create AutoMod Rule', `AutoMod rule **${rule.name}** created.`, '#2ECC71'));
    client.on('autoModRuleUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.AutoModerationRuleUpdate, '✏️ Update AutoMod Rule', `AutoMod rule **${n.name}** updated.`, '#F1C40F'));
    client.on('autoModRuleDelete', (rule) => sendAuditLog(rule.guild, AuditLogEvent.AutoModerationRuleDelete, '❌ Cancel AutoMod Rule', `AutoMod rule **${rule.name}** deleted.`, '#ED4245'));
    client.on('autoModActionExecution', (action) => sendAuditLog(action.guild, AuditLogEvent.AutoModerationBlockMessage, '⚡ AutoMod Block Message', `AutoMod blocked a message by <@${action.userId}>.`, '#E74C3C'));
    client.on('soundboardSoundCreate', (sound) => sendAuditLog(sound.guild, AuditLogEvent.SoundboardSoundCreate, '🔊 Create Soundboard Sound', 'Soundboard sound created.', '#2ECC71'));
    client.on('soundboardSoundUpdate', (o, n) => sendAuditLog(n.guild, AuditLogEvent.SoundboardSoundUpdate, '✏️ Update Soundboard Sound', 'Soundboard sound updated.', '#F1C40F'));
    client.on('soundboardSoundDelete', (sound) => sendAuditLog(sound.guild, AuditLogEvent.SoundboardSoundDelete, '🗑️ Delete Soundboard Sound', 'Soundboard sound deleted.', '#ED4245'));

    console.log('✔ Moderation, AutoMod & Audit Logs System Loaded.');
};
