// normal_features/guess.js
const {
    EmbedBuilder,
    PermissionFlagsBits
} = require('discord.js');
const mongoose = require('mongoose');
const ServerSettings = require('../models/serverSettings');
const { isNormalFeatureEnabled } = require('../utils/featureCheck');

const MAX_QUESTIONS_PER_MATCH = 5;
const QUESTION_TIMEOUT_MS = 60 * 1000; // 1 minute per question

const activeMatches = new Map(); // channelId -> match state
const memoryGuessChannels = new Map(); // guildId -> channelId fallback
const usedQuestionKeysByGuild = new Map(); // guildId -> Set of used question keys

const QUESTION_BANK = [
    // Animals & Nature
    { category: '🐾 Animal', answer: 'CHEETAH', aliases: ['CHEETAH'], clue: 'Fastest land mammal on Earth, known for spotted golden-tan fur and black tear streaks under its eyes.' },
    { category: '🐾 Animal', answer: 'AXOLOTL', aliases: ['AXOLOTL', 'MEXICAN WALKING FISH'], clue: 'Famous Mexican salamander that keeps its feathery external gills even as an adult and can regenerate limbs.' },
    { category: '🐾 Animal', answer: 'PLATYPUS', aliases: ['PLATYPUS', 'DUCK BILLED PLATYPUS'], clue: 'Egg-laying mammal native to eastern Australia with a duck-like bill and venomous spurs on male hind legs.' },
    { category: '🐾 Animal', answer: 'OCTOPUS', aliases: ['OCTOPUS'], clue: 'Intelligent eight-armed sea cephalopod with three hearts, nine brains, and blue copper-based blood.' },
    { category: '🐾 Animal', answer: 'SNOW LEOPARD', aliases: ['SNOW LEOPARD', 'OUNCE'], clue: 'Elusive high-mountain big cat of Central and South Asia with thick smoky-grey fur and a long balancing tail.' },
    { category: '🐾 Animal', answer: 'PEREGRINE FALCON', aliases: ['PEREGRINE FALCON', 'FALCON'], clue: 'Fastest bird in a diving stoop, reaching speeds over 300 km/h while hunting other birds.' },
    { category: '🐾 Animal', answer: 'BLUE WHALE', aliases: ['BLUE WHALE'], clue: 'Largest known animal to have ever lived on Earth, growing over 24 meters long in deep oceans.' },
    { category: '🐾 Animal', answer: 'MANTIS SHRIMP', aliases: ['MANTIS SHRIMP'], clue: 'Marine crustacean famous for ultra-fast punch appendages and one of the most complex color-vision systems in nature.' },
    { category: '🐾 Animal', answer: 'NARWHAL', aliases: ['NARWHAL'], clue: 'Arctic whale species often called the unicorn of the sea because of its long spiral tusk.' },
    { category: '🐾 Animal', answer: 'KOMODO DRAGON', aliases: ['KOMODO DRAGON', 'KOMODO'], clue: 'World’s largest living lizard species, native to a few Indonesian islands.' },

    // Movies & Cinema
    { category: '🎬 Movie', answer: 'INCEPTION', aliases: ['INCEPTION'], clue: 'Mind-bending sci-fi heist film where a thief enters dreams to plant an idea inside a target’s mind.' },
    { category: '🎬 Movie', answer: 'INTERSTELLAR', aliases: ['INTERSTELLAR'], clue: 'Sci-fi drama about astronauts traveling through a wormhole near Saturn to find a new home for humanity.' },
    { category: '🎬 Movie', answer: '3 IDIOTS', aliases: ['3 IDIOTS', 'THREE IDIOTS'], clue: 'Iconic Indian film following three engineering students, Rancho, Farhan, and Raju, with the motto "Aal Izz Well".' },
    { category: '🎬 Movie', answer: 'SPIRITED AWAY', aliases: ['SPIRITED AWAY'], clue: 'Academy Award-winning anime film by Hayao Miyazaki about a girl trapped in a spirit bathhouse.' },
    { category: '🎬 Movie', answer: 'PARASITE', aliases: ['PARASITE'], clue: 'South Korean thriller film about a poor family infiltrating a wealthy household, winning Best Picture.' },
    { category: '🎬 Movie', answer: 'THE MATRIX', aliases: ['THE MATRIX', 'MATRIX'], clue: 'Sci-fi action classic where a computer hacker discovers reality is a simulated world controlled by machines.' },
    { category: '🎬 Movie', answer: 'LION KING', aliases: ['THE LION KING', 'LION KING'], clue: 'Animated story of young cub Simba reclaiming his place in the Pride Lands after tragedy.' },
    { category: '🎬 Movie', answer: 'DUNE', aliases: ['DUNE', 'DUNE PART ONE', 'DUNE PART TWO'], clue: 'Epic sci-fi saga set on the desert planet Arrakis, the sole source of the spice melange.' },

    // Songs & Music
    { category: '🎵 Song', answer: 'BLINDING LIGHTS', aliases: ['BLINDING LIGHTS'], clue: 'Global synth-pop hit by The Weeknd inspired by 1980s neon nights and driving synths.' },
    { category: '🎵 Song', answer: 'BOHEMIAN RHAPSODY', aliases: ['BOHEMIAN RHAPSODY'], clue: 'Genre-blending rock classic by Queen famous for its operatic middle section and no single chorus.' },
    { category: '🎵 Song', answer: 'SHAPE OF YOU', aliases: ['SHAPE OF YOU'], clue: 'Upbeat pop track by Ed Sheeran built around a catchy marimba-style rhythm.' },
    { category: '🎵 Song', answer: 'TUM HI HO', aliases: ['TUM HI HO'], clue: 'Soulful Hindi romantic song sung by Arijit Singh from the 2013 film Aashiqui 2.' },
    { category: '🎵 Song', answer: 'BILLIE JEAN', aliases: ['BILLIE JEAN'], clue: 'Iconic Michael Jackson track with a famous bassline closely tied to the moonwalk.' },
    { category: '🎵 Song', answer: 'KUN FAYA KUN', aliases: ['KUN FAYA KUN'], clue: 'Spiritual Sufi-inspired song from Rockstar featuring A. R. Rahman and Mohit Chauhan.' },

    // Countries & Geography
    { category: '🌍 Country', answer: 'JAPAN', aliases: ['JAPAN'], clue: 'Island nation in East Asia known as the Land of the Rising Sun, famous for bullet trains and Mount Fuji.' },
    { category: '🌍 Country', answer: 'ICELAND', aliases: ['ICELAND'], clue: 'Nordic island nation known as the land of fire and ice for its volcanoes, geysers, and glaciers.' },
    { category: '🌍 Country', answer: 'BRAZIL', aliases: ['BRAZIL'], clue: 'Largest country in South America, home to most of the Amazon rainforest and Portuguese as official language.' },
    { category: '🌍 Country', answer: 'EGYPT', aliases: ['EGYPT'], clue: 'Transcontinental country bridging northeast Africa and West Asia, famous for the Nile River and ancient pyramids.' },
    { category: '🌍 Country', answer: 'SWITZERLAND', aliases: ['SWITZERLAND'], clue: 'Mountainous Central European country famous for the Alps, precision watches, and neutrality.' },
    { category: '🌍 Country', answer: 'NEW ZEALAND', aliases: ['NEW ZEALAND', 'AOTEAROA'], clue: 'South Pacific island country known for sheep, fjords, rugby’s All Blacks, and Māori culture.' },
    { category: '🌍 Country', answer: 'BHUTAN', aliases: ['BHUTAN'], clue: 'Himalayan kingdom in South Asia known for measuring progress through Gross National Happiness.' },

    // Foods & Culinary
    { category: '🍜 Food', answer: 'BIRYANI', aliases: ['BIRYANI'], clue: 'Aromatic spiced rice and meat or vegetable dish layered and slow-cooked with saffron and whole spices.' },
    { category: '🍜 Food', answer: 'SUSHI', aliases: ['SUSHI'], clue: 'Traditional Japanese dish combining vinegared rice with fresh seafood, vegetables, or rolled nori.' },
    { category: '🍜 Food', answer: 'CROISSANT', aliases: ['CROISSANT'], clue: 'Flaky, buttery crescent-shaped viennoiserie pastry originating from layered yeasted dough.' },
    { category: '🍜 Food', answer: 'RAMEN', aliases: ['RAMEN'], clue: 'Japanese noodle soup served in rich broth—like shoyu, miso, or tonkotsu—topped with egg and scallions.' },
    { category: '🍜 Food', answer: 'TACOS', aliases: ['TACOS', 'TACO'], clue: 'Traditional Mexican street food made of a folded or rolled corn or wheat tortilla with savory fillings.' },
    { category: '🍜 Food', answer: 'PIZZA', aliases: ['PIZZA'], clue: 'Oven-baked flatbread topped with tomato sauce, cheese, and varied toppings, rooted in Naples, Italy.' },

    // Science, Space & General World Knowledge
    { category: '🔭 Space', answer: 'SATURN', aliases: ['SATURN'], clue: 'Sixth planet from the Sun, famous for its extensive icy ring system and low average density.' },
    { category: '🔭 Space', answer: 'EUROPA', aliases: ['EUROPA'], clue: 'Icy moon of Jupiter believed to hide a vast liquid-water ocean beneath its frozen crust.' },
    { category: '🔭 Space', answer: 'MARS', aliases: ['MARS'], clue: 'Fourth planet from the Sun known as the Red Planet due to iron oxide dust on its surface.' },
    { category: '🧪 Science', answer: 'OXYGEN', aliases: ['OXYGEN', 'O2'], clue: 'Chemical element with atomic number 8 and symbol O, essential for respiration and combustion.' },
    { category: '🧪 Science', answer: 'GOLD', aliases: ['GOLD', 'AU'], clue: 'Dense, malleable yellow precious metal with chemical symbol Au and atomic number 79.' },
    { category: '🧪 Science', answer: 'DIAMOND', aliases: ['DIAMOND'], clue: 'Hardest naturally occurring allotrope of carbon, formed under extreme pressure deep inside Earth.' },
    { category: '🏛️ History', answer: 'PETRA', aliases: ['PETRA'], clue: 'Ancient Nabataean city carved directly into rose-red sandstone cliffs in southern Jordan.' },
    { category: '🏛️ History', answer: 'COLOSSEUM', aliases: ['COLOSSEUM', 'THE COLOSSEUM'], clue: 'Iconic ancient Roman amphitheater in the center of Rome once used for gladiatorial spectacles.' },
    { category: '💻 Tech', answer: 'LINUX', aliases: ['LINUX'], clue: 'Open-source Unix-like operating system kernel created by Linus Torvalds in 1991, powering most servers.' },
    { category: '💻 Tech', answer: 'BINARY', aliases: ['BINARY', 'BINARY CODE'], clue: 'Base-2 numeral system using only the digits 0 and 1, fundamental to digital computing.' },
    { category: '🌊 Geography', answer: 'PACIFIC OCEAN', aliases: ['PACIFIC OCEAN', 'PACIFIC'], clue: 'Largest and deepest of Earth’s five oceanic divisions, stretching from the Arctic to the Southern Ocean.' },
    { category: '🏔️ Geography', answer: 'MOUNT EVEREST', aliases: ['MOUNT EVEREST', 'EVEREST'], clue: 'Earth’s highest mountain above sea level, located in the Mahalangur Himal sub-range on the Nepal–China border.' },
    { category: '🎨 Art & Culture', answer: 'ORIGAMI', aliases: ['ORIGAMI'], clue: 'Traditional Japanese art of folding flat paper into intricate sculptures without cutting or glue.' },
    { category: '⚡ Myth & Culture', answer: 'PHOENIX', aliases: ['PHOENIX'], clue: 'Mythological bird reborn cyclically from the ashes of its predecessor in fire.' }
];

