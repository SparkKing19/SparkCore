const { PermissionsBitField } = require('discord.js');

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function extractRoleIds(text) {
    const mentioned = text.match(/<@&(\d{17,20})>/g)?.map((m) => m.replace(/[<@&>]/g, '')) || [];
    if (mentioned.length) return mentioned;
    return text.match(/\b\d{17,20}\b/g) || [];
}

async function runInBatches(items, batchSize, delayMs, worker) {
    let success = 0;
    let failed = 0;

    for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        const results = await Promise.all(
            chunk.map(async (item) => {
                try {
                    const ok = await worker(item);
                    return ok ? 'ok' : 'skip';
                } catch {
                    return 'fail';
                }
            })
        );

        for (const r of results) {
            if (r === 'ok') success++;
            else if (r === 'fail') failed++;
        }

        if (i + batchSize < items.length) {
            await sleep(delayMs);
        }
    }

    return { success, failed };
}

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;

        const content = message.content.trim();
        const lower = content.toLowerCase();

        if (!lower.startsWith('√role ')) return;

        const isBotOwner = typeof client.isBotOwner === 'function'
            ? client.isBotOwner(message.author.id)
            : BOT_OWNERS.includes(message.author.id);

        if (!isBotOwner) {
            return message.reply('❌ Yeh command sirf **Bot Owner** ke liye hai.').catch(() => {});
        }

        const me = message.guild.members.me || await message.guild.members.fetchMe().catch(() => null);
        if (!me?.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
            return message.reply('❌ Mujhe **Manage Roles** permission chahiye.').catch(() => {});
        }

        const rest = content.slice('√role '.length).trim();
        const restLower = rest.toLowerCase();

        // 1. √role remove @role / roleId
        if (restLower.startsWith('remove')) {
            const roleArg = rest.slice('remove'.length).trim();
            const [roleId] = extractRoleIds(roleArg);
            const targetRole = roleId ? message.guild.roles.cache.get(roleId) : null;

            if (!targetRole) {
                return message.reply('⚠️ Usage: `√role remove @role`').catch(() => {});
            }

            if (me.roles.highest.position <= targetRole.position) {
                return message.reply(`❌ <@&${targetRole.id}> mere highest role se upar ya barabar hai, main ise remove nahi kar sakta.`).catch(() => {});
            }

            const statusMsg = await message.reply(`⏳ Fetching members for <@&${targetRole.id}>...`).catch(() => null);
            await message.guild.members.fetch().catch(() => null);

            const holders = message.guild.members.cache.filter((m) => !m.user.bot && m.roles.cache.has(targetRole.id));
            const memberList = Array.from(holders.values());

            if (!memberList.length) {
                return statusMsg?.edit(`ℹ️ <@&${targetRole.id}> kisi member ke paas nahi hai.`).catch(() => {});
            }

            await statusMsg?.edit(`🔄 Removing <@&${targetRole.id}> from **${memberList.length}** members...`).catch(() => {});

            const { success, failed } = await runInBatches(memberList, 10, 650, async (member) => {
                await member.roles.remove(targetRole.id, `Bulk remove by Bot Owner ${message.author.tag}`);
                return true;
            });

            return statusMsg?.edit(
                `✅ **Role Removed!**\n` +
                `• Role: <@&${targetRole.id}> (role delete nahi kiya gaya)\n` +
                `• Removed from: **${success}** members\n` +
                `• Failed: **${failed}**`
            ).catch(() => {});
        }

        // 2. √role add @role1 - @role2
        if (restLower.startsWith('add')) {
            const addArg = rest.slice('add'.length).trim();
            const dashParts = addArg.split(/\s*-\s*/);

            let sourceId;
            let targetId;

            if (dashParts.length >= 2) {
                [sourceId] = extractRoleIds(dashParts[0]);
                [targetId] = extractRoleIds(dashParts.slice(1).join(' '));
            } else {
                const ids = extractRoleIds(addArg);
                sourceId = ids[0];
                targetId = ids[1];
            }

            const sourceRole = sourceId ? message.guild.roles.cache.get(sourceId) : null;
            const targetRole = targetId ? message.guild.roles.cache.get(targetId) : null;

            if (!sourceRole || !targetRole) {
                return message.reply('⚠️ Usage: `√role add @role1 - @role2`').catch(() => {});
            }

            if (sourceRole.id === targetRole.id) {
                return message.reply('⚠️ Dono roles alag hone chahiye.').catch(() => {});
            }

            if (me.roles.highest.position <= targetRole.position) {
                return message.reply(`❌ <@&${targetRole.id}> mere highest role se upar ya barabar hai, main ise assign nahi kar sakta.`).catch(() => {});
            }

            const statusMsg = await message.reply(`⏳ Fetching members with <@&${sourceRole.id}>...`).catch(() => null);
            await message.guild.members.fetch().catch(() => null);

            const eligible = Array.from(
                message.guild.members.cache
                    .filter((m) => !m.user.bot && m.roles.cache.has(sourceRole.id) && !m.roles.cache.has(targetRole.id))
                    .values()
            );

            if (!eligible.length) {
                return statusMsg?.edit(`ℹ️ <@&${sourceRole.id}> ke kisi aise member nahi mile jinko <@&${targetRole.id}> dena ho.`).catch(() => {});
            }

            await statusMsg?.edit(`🔄 Adding <@&${targetRole.id}> to **${eligible.length}** members from <@&${sourceRole.id}>...`).catch(() => {});

            const { success, failed } = await runInBatches(eligible, 10, 650, async (member) => {
                await member.roles.add(targetRole.id, `Bulk add from ${sourceRole.name} by Bot Owner ${message.author.tag}`);
                return true;
            });

            return statusMsg?.edit(
                `✅ **Bulk Role Added!**\n` +
                `• Source: <@&${sourceRole.id}>\n` +
                `• Added: <@&${targetRole.id}>\n` +
                `• Updated: **${success}** members\n` +
                `• Failed: **${failed}**`
            ).catch(() => {});
        }
    });
};
