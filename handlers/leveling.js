// handlers/leveling.js
const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    EmbedBuilder,
    PermissionsBitField
} = require('discord.js');
const LevelingConfig = require('../models/leveling');
const { parseVariables } = require('../utils/variables');
const { isFeatureEnabled } = require('../utils/featureCheck');

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

function parseRoleRewards(raw) {
    const map = new Map();
    if (!raw || typeof raw !== 'string') return map;

    const parts = raw.split(',');
    for (const part of parts) {
        const match = part.trim().match(/^(\d+)\s*:\s*(\d{17,20})$/);
        if (match) {
            const lvl = String(Math.max(1, parseInt(match[1], 10)));
            map.set(lvl, match[2]);
        }
    }
    return map;
}

function formatRoleRewards(roleRewards) {
    if (!roleRewards) return '';
    const entries = roleRewards instanceof Map
        ? Array.from(roleRewards.entries())
        : Object.entries(roleRewards);

    return entries
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([lvl, roleId]) => `${lvl} : ${roleId}`)
        .join(', ');
}

async function syncLevelRoles(member, roleRewards, currentLevel) {
    if (!member || !roleRewards) return [];
    const me = member.guild.members.me;
    if (!me?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return [];

    const entries = roleRewards instanceof Map
        ? Array.from(roleRewards.entries())
        : Object.entries(roleRewards);

    const granted = [];
    for (const [lvlStr, roleId] of entries) {
        const reqLvl = Number(lvlStr);
        if (!Number.isFinite(reqLvl) || reqLvl > currentLevel) continue;

        const role = member.guild.roles.cache.get(roleId);
        if (!role || me.roles.highest.position <= role.position) continue;

        if (!member.roles.cache.has(role.id)) {
            await member.roles.add(role.id, `Leveling reward for Level ${reqLvl}`).catch(() => {});
            granted.push(role.id);
        }
    }
    return granted;
}

async function removeLevelRoles(member, roleRewards) {
    if (!member || !roleRewards) return;
    const me = member.guild.members.me;
    if (!me?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return;

    const entries = roleRewards instanceof Map
        ? Array.from(roleRewards.entries())
        : Object.entries(roleRewards);

    const roleIds = entries.map(([, roleId]) => roleId).filter(Boolean);
    const toRemove = roleIds.filter(id => {
        const role = member.guild.roles.cache.get(id);
        return role && member.roles.cache.has(id) && me.roles.highest.position > role.position;
    });

    if (toRemove.length > 0) {
        await member.roles.remove(toRemove, 'Leveling reset').catch(() => {});
    }
}

function buildProgressBar(current, total, length = 12) {
    const safeTotal = Math.max(1, total);
    const ratio = Math.max(0, Math.min(1, current / safeTotal));
    const filled = Math.round(ratio * length);
    return '█'.repeat(filled) + '░'.repeat(length - filled) + ` ${Math.round(ratio * 100)}%`;
}

async function sendLevelUpNotification(channel, contentText) {
    if (!channel || !channel.isTextBased()) return;
    await channel.send({ content: contentText }).catch(() => {});
}

module.exports = (client) => {
    // 1. Setup Modal Trigger via /panel
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.guild) return;

        if (interaction.isButton() && interaction.customId === 'open_leveling_modal') {
            if (!(await isFeatureEnabled(interaction.guild.id, 'leveling'))) {
                return interaction.reply({
                    content: '❌ The **Leveling System** is currently disabled for this server.',
                    ephemeral: true
                });
            }

            const data = await LevelingConfig.findOne({ guildId: interaction.guild.id }) || {};

            const modal = new ModalBuilder()
                .setCustomId('leveling_config_modal')
                .setTitle('Leveling System Configuration');

            const stepInput = new TextInputBuilder()
                .setCustomId('lvl_messages_step')
                .setLabel('Messages Per Level')
                .setPlaceholder('e.g. 25 (Lvl 1: 25, Lvl 2: 50, Lvl 3: 75)')
                .setStyle(TextInputStyle.Short)
                .setValue(`${data.messagesPerLevel || 25}`)
                .setRequired(true);

            const channelInput = new TextInputBuilder()
                .setCustomId('lvl_channel_id')
                .setLabel('Level Notification Channel ID (Optional)')
                .setPlaceholder('Leave blank to notify in current chat')
                .setStyle(TextInputStyle.Short)
                .setValue(data.channelId || '')
                .setRequired(false);

            const msgInput = new TextInputBuilder()
                .setCustomId('lvl_message')
                .setLabel('Level Up Message')
                .setPlaceholder('Congratulations {user}! You leveled up to **Level {level}**!')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(data.levelUpMessage || 'Congratulations {user}! You leveled up to **Level {level}**!')
                .setRequired(true);

            const rewardsInput = new TextInputBuilder()
                .setCustomId('lvl_role_rewards')
                .setLabel('Ranks / Level Role Rewards (Optional)')
                .setPlaceholder('5: roleId, 10: roleId, 15: roleId')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(formatRoleRewards(data.roleRewards))
                .setRequired(false);

            modal.addComponents(
                new ActionRowBuilder().addComponents(stepInput),
                new ActionRowBuilder().addComponents(channelInput),
                new ActionRowBuilder().addComponents(msgInput),
                new ActionRowBuilder().addComponents(rewardsInput)
            );

            return interaction.showModal(modal);
        }

        // 2. Save Modal Configuration
        if (interaction.isModalSubmit() && interaction.customId === 'leveling_config_modal') {
            await interaction.deferReply({ flags: 64 });

            const rawStep = interaction.fields.getTextInputValue('lvl_messages_step').trim();
            const channelId = interaction.fields.getTextInputValue('lvl_channel_id').trim() || null;
            const levelUpMessage = interaction.fields.getTextInputValue('lvl_message').trim();
            const rawRewards = interaction.fields.getTextInputValue('lvl_role_rewards').trim();

            const messagesPerLevel = Math.max(1, parseInt(rawStep, 10) || 25);
            const roleRewards = parseRoleRewards(rawRewards);

            await LevelingConfig.findOneAndUpdate(
                { guildId: interaction.guild.id },
                { messagesPerLevel, channelId, levelUpMessage, roleRewards },
                { upsert: true, new: true }
            );

            const rewardsSummary = roleRewards.size
                ? Array.from(roleRewards.entries())
                    .sort((a, b) => Number(a[0]) - Number(b[0]))
                    .map(([lvl, rId]) => `Lvl ${lvl} → <@&${rId}>`)
                    .join(', ')
                : '`None`';

            return interaction.editReply({
                content:
                    `✅ Leveling system configured!\n` +
                    `• **Messages / Level:** \`${messagesPerLevel}\`\n` +
                    `• **Notification Channel:** ${channelId ? `<#${channelId}>` : '`Current Chat`'}\n` +
                    `• **Role Rewards:** ${rewardsSummary}`
            });
        }
    });

    // 3. Prefix Commands (^) & XP Tracker
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!(await isFeatureEnabled(message.guild.id, 'leveling'))) return;

        const content = message.content.trim();
        const lower = content.toLowerCase();
        const isBotOwner = typeof client.isBotOwner === 'function'
            ? client.isBotOwner(message.author.id)
            : BOT_OWNERS.includes(message.author.id);

        // A. ^leaderboard / ^lb (Embed)
        if (lower === '^leaderboard' || lower === '^lb') {
            const data = await LevelingConfig.findOne({ guildId: message.guild.id });
            if (!data || !data.users?.length) {
                return message.reply('ℹ️ Is server mein abhi koi leveling data nahi hai.');
            }

            const sorted = [...data.users].sort((a, b) => b.level - a.level || b.messages - a.messages);
            const topUsers = sorted.slice(0, 10);
            const medals = ['🥇', '🥈', '🥉'];

            const lines = topUsers.map((u, idx) => {
                const badge = medals[idx] || `**#${idx + 1}**`;
                return `${badge} <@${u.userId}> — **Level ${u.level}** (${u.messages} msgs)`;
            });

            const embed = new EmbedBuilder()
                .setColor('#F1C40F')
                .setTitle(`🏆 ${message.guild.name} — Leaderboard`)
                .setDescription(lines.join('\n'))
                .setThumbnail(message.guild.iconURL({ dynamic: true }))
                .setFooter({ text: `Step: ${data.messagesPerLevel} msgs/lvl • Total Tracked: ${data.users.length}` })
                .setTimestamp();

            return message.reply({ embeds: [embed] });
        }

        // B. ^rank / ^level [@user] (ID Card Embed)
        if (lower === '^rank' || lower.startsWith('^rank ') || lower === '^level' || lower.startsWith('^level ')) {
            const targetUser = message.mentions.users.first() || message.author;
            const targetMember = await message.guild.members.fetch(targetUser.id).catch(() => null);
            const data = await LevelingConfig.findOne({ guildId: message.guild.id });

            if (!data) {
                return message.reply('⚠️ Leveling is not configured for this server yet.');
            }

            const sorted = [...(data.users || [])].sort((a, b) => b.level - a.level || b.messages - a.messages);
            const rankIndex = sorted.findIndex(u => u.userId === targetUser.id);
            const userRecord = rankIndex >= 0 ? sorted[rankIndex] : { userId: targetUser.id, level: 0, messages: 0 };

            const requiredForNext = (userRecord.level + 1) * data.messagesPerLevel;
            const progressBar = buildProgressBar(userRecord.messages, requiredForNext);

            const rewardsEntries = data.roleRewards instanceof Map
                ? Array.from(data.roleRewards.entries()).map(([l, r]) => [Number(l), r]).sort((a, b) => a[0] - b[0])
                : Object.entries(data.roleRewards || {}).map(([l, r]) => [Number(l), r]).sort((a, b) => a[0] - b[0]);

            const nextReward = rewardsEntries.find(([lvl]) => lvl > userRecord.level);
            const earnedRoles = rewardsEntries
                .filter(([lvl]) => lvl <= userRecord.level)
                .map(([lvl, rId]) => `Lvl ${lvl}: <@&${rId}>`);

            const idCard = new EmbedBuilder()
                .setColor('#5865F2')
                .setAuthor({
                    name: `${message.guild.name} • Member Level ID Card`,
                    iconURL: message.guild.iconURL({ dynamic: true }) || undefined
                })
                .setTitle(`🪪 ${targetMember?.displayName || targetUser.username}`)
                .setThumbnail(targetUser.displayAvatarURL({ dynamic: true, size: 256 }))
                .addFields(
                    { name: '🏅 Server Rank', value: rankIndex >= 0 ? `#${rankIndex + 1}` : 'Unranked', inline: true },
                    { name: '⚡ Level', value: `**${userRecord.level}**`, inline: true },
                    { name: '💬 Messages', value: `\`${userRecord.messages} / ${requiredForNext}\``, inline: true },
                    { name: '📈 Progress to Next Level', value: `\`${progressBar}\``, inline: false },
                    { name: '🎯 Next Role Reward', value: nextReward ? `Level **${nextReward[0]}** → <@&${nextReward[1]}>` : 'Max rewards reached', inline: true },
                    { name: '🎖️ Unlocked Roles', value: earnedRoles.length ? earnedRoles.join('\n') : 'None yet', inline: true }
                )
                .setFooter({ text: `ID: ${targetUser.id}` })
                .setTimestamp();

            return message.reply({ embeds: [idCard] });
        }

        // C. ^resetlevel @user / all (Bot Owner Only)
        if (lower.startsWith('^resetlevel')) {
            if (!isBotOwner) {
                return message.reply('❌ Yeh command sirf **Bot Owner** ke liye hai.');
            }

            const args = content.slice('^resetlevel'.length).trim();
            const data = await LevelingConfig.findOne({ guildId: message.guild.id });
            if (!data || !data.users?.length) {
                return message.reply('ℹ️ Reset karne ke liye koi leveling data nahi mila.');
            }

            if (args.toLowerCase() === 'all') {
                const count = data.users.length;
                for (const u of data.users) {
                    const member = await message.guild.members.fetch(u.userId).catch(() => null);
                    if (member) await removeLevelRoles(member, data.roleRewards);
                }
                data.users = [];
                await data.save();
                return message.reply(`✅ **All Levels Reset!** Cleared data for **${count}** members.`);
            }

            const targetUser = message.mentions.users.first();
            if (!targetUser) {
                return message.reply('⚠️ Usage: `^resetlevel @user` ya `^resetlevel all`');
            }

            data.users = data.users.filter(u => u.userId !== targetUser.id);
            await data.save();

            const member = await message.guild.members.fetch(targetUser.id).catch(() => null);
            if (member) await removeLevelRoles(member, data.roleRewards);

            return message.reply(`✅ Level data reset for <@${targetUser.id}>.`);
        }

        // D. ^setlevel @user <level> (Bot Owner Only)
        if (lower.startsWith('^setlevel')) {
            if (!isBotOwner) {
                return message.reply('❌ Yeh command sirf **Bot Owner** ke liye hai.');
            }

            const targetUser = message.mentions.users.first();
            const parts = content.split(/\s+/);
            const targetLevel = parseInt(parts[parts.length - 1], 10);

            if (!targetUser || Number.isNaN(targetLevel) || targetLevel < 0) {
                return message.reply('⚠️ Usage: `^setlevel @user <level>`');
            }

            let data = await LevelingConfig.findOne({ guildId: message.guild.id });
            if (!data) {
                data = new LevelingConfig({ guildId: message.guild.id });
            }

            let userRecord = data.users.find(u => u.userId === targetUser.id);
            if (!userRecord) {
                userRecord = { userId: targetUser.id, messages: 0, level: 0 };
                data.users.push(userRecord);
            }

            userRecord.level = targetLevel;
            userRecord.messages = 0;
            await data.save();

            const member = await message.guild.members.fetch(targetUser.id).catch(() => null);
            const granted = member ? await syncLevelRoles(member, data.roleRewards, targetLevel) : [];

            const roleNote = granted.length ? ` • Roles added: ${granted.map(id => `<@&${id}>`).join(', ')}` : '';
            return message.reply(`✅ <@${targetUser.id}> ka level **${targetLevel}** set kar diya gaya.${roleNote}`);
        }

        // E. Instant XP Tracker
        const data = await LevelingConfig.findOne({ guildId: message.guild.id });
        if (!data) return;

        let userRecord = data.users.find(u => u.userId === message.author.id);
        if (!userRecord) {
            userRecord = { userId: message.author.id, messages: 0, level: 0 };
            data.users.push(userRecord);
        }

        userRecord.messages += 1;

        const nextLevel = userRecord.level + 1;
        const requiredForNext = nextLevel * (data.messagesPerLevel || 25);

        if (userRecord.messages >= requiredForNext) {
            userRecord.level = nextLevel;
            userRecord.messages = 0;

            await syncLevelRoles(message.member, data.roleRewards, userRecord.level);

            let formattedMsg = parseVariables(data.levelUpMessage, {
                member: message.member,
                user: message.author,
                guild: message.guild
            });
            formattedMsg = formattedMsg.replace(/\{level\}/gi, `${userRecord.level}`);

            await sendLevelUpNotification(message.channel, formattedMsg);

            if (data.channelId && data.channelId !== message.channel.id) {
                const targetChannel = message.guild.channels.cache.get(data.channelId);
                if (targetChannel && targetChannel.isTextBased()) {
                    await sendLevelUpNotification(targetChannel, formattedMsg);
                }
            }
        }

        await data.save();
    });

    console.log('✔ Leveling System handler (clean text, no attachment) loaded.');
};
