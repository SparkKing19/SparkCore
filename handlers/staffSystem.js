// handlers/staffSystem.js
const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    EmbedBuilder,
    PermissionsBitField
} = require('discord.js');
const StaffSystem = require('../models/staffSystem');

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

const activeVcSessions = new Map();
const boardDebounceTimers = new Map();

function getIstDateKey(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    return `${y}-${m}-${d}`;
}

function parseKeyValueConfig(raw, defaults) {
    const out = { ...defaults };
    if (!raw) return out;
    const pairs = raw.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
    for (const pair of pairs) {
        const [k, v] = pair.split(/[:=]/).map(s => s?.trim());
        if (!k || v === undefined) continue;
        const key = k.toLowerCase();
        const num = Number(v);
        if (Number.isNaN(num)) continue;

        if (['msgs', 'messages', 'chat', 'dailymsgs'].includes(key)) out.msgs = Math.max(1, Math.floor(num));
        if (['vc', 'vcmins', 'vc_mins', 'minutes', 'voice'].includes(key)) out.vc = Math.max(1, Math.floor(num));
        if (['cycledays', 'cycle', 'days'].includes(key)) out.cycleDays = Math.max(1, Math.floor(num));
        if (['promotestreak', 'promote', 'up'].includes(key)) out.promoteStreak = Math.max(1, Math.floor(num));
        if (['demotestreak', 'demote', 'down'].includes(key)) out.demoteStreak = Math.max(1, Math.floor(num));
        if (['minscore', 'score', 'min'].includes(key)) out.minScorePercent = Math.max(1, Math.min(100, Math.floor(num)));
    }
    return out;
}

function parseRoleHierarchy(raw) {
    if (!raw) return [];
    const matches = raw.match(/\d{17,20}/g) || [];
    return [...new Set(matches)];
}

function getMemberHighestStaffIndex(member, staffRoles) {
    if (!member || !Array.isArray(staffRoles) || !staffRoles.length) return -1;
    let highest = -1;
    for (let i = 0; i < staffRoles.length; i++) {
        if (member.roles.cache.has(staffRoles[i])) highest = i;
    }
    return highest;
}

function computeCompletionPercent(stat, config) {
    const msgTarget = Math.max(1, config.dailyMessagesTarget || 100);
    const vcTargetSec = Math.max(60, (config.dailyVcMinutesTarget || 30) * 60);
    const msgPct = Math.min(100, (stat.messagesToday / msgTarget) * 100);
    const vcPct = Math.min(100, (stat.vcSecondsToday / vcTargetSec) * 100);
    return Math.round((msgPct + vcPct) / 2);
}

function buildStars(pct) {
    const count = Math.max(1, Math.min(5, Math.round(pct / 20)));
    return '★'.repeat(count) + '☆'.repeat(5 - count);
}

function buildBar(pct, len = 8) {
    const filled = Math.max(0, Math.min(len, Math.round((pct / 100) * len)));
    return '█'.repeat(filled) + '░'.repeat(len - filled);
}

function ensureMemberRecord(doc, userId) {
    let rec = doc.members.find(m => m.userId === userId);
    if (!rec) {
        rec = {
            userId,
            messagesToday: 0,
            vcSecondsToday: 0,
            totalMessages: 0,
            totalVcSeconds: 0,
            points: 0,
            goodStreak: 0,
            badStreak: 0,
            lastEvaluatedAt: null
        };
        doc.members.push(rec);
    }
    return rec;
}

async function flushVcSession(guild, userId, doc) {
    const key = `${guild.id}:${userId}`;
    const startMs = activeVcSessions.get(key);
    if (!startMs) return;
    activeVcSessions.delete(key);

    const elapsedSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    if (elapsedSec < 5) return;

    const rec = ensureMemberRecord(doc, userId);
    rec.vcSecondsToday += elapsedSec;
    rec.totalVcSeconds += elapsedSec;
    rec.points += Math.floor(elapsedSec / 60) * 2;
}

