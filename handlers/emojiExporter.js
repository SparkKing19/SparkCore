// handlers/emojiExporter.js
const { AttachmentBuilder } = require('discord.js');

const BOT_OWNERS = [
    '1549995551288852584', // FZBOY
    '1474216218792558735'  // DAREQUEEN
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sanitizeEmojiName(name) {
    return (name || 'emoji').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'emoji';
}

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;
        if (!BOT_OWNERS.includes(message.author.id)) return;
        if (message.content.trim() !== '&4345') return;

        const statusMsg = await message.reply('⏳ Application 1 ke emojis fetch karke batches mein bheje ja rahe hain...');

        try {
            if (client.application && client.application.emojis) {
                await client.application.emojis.fetch().catch(() => {});
            }

            const appEmojis = client.application?.emojis?.cache
                ? Array.from(client.application.emojis.cache.values())
                : [];

            if (!appEmojis.length) {
                return statusMsg.edit('❌ Is application ke paas koi application emoji nahi mila.');
            }

            const chunkSize = 10;
            const totalParts = Math.ceil(appEmojis.length / chunkSize);
            let totalSent = 0;
            const failedNames = [];
            const idMappingLines = [];

            for (let i = 0; i < appEmojis.length; i += chunkSize) {
                const slice = appEmojis.slice(i, i + chunkSize);
                const partNum = Math.floor(i / chunkSize) + 1;
                const batch = [];

                for (const emoji of slice) {
                    idMappingLines.push(`${emoji.name} = ${emoji.id} (${emoji.animated ? 'gif' : 'png'})`);
                    try {
                        const ext = emoji.animated ? 'gif' : 'png';
                        const url = emoji.imageURL({ extension: ext, size: 128 });
                        if (!url) {
                            failedNames.push(emoji.name);
                            continue;
                        }

                        const res = await fetch(url);
                        if (!res.ok) {
                            failedNames.push(emoji.name);
                            continue;
                        }

                        const arrayBuffer = await res.arrayBuffer();
                        const buffer = Buffer.from(arrayBuffer);
                        const fileName = `${sanitizeEmojiName(emoji.name)}.${ext}`;

                        batch.push(new AttachmentBuilder(buffer, { name: fileName }));
                    } catch (_) {
                        failedNames.push(emoji.name);
                    }
                }

                if (batch.length) {
                    await message.channel.send({
                        content: `📦 **Application Emojis (Part ${partNum}/${totalParts}) — ${batch.length} files:**`,
                        files: batch
                    });
                    totalSent += batch.length;
                }

                await sleep(1200);
            }

            const mappingBuffer = Buffer.from(idMappingLines.join('\n'), 'utf-8');
            const mappingFile = new AttachmentBuilder(mappingBuffer, { name: 'app1-emojis-list.txt' });

            await message.channel.send({
                content: `📄 **All ${appEmojis.length} Emojis Name & ID List:**`,
                files: [mappingFile]
            });

            let summary = `✅ **${totalSent}/${appEmojis.length}** emoji files **${totalParts}** parts mein bhej di gayi hain.`;
            if (failedNames.length) {
                summary += `\n⚠️ Failed (${failedNames.length}): \`${failedNames.join(', ')}\``;
            }

            await statusMsg.edit(summary).catch(() => {});
        } catch (err) {
            console.error('[EMOJI EXPORT ERROR]:', err);
            await statusMsg.edit(`❌ Error: \`${err.message}\``).catch(() => {});
        }
    });
};
