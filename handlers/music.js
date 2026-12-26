// handlers/music.js
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  EmbedBuilder,
  MessageFlags
} = require("discord.js");
const { Player, QueryType } = require("discord-player");
const { SoundCloudExtractor } = require("@discord-player/extractor");
const { YoutubeExtractor } = require("discord-player-youtubei");
const MusicConfig = require("../models/music");

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

const FILTER_MAP = {
  filter_off: [],
  filter_bassboost: ["bassboost", "normalizer"],
  filter_8d: ["8D"],
  filter_nightcore: ["nightcore"],
  filter_vaporwave: ["vaporwave"],
  filter_tremolo: ["tremolo"],
  filter_vibrato: ["vibrato"],
  filter_karaoke: ["karaoke"],
  filter_flanger: ["flanger"],
  filter_gate: ["gate"],
  filter_haas: ["haas"],
  filter_reverse: ["reverse"]
};

module.exports = async (client) => {
  const PREFIX = process.env.PREFIX || "+";
  let ffmpegStaticPath = null;
  try {
    ffmpegStaticPath = require("ffmpeg-static");
  } catch (_) {}
  const ffmpegPath = process.env.FFMPEG_PATH || ffmpegStaticPath || "ffmpeg";
  console.log("[ffmpeg] Using binary path:", ffmpegPath);

  const player = new Player(client, {
    ffmpegPath,
    skipFFmpeg: false
  });

  // guildId -> { controllerUserId, loopMode, lastTrack, trackSources: Map<string, string> }
  const activeControllers = new Map();

  function getSession(guildId) {
    if (!activeControllers.has(guildId)) {
      activeControllers.set(guildId, {
        controllerUserId: null,
        loopMode: false,
        lastTrack: null,
        trackSources: new Map()
      });
    }
    const session = activeControllers.get(guildId);
    if (!session.trackSources) session.trackSources = new Map();
    return session;
  }

  function detectTrackSource(track, fallbackSource = null) {
    if (fallbackSource) return fallbackSource;
    const url = (track?.url || "").toLowerCase();
    const extractor = (track?.extractor?.identifier || track?.source || "").toLowerCase();
    if (url.includes("youtube.com") || url.includes("youtu.be") || extractor.includes("youtube")) {
      return "YOUTUBE";
    }
    if (url.includes("soundcloud.com") || extractor.includes("soundcloud")) {
      return "SOUNDCLOUD";
    }
    return "UNKNOWN";
  }

  function get247VcId(dbConfig) {
    if (!dbConfig) return null;
    if (dbConfig.enabled247 === false && !dbConfig.permanentVcId) return null;
    return dbConfig.permanentVcId || dbConfig.voiceChannelId || null;
  }

  function queueOptions(channel, is247Vc = false) {
    return {
      metadata: channel,
      volume: 100,
      selfDeaf: true,
      leaveOnEmpty: !is247Vc,
      leaveOnEmptyCooldown: 15000,
      leaveOnEnd: false,
      leaveOnStop: false,
      bufferingTimeout: 30000,
      skipOnNoStream: false
    };
  }

  function getQueue(guildId) {
    return player.nodes.get(guildId);
  }

  function userVoice(message) {
    return message.member?.voice?.channel;
  }

  function botVoiceChannel(guild) {
    return guild?.members?.me?.voice?.channel || null;
  }

  function hasMusicAccess(message) {
    const session = getSession(message.guild.id);
    const uVoice = userVoice(message);
    const bVoice = botVoiceChannel(message.guild);

    if (!bVoice) return true;
    if (!uVoice || uVoice.id !== bVoice.id) return false;

    if (!session.controllerUserId) {
      session.controllerUserId = message.author.id;
      return true;
    }

    return session.controllerUserId === message.author.id;
  }

  async function checkPermissions(message, channel) {
    const permissions = channel.permissionsFor(message.guild.members.me);
    if (!permissions?.has("Connect") || !permissions?.has("Speak")) {
      await message.reply("❌ Mujhe Connect aur Speak permissions chahiye!");
      return false;
    }
    return true;
  }

  async function ensure247Presence(guild, targetTextChannel = null) {
    if (!guild) return null;
    const dbConfig = await MusicConfig.findOne({ guildId: guild.id });
    const vcId = get247VcId(dbConfig);
    if (!vcId) return null;

    const vc = await guild.channels.fetch(vcId).catch(() => null);
    if (!vc || !vc.isVoiceBased()) return null;

    const perms = vc.permissionsFor(guild.members.me);
    if (!perms?.has("Connect") || !perms?.has("Speak")) return null;

    const textCh = targetTextChannel ||
      (dbConfig.musicChannelId ? await guild.channels.fetch(dbConfig.musicChannelId).catch(() => null) : null) ||
      (dbConfig.textChannelId ? await guild.channels.fetch(dbConfig.textChannelId).catch(() => null) : null);

    let queue = getQueue(guild.id);
    if (!queue) {
      queue = player.nodes.create(guild, queueOptions(textCh, true));
    }

    const currentBotVc = botVoiceChannel(guild);
    if (!currentBotVc || currentBotVc.id !== vc.id) {
      if (!queue.connection) {
        await queue.connect(vc, { deaf: true });
      } else {
        await guild.members.me.voice.setChannel(vc).catch(async () => {
          await queue.connect(vc, { deaf: true });
        });
      }
    }

    return vc;
  }

  // Priority: YouTube first -> SoundCloud fallback
  async function searchWithYoutubePriority(rawQuery, requestedBy) {
    const query = rawQuery.trim();
    const isUrl = /^https?:\/\//i.test(query);
    const isPlaylistUrl = /[?&]list=/i.test(query) || /\/sets\//i.test(query);

    if (isUrl) {
      try {
        const ytUrlResult = await player.search(query, {
          requestedBy,
          searchEngine: isPlaylistUrl ? QueryType.YOUTUBE_PLAYLIST : QueryType.YOUTUBE_VIDEO
        });

        if (ytUrlResult && ytUrlResult.hasTracks()) {
          return { result: ytUrlResult, source: "YOUTUBE" };
        }
      } catch (err) {
        console.error("[YT URL SEARCH ERROR]", err);
      }

      try {
        const parsed = new URL(query);
        parsed.searchParams.delete("si");
        const cleanUrl = parsed.toString();
        if (cleanUrl !== query) {
          const cleanResult = await player.search(cleanUrl, {
            requestedBy,
            searchEngine: QueryType.YOUTUBE_VIDEO
          });
          if (cleanResult && cleanResult.hasTracks()) {
            return { result: cleanResult, source: "YOUTUBE" };
          }
        }
      } catch (err) {
        console.error("[YT CLEAN URL ERROR]", err);
      }
    } else {
      try {
        const ytSearch = await player.search(query, {
          requestedBy,
          searchEngine: QueryType.YOUTUBE_SEARCH
        });

        if (ytSearch && ytSearch.hasTracks()) {
          return { result: ytSearch, source: "YOUTUBE" };
        }
      } catch (err) {
        console.error("[YT QUERY SEARCH ERROR]", err);
      }
    }

    // SoundCloud fallback (only for non-YouTube URLs or search queries)
    const isYoutubeUrl = /youtube\.com|youtu\.be/i.test(query);
    if (!isYoutubeUrl) {
      try {
        const scResult = await player.search(query, {
          requestedBy,
          searchEngine: isUrl && isPlaylistUrl
            ? QueryType.SOUNDCLOUD_PLAYLIST
            : `ext:${SoundCloudExtractor.identifier}`
        });

        if (scResult && scResult.hasTracks()) {
          return { result: scResult, source: "SOUNDCLOUD" };
        }
      } catch (err) {
        console.error("[SC SEARCH ERROR]", err);
      }
    }

    return null;
  }

  async function updateVoiceChannelStatus(queue, track) {
    try {
      const guildId = queue?.guild?.id;
      if (!guildId) return;
      const dbConfig = await MusicConfig.findOne({ guildId });
      const vcId = get247VcId(dbConfig) || queue?.channel?.id;
      if (!vcId) return;

      const statusText = track ? `<a:MUSIC:1580783241256771654> ${track.title}`.slice(0, 250) : null;

      await client.rest.put(`/channels/${vcId}/voice-status`, {
        body: { status: statusText }
      }).catch(async () => {
        const vc = await queue.guild.channels.fetch(vcId).catch(() => null);
        if (vc && typeof vc.setStatus === "function") {
          await vc.setStatus(statusText || "").catch(() => {});
        }
      });
    } catch (e) {
      console.error("[VOICE STATUS ERROR]", e);
    }
  }

  function getPanelComponents(isPlaying, isPaused, isEnabled = true) {
    const headphonesEmoji = { id: "1580783250866045130", name: "headphones" };

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("music_hp_left").setEmoji(headphonesEmoji).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder().setCustomId("music_prev").setEmoji("⏮️").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_pause_resume").setEmoji(isPaused ? "▶️" : "⏸️").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_skip").setEmoji("⏭️").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_hp_right").setEmoji(headphonesEmoji).setStyle(ButtonStyle.Secondary).setDisabled(true)
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("music_queue").setEmoji("🗃️").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_vol_down").setEmoji("🔉").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_stop").setEmoji("🛑").setStyle(ButtonStyle.Danger).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_vol_up").setEmoji("🔊").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled),
      new ButtonBuilder().setCustomId("music_loop").setEmoji("🔁").setStyle(ButtonStyle.Secondary).setDisabled(!isEnabled)
    );

    const row3 = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("music_filters")
        .setPlaceholder("Select an audio filter (12 Available)...")
        .setDisabled(!isEnabled)
        .addOptions([
          { label: "Normal (Clear)", value: "filter_off", description: "Clear all active audio filters" },
          { label: "Bassboost", value: "filter_bassboost", description: "Boost low bass frequencies" },
          { label: "8D Audio", value: "filter_8d", description: "Spatial 8D audio effect" },
          { label: "Nightcore", value: "filter_nightcore", description: "Higher pitch and speed" },
          { label: "Vaporwave", value: "filter_vaporwave", description: "Lower pitch and speed" },
          { label: "Tremolo", value: "filter_tremolo", description: "Tremolo modulation effect" },
          { label: "Vibrato", value: "filter_vibrato", description: "Vibrato pitch variation" },
          { label: "Karaoke", value: "filter_karaoke", description: "Reduce vocals for karaoke" },
          { label: "Flanger", value: "filter_flanger", description: "Flanger sound effect" },
          { label: "Gate", value: "filter_gate", description: "Noise gate audio filter" },
          { label: "Haas", value: "filter_haas", description: "Haas stereo precedence effect" },
          { label: "Reverse", value: "filter_reverse", description: "Play audio track backwards" }
        ])
    );

    return [row1, row2, row3];
  }

  function getVolumeBar(volume) {
    const totalBlocks = 10;
    const filledBlocks = Math.round((volume / 100) * totalBlocks);
    return "▬".repeat(filledBlocks) + "🔘" + "▬".repeat(Math.max(0, totalBlocks - filledBlocks)) + ` (${volume}%)`;
  }

  async function updateMusicPanel(queue, clientInstance, targetChannel = null) {
    const guildId = queue?.guild?.id || targetChannel?.guild?.id;
    if (!guildId) return;

    let dbConfig = await MusicConfig.findOne({ guildId });
    const channelId = targetChannel?.id || dbConfig?.musicChannelId || dbConfig?.textChannelId;
    if (!channelId) return;

    try {
      const channel = await clientInstance.channels.fetch(channelId).catch(() => null);
      if (!channel) return;

      const guild = channel.guild || queue?.guild;
      const serverName = guild?.name || "Server";
      const serverIcon = guild?.iconURL({ size: 1024, extension: "png" }) || clientInstance.user.displayAvatarURL({ size: 1024 });

      const track = queue?.currentTrack;
      const isPlaying = queue?.isPlaying() || false;
      const isPaused = queue?.node?.isPaused() || false;
      const session = getSession(guildId);
      const discTitle = `<a:DISK:1580783146457370716> ${serverName} music panel`;

      const embed = new EmbedBuilder().setColor(0x000000);

      if (track && isPlaying) {
        const trackKey = track.url || track.id || track.title;
        const sourceLabel = session.trackSources.get(trackKey) || detectTrackSource(track);

        embed.setTitle(discTitle)
          .setDescription(
            `**${track.title}**\n\n` +
            `\`\`\`SOURCE: ${sourceLabel}\`\`\`\n` +
            `\`\`\`AUTHOR: ${track.author || "N/A"}\`\`\`\n` +
            `\`\`\`TIME: ${track.duration || "N/A"}\`\`\`\n` +
            `\`\`\`VOLUME: ${getVolumeBar(queue.node.volume)}\`\`\`\n` +
            `\`\`\`AUTOPLAY: ${session.loopMode ? "ENABLE" : "DISABLE"}\`\`\``
          )
          .setThumbnail(serverIcon);
      } else {
        embed.setTitle(discTitle)
          .setDescription(
            "No song is currently playing.\n" +
            `Join a voice channel and type \`${PREFIX}play song\` to begin.`
          )
          .setThumbnail(serverIcon);
      }

      let msg = null;
      if (dbConfig?.panelMessageId) {
        msg = await channel.messages.fetch(dbConfig.panelMessageId).catch(() => null);
      }

      const components = getPanelComponents(track && isPlaying, isPaused, track && isPlaying);

      if (msg) {
        await msg.edit({ embeds: [embed], components }).catch(() => {});
      } else {
        const sentMsg = await channel.send({ embeds: [embed], components });
        if (!dbConfig) dbConfig = new MusicConfig({ guildId });
        dbConfig.panelMessageId = sentMsg.id;
        dbConfig.musicChannelId = channel.id;
        dbConfig.textChannelId = channel.id;
        await dbConfig.save();
      }
    } catch (e) {
      console.error("[PANEL ERROR]", e);
    }
  }

  async function replayLastTrackIfAutoplay(queue, finishedTrack) {
    const guildId = queue.guild.id;
    const session = getSession(guildId);
    const trackToReplay = finishedTrack || session.lastTrack || queue.currentTrack || (queue.history.size > 0 ? queue.history.tracks.at(-1) : null);

    if (!session.loopMode || !trackToReplay) return false;

    try {
      await queue.node.play(trackToReplay, {
        nodeOptions: {
          metadata: queue.metadata,
          leaveOnEnd: false,
          leaveOnStop: false
        }
      });
      return true;
    } catch (err) {
      console.error("[AUTOPLAY REPLAY ERROR]", err);
      return false;
    }
  }

  player.events.on("error", (queue, error) => {
    console.error("[PLAYER EVENT ERROR]", error);
  });

  player.events.on("playerStart", async (queue, track) => {
    const session = getSession(queue.guild.id);
    session.lastTrack = track;
    const trackKey = track.url || track.id || track.title;
    if (!session.trackSources.has(trackKey)) {
      session.trackSources.set(trackKey, detectTrackSource(track));
    }

    await updateVoiceChannelStatus(queue, track);
    await updateMusicPanel(queue, client);
    const discEmoji = "<a:DISK:1580783146457370716>";
    const sourceLabel = session.trackSources.get(trackKey) || detectTrackSource(track);
    queue.metadata?.send(`${discEmoji} 🎶 **Now Playing (${sourceLabel}):** [${track.title}](${track.url})`).catch(() => {});
  });

  player.events.on("audioTrackAdd", async (queue) => {
    await updateMusicPanel(queue, client);
  });

  player.events.on("playerSkip", async (queue) => {
    await updateMusicPanel(queue, client);
  });

  player.events.on("playerError", async (queue, error) => {
    console.error("[PLAYER ERROR]", error);
    queue.metadata?.send(`❌ Track stream error: \`${error.message || "Unable to play YouTube stream"}\``).catch(() => {});
    await updateMusicPanel(queue, client);
  });

  player.events.on("playerFinish", async (queue, track) => {
    const session = getSession(queue.guild.id);
    if (session.loopMode && queue.tracks.size === 0 && track) {
      await replayLastTrackIfAutoplay(queue, track);
    }
  });

  player.events.on("emptyQueue", async (queue) => {
    const session = getSession(queue.guild.id);
    if (session.loopMode) {
      const replayed = await replayLastTrackIfAutoplay(queue, session.lastTrack);
      if (replayed) return;
    }

    await updateVoiceChannelStatus(queue, null);
    await updateMusicPanel(queue, client);

    const dbConfig = await MusicConfig.findOne({ guildId: queue.guild.id });
    const vc247Id = get247VcId(dbConfig);

    if (vc247Id) {
      await ensure247Presence(queue.guild, queue.metadata);
    } else if (queue.channel && queue.channel.members.size <= 1) {
      queue.delete();
    }
  });

  client.on("voiceStateUpdate", async (oldState, newState) => {
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    const botVc = botVoiceChannel(guild);
    if (!botVc) return;

    const dbConfig = await MusicConfig.findOne({ guildId: guild.id });
    const vc247Id = get247VcId(dbConfig);
    const isIn247Vc = vc247Id && botVc.id === vc247Id;
    const queue = getQueue(guild.id);
    const isPlayingIn247 = isIn247Vc && Boolean(queue?.isPlaying());

    if (isPlayingIn247) return;

    const humanMembers = botVc.members.filter(m => !m.user.bot);
    if (humanMembers.size === 0) {
      if (queue && !isIn247Vc) {
        queue.node.stop();
      }
      if (vc247Id && !isIn247Vc) {
        await ensure247Presence(guild, queue?.metadata);
      } else if (!vc247Id) {
        await guild.members.me.voice.disconnect().catch(() => {});
      }
    }
  });

  setInterval(async () => {
    for (const [, guild] of client.guilds.cache) {
      try {
        await ensure247Presence(guild);
      } catch (err) {
        console.error("[6H 24/7 REJOIN ERROR]", err);
      }
    }
  }, SIX_HOURS_MS);

  const helpText = [
    "**🎧 Music Bot**",
    "",
    "`+join` - Join voice channel (or 24/7 VC)",
    "`+play <song/url>` - Play from YouTube (priority) or SoundCloud",
    "`+pause` - Pause playback",
    "`+resume` - Resume playback",
    "`+skip` - Skip current track",
    "`+stop` - Stop playback",
    "`+queue` - Show upcoming queue",
    "`+autoplay` - Toggle auto-replay on track end",
    "`+247` - Set current VC as 24/7 channel",
    "`+panel` - Set permanent music panel here",
    "`+help` - List commands",
    "",
    "🔒 *Only users in the bot's voice channel can control playback.*"
  ].join("\n");

  client.on("messageCreate", async (message) => {
    if (!message.guild || message.author.bot) return;
    if (!message.content.startsWith(PREFIX)) return;

    const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
    const command = (args.shift() || "").toLowerCase();

    if (!command) return;

    try {
      if (command === "help" || command === "commands") {
        const embed = new EmbedBuilder().setColor(0x000000).setDescription(helpText);
        return message.reply({ embeds: [embed] });
      }

      if (command === "join") {
        const dbConfig = await MusicConfig.findOne({ guildId: message.guild.id });
        const vc247Id = get247VcId(dbConfig);
        const channel = userVoice(message) || (vc247Id ? await message.guild.channels.fetch(vc247Id).catch(() => null) : null);

        if (!channel) return message.reply("❌ Pehle kisi voice channel me join karo!");
        if (!(await checkPermissions(message, channel))) return;

        let queue = getQueue(message.guild.id);
        const is247Vc = Boolean(vc247Id && channel.id === vc247Id);
        if (!queue) {
          queue = player.nodes.create(message.guild, queueOptions(message.channel, is247Vc));
        }
        await queue.connect(channel, { deaf: true });
        return message.reply(`✅ Connected to **${channel.name}**`);
      }

      if (command === "play" || command === "p") {
        const query = args.join(" ").trim();
        if (!query) return message.reply("❌ Koi song ka naam ya link do!");

        const dbConfig = await MusicConfig.findOne({ guildId: message.guild.id });
        const vc247Id = get247VcId(dbConfig);
        const channel = userVoice(message) || (vc247Id ? await message.guild.channels.fetch(vc247Id).catch(() => null) : null);

        if (!channel) return message.reply("❌ Music play karne ke liye aapko voice channel me hona padega!");

        const currentBotVc = botVoiceChannel(message.guild);
        const isBotIn247 = Boolean(currentBotVc && vc247Id && currentBotVc.id === vc247Id);
        let queue = getQueue(message.guild.id);

        if (currentBotVc && currentBotVc.id !== channel.id) {
          if (isBotIn247 && !queue?.isPlaying()) {
            if (queue) {
              await queue.connect(channel, { deaf: true });
            }
          } else {
            return message.reply("❌ Bot already kisi aur voice channel me active hai!");
          }
        }

        if (!(await checkPermissions(message, channel))) return;
        await message.channel.sendTyping();

        const is247Vc = Boolean(vc247Id && channel.id === vc247Id);
        if (!queue) {
          queue = player.nodes.create(message.guild, queueOptions(message.channel, is247Vc));
          await queue.connect(channel, { deaf: true });
        }

        const found = await searchWithYoutubePriority(query, message.author);
        if (!found || !found.result.hasTracks()) {
          return message.reply("❌ YouTube aur SoundCloud dono par koi track nahi mila.");
        }

        const { result: searchResult, source } = found;
        const session = getSession(message.guild.id);

        for (const t of searchResult.tracks) {
          const key = t.url || t.id || t.title;
          session.trackSources.set(key, source);
        }

        if (queue.isPlaying()) {
          if (searchResult.playlist) {
            queue.addTrack(searchResult.tracks);
            await updateMusicPanel(queue, client);
            return message.reply(`➕ Playlist queue me add ho gayi (**${searchResult.tracks.length}** tracks, **${source}**): **${searchResult.playlist.title}**`);
          }
          queue.addTrack(searchResult.tracks[0]);
          await updateMusicPanel(queue, client);
          return message.reply(`➕ Queue me add ho gaya (**${source}**): **${searchResult.tracks[0].title}**`);
        }

        session.controllerUserId = message.author.id;
        session.lastTrack = searchResult.tracks[0];

        await player.play(channel, searchResult, {
          nodeOptions: { ...queueOptions(message.channel, is247Vc) }
        });

        const discEmoji = "<a:DISK:1580783146457370716>";
        return message.reply(`${discEmoji} Playing (**${source}**): **${searchResult.tracks[0].title}**`);
      }

      if (command === "pause") {
        const queue = getQueue(message.guild.id);
        if (!queue?.isPlaying()) return message.reply("❌ Kuch play nahi ho raha hai.");
        if (!hasMusicAccess(message)) return message.reply("❌ Join my voice channel to control playback!");

        queue.node.setPaused(true);
        await updateMusicPanel(queue, client);
        return message.reply("⏸️ Music paused.");
      }

      if (command === "resume" || command === "unpause") {
        const queue = getQueue(message.guild.id);
        if (!queue || !queue.node.isPaused()) return message.reply("❌ Music pause nahi hai.");
        if (!hasMusicAccess(message)) return message.reply("❌ Join my voice channel to control playback!");

        queue.node.setPaused(false);
        await updateMusicPanel(queue, client);
        return message.reply("▶️ Music resumed.");
      }

      if (command === "skip" || command === "s") {
        const queue = getQueue(message.guild.id);
        if (!queue?.isPlaying()) return message.reply("❌ Skip karne ke liye kuch nahi hai.");
        if (!hasMusicAccess(message)) return message.reply("❌ Join my voice channel to control playback!");

        queue.node.skip();
        return message.reply("⏭️ Track skipped.");
      }

      if (command === "queue" || command === "q") {
        const queue = getQueue(message.guild.id);
        if (!queue?.currentTrack) return message.reply("❌ Queue khaali hai.");

        const upcoming = queue.tracks.toArray().slice(0, 10);
        const lines = upcoming.map((track, index) => `**${index + 1}.** ${track.title}`);

        return message.reply([
          `🎶 **Now Playing:** ${queue.currentTrack.title}`,
          "",
          "**Up Next:**",
          ...(lines.length ? lines : ["No upcoming tracks."])
        ].join("\n"));
      }

      if (command === "autoplay" || command === "repeat") {
        const queue = getQueue(message.guild.id);
        if (!queue && !botVoiceChannel(message.guild)) return message.reply("❌ Music player active nahi hai.");
        if (!hasMusicAccess(message)) return message.reply("❌ Join my voice channel to control playback!");

        const session = getSession(message.guild.id);
        session.loopMode = !session.loopMode;
        if (queue?.currentTrack) session.lastTrack = queue.currentTrack;
        if (queue) await updateMusicPanel(queue, client);

        return message.reply(`🔁 Autoplay (loop) is now **${session.loopMode ? "Enabled" : "Disabled"}**.`);
      }

      if (command === "247" || command === "set247") {
        const channel = userVoice(message);
        if (!channel) return message.reply("❌ 24/7 set karne ke liye pehle voice channel me join karo!");
        if (!(await checkPermissions(message, channel))) return;

        let dbConfig = await MusicConfig.findOne({ guildId: message.guild.id });
        if (!dbConfig) dbConfig = new MusicConfig({ guildId: message.guild.id });

        dbConfig.permanentVcId = channel.id;
        dbConfig.voiceChannelId = channel.id;
        dbConfig.musicChannelId = message.channel.id;
        dbConfig.textChannelId = message.channel.id;
        dbConfig.enabled247 = true;
        await dbConfig.save();

        await ensure247Presence(message.guild, message.channel);
        return message.reply(`✅ **24/7 Music Channel Enabled!** VC: **${channel.name}**`);
      }

      if (command === "panel") {
        let dbConfig = await MusicConfig.findOne({ guildId: message.guild.id });
        if (!dbConfig) dbConfig = new MusicConfig({ guildId: message.guild.id });

        dbConfig.musicChannelId = message.channel.id;
        dbConfig.textChannelId = message.channel.id;
        await dbConfig.save();

        const queue = getQueue(message.guild.id);
        await updateMusicPanel(queue, client, message.channel);
        return message.reply("✅ Permanent music control panel yahan set ho gaya hai.");
      }

      if (command === "stop") {
        const queue = getQueue(message.guild.id);
        const dbConfig = await MusicConfig.findOne({ guildId: message.guild.id });
        const vc247Id = get247VcId(dbConfig);

        if (!queue && !botVoiceChannel(message.guild)) return message.reply("❌ Kuch play nahi ho raha hai.");
        if (!hasMusicAccess(message)) return message.reply("❌ Control karne ke liye bot ke voice channel me join karo!");

        const session = getSession(message.guild.id);
        session.lastTrack = null;

        if (queue) {
          queue.tracks.clear();
          queue.node.stop();
        }
        await updateVoiceChannelStatus(queue, null);
        if (queue) await updateMusicPanel(queue, client);

        if (vc247Id) {
          await ensure247Presence(message.guild, message.channel);
        } else if (queue) {
          queue.delete();
        }

        return message.reply("⏹️ Playback stop kar diya gaya hai.");
      }
    } catch (error) {
      console.error(`[COMMAND ERROR: ${command}]`, error);
    }
  });

  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isMessageComponent()) return;
    if (!interaction.customId.startsWith("music_") && !interaction.customId.startsWith("filter_")) return;
    const guildId = interaction.guild?.id;
    const queue = getQueue(guildId);

    const botVC = interaction.guild?.members.me?.voice?.channel;
    const userVC = interaction.member?.voice?.channel;

    if (botVC && (!userVC || userVC.id !== botVC.id)) {
      return interaction.reply({ content: "❌ Is panel ko use karne ke liye aapko bot ke voice channel me hona padega!", flags: MessageFlags.Ephemeral });
    }

    const session = getSession(guildId);

    if (interaction.customId === "music_loop") {
      session.loopMode = !session.loopMode;
      if (queue?.currentTrack) session.lastTrack = queue.currentTrack;
      if (queue) await updateMusicPanel(queue, client);
      return interaction.reply({ content: `🔁 Autoplay mode: **${session.loopMode ? "Enabled" : "Disabled"}**`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_prev") {
      if (!queue || queue.history.size === 0) return interaction.reply({ content: "❌ Koi previous track available nahi hai.", flags: MessageFlags.Ephemeral });
      await queue.history.previous();
      return interaction.reply({ content: `⏮️ Previous track play ho raha hai.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_stop") {
      const dbConfig = await MusicConfig.findOne({ guildId });
      const vc247Id = get247VcId(dbConfig);
      if (!queue && !botVC) return interaction.reply({ content: "❌ Kuch play nahi ho raha hai.", flags: MessageFlags.Ephemeral });
      if (queue) {
        queue.tracks.clear();
        queue.node.stop();
      }
      session.lastTrack = null;
      await updateVoiceChannelStatus(queue, null);
      if (queue) await updateMusicPanel(queue, client);
      if (vc247Id) {
        await ensure247Presence(interaction.guild);
      } else if (queue) {
        queue.delete();
      }
      return interaction.reply({ content: `🛑 Playback stop kar diya gaya hai.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_skip") {
      if (!queue) return interaction.reply({ content: "❌ Skip karne ke liye kuch nahi hai.", flags: MessageFlags.Ephemeral });
      queue.node.skip();
      return interaction.reply({ content: `⏭️ Track skip kar diya gaya hai.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_queue") {
      if (!queue?.currentTrack) return interaction.reply({ content: "❌ Queue khaali hai.", flags: MessageFlags.Ephemeral });
      const upcoming = queue.tracks.toArray().slice(0, 10).map((t, i) => `**${i + 1}.** ${t.title}`).join("\n");
      return interaction.reply({ content: `🗃️ **Now Playing:** ${queue.currentTrack.title}\n\n**Up Next:**\n${upcoming || "None"}`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_vol_down") {
      if (!queue) return interaction.reply({ content: "❌ Music player active nahi hai.", flags: MessageFlags.Ephemeral });
      const newVol = Math.max(queue.node.volume - 10, 0);
      queue.node.setVolume(newVol);
      await updateMusicPanel(queue, client);
      return interaction.reply({ content: `🔉 Volume set to ${newVol}%`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_pause_resume") {
      if (!queue) return interaction.reply({ content: "❌ Kuch play nahi ho raha hai.", flags: MessageFlags.Ephemeral });
      const paused = queue.node.isPaused();
      queue.node.setPaused(!paused);
      await updateMusicPanel(queue, client);
      return interaction.reply({ content: paused ? "▶️ Music resume ho gaya hai." : "⏸️ Music pause ho gaya hai.", flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_vol_up") {
      if (!queue) return interaction.reply({ content: "❌ Music player active nahi hai.", flags: MessageFlags.Ephemeral });
      const newVol = Math.min(queue.node.volume + 10, 100);
      queue.node.setVolume(newVol);
      await updateMusicPanel(queue, client);
      return interaction.reply({ content: `🔊 Volume set to ${newVol}%`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.customId === "music_filters" && interaction.isStringSelectMenu()) {
      if (!queue || !queue.filters?.ffmpeg) {
        return interaction.reply({ content: "❌ Music player active nahi hai.", flags: MessageFlags.Ephemeral });
      }
      const val = interaction.values[0];
      const targetFilters = FILTER_MAP[val] ?? [];

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        await queue.filters.ffmpeg.setFilters(targetFilters);
        await updateMusicPanel(queue, client);
        return interaction.editReply({
          content: `🎛️ Applied filter: **${val.replace("filter_", "").toUpperCase()}**`
        });
      } catch (err) {
        console.error("[FILTER APPLY ERROR]", err);
        return interaction.editReply({
          content: `❌ Filter apply karte waqt error aaya: \`${err.message}\``
        });
      }
    }
  });

  try {
    await player.extractors.register(YoutubeExtractor, {});
    await player.extractors.register(SoundCloudExtractor, {});
    console.log("[extractors] YouTube & SoundCloud loaded via handler");
  } catch (error) {
    console.error("[STARTUP ERROR]", error);
  }
};