async function rollDailyIfNeeded(guild, doc) {
    const todayKey = getIstDateKey();
    if (doc.lastResetKey === todayKey) return false;

    for (const [key, startMs] of [...activeVcSessions.entries()]) {
        if (!key.startsWith(`${guild.id}:`)) continue;
        const userId = key.split(':')[1];
        const elapsedSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
        const rec = ensureMemberRecord(doc, userId);
        rec.vcSecondsToday += elapsedSec;
        rec.totalVcSeconds += elapsedSec;
        activeVcSessions.set(key, Date.now());
    }

    if (doc.lastResetKey && doc.staffRoles.length) {
        const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
        const logCh = doc.logsChannelId ? guild.channels.cache.get(doc.logsChannelId) : null;

        for (const rec of doc.members) {
            const member = await guild.members.fetch(rec.userId).catch(() => null);
            if (!member || member.user.bot) continue;

            const currentIdx = getMemberHighestStaffIndex(member, doc.staffRoles);
            if (currentIdx === -1) continue;

            const pct = computeCompletionPercent(rec, doc);
            rec.lastEvaluatedAt = new Date();

            if (pct >= (doc.minScorePercent || 70)) {
                rec.goodStreak += 1;
                rec.badStreak = 0;

                if (rec.goodStreak >= (doc.promoteStreak || 2) && currentIdx < doc.staffRoles.length - 1) {
                    const nextRoleId = doc.staffRoles[currentIdx + 1];
                    const oldRoleId = doc.staffRoles[currentIdx];
                    const nextRole = guild.roles.cache.get(nextRoleId);

                    if (me?.permissions.has(PermissionsBitField.Flags.ManageRoles) && nextRole && me.roles.highest.position > nextRole.position) {
                        await member.roles.add(nextRoleId, 'Auto staff promotion').catch(() => {});
                        if (oldRoleId !== nextRoleId) {
                            await member.roles.remove(oldRoleId, 'Auto staff promotion role swap').catch(() => {});
                        }
                        rec.goodStreak = 0;

                        if (logCh?.isTextBased()) {
                            const promoEmbed = new EmbedBuilder()
                                .setColor('#2ECC71')
                                .setTitle('⬆️ Staff Promoted')
                                .setDescription(`<@${member.id}> ko **${pct}%** daily completion ke basis par <@&${nextRoleId}> pe promote kiya gaya!`)
                                .setTimestamp();
                            await logCh.send({ embeds: [promoEmbed] }).catch(() => {});
                        }
                    }
                }
            } else {
                rec.badStreak += 1;
                rec.goodStreak = 0;

                if (rec.badStreak >= (doc.demoteStreak || 2) && currentIdx > 0) {
                    const prevRoleId = doc.staffRoles[currentIdx - 1];
                    const oldRoleId = doc.staffRoles[currentIdx];
                    const prevRole = guild.roles.cache.get(prevRoleId);

                    if (me?.permissions.has(PermissionsBitField.Flags.ManageRoles) && prevRole && me.roles.highest.position > prevRole.position) {
                        await member.roles.add(prevRoleId, 'Auto staff demotion').catch(() => {});
                        await member.roles.remove(oldRoleId, 'Auto staff demotion role swap').catch(() => {});
                        rec.badStreak = 0;

                        if (logCh?.isTextBased()) {
                            const demoEmbed = new EmbedBuilder()
                                .setColor('#E74C3C')
                                .setTitle('⬇️ Staff Demoted')
                                .setDescription(`<@${member.id}> ka score **${pct}%** (< ${doc.minScorePercent}%) rehne par <@&${prevRoleId}> pe demote kiya gaya.`)
                                .setTimestamp();
                            await logCh.send({ embeds: [demoEmbed] }).catch(() => {});
                        }
                    }
                }
            }
        }
    }

    for (const rec of doc.members) {
        rec.messagesToday = 0;
        rec.vcSecondsToday = 0;
    }

    doc.lastResetKey = todayKey;
    doc.lastCycleAt = new Date();
    return true;
}

