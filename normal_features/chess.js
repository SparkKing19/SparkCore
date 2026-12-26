// normal_features/chess.js
const {
    AttachmentBuilder,
    ButtonStyle,
    PermissionFlagsBits
} = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const path = require('path');
const mongoose = require('mongoose');
const ServerSettings = require('../models/serverSettings');
const { isNormalFeatureEnabled } = require('../utils/featureCheck');

const IS_COMPONENTS_V2 = 1 << 15; // 32768
const MATCH_DURATION_MS = 10 * 60 * 1000; // 10 minutes per match
const BOARD_IMAGE_PATH = path.join(__dirname, 'chessBoard.png');

const activeGames = new Map();
const memoryChessChannels = new Map();

const BOT_OWNERS = [
    '1549995551288852584',
    '1266728371719508062',
    '1474216218792558735'
];

const FILES = 'abcdefgh';
const PIECE_GLYPHS = {
    K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
    k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟'
};
const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

function getGameKey(channelId) {
    return String(channelId);
}

function clearGameTimer(game) {
    if (game && game.timer) {
        clearTimeout(game.timer);
        game.timer = null;
    }
}

async function getChessChannelId(guildId) {
    const key = String(guildId);
    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            const doc = await ServerSettings.collection.findOne({ guildId: key });
            if (doc && doc.chessChannelId) {
                memoryChessChannels.set(key, String(doc.chessChannelId));
                return String(doc.chessChannelId);
            }
        }
    } catch (_) {}
    return memoryChessChannels.get(key) || null;
}

async function setChessChannelId(guildId, channelId) {
    const gKey = String(guildId);
    const cKey = String(channelId);
    memoryChessChannels.set(gKey, cKey);
    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            await ServerSettings.collection.updateOne(
                { guildId: gKey },
                {
                    $set: { chessChannelId: cKey },
                    $setOnInsert: { guildId: gKey, mode: 'normal', normalFeatures: true }
                },
                { upsert: true }
            );
        }
    } catch (err) {
        console.error('[CHESS] DB save warning:', err.message);
    }
}

function createInitialBoard() {
    return [
        ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
        ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
        [null, null, null, null, null, null, null, null],
        [null, null, null, null, null, null, null, null],
        [null, null, null, null, null, null, null, null],
        [null, null, null, null, null, null, null, null],
        ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
        ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R']
    ];
}

function isWhite(p) { return Boolean(p && p === p.toUpperCase()); }
function isBlack(p) { return Boolean(p && p === p.toLowerCase()); }
function inBounds(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
function toCoord(r, c) { return `${FILES[c]}${8 - r}`; }

function findKing(board, whiteSide) {
    const target = whiteSide ? 'K' : 'k';
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            if (board[r][c] === target) return { r, c };
        }
    }
    return null;
}

function isSquareAttacked(board, tr, tc, byWhite) {
    const pawnDir = byWhite ? 1 : -1;
    const pawnChar = byWhite ? 'P' : 'p';
    for (const dc of [-1, 1]) {
        const pr = tr + pawnDir, pc = tc + dc;
        if (inBounds(pr, pc) && board[pr][pc] === pawnChar) return true;
    }

    const knightChar = byWhite ? 'N' : 'n';
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        const nr = tr + dr, nc = tc + dc;
        if (inBounds(nr, nc) && board[nr][nc] === knightChar) return true;
    }

    const kingChar = byWhite ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = tr + dr, nc = tc + dc;
            if (inBounds(nr, nc) && board[nr][nc] === kingChar) return true;
        }
    }

    const rookChar = byWhite ? 'R' : 'r';
    const queenChar = byWhite ? 'Q' : 'q';
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        let nr = tr + dr, nc = tc + dc;
        while (inBounds(nr, nc)) {
            const p = board[nr][nc];
            if (p) {
                if (p === rookChar || p === queenChar) return true;
                break;
            }
            nr += dr; nc += dc;
        }
    }

    const bishopChar = byWhite ? 'B' : 'b';
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
        let nr = tr + dr, nc = tc + dc;
        while (inBounds(nr, nc)) {
            const p = board[nr][nc];
            if (p) {
                if (p === bishopChar || p === queenChar) return true;
                break;
            }
            nr += dr; nc += dc;
        }
    }

    return false;
}

