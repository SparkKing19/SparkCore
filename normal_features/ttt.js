// normal_features/ttt.js
const {
    ButtonStyle,
    PermissionFlagsBits
} = require('discord.js');
const mongoose = require('mongoose');
const ServerSettings = require('../models/serverSettings');
const { isNormalFeatureEnabled } = require('../utils/featureCheck');

const IS_COMPONENTS_V2 = 1 << 15; // 32768
const MATCH_DURATION_MS = 30 * 1000; // 30 seconds per match

const activeGames = new Map(); // channelId -> game state
const memoryTTTChannels = new Map(); // guildId -> channelId fallback

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

function getGameKey(channelId) {
    return String(channelId);
}

function clearGameTimer(game) {
    if (game && game.timer) {
        clearTimeout(game.timer);
        game.timer = null;
    }
}

async function getTTTChannelId(guildId) {
    const key = String(guildId);
    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            const doc = await ServerSettings.collection.findOne({ guildId: key });
            if (doc && doc.tttChannelId) {
                memoryTTTChannels.set(key, String(doc.tttChannelId));
                return String(doc.tttChannelId);
            }
        }
    } catch (_) {}
    return memoryTTTChannels.get(key) || null;
}

async function setTTTChannelId(guildId, channelId) {
    const gKey = String(guildId);
    const cKey = String(channelId);
    memoryTTTChannels.set(gKey, cKey);

    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            await ServerSettings.collection.updateOne(
                { guildId: gKey },
                {
                    $set: { tttChannelId: cKey },
                    $setOnInsert: {
                        guildId: gKey,
                        mode: 'normal',
                        normalFeatures: true
                    }
                },
                { upsert: true }
            );
        }
    } catch (err) {
        console.error('[TTT] DB save warning, using memory fallback:', err.message);
    }
}

function checkTTTWinner(board) {
    const lines = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
    ];
    for (const [a, b, c] of lines) {
        if (board[a] && board[a] === board[b] && board[a] === board[c]) {
            return { winner: board[a], line: [a, b, c] };
        }
    }
    if (board.every(Boolean)) return { winner: 'DRAW', line: [] };
    return null;
}

function minimaxTTT(board, depth, isMaximizing, aiMark, humanMark) {
    const res = checkTTTWinner(board);
    if (res) {
        if (res.winner === aiMark) return 10 - depth;
        if (res.winner === humanMark) return depth - 10;
        if (res.winner === 'DRAW') return 0;
    }

    if (isMaximizing) {
        let best = -Infinity;
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = aiMark;
                best = Math.max(best, minimaxTTT(board, depth + 1, false, aiMark, humanMark));
                board[i] = null;
            }
        }
        return best;
    } else {
        let best = Infinity;
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = humanMark;
                best = Math.min(best, minimaxTTT(board, depth + 1, true, aiMark, humanMark));
                board[i] = null;
            }
        }
        return best;
    }
}

function getBestTTTMove(board, aiMark, humanMark) {
    if (board.every(c => !c)) return 4;

    let bestScore = -Infinity;
    let bestMove = -1;
    for (let i = 0; i < 9; i++) {
        if (!board[i]) {
            board[i] = aiMark;
            const score = minimaxTTT(board, 0, false, aiMark, humanMark);
            board[i] = null;
            if (score > bestScore) {
                bestScore = score;
                bestMove = i;
            }
        }
    }
    return bestMove;
}