function getChannelKey(channelId) {
    return String(channelId);
}

function getGuildUsedSet(guildId) {
    const gKey = String(guildId);
    if (!usedQuestionKeysByGuild.has(gKey)) {
        usedQuestionKeysByGuild.set(gKey, new Set());
    }
    return usedQuestionKeysByGuild.get(gKey);
}

function getQuestionKey(q) {
    return `${q.category}::${q.answer}`;
}

function pickUniqueQuestion(guildId, matchUsedAnswers) {
    const guildUsed = getGuildUsedSet(guildId);

    if (guildUsed.size >= QUESTION_BANK.length) {
        guildUsed.clear();
    }

    let candidates = QUESTION_BANK.filter(
        q => !matchUsedAnswers.has(q.answer) && !guildUsed.has(getQuestionKey(q))
    );

    if (!candidates.length) {
        candidates = QUESTION_BANK.filter(q => !matchUsedAnswers.has(q.answer));
    }

    if (!candidates.length) {
        candidates = QUESTION_BANK;
    }

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    matchUsedAnswers.add(chosen.answer);
    guildUsed.add(getQuestionKey(chosen));
    return chosen;
}

function normalizeText(str) {
    return String(str || '')
        .toUpperCase()
        .replace(/[^A-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isCorrectAnswer(guessRaw, questionObj) {
    const guessNorm = normalizeText(guessRaw);
    if (!guessNorm) return false;

    const possibleTargets = [questionObj.answer, ...(questionObj.aliases || [])]
        .map(normalizeText)
        .filter(Boolean);

    return possibleTargets.includes(guessNorm);
}

async function getGuessChannelId(guildId) {
    const key = String(guildId);
    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            const doc = await ServerSettings.collection.findOne({ guildId: key });
            if (doc && doc.guessChannelId) {
                memoryGuessChannels.set(key, String(doc.guessChannelId));
                return String(doc.guessChannelId);
            }
        }
    } catch (_) {}
    return memoryGuessChannels.get(key) || null;
}

async function setGuessChannelId(guildId, channelId) {
    const gKey = String(guildId);
    const cKey = String(channelId);
    memoryGuessChannels.set(gKey, cKey);

    try {
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            await ServerSettings.collection.updateOne(
                { guildId: gKey },
                {
                    $set: { guessChannelId: cKey },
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
        console.error('[GUESS] DB save warning, using memory fallback:', err.message);
    }
}

function formatLeaderboard(scores) {
    const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return '*No points scored yet.*';
    return entries
        .map(([uid, pts], i) => `${i + 1}. <@${uid}> — **${pts}** ${pts === 1 ? 'pt' : 'pts'}`)
        .join('\n');
}

function buildQuestionEmbed(match) {
    const expireUnix = Math.floor((Date.now() + QUESTION_TIMEOUT_MS) / 1000);
    const letterHint = match.currentQuestion.answer
        .split(' ')
        .map(word => `${word[0]}${'_'.repeat(Math.max(0, word.length - 1))}`)
        .join('  ');

    return new EmbedBuilder()
        .setColor('#F1C40F')
        .setTitle(`🧠 Guess Challenge — ${match.currentQuestion.category}`)
        .setDescription(
            `**Question:** \`${match.questionNumber}/${MAX_QUESTIONS_PER_MATCH}\`   **Time Limit:** <t:${expireUnix}:R>\n` +
            `**Pattern Hint:** \`${letterHint}\`\n\n` +
            `**Clue:**\n*${match.currentQuestion.clue}*\n\n` +
            `Type your answer in chat! (\`✅\` = Right, \`❌\` = Wrong)\n\n` +
            `**Scores:**\n${formatLeaderboard(match.scores)}`
        )
        .setTimestamp();
}

function buildMatchSummaryEmbed(match) {
    const sorted = Object.entries(match.scores).sort((a, b) => b[1] - a[1]);
    const winnerLine = sorted.length > 0
        ? `🏆 **Winner:** <@${sorted[0][0]}> with **${sorted[0][1]}** points!`
        : '🤝 **Match Ended:** No points scored.';

    return new EmbedBuilder()
        .setColor('#2ECC71')
        .setTitle('🏁 Guess Match Complete (5/5 Questions)')
        .setDescription(
            `${winnerLine}\n\n` +
            `**Final Standings:**\n${formatLeaderboard(match.scores)}\n\n` +
            `*Use \`&guess\` in this channel to start a new 5-question match.*`
        )
        .setTimestamp();
}

function clearMatchTimer(match) {
    if (match && match.timer) {
        clearTimeout(match.timer);
        match.timer = null;
    }
}

function isGuessStartCommand(rawContent) {
    const normalized = rawContent.trim().toLowerCase().replace(/\s+/g, ' ');
    return (
        normalized === '&guess' ||
        normalized.startsWith('&guess ') ||
        normalized === '&guesstheword' ||
        normalized === '&guess the word'
    );
}

module.exports = (client) => {
    async function advanceOrFinishMatch(channel, match, reasonNote) {
        clearMatchTimer(match);
        match.locked = true;

        if (reasonNote) {
            await channel.send({ content: reasonNote }).catch(() => {});
        }

        if (match.questionNumber >= MAX_QUESTIONS_PER_MATCH) {
            match.finished = true;
            activeMatches.delete(getChannelKey(channel.id));
            await channel.send({ embeds: [buildMatchSummaryEmbed(match)] }).catch(() => {});
            return;
        }

        match.questionNumber += 1;
        match.currentQuestion = pickUniqueQuestion(match.guildId, match.usedAnswers);
        match.locked = false;

        await channel.send({ embeds: [buildQuestionEmbed(match)] }).catch(() => {});
        scheduleQuestionTimeout(channel, match);
    }

    function scheduleQuestionTimeout(channel, match) {
        clearMatchTimer(match);
        const expectedQNum = match.questionNumber;

        match.timer = setTimeout(async () => {
            const key = getChannelKey(channel.id);
            const current = activeMatches.get(key);
            if (!current || current !== match || current.finished || current.locked) return;
            if (current.questionNumber !== expectedQNum) return;

            const answerText = match.currentQuestion.answer;
            await advanceOrFinishMatch(
                channel,
                match,
                `⏰ **Time's up (1 min)!** Answer was **${answerText}**. Moving to next step...`
            );
        }, QUESTION_TIMEOUT_MS);
    }

    client.on('messageCreate', async (message) => {
        if (!message.guild || message.author.bot) return;
        if (!(await isNormalFeatureEnabled(message.guild.id))) return;

        const trimmed = message.content.trim();
        const lower = trimmed.toLowerCase();

        // 1. Channel setup command: !set-guess [#channel]
        if (lower === '!set-guess' || lower.startsWith('!set-guess ')) {
            if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild) &&
                !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
                return message.reply('❌ You need **Manage Server** or **Administrator** permission to set the Guess channel.');
            }

            const mentionedChannel = message.mentions.channels.first();
            const argId = trimmed.split(/\s+/)[1]?.replace(/[<#>]/g, '');
            const targetChannel = mentionedChannel ||
                (argId ? message.guild.channels.cache.get(argId) : null) ||
                message.channel;

            if (!targetChannel || !targetChannel.isTextBased()) {
                return message.reply('❌ Please mention a valid text channel.');
            }

            await setGuessChannelId(message.guild.id, targetChannel.id);
            return message.reply(`✅ Guess channel set to <#${targetChannel.id}>. Use \`&guess\` there to start a 5-question match!`);
        }

        const key = getChannelKey(message.channel.id);
        const activeMatch = activeMatches.get(key);

        // 2. Active question answer handling
        if (activeMatch && !activeMatch.finished && !activeMatch.locked) {
            if (isGuessStartCommand(trimmed)) {
                return message.reply('⚠️ A Guess match is already running in this channel.');
            }

            const correct = isCorrectAnswer(trimmed, activeMatch.currentQuestion);

            if (correct) {
                await message.react('✅').catch(() => {});
                activeMatch.scores[message.author.id] = (activeMatch.scores[message.author.id] || 0) + 1;
                const solvedAnswer = activeMatch.currentQuestion.answer;

                await advanceOrFinishMatch(
                    message.channel,
                    activeMatch,
                    `✅ <@${message.author.id}> got it right! Answer: **${solvedAnswer}** (**+1 pt**)`
                );
                return;
            } else {
                await message.react('❌').catch(() => {});
                return;
            }
        }

        // 3. Start new 5-question Guess match ONLY in configured channel
        if (!isGuessStartCommand(trimmed)) return;

        const allowedChannelId = await getGuessChannelId(message.guild.id);
        if (!allowedChannelId) {
            return message.reply('⚠️ Guess channel is not set yet. Use `!set-guess` in the desired channel first.');
        }

        if (String(message.channel.id) !== String(allowedChannelId)) {
            return message.reply(`❌ Guess game only works in <#${allowedChannelId}>.`);
        }

        if (activeMatches.has(key)) {
            return message.reply('⚠️ A Guess match is already running in this channel.');
        }

        const usedAnswers = new Set();
        const firstQuestion = pickUniqueQuestion(message.guild.id, usedAnswers);

        const match = {
            guildId: message.guild.id,
            channelId: message.channel.id,
            questionNumber: 1,
            usedAnswers,
            currentQuestion: firstQuestion,
            scores: {},
            locked: false,
            finished: false,
            timer: null
        };

        activeMatches.set(key, match);

        await message.channel.send({ embeds: [buildQuestionEmbed(match)] });
        scheduleQuestionTimeout(message.channel, match);
    });

    console.log('✔ Normal Feature Loaded: guess.js');
};