function isInCheck(board, whiteSide) {
    const kingPos = findKing(board, whiteSide);
    if (!kingPos) return true;
    return isSquareAttacked(board, kingPos.r, kingPos.c, !whiteSide);
}

function getPseudoLegalMovesForSquare(board, r, c) {
    const piece = board[r][c];
    if (!piece) return [];
    const white = isWhite(piece);
    const type = piece.toLowerCase();
    const moves = [];

    const addRay = (dr, dc) => {
        let nr = r + dr, nc = c + dc;
        while (inBounds(nr, nc)) {
            const t = board[nr][nc];
            if (!t) moves.push({ fr: r, fc: c, tr: nr, tc: nc, capture: null });
            else {
                if (white ? isBlack(t) : isWhite(t)) moves.push({ fr: r, fc: c, tr: nr, tc: nc, capture: t });
                break;
            }
            nr += dr; nc += dc;
        }
    };

    if (type === 'p') {
        const dir = white ? -1 : 1, startRow = white ? 6 : 1;
        if (inBounds(r + dir, c) && !board[r + dir][c]) {
            moves.push({ fr: r, fc: c, tr: r + dir, tc: c, capture: null });
            if (r === startRow && inBounds(r + 2 * dir, c) && !board[r + 2 * dir][c]) {
                moves.push({ fr: r, fc: c, tr: r + 2 * dir, tc: c, capture: null });
            }
        }
        for (const dc of [-1, 1]) {
            const nr = r + dir, nc = c + dc;
            if (inBounds(nr, nc) && board[nr][nc]) {
                const t = board[nr][nc];
                if (white ? isBlack(t) : isWhite(t)) moves.push({ fr: r, fc: c, tr: nr, tc: nc, capture: t });
            }
        }
    } else if (type === 'n') {
        for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
            const nr = r + dr, nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || (white ? isBlack(t) : isWhite(t))) moves.push({ fr: r, fc: c, tr: nr, tc: nc, capture: t || null });
        }
    } else if (type === 'b') {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) addRay(dr, dc);
    } else if (type === 'r') {
        for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) addRay(dr, dc);
    } else if (type === 'q') {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) addRay(dr, dc);
    } else if (type === 'k') {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr, nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || (white ? isBlack(t) : isWhite(t))) moves.push({ fr: r, fc: c, tr: nr, tc: nc, capture: t || null });
        }
    }
    return moves;
}

function applyMove(board, move) {
    const next = board.map(row => [...row]);
    const piece = next[move.fr][move.fc];
    next[move.fr][move.fc] = null;
    if (piece === 'P' && move.tr === 0) next[move.tr][move.tc] = 'Q';
    else if (piece === 'p' && move.tr === 7) next[move.tr][move.tc] = 'q';
    else next[move.tr][move.tc] = piece;
    return next;
}

function getLegalMovesForSquare(board, r, c) {
    const piece = board[r][c];
    if (!piece) return [];
    const white = isWhite(piece);
    return getPseudoLegalMovesForSquare(board, r, c).filter(m => !isInCheck(applyMove(board, m), white));
}

function getAllLegalMoves(board, whiteTurn) {
    const out = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (p && ((whiteTurn && isWhite(p)) || (!whiteTurn && isBlack(p)))) {
                out.push(...getLegalMovesForSquare(board, r, c));
            }
        }
    }
    return out;
}

function getSidePieces(board, whiteSide) {
    const pawns = [];
    const majors = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = board[r][c];
            if (!p) continue;
            if ((whiteSide && isWhite(p)) || (!whiteSide && isBlack(p))) {
                const legal = getLegalMovesForSquare(board, r, c);
                const item = { r, c, p, legal };
                if (p.toLowerCase() === 'p') pawns.push(item);
                else majors.push(item);
            }
        }
    }
    pawns.sort((a, b) => (whiteSide ? (b.r - a.r || a.c - b.c) : (a.r - b.r || a.c - b.c)));
    const order = { q: 1, r: 2, b: 3, n: 4, k: 5 };
    majors.sort((a, b) => (order[a.p.toLowerCase()] || 9) - (order[b.p.toLowerCase()] || 9) || (a.c - b.c));
    return { pawns, majors };
}