function buildTTTContainerPayload(game) {
    const p1Mention = `<@${game.p1}>`;
    const p2Mention = game.isAI ? '🤖 **Spark Pro AI**' : `<@${game.p2}>`;

    let headerLine = '';
    let statusLine = '';
    let accentColor = 0x5865F2;

    if (game.finished) {
        if (game.timedOut) {
            accentColor = 0xED4245;
            headerLine = `⏱️ **${p1Mention}** vs ${p2Mention} — **Time Up**`;
            statusLine = '🏆 **Result:** Match ended (30s limit reached).';
        } else if (game.winner === 'DRAW') {
            accentColor = 0xFEE75C;
            headerLine = `🤝 **${p1Mention}** and ${p2Mention} finished a **Tic-Tac-Toe** match.`;
            statusLine = '🏆 **Result:** Match Draw!';
        } else if (game.winner === 'X') {
            accentColor = 0x57F287;
            headerLine = `🎮 **${p1Mention}** vs ${p2Mention} — **Match Over**`;
            statusLine = `🏆 **Result:** ${p1Mention} (\`❌\`) won the game!`;
        } else {
            accentColor = 0x57F287;
            const winnerDisplay = game.isAI ? '🤖 **Spark Pro AI** (`⭕`)' : `${p2Mention} (\`⭕\`)`;
            headerLine = `🎮 **${p1Mention}** vs ${p2Mention} — **Match Over**`;
            statusLine = `🏆 **Result:** ${winnerDisplay} won the game!`;
        }
    } else {
        const currentTurnDisplay = game.turn === 'X'
            ? `${p1Mention} (\`❌\`)`
            : (game.isAI ? '🤖 **Spark Pro AI** (`⭕`)' : `${p2Mention} (\`⭕\`)`);
        const endUnix = Math.floor(game.expiresAt / 1000);
        headerLine = game.isAI
            ? `🎮 **${p1Mention}** started a **Tic-Tac-Toe** match vs AI.`
            : `🎮 **${p1Mention}** vs ${p2Mention} — **2P Tic-Tac-Toe**`;
        statusLine = `🎯 **Turn:** ${currentTurnDisplay}   •   ⏳ Ends <t:${endUnix}:R>`;
    }

    const actionRows = [];
    for (let r = 0; r < 3; r++) {
        const buttons = [];
        for (let c = 0; c < 3; c++) {
            const idx = r * 3 + c;
            const val = game.board[idx];
            const isWinCell = game.winLine && game.winLine.includes(idx);

            let label = '？';
            let style = ButtonStyle.Secondary;

            if (val === 'X') {
                label = '❌';
                style = isWinCell ? ButtonStyle.Success : ButtonStyle.Danger;
            } else if (val === 'O') {
                label = '⭕';
                style = isWinCell ? ButtonStyle.Success : ButtonStyle.Primary;
            }

            buttons.push({
                type: 2,
                style,
                label,
                custom_id: `ttt_move_${idx}`,
                disabled: Boolean(val) || game.finished
            });
        }
        actionRows.push({
            type: 1,
            components: buttons
        });
    }

    const innerComponents = [
        {
            type: 10,
            content: `${headerLine}\n**X:** ${p1Mention}   **O:** ${p2Mention}\n${statusLine}`
        },
        {
            type: 14,
            divider: true,
            spacing: 1
        },
        ...actionRows
    ];

    if (game.finished) {
        innerComponents.push(
            {
                type: 14,
                divider: true,
                spacing: 1
            },
            {
                type: 10,
                content: '*Game ended. Use `&ttt` (AI) or `&ttt @user` (2P) to play again.*'
            }
        );
    }

    return {
        flags: IS_COMPONENTS_V2,
        components: [
            {
                type: 17,
                accent_color: accentColor,
                components: innerComponents
            }
        ]
    };
}

