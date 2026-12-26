// handlers/mediaManager.js
const { PermissionFlagsBits } = require('discord.js');
const { isFeatureEnabled } = require('../utils/featureCheck');

const BOT_OWNERS = process.env.BOT_OWNERS 
    ? process.env.BOT_OWNERS.split(',') 
    : ['1549995551288852584', '1474216218792558735'];

const EMOJI_REGEX = /<(?<animated>a)?:(?<name>[a-zA-Z0-9_]{2,32}):(?<id>\d{17,20})>/g;

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!(await isFeatureEnabled(message.guild.id, 'mediamanager'))) return;

        const content = message.content.trim();
        const isEmojiCmd = content.startsWith('%emoji add') || content.startsWith('%emojis add');
        const isSoundCmd = content.startsWith('%soundboard add') || content.startsWith('%soundboards add');

        if (!isEmojiCmd && !isSoundCmd) return;

        const isBotOwner = BOT_OWNERS.includes(message.author.id);
        const isServerOwner = message.author.id === message.guild.ownerId;
        const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);

        if (!isBotOwner && !isServerOwner && !isAdmin) {
            return message.reply('❌ Yeh command run karne ke liye aapke paas permissions nahi hain.');
        }

        // ==========================================
        // 1. %emoji add / %emojis add Command Handler
        // ==========================================
        if (isEmojiCmd) {
            if (!message.guild.members.me.permissions.has(PermissionFlagsBits.ManageEmojisAndStickers)) {
                return message.reply('❌ Bot ke paas `Manage Emojis and Stickers` permission nahi hai.');
            }

            let targetText = message.content;
            let attachments = Array.from(message.attachments.values());

            if (attachments.length === 0 && !EMOJI_REGEX.test(targetText) && message.reference) {
                const repliedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
                if (repliedMsg) {
                    targetText += ' ' + repliedMsg.content;
                    attachments = Array.from(repliedMsg.attachments.values());
                }
            }

            const matches = [...targetText.matchAll(EMOJI_REGEX)];
            const imageAttachments = attachments.filter(att => {
                const url = (att.url || '').toLowerCase();
                const contentType = (att.contentType || '').toLowerCase();
                return url.endsWith('.png') || url.endsWith('.jpg') || url.endsWith('.jpeg') || url.endsWith('.gif') || contentType.includes('image');
            });

            if (matches.length === 0 && imageAttachments.length === 0) {
                return message.reply('⚠️ Koi valid custom emojis ya image attachments nahi mile!');
            }

            await message.channel.sendTyping().catch(() => {});
            let successCount = 0;
            let failCount = 0;

            for (const match of matches) {
                const { animated, name, id } = match.groups;
                const extension = animated ? 'gif' : 'png';
                const url = `https://cdn.discordapp.com/emojis/${id}.${extension}`;

                try {
                    await message.guild.emojis.create({
                        attachment: url,
                        name: name,
                        reason: `Added via emoji command by ${message.author.tag}`
                    });
                    successCount++;
                } catch (err) {
                    failCount++;
                }
            }

            for (let i = 0; i < imageAttachments.length; i++) {
                const att = imageAttachments[i];
                try {
                    let emojiName = att.name ? att.name.substring(0, att.name.lastIndexOf('.')) : `emoji_${Date.now()}`;
                    emojiName = emojiName.replace(/[^a-zA-Z0-9_]/g, '_').substring(0, 32);
                    if (emojiName.length < 2) emojiName = `emoji_${i + 1}`;

                    await message.guild.emojis.create({
                        attachment: att.url,
                        name: emojiName,
                        reason: `Added via image attachment by ${message.author.tag}`
                    });
                    successCount++;
                } catch (err) {
                    failCount++;
                }
            }

            return message.reply(`✅ Emoji Import Complete:\n• **Added:** \`${successCount}\` emojis\n• **Failed/Slots Full:** \`${failCount}\``);
        }

        // ==========================================
        // 2. %soundboard add / %soundboards add Command Handler
        // ==========================================
        if (isSoundCmd) {
            const attachments = Array.from(message.attachments.values()).filter(att => {
                const name = (att.name || '').toLowerCase();
                const contentType = (att.contentType || '').toLowerCase();
                return name.endsWith('.mp3') || name.endsWith('.ogg') || name.endsWith('.wav') || contentType.includes('audio');
            });

            if (attachments.length === 0 && message.reference) {
                const repliedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
                if (repliedMsg) {
                    const repliedAtts = Array.from(repliedMsg.attachments.values()).filter(att => {
                        const name = (att.name || '').toLowerCase();
                        const contentType = (att.contentType || '').toLowerCase();
                        return name.endsWith('.mp3') || name.endsWith('.ogg') || name.endsWith('.wav') || contentType.includes('audio');
                    });
                    attachments.push(...repliedAtts);
                }
            }

            if (attachments.length === 0) {
                return message.reply('⚠️ Koi valid audio files (`.mp3`, `.ogg`, `.wav`) attach nahi mili!');
            }

            if (!message.guild.members.me.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
                return message.reply('❌ Bot ke paas `Manage Guild Expressions` permission nahi hai.');
            }

            await message.channel.sendTyping().catch(() => {});
            let soundSuccess = 0;
            let soundFail = 0;
            let lastErrorMsg = '';

            for (const att of attachments) {
                try {
                    let soundName = att.name.substring(0, att.name.lastIndexOf('.')) || 'sound';
                    soundName = soundName.replace(/[^a-zA-Z0-9_]/g, '_').substring(0, 32);

                    const audioRes = await fetch(att.url);
                    if (!audioRes.ok) throw new Error('Failed to download audio attachment');
                    const arrayBuffer = await audioRes.arrayBuffer();
                    const buffer = Buffer.from(arrayBuffer);

                    await message.guild.soundboardSounds.create({
                        name: soundName,
                        file: buffer,
                        volume: 1.0,
                        reason: `Added via soundboard command by ${message.author.tag}`
                    });
                    soundSuccess++;
                } catch (err) {
                    soundFail++;
                    lastErrorMsg = err.message;
                }
            }

            let replyText = `🎵 Soundboard Import Complete:\n• **Added Sounds:** \`${soundSuccess}\`\n• **Failed:** \`${soundFail}\``;
            if (lastErrorMsg) replyText += `\n*Reason:* \`${lastErrorMsg}\``;

            return message.reply(replyText);
        }
    });

    console.log('✔ Emoji & Soundboard Bulk Adder Handler Loaded.');
};