async function upsertLiveMessage(channel, existingMessageId, payload) {
    if (!channel || !channel.isTextBased()) return null;
    if (existingMessageId) {
        const msg = await channel.messages.fetch(existingMessageId).catch(() => null);
        if (msg) {
            await msg.edit(payload).catch(() => {});
            return msg.id;
        }
    }
    const sent = await channel.send(payload).catch(() => null);
    return sent ? sent.id : null;
}

async function refreshLiveBoards(guild, doc) {
    if (!guild || !doc || !doc.enabled) return;

    await guild.members.fetch().catch(() => null);

    const staffMembers = [];
    for (const member of guild.members.cache.values()) {
        if (member.user.bot) continue;
        const idx = getMemberHighestStaffIndex(member, doc.staffRoles);
        if (idx === -1) continue;

        const rec = ensureMemberRecord(doc, member.id);
        const pct = computeCompletionPercent(rec, doc);
        staffMembers.push({
            member,
            roleIndex: idx,
            roleId: doc.staffRoles[idx],
            rec,
            pct
        });
    }

    staffMembers.sort((a, b) => (b.rec.points - a.rec.points) || (b.pct - a.pct));

    if (doc.boardChannelId) {
        const boardCh = guild.channels.cache.get(doc.boardChannelId);
        const rows = staffMembers.slice(0, 12).map((item, i) => {
            const rank = String(i + 1).padStart(2, '0');
            const vcMin = Math.floor(item.rec.vcSecondsToday / 60);
            const stars = buildStars(item.pct);
            return `\`${rank}\` <@${item.member.id}> • ${stars} • **${item.rec.points} pts** *(💬 ${item.rec.messagesToday} | 🎙️ ${vcMin}m | <@&${item.roleId}>)*`;
        });

        const boardEmbed = new EmbedBuilder()
            .setColor('#111827')
            .setTitle(`📊 ${guild.name} — Staff Live Board`)
            .setDescription(rows.length ? rows.join('\n\n') : 'No staff members found in configured hierarchy roles.')
            .setFooter({ text: `IST Date: ${getIstDateKey()} • Auto-updating` })
            .setTimestamp();

        const newBoardId = await upsertLiveMessage(boardCh, doc.boardMessageId, { embeds: [boardEmbed] });
        if (newBoardId && newBoardId !== doc.boardMessageId) doc.boardMessageId = newBoardId;
    }

    if (doc.tasksChannelId) {
        const tasksCh = guild.channels.cache.get(doc.tasksChannelId);
        const taskRows = staffMembers.slice(0, 15).map((item) => {
            const vcMin = Math.floor(item.rec.vcSecondsToday / 60);
            const bar = buildBar(item.pct);
            return `<@${item.member.id}> — \`${bar}\` **${item.pct}%**\n> 💬 \`${item.rec.messagesToday}/${doc.dailyMessagesTarget}\` • 🎙️ \`${vcMin}/${doc.dailyVcMinutesTarget}m\` • Streak: \`+${item.rec.goodStreak} / -${item.rec.badStreak}\``;
        });

        const tasksEmbed = new EmbedBuilder()
            .setColor('#3B82F6')
            .setTitle('📋 Daily Staff Tasks Progress')
            .setDescription(
                `**Targets:** 💬 \`${doc.dailyMessagesTarget}\` chats • 🎙️ \`${doc.dailyVcMinutesTarget}\` min VC • Pass: \`${doc.minScorePercent}%\`\n\n` +
                (taskRows.length ? taskRows.join('\n\n') : 'No staff tasks tracked yet.')
            )
            .setFooter({ text: `Cycle: ${doc.cycleDays}d • Promote: ${doc.promoteStreak}x • Demote: ${doc.demoteStreak}x` })
            .setTimestamp();

        const newTasksId = await upsertLiveMessage(tasksCh, doc.tasksMessageId, { embeds: [tasksEmbed] });
        if (newTasksId && newTasksId !== doc.tasksMessageId) doc.tasksMessageId = newTasksId;
    }

    await doc.save().catch(() => {});
}

