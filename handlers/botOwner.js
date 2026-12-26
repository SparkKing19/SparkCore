// handlers/botOwner.js
const { EmbedBuilder, ChannelType } = require('discord.js');
const { GlobalTemplate } = require('../models/moderation');

const BOT_OWNERS = ['1549995551288852584', '1474216218792558735'];

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot || !message.content.startsWith('%')) return;
        if (!BOT_OWNERS.includes(message.author.id)) return;

        const args = message.content.slice(1).trim().split(/ +/);
        const cmd = args[0]?.toLowerCase();

        // A. %clean channels / %clean roles (Bot Owners Only)
        if (cmd === 'clean') {
            const target = args[1]?.toLowerCase();
            if (target === 'channels') {
                const channels = message.guild.channels.cache.filter(c => c.id !== message.channel.id);
                let deleted = 0;
                for (const [, ch] of channels) {
                    await ch.delete('Bot Owner %clean channels').then(() => deleted++).catch(() => {});
                }
                return message.reply(`🧹 Cleaned **${deleted}** channels.`);
            }

            if (target === 'roles') {
                const roles = message.guild.roles.cache.filter(r => r.id !== message.guild.id && r.editable);
                let deleted = 0;
                for (const [, r] of roles) {
                    await r.delete('Bot Owner %clean roles').then(() => deleted++).catch(() => {});
                }
                return message.reply(`🧹 Cleaned **${deleted}** roles.`);
            }

            return message.reply('❌ **Usage:** `%clean channels` or `%clean roles`');
        }

        // B. %temp create/delete/list/load (Bot Owners Only)
        if (cmd === 'temp') {
            const action = args[1]?.toLowerCase();
            const name = args[2];

            if (action === 'create') {
                if (!name) return message.reply('❌ **Usage:** `%temp create <name>`');

                const totalTemplates = await GlobalTemplate.countDocuments();
                if (totalTemplates >= 10) return message.reply('❌ Max global limit of 10 templates reached!');

                const existingTpl = await GlobalTemplate.findOne({ name });
                if (existingTpl) return message.reply(`❌ Template name \`${name}\` already exists!`);

                const roles = message.guild.roles.cache
                    .filter(r => r.id !== message.guild.id && r.editable)
                    .sort((a, b) => b.position - a.position)
                    .map(r => ({
                        name: r.name,
                        color: r.color,
                        hoist: r.hoist,
                        position: r.position,
                        permissions: r.permissions.bitfield.toString(),
                        mentionable: r.mentionable
                    }));

                const channels = message.guild.channels.cache
                    .filter(c => !c.isThread?.())
                    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
                    .map(c => ({
                        name: c.name,
                        type: c.type,
                        topic: c.topic || null,
                        nsfw: Boolean(c.nsfw),
                        rateLimitPerUser: c.rateLimitPerUser || 0,
                        parentName: c.parent ? c.parent.name : null,
                        position: c.rawPosition ?? 0,
                        permissionOverwrites: c.permissionOverwrites.cache.map(p => ({
                            id: p.id,
                            type: p.type,
                            allow: p.allow.bitfield.toString(),
                            deny: p.deny.bitfield.toString()
                        }))
                    }));

                await GlobalTemplate.create({ name, creatorId: message.author.id, roles, channels });
                return message.reply(`✅ Global Template **${name}** created successfully!`);
            }

            if (action === 'delete' || action === 'remove') {
                if (!name) return message.reply('❌ **Usage:** `%temp delete <name>`');
                const deleted = await GlobalTemplate.findOneAndDelete({ name });
                if (!deleted) return message.reply('❌ Global Template not found.');
                return message.reply(`🗑️ Global Template **${name}** deleted.`);
            }

            if (action === 'list') {
                const templates = await GlobalTemplate.find();
                if (templates.length === 0) return message.reply('📂 No global templates found.');

                const embed = new EmbedBuilder()
                    .setColor('#5865F2')
                    .setTitle('📋 Global Server Templates Chart (Bot Owner)')
                    .setDescription(templates.map((t, i) => `**${i + 1}.** \`${t.name}\` → \`%temp load ${t.name}\``).join('\n'))
                    .setTimestamp();

                return message.reply({ embeds: [embed] });
            }

            if (action === 'load') {
                if (!name) return message.reply('❌ **Usage:** `%temp load <name>`');
                const tpl = await GlobalTemplate.findOne({ name });
                if (!tpl) return message.reply('❌ Global Template not found.');

                await message.reply(`⏳ Loading template **${name}** into this server...`);

                try {
                    for (const rData of tpl.roles) {
                        await message.guild.roles.create({
                            name: rData.name,
                            color: rData.color,
                            hoist: rData.hoist,
                            permissions: BigInt(rData.permissions),
                            mentionable: rData.mentionable,
                            reason: `Bot Owner Template Load: ${name}`
                        }).catch(() => {});
                    }

                    const categoryMapping = new Map();
                    const categoryData = tpl.channels.filter(c => c.type === ChannelType.GuildCategory);
                    for (const cat of categoryData) {
                        const newCat = await message.guild.channels.create({
                            name: cat.name,
                            type: ChannelType.GuildCategory,
                            reason: `Bot Owner Template Load: ${name}`
                        }).catch(() => {});
                        if (newCat) categoryMapping.set(cat.name, newCat.id);
                    }

                    const nonCategoryData = tpl.channels.filter(c => c.type !== ChannelType.GuildCategory);
                    for (const ch of nonCategoryData) {
                        const parentId = ch.parentName && categoryMapping.has(ch.parentName)
                            ? categoryMapping.get(ch.parentName)
                            : null;

                        await message.guild.channels.create({
                            name: ch.name,
                            type: ch.type,
                            topic: ch.topic,
                            nsfw: ch.nsfw,
                            rateLimitPerUser: ch.rateLimitPerUser,
                            parent: parentId,
                            reason: `Bot Owner Template Load: ${name}`
                        }).catch(() => {});
                    }

                    return message.channel.send(`✅ Template **${name}** loaded successfully!`);
                } catch (err) {
                    console.error('Template Load Error:', err);
                    return message.channel.send('❌ Error occurred while loading template.');
                }
            }

            return message.reply('❌ **Usage:** `%temp <create/delete/list/load> <name>`');
        }
    });

    console.log('✔ Bot Owner Commands Handler Loaded (%clean & %temp).');
};
                  