function evaluateBoard(board) {
    let score = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p) continue;
        const val = PIECE_VALUES[p.toLowerCase()] || 0;
        const center = (r >= 3 && r <= 4 && c >= 3 && c <= 4) ? 18 : 0;
        score += isBlack(p) ? (val + center) : -(val + center);
    }
    return score;
}

function getBestAIMove(board) {
    const moves = getAllLegalMoves(board, false);
    if (!moves.length) return null;
    let bestMove = moves[0], bestScore = -Infinity;
    for (const m of moves) {
        const afterBlack = applyMove(board, m);
        const capBonus = m.capture ? (PIECE_VALUES[m.capture.toLowerCase()] || 0) * 0.35 : 0;
        const checkBonus = isInCheck(afterBlack, true) ? 60 : 0;
        const whiteReplies = getAllLegalMoves(afterBlack, true);
        if (!whiteReplies.length) return m;
        let minScore = Infinity;
        for (const wm of whiteReplies) {
            const s = evaluateBoard(applyMove(afterBlack, wm));
            if (s < minScore) minScore = s;
        }
        const total = minScore + capBonus + checkBonus;
        if (total > bestScore) { bestScore = total; bestMove = m; }
    }
    return bestMove;
}

async function renderBoardBuffer(game) {
    const size = 560, pad = 36, tile = (size - pad * 2) / 8;
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');

    try {
        const img = await loadImage(BOARD_IMAGE_PATH);
        ctx.drawImage(img, 0, 0, size, size);
    } catch (_) {
        ctx.fillStyle = '#5B1A14';
        ctx.fillRect(0, 0, size, size);
        for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
                ctx.fillStyle = (r + c) % 2 === 0 ? '#EFEAE4' : '#6A1E18';
                ctx.fillRect(pad + c * tile, pad + r * tile, tile, tile);
            }
        }
    }

    const legalMoves = game.selected
        ? getLegalMovesForSquare(game.board, game.selected.r, game.selected.c)
        : [];
    const targetMap = new Map();
    legalMoves.forEach((m, i) => targetMap.set(`${m.tr},${m.tc}`, { move: m, num: i + 1 }));

    const turnKing = findKing(game.board, game.whiteTurn);
    const turnChecked = !game.finished && isInCheck(game.board, game.whiteTurn);

    const { pawns } = getSidePieces(game.board, game.whiteTurn);
    const pawnNumMap = new Map();
    pawns.forEach((item, idx) => pawnNumMap.set(`${item.r},${item.c}`, idx + 1));

    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const x = pad + c * tile;
            const y = pad + r * tile;
            const key = `${r},${c}`;

            if (turnChecked && turnKing && turnKing.r === r && turnKing.c === c) {
                ctx.fillStyle = 'rgba(220, 38, 38, 0.65)';
                ctx.fillRect(x, y, tile, tile);
            } else if (game.selected && game.selected.r === r && game.selected.c === c) {
                ctx.fillStyle = 'rgba(59, 130, 246, 0.60)';
                ctx.fillRect(x, y, tile, tile);
            } else if (targetMap.has(key)) {
                const tInfo = targetMap.get(key);
                ctx.fillStyle = tInfo.move.capture ? 'rgba(239, 68, 68, 0.60)' : 'rgba(34, 197, 94, 0.52)';
                ctx.fillRect(x, y, tile, tile);

                ctx.fillStyle = '#0F172A';
                ctx.beginPath();
                ctx.arc(x + tile - 14, y + 14, 12, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#FFFFFF';
                ctx.font = 'bold 13px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(tInfo.num), x + tile - 14, y + 14);
            }

            const p = game.board[r][c];
            if (p) {
                ctx.font = `${Math.floor(tile * 0.72)}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = isWhite(p) ? '#FFFFFF' : '#141414';
                ctx.strokeStyle = isWhite(p) ? '#1B1B1B' : '#F3EFEA';
                ctx.lineWidth = 2;
                const cx = x + tile / 2, cy = y + tile / 2 + 1;
                ctx.strokeText(PIECE_GLYPHS[p], cx, cy);
                ctx.fillText(PIECE_GLYPHS[p], cx, cy);

                if (pawnNumMap.has(key)) {
                    const pNum = pawnNumMap.get(key);
                    ctx.fillStyle = '#111827';
                    ctx.fillRect(x + 2, y + 2, 22, 16);
                    ctx.fillStyle = '#FDE047';
                    ctx.font = 'bold 11px sans-serif';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'top';
                    ctx.fillText(`P${pNum}`, x + 4, y + 4);
                }
            }
        }
    }

    return canvas.toBuffer('image/png');
}

function buildChessRows(game) {
    if (game.finished) return [];

    if (game.selected) {
        const dests = getLegalMovesForSquare(game.board, game.selected.r, game.selected.c).slice(0, 20);
        const rows = [];
        for (let i = 0; i < dests.length; i += 5) {
            const chunk = dests.slice(i, i + 5);
            rows.push({
                type: 1,
                components: chunk.map((m, idx) => ({
                    type: 2,
                    style: m.capture ? ButtonStyle.Danger : ButtonStyle.Success,
                    label: `${i + idx + 1} (${toCoord(m.tr, m.tc)})`,
                    custom_id: `chess_move_${m.fr}_${m.fc}_${m.tr}_${m.tc}`
                }))
            });
        }
        rows.push({
            type: 1,
            components: [
                { type: 2, style: ButtonStyle.Secondary, label: '↩️ Back', custom_id: 'chess_cancel_select' }
            ]
        });
        return rows.slice(0, 5);
    }

    const { pawns, majors } = getSidePieces(game.board, game.whiteTurn);
    const rows = [];

    if (game.page === 0) {
        const p1 = pawns.slice(0, 4);
        const p2 = pawns.slice(4, 8);
        if (p1.length) {
            rows.push({
                type: 1,
                components: p1.map((item, idx) => ({
                    type: 2,
                    style: ButtonStyle.Secondary,
                    disabled: !item.legal.length,
                    label: `P${idx + 1}`,
                    custom_id: `chess_pick_${item.r}_${item.c}`
                }))
            });
        }
        if (p2.length) {
            rows.push({
                type: 1,
                components: p2.map((item, idx) => ({
                    type: 2,
                    style: ButtonStyle.Secondary,
                    disabled: !item.legal.length,
                    label: `P${idx + 5}`,
                    custom_id: `chess_pick_${item.r}_${item.c}`
                }))
            });
        }
        rows.push({
            type: 1,
            components: [
                { type: 2, style: ButtonStyle.Primary, label: 'Next ▶ (Pieces)', custom_id: 'chess_page_1' }
            ]
        });
    } else {
        const m1 = majors.slice(0, 4);
        const m2 = majors.slice(4, 8);
        if (m1.length) {
            rows.push({
                type: 1,
                components: m1.map(item => ({
                    type: 2,
                    style: ButtonStyle.Secondary,
                    disabled: !item.legal.length,
                    label: `${PIECE_GLYPHS[item.p]} ${toCoord(item.r, item.c)}`,
                    custom_id: `chess_pick_${item.r}_${item.c}`
                }))
            });
        }
        if (m2.length) {
            rows.push({
                type: 1,
                components: m2.map(item => ({
                    type: 2,
                    style: ButtonStyle.Secondary,
                    disabled: !item.legal.length,
                    label: `${PIECE_GLYPHS[item.p]} ${toCoord(item.r, item.c)}`,
                    custom_id: `chess_pick_${item.r}_${item.c}`
                }))
            });
        }
        rows.push({
            type: 1,
            components: [
                { type: 2, style: ButtonStyle.Primary, label: '◀ Prev (Pawns)', custom_id: 'chess_page_0' }
            ]
        });
    }

    return rows.slice(0, 5);
}

async function buildChessPayload(game) {
    const fileName = `chess_${Date.now()}.png`;
    const buf = await renderBoardBuffer(game);
    const attachment = new AttachmentBuilder(buf, { name: fileName });

    const whiteMention = `<@${game.whiteId}>`;
    const blackMention = game.isAI ? '🤖 **Spark Chess AI**' : `<@${game.blackId}>`;
    const inCheckNow = !game.finished && isInCheck(game.board, game.whiteTurn);
    const endUnix = Math.floor(game.expiresAt / 1000);

    const statusLine = game.finished
        ? (game.timedOut
            ? '⏱️ **Result:** Match ended (10m limit reached).'
            : `🏆 **Result:** ${game.resultText}`)
        : `🎯 **Turn:** ${game.whiteTurn ? `${whiteMention} (White)` : (game.isAI ? '🤖 **Spark Chess AI** (Black)' : `${blackMention} (Black)`)}${inCheckNow ? '  ⚠️ **CHECK!**' : ''}   •   ⏳ Ends <t:${endUnix}:R>`;

    const modeHint = game.finished
        ? ''
        : game.selected
            ? `\n*Selected \`${toCoord(game.selected.r, game.selected.c)}\` — tap numbered green/red move button.*`
            : `\n*Page ${game.page + 1}/2 (${game.page === 0 ? 'Pawns P1–P8' : 'Major Pieces'})*`;

    const innerComponents = [
        {
            type: 10,
            content:
                `♟️ **Chess Board**\n` +
                `**White:** ${whiteMention}   **Black:** ${blackMention}\n` +
                `${statusLine}${game.lastMove ? `\nLast Move: \`${game.lastMove}\`` : ''}${modeHint}`
        },
        {
            type: 12,
            items: [{ media: { url: `attachment://${fileName}` } }]
        },
        ...buildChessRows(game)
    ];

    return {
        flags: IS_COMPONENTS_V2,
        files: [attachment],
        components: [{
            type: 17,
            accent_color: game.finished ? (game.timedOut ? 0xED4245 : 0x57F287) : (inCheckNow ? 0xED4245 : 0x5B1A14),
            components: innerComponents
        }]
    };
}

