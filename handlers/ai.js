// handlers/ai.js
const AIConfig = require('../models/ai');
const { isFeatureEnabled } = require('../utils/featureCheck');
const {
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ChannelType,
    MessageFlags
} = require('discord.js');

const BOT_OWNERS = [
    '1549995551288852584', // FZBOY
    '1266728371719508062', // FZBOY
    '1474216218792558735'  // DAREQUEEN
];

const PREFERRED_GROQ_CHAT_MODELS = [
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b'
];

const conversationMemory = new Map();
const dmSessions = new Map();
const activeMailTickets = new Map();
let activeGroqModel = null;
let runtimeGuardsAttached = false;

function attachRuntimeGuards() {
    if (runtimeGuardsAttached) return;
    runtimeGuardsAttached = true;

    process.on('unhandledRejection', (reason) => {
        console.error('[AI UNHANDLED REJECTION]', reason);
    });
    process.on('uncaughtException', (err) => {
        console.error('[AI UNHANDLED EXCEPTION]', err);
    });
}

function isChatCapableGroqModel(id = '') {
    const lower = String(id).toLowerCase();
    return (
        !lower.includes('whisper') &&
        !lower.includes('safeguard') &&
        !lower.includes('embed') &&
        !lower.includes('guard') &&
        !lower.includes('tts') &&
        !lower.includes('orpheus') &&
        !lower.includes('distil-whisper')
    );
}

async function resolveGroqChatModel(apiKey, forceRefresh = false) {
    if (!forceRefresh && activeGroqModel && isChatCapableGroqModel(activeGroqModel)) {
        return activeGroqModel;
    }

    try {
        const res = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(10000)
        });
        const data = await res.json();
        if (Array.isArray(data?.data)) {
            const availableIds = data.data.map(m => m.id).filter(isChatCapableGroqModel);

            for (const preferred of PREFERRED_GROQ_CHAT_MODELS) {
                if (availableIds.includes(preferred)) {
                    activeGroqModel = preferred;
                    return activeGroqModel;
                }
            }

            if (availableIds.length > 0) {
                activeGroqModel = availableIds[0];
                return activeGroqModel;
            }
        }
    } catch (_) {}

    activeGroqModel = 'openai/gpt-oss-20b';
    return activeGroqModel;
}

function guessUserGender(name = '') {
    const clean = String(name).toLowerCase().replace(/[^a-z\s]/g, ' ').trim();
    const femaleHints = [
        'girl', 'queen', 'princess', 'riya', 'priya', 'ananya', 'neha', 'pooja', 'kavya',
        'aisha', 'zoya', 'sana', 'fatima', 'meera', 'diya', 'tanya', 'shruti', 'nisha',
        'simran', 'anjali', 'khushi', 'sneha', 'rani', 'ladki', 'kudi', 'darequeen'
    ];
    const maleHints = [
        'boy', 'king', 'prince', 'bro', 'bhai', 'fzboy', 'fouzan', 'rohan', 'rahul',
        'aarav', 'arjun', 'aman', 'vikram', 'aditya', 'karan', 'kabir', 'ayaan', 'umar',
        'ladka', 'munda'
    ];

    if (femaleHints.some(h => clean.includes(h))) return 'female';
    if (maleHints.some(h => clean.includes(h))) return 'male';
    return 'unknown';
}