function scheduleBoardRefresh(guild, doc) {
    const key = guild.id;
    if (boardDebounceTimers.has(key)) clearTimeout(boardDebounceTimers.get(key));
    const timer = setTimeout(() => {
        boardDebounceTimers.delete(key);
        refreshLiveBoards(guild, doc).catch(() => {});
    }, 4000);
    boardDebounceTimers.set(key, timer);
}

module.exports = (client) => {
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.guild) return;

        if (interaction.isButton() && interaction.customId === 'open_staff_system_modal') {
            const isOwner = BOT_OWNERS.includes(interaction.user.id) || interaction.user.id === interaction.guild.ownerId;
            if (!isOwner) {
                return interaction.reply({
                    content: '❌ Sirf Server Owner ya Bot Owner staff system configure kar sakta hai.',
                    flags: 64
                });
            }

            const doc = await StaffSystem.findOne({ guildId: interaction.guild.id }).catch(() => null) || {};

            const modal = new ModalBuilder()
                .setCustomId('staff_system_config_modal')
                .setTitle('Staff Board & Auto Promotion Setup');

            const box1 = new TextInputBuilder()
                .setCustomId('staff_channels')
                .setLabel('Board || Tasks || Logs Channel IDs')
                .setPlaceholder('BOARD_ID || TASKS_ID || LOGS_ID')
                .setStyle(TextInputStyle.Short)
                .setValue([doc.boardChannelId, doc.tasksChannelId, doc.logsChannelId].filter(Boolean).join(' || '))
                .setRequired(true);

            const box2 = new TextInputBuilder()
                .setCustomId('staff_targets')
                .setLabel('Daily Tasks (msgs, vc, cycleDays)')
                .setPlaceholder('msgs: 100, vc: 30, cycleDays: 7')
                .setStyle(TextInputStyle.Short)
                .setValue(`msgs: ${doc.dailyMessagesTarget || 100}, vc: ${doc.dailyVcMinutesTarget || 30}, cycleDays: ${doc.cycleDays || 7}`)
                .setRequired(true);

            const box3 = new TextInputBuilder()
                .setCustomId('staff_hierarchy')
                .setLabel('Staff Roles (Lowest -> Highest IDs)')
                .setPlaceholder('helperRoleId, modRoleId, adminRoleId')
                .setStyle(TextInputStyle.Paragraph)
                .setValue((doc.staffRoles || []).join(', '))
                .setRequired(true);

            const box4 = new TextInputBuilder()
                .setCustomId('staff_rules')
                .setLabel('Auto Rules (promote, demote, minScore)')
                .setPlaceholder('promoteStreak: 2, demoteStreak: 2, minScore: 70')
                .setStyle(TextInputStyle.Short)
                .setValue(`promoteStreak: ${doc.promoteStreak || 2}, demoteStreak: ${doc.demoteStreak || 2}, minScore: ${doc.minScorePercent || 70}`)
                .setRequired(true);

            modal.addComponents(
                new ActionRowBuilder().addComponents(box1),
                new ActionRowBuilder().addComponents(box2),
                new ActionRowBuilder().addComponents(box3),
                new ActionRowBuilder().addComponents(box4)
            );

            return interaction.showModal(modal);
        }

        if (interaction.isModalSubmit() && interaction.customId === 'staff_system_config_modal') {
            await interaction.deferReply({ flags: 64 });

            const [boardChannelId, tasksChannelId, logsChannelId] = interaction.fields
                .getTextInputValue('staff_channels')
                .split('||')
                .map(s => s.trim() || null);

            const targets = parseKeyValueConfig(interaction.fields.getTextInputValue('staff_targets'), {
                msgs: 100,
                vc: 30,
                cycleDays: 7
            });

            const staffRoles = parseRoleHierarchy(interaction.fields.getTextInputValue('staff_hierarchy'));

            const rules = parseKeyValueConfig(interaction.fields.getTextInputValue('staff_rules'), {
                promoteStreak: 2,
                demoteStreak: 2,
                minScorePercent: 70
            });

            const doc = await StaffSystem.findOneAndUpdate(
                { guildId: interaction.guild.id },
                {
                    enabled: true,
                    boardChannelId,
                    tasksChannelId,
                    logsChannelId,
                    dailyMessagesTarget: targets.msgs,
                    dailyVcMinutesTarget: targets.vc,
                    cycleDays: targets.cycleDays,
                    staffRoles,
                    promoteStreak: rules.promoteStreak,
                    demoteStreak: rules.demoteStreak,
                    minScorePercent: rules.minScorePercent,
                    lastResetKey: getIstDateKey()
                },
                { upsert: true, new: true }
            );

            await refreshLiveBoards(interaction.guild, doc);

            return interaction.editReply({
                content:
                    `✅ **Staff System Configured!**\n` +
                    `• Board: ${boardChannelId ? `<#${boardChannelId}>` : 'None'}\n` +
                    `• Tasks: ${tasksChannelId ? `<#${tasksChannelId}>` : 'None'}\n` +
                    `• Logs: ${logsChannelId ? `<#${logsChannelId}>` : 'None'}\n` +
                    `• Hierarchy Roles: **${staffRoles.length}** roles`
            });
        }
    });

    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;

        const doc = await StaffSystem.findOne({ guildId: message.guild.id, enabled: true }).catch(() => null);
        if (!doc || !doc.staffRoles.length) return;

        await rollDailyIfNeeded(message.guild, doc);

        const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
        if (getMemberHighestStaffIndex(member, doc.staffRoles) === -1) return;

        const rec = ensureMemberRecord(doc, message.author.id);
        rec.messagesToday += 1;
        rec.totalMessages += 1;
        rec.points += 1;

        await doc.save().catch(() => {});
        scheduleBoardRefresh(message.guild, doc);
    });

    client.on('voiceStateUpdate', async (oldState, newState) => {
        const guild = newState.guild || oldState.guild;
        if (!guild) return;

        const userId = newState.id || oldState.id;
        const key = `${guild.id}:${userId}`;

        const doc = await StaffSystem.findOne({ guildId: guild.id, enabled: true }).catch(() => null);
        if (!doc || !doc.staffRoles.length) return;

        await rollDailyIfNeeded(guild, doc);

        const wasInVc = Boolean(oldState.channelId);
        const isInVc = Boolean(newState.channelId);

        if (!wasInVc && isInVc) {
            const member = newState.member || await guild.members.fetch(userId).catch(() => null);
            if (member && !member.user.bot && getMemberHighestStaffIndex(member, doc.staffRoles) !== -1) {
                activeVcSessions.set(key, Date.now());
            }
        } else if (wasInVc && !isInVc) {
            await flushVcSession(guild, userId, doc);
            await doc.save().catch(() => {});
            scheduleBoardRefresh(guild, doc);
        }
    });

    client.once('ready', () => {
        setInterval(async () => {
            const configs = await StaffSystem.find({ enabled: true }).catch(() => []);
            for (const doc of configs) {
                const guild = client.guilds.cache.get(doc.guildId);
                if (!guild) continue;
                await rollDailyIfNeeded(guild, doc);
                await refreshLiveBoards(guild, doc);
            }
        }, 15 * 60 * 1000);
        console.log('✔ Staff System handler loaded.');
    });
};