function evaluateAfterTurn(game) {
    const legal = getAllLegalMoves(game.board, game.whiteTurn);
    if (!legal.length) {
        clearGameTimer(game);
        game.finished = true;
        if (isInCheck(game.board, game.whiteTurn)) {
            game.resultText = game.whiteTurn ? 'CHECKMATE — Black wins!' : 'CHECKMATE — White wins!';
        } else {
            game.resultText = 'STALEMATE — Draw!';
        }
        activeGames.delete(getGameKey(game.channelId));
    }
}

function isChessCommand(raw) {
    const n = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    return n === '&chess' || n.startsWith('&chess ');
}

module.exports = (client) => {
    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!(await isNormalFeatureEnabled(message.guild.id))) return;

        const trimmed = message.content.trim();
        const lower = trimmed.toLowerCase();

        if (lower === '!set-chess' || lower.startsWith('!set-chess ')) {
            const isOwner = BOT_OWNERS.includes(message.author.id);
            if (!isOwner &&
                !message.member?.permissions.has(PermissionFlagsBits.ManageGuild) &&
                !message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
                return message.reply('❌ You need **Manage Server** or **Administrator** permission.');
            }
            const target = message.mentions.channels.first() || message.channel;
            await setChessChannelId(message.guild.id, target.id);
            return message.reply(`✅ Chess channel set to <#${target.id}>. Use \`&chess\` or \`&chess @user\` there!`);
        }

        if (!isChessCommand(trimmed)) return;
        const allowedId = await getChessChannelId(message.guild.id);
        if (!allowedId) return message.reply('⚠️ Set channel first with `!set-chess`.');
        if (String(message.channel.id) !== String(allowedId)) return message.reply(`❌ Chess only works in <#${allowedId}>.`);

        const key = getGameKey(message.channel.id);
        if (activeGames.has(key)) return message.reply('⚠️ A Chess match is already running here.');

        const mentionedOrReplied =
            message.mentions.users.find(u => u.id !== message.author.id) ||
            (message.mentions.repliedUser && message.mentions.repliedUser.id !== message.author.id
                ? message.mentions.repliedUser
                : null);

        if (mentionedOrReplied?.bot) {
            return message.reply('❌ Kisi real player ko `@mention` karo; AI ke saath khelne ke liye bina mention ke `&chess` likho.');
        }

        const opponent = mentionedOrReplied || null;
        const game = {
            channelId: message.channel.id,
            whiteId: String(message.author.id),
            blackId: opponent ? String(opponent.id) : 'AI',
            isAI: !opponent,
            board: createInitialBoard(),
            whiteTurn: true,
            page: 0,
            selected: null,
            lastMove: '',
            finished: false,
            timedOut: false,
            resultText: '',
            expiresAt: Date.now() + MATCH_DURATION_MS,
            timer: null,
            message: null
        };

        activeGames.set(key, game);
        const sentMessage = await message.channel.send(await buildChessPayload(game));
        game.message = sentMessage;

        game.timer = setTimeout(async () => {
            if (activeGames.get(key) !== game || game.finished) return;
            game.finished = true;
            game.timedOut = true;
            activeGames.delete(key);

            if (game.message) {
                await game.message.edit(await buildChessPayload(game)).catch(() => {});
            }
        }, MATCH_DURATION_MS);
    });

    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton() || !interaction.guild) return;
        if (!interaction.customId.startsWith('chess_')) return;

        const key = getGameKey(interaction.channelId);
        const game = activeGames.get(key);
        if (!game || game.finished) {
            return interaction.reply({ content: '⚠️ This Chess match has ended.', ephemeral: true });
        }

        if (Date.now() >= game.expiresAt) {
            clearGameTimer(game);
            game.finished = true;
            game.timedOut = true;
            activeGames.delete(key);
            return interaction.update(await buildChessPayload(game));
        }

        const expectedUser = game.whiteTurn ? game.whiteId : game.blackId;
        if (game.isAI && !game.whiteTurn) {
            return interaction.reply({ content: '⏳ Wait for Spark Chess AI’s turn.', ephemeral: true });
        }
        if (String(interaction.user.id) !== String(expectedUser)) {
            return interaction.reply({ content: '❌ Not your turn.', ephemeral: true });
        }

        if (interaction.customId.startsWith('chess_page_')) {
            game.page = Number(interaction.customId.replace('chess_page_', '')) === 1 ? 1 : 0;
            game.selected = null;
            game.message = interaction.message;
            return interaction.update(await buildChessPayload(game));
        }

        if (interaction.customId.startsWith('chess_pick_')) {
            const [, , rStr, cStr] = interaction.customId.split('_');
            game.selected = { r: Number(rStr), c: Number(cStr) };
            game.message = interaction.message;
            return interaction.update(await buildChessPayload(game));
        }

        if (interaction.customId === 'chess_cancel_select') {
            game.selected = null;
            game.message = interaction.message;
            return interaction.update(await buildChessPayload(game));
        }

        if (interaction.customId.startsWith('chess_move_')) {
            const [, , fr, fc, tr, tc] = interaction.customId.split('_').map(Number);
            const legal = getLegalMovesForSquare(game.board, fr, fc);
            const chosen = legal.find(m => m.tr === tr && m.tc === tc);
            if (!chosen) return interaction.reply({ content: '❌ Illegal move.', ephemeral: true });

            game.board = applyMove(game.board, chosen);
            game.selected = null;
            game.page = 0;
            game.lastMove = `${toCoord(fr, fc)} → ${toCoord(tr, tc)}`;
            game.whiteTurn = !game.whiteTurn;
            evaluateAfterTurn(game);

            if (!game.finished && game.isAI && !game.whiteTurn) {
                const aiMove = getBestAIMove(game.board);
                if (aiMove) {
                    game.board = applyMove(game.board, aiMove);
                    game.lastMove = `AI ${toCoord(aiMove.fr, aiMove.fc)} → ${toCoord(aiMove.tr, aiMove.tc)}`;
                    game.whiteTurn = true;
                    evaluateAfterTurn(game);
                }
            }

            game.message = interaction.message;
            return interaction.update(await buildChessPayload(game));
        }
    });

    console.log('✔ Normal Feature Loaded: chess.js');
};