function isTicTacToeCommand(rawContent) {
    const normalized = rawContent.trim().toLowerCase().replace(/\s+/g, ' ');
    return (
        normalized === '&ttt' ||
        normalized.startsWith('&ttt ') ||
        normalized === '&tic tac toe' ||
        normalized.startsWith('&tic tac toe ')
    );
}

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!(await isNormalFeatureEnabled(message.guild.id))) return;

        const trimmed = message.content.trim();
        const lower = trimmed.toLowerCase();

        if (lower === '!set-ttt' || lower.startsWith('!set-ttt ')) {
            const isOwner = BOT_OWNERS.includes(message.author.id);
            if (!isOwner &&
                !message.member?.permissions.has(PermissionFlagsBits.ManageGuild) &&
                !message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
                return message.reply('❌ You need **Manage Server** or **Administrator** permission to set the Tic-Tac-Toe channel.');
            }

            const mentionedChannel = message.mentions.channels.first();
            const argId = trimmed.split(/\s+/)[1]?.replace(/[<#>]/g, '');
            const targetChannel = mentionedChannel ||
                (argId ? message.guild.channels.cache.get(argId) : null) ||
                message.channel;

            if (!targetChannel || !targetChannel.isTextBased()) {
                return message.reply('❌ Please mention a valid text channel.');
            }

            await setTTTChannelId(message.guild.id, targetChannel.id);
            return message.reply(`✅ Tic-Tac-Toe channel set to <#${targetChannel.id}>. Use \`&ttt\` or \`&ttt @user\` there!`);
        }

        if (!isTicTacToeCommand(trimmed)) return;

        const allowedChannelId = await getTTTChannelId(message.guild.id);
        if (!allowedChannelId) {
            return message.reply('⚠️ Tic-Tac-Toe channel is not set yet. Use `!set-ttt` in the desired channel first.');
        }

        if (String(message.channel.id) !== String(allowedChannelId)) {
            return message.reply(`❌ Tic-Tac-Toe only works in <#${allowedChannelId}>.`);
        }

        const key = getGameKey(message.channel.id);
        if (activeGames.has(key)) {
            return message.reply('⚠️ A Tic-Tac-Toe match is already running in this channel.');
        }

        const mentionedOrReplied =
            message.mentions.users.find(u => u.id !== message.author.id) ||
            (message.mentions.repliedUser && message.mentions.repliedUser.id !== message.author.id
                ? message.mentions.repliedUser
                : null);

        if (mentionedOrReplied?.bot) {
            return message.reply('❌ Kisi real player ko `@mention` karo. Bot ke saath khelne ke liye bina mention ke `&ttt` likho.');
        }

        const opponent = mentionedOrReplied || null;

        const game = {
            type: 'ttt',
            p1: String(message.author.id),
            p2: opponent ? String(opponent.id) : 'AI',
            isAI: !opponent,
            board: Array(9).fill(null),
            turn: 'X',
            finished: false,
            timedOut: false,
            winner: null,
            winLine: [],
            expiresAt: Date.now() + MATCH_DURATION_MS,
            timer: null,
            message: null
        };

        activeGames.set(key, game);

        const sentMessage = await message.channel.send(buildTTTContainerPayload(game));
        game.message = sentMessage;

        game.timer = setTimeout(async () => {
            if (activeGames.get(key) !== game || game.finished) return;
            game.finished = true;
            game.timedOut = true;
            activeGames.delete(key);

            if (game.message) {
                await game.message.edit(buildTTTContainerPayload(game)).catch(() => {});
            }
        }, MATCH_DURATION_MS);
    });

    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton() || !interaction.guild) return;
        if (!interaction.customId.startsWith('ttt_move_')) return;

        const key = getGameKey(interaction.channelId);
        const game = activeGames.get(key);

        if (!game || game.finished) {
            return interaction.reply({ content: '⚠️ This Tic-Tac-Toe match has ended.', ephemeral: true });
        }

        if (Date.now() >= game.expiresAt) {
            clearGameTimer(game);
            game.finished = true;
            game.timedOut = true;
            activeGames.delete(key);
            return interaction.update(buildTTTContainerPayload(game));
        }

        const idx = parseInt(interaction.customId.replace('ttt_move_', ''), 10);
        const expectedUser = game.turn === 'X' ? game.p1 : game.p2;

        if (game.turn === 'O' && game.isAI) {
            return interaction.reply({ content: '⏳ Wait for Spark Pro AI’s turn.', ephemeral: true });
        }

        if (String(interaction.user.id) !== String(expectedUser)) {
            return interaction.reply({
                content: `❌ Abhi <@${expectedUser}> ki turn hai.`,
                ephemeral: true
            });
        }

        if (game.board[idx]) {
            return interaction.reply({ content: '❌ That box is already taken.', ephemeral: true });
        }

        game.board[idx] = game.turn;
        let outcome = checkTTTWinner(game.board);

        if (!outcome && game.isAI === true && game.p2 === 'AI') {
            game.turn = 'O';
            const aiIdx = getBestTTTMove(game.board, 'O', 'X');
            if (aiIdx !== -1 && !game.board[aiIdx]) {
                game.board[aiIdx] = 'O';
            }
            outcome = checkTTTWinner(game.board);
            if (!outcome) game.turn = 'X';
        } else if (!outcome) {
            game.turn = game.turn === 'X' ? 'O' : 'X';
        }

        if (outcome) {
            clearGameTimer(game);
            game.finished = true;
            game.winner = outcome.winner;
            game.winLine = outcome.line || [];
            activeGames.delete(key);
        }

        game.message = interaction.message;
        return interaction.update(buildTTTContainerPayload(game));
    });

    console.log('✔ Normal Feature Loaded: ttt.js');
};