// Strip Devanagari script so replies stay strictly in Roman Hinglish
function sanitizeHinglishOutput(text = '') {
    return String(text)
        .replace(/[\u0900-\u097F]+/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function buildSystemPrompt({ guildName, serverOwnerTag, displayName, gender, serverInfo }) {
    const styleNote =
        gender === 'male'
            ? `User "${displayName}" is male. Speak like a sweet, sensible, playful girlfriend in natural Hinglish—keep it logical, grounded, and never contradict yourself.`
            : gender === 'female'
                ? `User "${displayName}" is female. Speak like a caring, sensible, polite boyfriend in natural Hinglish—keep it logical, grounded, and never contradict yourself.`
                : `Speak naturally, clearly, and logically with "${displayName}" in casual Hinglish.`;

    const serverContextBlock = serverInfo && serverInfo.trim()
        ? `SERVER PURPOSE & INFO:\n${serverInfo.trim()}`
        : `SERVER PURPOSE & INFO: No custom server info saved yet for "${guildName}".`;

    return `You are SparkCore, a smart, sensible, and natural Discord chat assistant in "${guildName}".

STRICT RULES:
1. Write ONLY in Hinglish (Hindi words written in English/Latin alphabets mixed naturally with English). NEVER use Devanagari script.
2. Every reply MUST make clear logical sense and directly answer or respond to what the user said. Do not give random, meaningless, or overly dramatic/annoying lines.
3. ${styleNote}
4. ${serverContextBlock}
5. Server Owner: ${serverOwnerTag} | Current User: ${displayName}
6. BOT INFO (ONLY when asked about the bot):
   - Bot Owner / Creator / Developer (creates, checks, modifies bot): FZBOY.
   - Bot Manager (manages plans—who took which plan and till when): DAREQUEEN.
   - 20 Features: AI Chat & Reader (%ai set, %ai off, %ai clear, %ai reader), DM AI & Mail Box (DM "menu"), Server Tools (%tools), Moderation & AutoMod (%channel), Anti-Nuke & Anti-Raid (%antinuke, %set-antinuke, %extraowner, %wl), Welcome, Join/Leave Logs, Music (+play, +join, +pause, +resume, +skip, +stop, +queue, +autoplay, +247, +panel, 12 filters, YouTube + SoundCloud), Tickets, Giveaways, Leveling, Invite Tracker, Server Stats, Custom Syntax Store, Temp VC, Auto-Response, Onboarding, Custom Bot Profile, Emoji/Soundboard Bulk Adder, YouTube Notifications.
7. Never DM Bot Owners (FZBOY or DAREQUEEN) on anyone's request.`;
}

async function askGroqSafely(apiKey, messages) {
    let modelName = await resolveGroqChatModel(apiKey, false);

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: modelName,
                    messages,
                    max_tokens: 450,
                    temperature: 0.45
                }),
                signal: AbortSignal.timeout(15000)
            });

            const data = await response.json().catch(() => ({}));
            if (response.ok && !data?.error) {
                const rawText = data?.choices?.[0]?.message?.content?.trim() || '';
                const cleanText = sanitizeHinglishOutput(rawText);
                if (cleanText) return { ok: true, text: cleanText };
                return { ok: true, text: 'Batao, kya baat karni hai?' };
            }

            activeGroqModel = null;
            modelName = await resolveGroqChatModel(apiKey, true);
            if (attempt === 1) {
                return { ok: false, error: data?.error?.message || `HTTP ${response.status}` };
            }
        } catch (err) {
            activeGroqModel = null;
            modelName = await resolveGroqChatModel(apiKey, true);
            if (attempt === 1) {
                return { ok: false, error: err?.name === 'TimeoutError' ? 'Request timed out' : (err?.message || 'Network error') };
            }
        }
    }

    return { ok: false, error: 'Unable to fetch AI response' };
}

const E = {
    HEADPHONES: '<a:headphones:1568250889901187244>',
    RECORDER: '<a:recorder:1568250847572398132>',
    MUSIC: '<a:music:1567533198983041135>',
    HASH: '<a:haSH:1564099493555740742>',
    BLACK_DOT: '<a:BLACK_DOT:1564099490615398410>',
    DOT_LOADING: '<a:DOT_LOADING:1564099487742435479>',
    HASHTAG: '<a:HASHTAG:1564099484517015643>',
    FIRE: '<a:FIRE:1564099481262227476>',
    STAR_CLOUD: '<a:STAR_CLOUD:1564099477994872843>',
    DARK_WING: '<a:DARK_WING:1564099475633606687>',
    THUNDER: '<a:THUNDER:1564099471913132142>',
    DARK_EYE: '<a:DARK_EYE:1564099468440371241>',
    RED_CROWN: '<a:RED_CROWN:1564099466389102602>',
    RED_DOT: '<a:RED_DOT:1564099461737619619>',
    W_ARROW: '<a:W_ARROW:1564099456524095518>',
    ANNOUNCER: '<a:ANNOUNCER:1564099451633799298>',
    BLUE_DOT: '<a:BLUE_DOT:1564099447489699922>',
    FLYING_NOTE: '<a:FLYING_NOTE:1564099445061329038>',
    ALERT: '<a:ALERT:1564099442284564531>',
    REPORTS: '<a:REPORTS:1564099439134507149>',
    DISCOUNT: '<a:DISCOUNT:1564099432209719337>',
    CONSOLE: '<a:CONSOLE:1564099429303062669>',
    W_BUTTERFLY: '<a:W_BUTTERFLY:1564099427373813913>',
    B_BUTTERFLY: '<a:B_BUTTERFLY:1564099424039473242>',
    TICKET: '<a:tiCket:1564099417454411877>',
    YT: '<a:YT:1564099414157688984>',
    R_ARROW: '<a:R_ARROW:1564099411833917460>',
    OFF: '<a:OFF:1564099407064858787>',
    ON: '<a:ON:1564099403856347176>',
    DISK: '<a:DISK:1564099400182272050>',
    CD: '<a:CD:1564099397074157568>',
    TROPHY: '<a:TROPHY:1564099393827639386>',
    FEMALE: '<a:FEMALE:1564099391349071872>',
    WELCOME: '<a:WELCOME:1564099388421177354>',
    MALE: '<a:MALE:1564099385724370984>',
    ABOVE_18: '<a:ABOVE_18:1564099383006470375>',
    BELOW_18: '<a:BELOW_18:1564099380267458586>',
    BADGE: '<a:BADGE:1564099377692414083>',
    MODERATOR: '<a:MODERATOR:1564099375339409419>',
    ANNOUNCEMENT: '<a:ANNOUNCEMENT:1564099372042559518>',
    BOOSTER: '<a:BOOSTER:1564099365784518716>',
    CART: '<a:CART:1564099360755814481>',
    GIFT_BOX: '<a:GIFT_BOX:1564099354413760643>',
    PARTY: '<a:PARTY:1564099338857087106>',
    CROWN: '<a:CROWN:1564099335098994712>',
    NITRO: '<a:NITRO:1564099332804976810>',
    VOTE_BOX: '<a:VOTE_BOX:1564099328593760316>',
    DONE: '<a:DONE:1564099326085701652>',
    MC_DIRT: '<a:MC_DIRT:1564099323652739192>',
    MC_STEVE: '<a:MC_STEVE:1564099321434079292>',
    MC_KEY: '<a:MC_KEY:1564099318409863360>',
    SHULKER: '<a:SHULKER:1564099312978501783>',
    NOTE: '<a:NOTE:1564099309157351514>',
    CONFIRM: '<a:CONFIRM:1564099305378422834>',
    TRIAL_PASA: '<a:TRIAL_PASA:1564099300550770688>',
    DC: '<a:DC:1564099297858031686>',
    MC_FRIEND: '<a:MC_FRIEND:1564099293185445888>',
    POPPER: '<a:POPPER:1564099287070146610>'
};

module.exports = (client) => {
    attachRuntimeGuards();

    client.on('messageCreate', async (message) => {
        try {
            if (!message?.author || message.author.bot) return;

            const isBotOwner = BOT_OWNERS.includes(message.author.id);
            const isDM = Boolean(message.channel?.isDMBased?.());
            const content = message.content ? message.content.trim() : '';
            const lower = content.toLowerCase();
            const displayName = message.member ? (message.member.displayName || message.author.username) : message.author.username;

            // ==========================================
            // 1. DM SESSIONS & MAIL BOX / TICKET SYSTEM
            // ==========================================
            if (isDM) {
                const apiKey = process.env.GROQ_API_KEY;

                if (lower === 'menu' || lower === 'start') {
                    const embed = new EmbedBuilder()
                        .setColor('#5865F2')
                        .setTitle(`${E.MODERATOR} SparkCore Direct Assistant & Support`)
                        .setDescription('Select an option below:\n\n• **AI ON**: Chat freely with me in DM.\n• **MAIL BOX**: Open a ticket to talk directly with Bot Owners.')
                        .setTimestamp();

                    const row = new ActionRowBuilder().addComponents(
                        new ButtonBuilder().setCustomId('dm_btn_ai_on').setLabel('AI ON').setStyle(ButtonStyle.Success).setEmoji('1564099403856347176'),
                        new ButtonBuilder().setCustomId('dm_btn_mailbox').setLabel('MAIL BOX').setStyle(ButtonStyle.Primary).setEmoji('1564099417454411877')
                    );
                    return message.reply({ embeds: [embed], components: [row] }).catch(() => {});
                }

                if (activeMailTickets.has(message.author.id)) {
                    const forwardEmbed = new EmbedBuilder()
                        .setColor('#9B59B6')
                        .setTitle(`${E.TICKET} Mail Box Ticket Message`)
                        .setDescription(`**From Member:** <@${message.author.id}> (\`${message.author.id}\`)\n\n\`\`\`${content.slice(0, 1500)}\`\`\``)
                        .setTimestamp();

                    const replyRow = new ActionRowBuilder().addComponents(
                        new ButtonBuilder().setCustomId(`mail_reply_${message.author.id}`).setLabel('Reply to Member').setStyle(ButtonStyle.Primary).setEmoji('1564099417454411877'),
                        new ButtonBuilder().setCustomId(`mail_close_${message.author.id}`).setLabel('Close Ticket').setStyle(ButtonStyle.Danger).setEmoji('1564099407064858787')
                    );

                    for (const ownerId of BOT_OWNERS) {
                        const owner = await client.users.fetch(ownerId).catch(() => null);
                        if (owner) {
                            await owner.send({ embeds: [forwardEmbed], components: [replyRow] }).catch(() => {});
                        }
                    }
                    return message.reply(`${E.CONFIRM} Aapka message Bot Owners tak pahuncha diya gaya hai. Reply ka wait karein.`).catch(() => {});
                }

                const session = dmSessions.get(message.author.id);
                if (session && session.mode === 'ai') {
                    if (!apiKey) return message.reply(`${E.ALERT} \`GROQ_API_KEY\` missing hai.`).catch(() => {});
                    await message.channel.sendTyping().catch(() => {});

                    const gender = guessUserGender(displayName);
                    const systemPrompt = buildSystemPrompt({
                        guildName: 'Direct Messages',
                        serverOwnerTag: 'N/A',
                        displayName,
                        gender,
                        serverInfo: ''
                    });

                    const result = await askGroqSafely(apiKey, [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content }
                    ]);

                    if (!result.ok) {
                        return message.reply(`${E.ALERT} AI reply me issue aaya: \`${result.error}\``).catch(() => {});
                    }
                    return message.reply(result.text.slice(0, 1990)).catch(() => {});
                }
                return;
            }

            if (!message.guild) return;

            // Ignore @everyone / @here pings completely
            if (message.mentions.everyone) return;

            const isServerOwner = message.author.id === message.guild.ownerId;
            const isAdmin = Boolean(message.member?.permissions?.has?.(PermissionFlagsBits.Administrator));

            // ==========================================
            // 2. SERVER MANAGEMENT & MODERATION TOOLS (%tools)
            // ==========================================
            if (lower.startsWith('%tools') || lower.startsWith('%tool')) {
                if (!isBotOwner && !isServerOwner) {
                    return message.reply(`${E.ALERT} Ye server management tools sirf **Bot Owners** aur **Server Owner** ke liye hain.`).catch(() => {});
                }

                const args = content.split(/ +/).slice(1);
                const action = args[0]?.toLowerCase();
                const target = args[1];

                try {
                    if (action === 'createchan' || action === 'createchannel') {
                        const typeArg = args[1]?.toLowerCase();
                        const nameArg = args.slice(2).join(' ');
                        if (!typeArg || !nameArg) return message.reply(`${E.ALERT} Usage: \`%tools createchan <text/voice/category> <name>\``).catch(() => {});

                        let cType = ChannelType.GuildText;
                        if (typeArg === 'voice') cType = ChannelType.GuildVoice;
                        if (typeArg === 'category') cType = ChannelType.GuildCategory;

                        const ch = await message.guild.channels.create({ name: nameArg, type: cType, reason: `Created by ${message.author.tag}` });
                        return message.reply(`${E.CONFIRM} Channel **#${ch.name}** (\`${ch.id}\`) create ho gaya.`).catch(() => {});
                    }

                    if (action === 'delchan' || action === 'deletechannel') {
                        const ch = message.mentions.channels.first() || message.guild.channels.cache.get(target);
                        if (!ch) return message.reply(`${E.ALERT} Valid channel mention ya ID do.`).catch(() => {});
                        await ch.delete(`Deleted by ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} Channel delete kar diya gaya hai.`).catch(() => {});
                    }

                    if (action === 'createrole') {
                        const rName = args.slice(1).join(' ');
                        if (!rName) return message.reply(`${E.ALERT} Usage: \`%tools createrole <name>\``).catch(() => {});
                        const r = await message.guild.roles.create({ name: rName, reason: `Created by ${message.author.tag}` });
                        return message.reply(`${E.CONFIRM} Role <@&${r.id}> create ho gaya.`).catch(() => {});
                    }

                    if (action === 'delrole') {
                        const role = message.mentions.roles.first() || message.guild.roles.cache.get(target);
                        if (!role) return message.reply(`${E.ALERT} Valid role mention ya ID do.`).catch(() => {});
                        await role.delete(`Deleted by ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} Role delete ho gaya.`).catch(() => {});
                    }

                    if (action === 'kick') {
                        const member = message.mentions.members.first() || await message.guild.members.fetch(target).catch(() => null);
                        if (!member) return message.reply(`${E.ALERT} Valid user specify karo.`).catch(() => {});
                        const reason = args.slice(2).join(' ') || 'No reason provided';
                        await member.kick(`${reason} | By: ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} **${member.user.tag}** ko kick kar diya gaya.`).catch(() => {});
                    }

                    if (action === 'ban') {
                        const member = message.mentions.members.first() || await message.guild.members.fetch(target).catch(() => null);
                        const banId = member?.id || target?.replace(/[<@!>]/g, '');
                        if (!banId) return message.reply(`${E.ALERT} Valid user ya ID specify karo.`).catch(() => {});
                        const reason = args.slice(2).join(' ') || 'No reason provided';
                        await message.guild.members.ban(banId, { reason: `${reason} | By: ${message.author.tag}` });
                        return message.reply(`${E.CONFIRM} User \`${banId}\` ko ban kar diya gaya.`).catch(() => {});
                    }

                    if (action === 'unban') {
                        const unbanId = target?.replace(/[<@!>]/g, '');
                        if (!unbanId) return message.reply(`${E.ALERT} User ID do unban karne ke liye.`).catch(() => {});
                        await message.guild.members.unban(unbanId, `Unbanned by ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} User ID \`${unbanId}\` unban ho gaya.`).catch(() => {});
                    }

                    if (action === 'timeout') {
                        const member = message.mentions.members.first() || await message.guild.members.fetch(target).catch(() => null);
                        if (!member) return message.reply(`${E.ALERT} Valid user specify karo.`).catch(() => {});
                        const durationStr = args[2] || '10m';
                        const reason = args.slice(3).join(' ') || 'No reason provided';

                        let ms = 10 * 60 * 1000;
                        if (durationStr.endsWith('s')) ms = parseInt(durationStr, 10) * 1000;
                        if (durationStr.endsWith('m')) ms = parseInt(durationStr, 10) * 60 * 1000;
                        if (durationStr.endsWith('h')) ms = parseInt(durationStr, 10) * 60 * 60 * 1000;
                        if (durationStr.endsWith('d')) ms = parseInt(durationStr, 10) * 24 * 60 * 60 * 1000;

                        await member.timeout(ms, `${reason} | By: ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} **${member.user.tag}** ko **${durationStr}** ke liye timeout de diya.`).catch(() => {});
                    }

                    if (action === 'untimeout') {
                        const member = message.mentions.members.first() || await message.guild.members.fetch(target).catch(() => null);
                        if (!member) return message.reply(`${E.ALERT} Valid user specify karo.`).catch(() => {});
                        await member.timeout(null, `Timeout removed by ${message.author.tag}`);
                        return message.reply(`${E.CONFIRM} **${member.user.tag}** ka timeout hata diya gaya.`).catch(() => {});
                    }

                    if (action === 'purge') {
                        const count = Math.min(Math.max(parseInt(args[1], 10) || 10, 1), 100);
                        const deleted = await message.channel.bulkDelete(count, true);
                        const msg = await message.channel.send(`${E.CONFIRM} **${deleted.size}** messages delete kar diye gaye.`).catch(() => null);
                        if (msg) setTimeout(() => msg.delete().catch(() => {}), 3000);
                        return;
                    }

                    if (action === 'dm') {
                        const userId = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, '');
                        const msgText = args.slice(2).join(' ');
                        const user = await client.users.fetch(userId).catch(() => null);
                        if (!user || !msgText) return message.reply(`${E.ALERT} Usage: \`%tools dm <@user/userId> <message>\``).catch(() => {});
                        await user.send(msgText);
                        return message.reply(`${E.CONFIRM} DM bhej diya gaya **${user.tag}** ko.`).catch(() => {});
                    }

                    if (action === 'announce') {
                        const ch = message.mentions.channels.first() || message.guild.channels.cache.get(target);
                        const announcementText = args.slice(2).join(' ');
                        if (!ch || !announcementText) return message.reply(`${E.ALERT} Usage: \`%tools announce <#channel> <message>\``).catch(() => {});

                        const annEmbed = new EmbedBuilder()
                            .setColor('#F1C40F')
                            .setTitle(`${E.ANNOUNCER} Server Announcement`)
                            .setDescription(announcementText)
                            .setTimestamp();

                        await ch.send({ embeds: [annEmbed] });
                        return message.reply(`${E.CONFIRM} Announcement <#${ch.id}> me bhej di gayi.`).catch(() => {});
                    }

                    return message.reply(`ℹ️ **Available Server Tools:**\n• \`%tools createchan <text/voice/category> <name>\`\n• \`%tools delchan <#channel>\`\n• \`%tools createrole <name>\`\n• \`%tools delrole <@role>\`\n• \`%tools kick <@user> <reason>\`\n• \`%tools ban <@user> <reason>\`\n• \`%tools unban <userId>\`\n• \`%tools timeout <@user> <10m> <reason>\`\n• \`%tools untimeout <@user>\`\n• \`%tools purge <amount>\`\n• \`%tools dm <@user> <msg>\`\n• \`%tools announce <#channel> <msg>\``).catch(() => {});
                } catch (err) {
                    return message.reply(`${E.ALERT} Execution Error: \`${err.message}\``).catch(() => {});
                }
            }

            // ==========================================
            // 3. GUILD PREFIX COMMANDS (%ai & %ai reader)
            // ==========================================
            if (lower.startsWith('%ai')) {
                const args = content.split(/ +/).slice(1);
                const sub = args[0]?.toLowerCase();

                if (sub === 'reader') {
                    if (!isBotOwner && !isServerOwner) {
                        return message.reply(`${E.ALERT} \`%ai reader\` sirf **Server Owner** ya **Bot Owner** use kar sakte hain.`).catch(() => {});
                    }

                    const existing = await AIConfig.findOne({ guildId: message.guild.id }).lean().catch(() => null);
                    const readerEmbed = new EmbedBuilder()
                        .setColor('#5865F2')
                        .setTitle(`${E.MODERATOR} AI Server Reader Setup`)
                        .setDescription(
                            `Is server ki information AI ko samjhane ke liye neeche diye gaye button par click karein aur popup me server ke baare me details daalein.\n\n` +
                            `**Current Server Info:**\n${existing?.serverInfo ? `\`\`\`${existing.serverInfo.slice(0, 900)}\`\`\`` : '*Abhi koi server info set nahi hai.*'}`
                        )
                        .setTimestamp();

                    const row = new ActionRowBuilder().addComponents(
                        new ButtonBuilder()
                            .setCustomId('open_ai_reader_modal')
                            .setLabel('Edit Server Info')
                            .setStyle(ButtonStyle.Primary)
                            .setEmoji('1564099417454411877')
                    );

                    const sent = await message.channel.send({ embeds: [readerEmbed], components: [row] }).catch(() => null);
                    if (sent) {
                        await AIConfig.findOneAndUpdate(
                            { guildId: message.guild.id },
                            { readerMessageId: sent.id, readerChannelId: message.channel.id },
                            { upsert: true }
                        ).catch(() => {});
                    }
                    return;
                }

                if (!isBotOwner && !isServerOwner && !isAdmin) {
                    return message.reply(`${E.ALERT} AI settings manage karne ki permission nahi hai.`).catch(() => {});
                }

                if (sub === 'set') {
                    const targetChannel = message.mentions.channels.first() || message.channel;
                    await AIConfig.findOneAndUpdate(
                        { guildId: message.guild.id },
                        { channelId: targetChannel.id, enabled: true },
                        { upsert: true, new: true }
                    ).catch(() => {});
                    return message.reply(`${E.ON} **SparkCore AI Activated!**\nChannel: <#${targetChannel.id}>`).catch(() => {});
                }

                if (sub === 'off' || sub === 'disable') {
                    await AIConfig.findOneAndUpdate(
                        { guildId: message.guild.id },
                        { enabled: false },
                        { upsert: true, new: true }
                    ).catch(() => {});
                    return message.reply(`${E.OFF} AI disable kar diya gaya hai.`).catch(() => {});
                }

                if (sub === 'clear' || sub === 'reset') {
                    conversationMemory.delete(`${message.guild.id}_${message.channel.id}`);
                    return message.reply(`${E.CONFIRM} Is channel ki AI conversation memory clear kar di gayi hai.`).catch(() => {});
                }

                return message.reply('ℹ️ **AI Commands:**\n• `%ai set [#channel]`\n• `%ai off`\n• `%ai clear`\n• `%ai reader`').catch(() => {});
            }

            // ==========================================
            // 4. GUILD AI CHAT (AI Channel OR @bot Ping Only)
            // ==========================================
            const isMentioned = message.mentions.has(client.user.id);
            const aiData = await AIConfig.findOne({ guildId: message.guild.id }).lean().catch(() => null);
            const isAiChannel = Boolean(aiData && aiData.enabled && message.channel.id === aiData.channelId);

            if (!isAiChannel && !isMentioned) return;

            if (!isBotOwner && !isServerOwner) {
                const featureEnabled = await isFeatureEnabled(message.guild.id, 'ai').catch(() => true);
                if (!featureEnabled) return;
            }

            let userPrompt = content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
            if (!userPrompt) {
                return message.reply(`Haan ${displayName}, batao kya baat karni hai?`).catch(() => {});
            }

            if (isBotOwner && isMentioned && message.mentions.users.size > 0) {
                const targetUser = message.mentions.users.find(u => u.id !== client.user.id);
                const hasDmIntent = /\b(dm|message|msg|bhej|bol)\b/i.test(userPrompt);
                if (targetUser && hasDmIntent) {
                    const dmBody = userPrompt
                        .replace(new RegExp(`<@!?${targetUser.id}>`, 'g'), '')
                        .replace(/^\s*(dm|message|msg|ko|mein|kar|bhej|bol)\s+/i, '')
                        .trim();

                    if (!dmBody) {
                        return message.reply(`${E.ALERT} DM me kya bhejna hai wo message bhi likho.`).catch(() => {});
                    }

                    try {
                        await targetUser.send(dmBody);
                        return message.reply(`${E.CONFIRM} **${targetUser.tag}** ko DM bhej diya gaya hai.`).catch(() => {});
                    } catch (_) {
                        return message.reply(`${E.ALERT} **${targetUser.tag}** ko DM nahi bhej paaya (shayd unke DMs off hain).`).catch(() => {});
                    }
                }
            }

            const apiKey = process.env.GROQ_API_KEY;
            if (!apiKey) return message.reply(`${E.ALERT} \`GROQ_API_KEY\` set nahi hai.`).catch(() => {});

            await message.channel.sendTyping().catch(() => {});

            let serverOwnerTag = 'Unknown';
            try {
                const sOwner = await message.guild.fetchOwner();
                if (sOwner) serverOwnerTag = sOwner.displayName || sOwner.user.username;
            } catch (_) {}

            const gender = guessUserGender(displayName);
            const systemPrompt = buildSystemPrompt({
                guildName: message.guild.name,
                serverOwnerTag,
                displayName,
                gender,
                serverInfo: aiData?.serverInfo || ''
            });

            const memKey = `${message.guild.id}_${message.channel.id}`;
            let history = conversationMemory.get(memKey) || [];

            const messages = [{ role: 'system', content: systemPrompt }];
            for (const msg of history) {
                messages.push({
                    role: msg.role === 'model' ? 'assistant' : 'user',
                    content: String(msg.text)
                });
            }
            messages.push({ role: 'user', content: `${displayName}: ${userPrompt}` });

            const result = await askGroqSafely(apiKey, messages);
            if (!result.ok) {
                return message.reply(`${E.ALERT} AI reply me issue aaya: \`${result.error}\``).catch(() => {});
            }

            history.push({ role: 'user', text: `${displayName}: ${userPrompt}` });
            history.push({ role: 'model', text: result.text });
            if (history.length > 8) history = history.slice(history.length - 8);
            conversationMemory.set(memKey, history);

            const chunks = result.text.match(/[\s\S]{1,1990}/g) || [result.text];
            for (const chunk of chunks) {
                await message.reply({ content: chunk }).catch(() => {});
            }
        } catch (err) {
            console.error('[AI MESSAGE HANDLER ERROR]', err);
            await message.reply(`${E.ALERT} Reply bhejte waqt error aaya.`).catch(() => {});
        }
    });

    // ==========================================
    // 5. SERVER READER MODAL, DM BUTTONS & MAIL BOX
    // ==========================================
    client.on('interactionCreate', async (interaction) => {
        try {
            if (!interaction.isMessageComponent() && !interaction.isModalSubmit()) return;

            if (interaction.guild) {
                const isBotOwner = BOT_OWNERS.includes(interaction.user.id);
                const isServerOwner = interaction.user.id === interaction.guild.ownerId;

                if (interaction.isButton() && interaction.customId === 'open_ai_reader_modal') {
                    if (!isBotOwner && !isServerOwner) {
                        return interaction.reply({
                            content: `${E.ALERT} Ye button sirf **Server Owner** ya **Bot Owner** ke liye hai.`,
                            flags: MessageFlags.Ephemeral
                        }).catch(() => {});
                    }

                    const existing = await AIConfig.findOne({ guildId: interaction.guild.id }).lean().catch(() => null);
                    const modal = new ModalBuilder()
                        .setCustomId('ai_server_reader_modal')
                        .setTitle('Server Information for AI');

                    const infoInput = new TextInputBuilder()
                        .setCustomId('ai_server_info_input')
                        .setLabel('Server kis liye hai & important rules/info?')
                        .setStyle(TextInputStyle.Paragraph)
                        .setValue((existing?.serverInfo || '').slice(0, 1000))
                        .setPlaceholder('Example: Ye ek Minecraft SMP & community server hai...')
                        .setRequired(true);

                    modal.addComponents(new ActionRowBuilder().addComponents(infoInput));
                    return interaction.showModal(modal).catch(() => {});
                }

                if (interaction.isModalSubmit() && interaction.customId === 'ai_server_reader_modal') {
                    if (!isBotOwner && !isServerOwner) {
                        return interaction.reply({
                            content: `${E.ALERT} Permission denied.`,
                            flags: MessageFlags.Ephemeral
                        }).catch(() => {});
                    }

                    const infoText = interaction.fields.getTextInputValue('ai_server_info_input').trim();
                    const updated = await AIConfig.findOneAndUpdate(
                        { guildId: interaction.guild.id },
                        { serverInfo: infoText },
                        { upsert: true, new: true }
                    ).catch(() => null);

                    if (updated?.readerChannelId && updated?.readerMessageId) {
                        const ch = await interaction.guild.channels.fetch(updated.readerChannelId).catch(() => null);
                        const msg = ch ? await ch.messages.fetch(updated.readerMessageId).catch(() => null) : null;
                        if (msg) {
                            const updatedEmbed = new EmbedBuilder()
                                .setColor('#2ECC71')
                                .setTitle(`${E.MODERATOR} AI Server Reader Setup`)
                                .setDescription(
                                    `Server information update ho gayi hai! AI ab is server ka context jaanta hai.\n\n` +
                                    `**Current Server Info:**\n\`\`\`${infoText.slice(0, 900)}\`\`\``
                                )
                                .setTimestamp();
                            await msg.edit({ embeds: [updatedEmbed] }).catch(() => {});
                        }
                    }

                    return interaction.reply({
                        content: `${E.CONFIRM} Server information save ho gayi hai!`,
                        flags: MessageFlags.Ephemeral
                    }).catch(() => {});
                }
            }

            if (!interaction.channel?.isDMBased()) return;

            if (interaction.isButton()) {
                if (interaction.customId === 'dm_btn_ai_on') {
                    dmSessions.set(interaction.user.id, { mode: 'ai' });
                    return interaction.reply({ content: `${E.ON} **AI ON** ho gaya hai DM me!`, flags: MessageFlags.Ephemeral }).catch(() => {});
                }

                if (interaction.customId === 'dm_btn_mailbox') {
                    if (activeMailTickets.has(interaction.user.id)) {
                        return interaction.reply({ content: `${E.ALERT} Aapka ticket pehle se open hai.`, flags: MessageFlags.Ephemeral }).catch(() => {});
                    }

                    const modal = new ModalBuilder()
                        .setCustomId('dm_mail_modal')
                        .setTitle('SparkCore Owner Support Ticket');

                    const msgInput = new TextInputBuilder()
                        .setCustomId('mail_reason')
                        .setLabel('Bot Owners se kya baat karni hai?')
                        .setStyle(TextInputStyle.Paragraph)
                        .setPlaceholder('Apni problem yahan likhein...')
                        .setRequired(true);

                    modal.addComponents(new ActionRowBuilder().addComponents(msgInput));
                    return interaction.showModal(modal).catch(() => {});
                }

                if (interaction.customId.startsWith('mail_reply_')) {
                    const targetUserId = interaction.customId.replace('mail_reply_', '');
                    if (!BOT_OWNERS.includes(interaction.user.id)) return;

                    const modal = new ModalBuilder()
                        .setCustomId(`mail_owner_reply_modal_${targetUserId}`)
                        .setTitle('Reply to Member');

                    const replyInput = new TextInputBuilder()
                        .setCustomId('owner_reply_text')
                        .setLabel('Message for Member')
                        .setStyle(TextInputStyle.Paragraph)
                        .setPlaceholder('Type your reply here...')
                        .setRequired(true);

                    modal.addComponents(new ActionRowBuilder().addComponents(replyInput));
                    return interaction.showModal(modal).catch(() => {});
                }

                if (interaction.customId.startsWith('mail_reply_')) {
                    const targetUserId = interaction.customId.replace('mail_reply_', '');
                    if (!BOT_OWNERS.includes(interaction.user.id)) return;

                    const modal = new ModalBuilder()
                        .setCustomId(`mail_owner_reply_modal_${targetUserId}`)
                        .setTitle('Reply to Member');

                    const replyInput = new TextInputBuilder()
                        .setCustomId('owner_reply_text')
                        .setLabel('Message for Member')
                        .setStyle(TextInputStyle.Paragraph)
                        .setPlaceholder('Type your reply here...')
                        .setRequired(true);

                    modal.addComponents(new ActionRowBuilder().addComponents(replyInput));
                    return interaction.showModal(modal).catch(() => {});
                }

                if (interaction.customId.startsWith('mail_close_')) {
                    const targetUserId = interaction.customId.replace('mail_close_', '');
                    activeMailTickets.delete(targetUserId);

                    const targetUser = await client.users.fetch(targetUserId).catch(() => null);
                    if (targetUser) {
                        await targetUser.send(`${E.ALERT} Aapka support ticket close kar diya gaya hai. Type \`menu\` to open again.`).catch(() => {});
                    }
                    return interaction.update({ content: `${E.CONFIRM} Ticket for user \`${targetUserId}\` closed.`, components: [] }).catch(() => {});
                }
            }

            if (interaction.isModalSubmit() && interaction.customId === 'dm_mail_modal') {
                const reason = interaction.fields.getTextInputValue('mail_reason');
                activeMailTickets.set(interaction.user.id, { createdAt: Date.now() });

                const ticketEmbed = new EmbedBuilder()
                    .setColor('#F1C40F')
                    .setTitle(`${E.TICKET} New Mail Box Support Ticket`)
                    .setDescription(`**From Member:** <@${interaction.user.id}> (\`${interaction.user.id}\`)\n\n**Message:**\n\`\`\`${reason.slice(0, 1500)}\`\`\``)
                    .setTimestamp();

                const ownerRow = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`mail_reply_${interaction.user.id}`).setLabel('Reply').setStyle(ButtonStyle.Primary).setEmoji('1564099417454411877'),
                    new ButtonBuilder().setCustomId(`mail_close_${interaction.user.id}`).setLabel('Close Ticket').setStyle(ButtonStyle.Danger).setEmoji('1564099407064858787')
                );

                for (const ownerId of BOT_OWNERS) {
                    const owner = await client.users.fetch(ownerId).catch(() => null);
                    if (owner) {
                        await owner.send({ embeds: [ticketEmbed], components: [ownerRow] }).catch(() => {});
                    }
                }

                return interaction.reply({ content: `${E.CONFIRM} Aapka ticket Bot Owners ko bhej diya gaya hai.`, flags: MessageFlags.Ephemeral }).catch(() => {});
            }

            if (interaction.isModalSubmit() && interaction.customId.startsWith('mail_owner_reply_modal_')) {
                const targetUserId = interaction.customId.split('_').pop();
                const replyText = interaction.fields.getTextInputValue('owner_reply_text');

                const targetUser = await client.users.fetch(targetUserId).catch(() => null);
                if (targetUser) {
                    const replyEmbed = new EmbedBuilder()
                        .setColor('#2ECC71')
                        .setTitle(`${E.MODERATOR} Reply from Bot Owner`)
                        .setDescription(replyText)
                        .setTimestamp();

                    const ownerRow = new ActionRowBuilder().addComponents(
                        new ButtonBuilder().setCustomId(`mail_reply_${targetUserId}`).setLabel('Reply Back').setStyle(ButtonStyle.Primary).setEmoji('1564099417454411877'),
                        new ButtonBuilder().setCustomId(`mail_close_${targetUserId}`).setLabel('Close Ticket').setStyle(ButtonStyle.Danger).setEmoji('1564099407064858787')
                    );

                    await targetUser.send({ embeds: [replyEmbed], components: [ownerRow] }).catch(() => {});
                }

                return interaction.reply({ content: `${E.CONFIRM} Reply sent to user \`${targetUserId}\`!`, flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        } catch (err) {
            console.error('[AI INTERACTION ERROR]', err);
        }
    });

    console.log('✔ Ultimate AI & Mail Box Ticket System Loaded.');
};
