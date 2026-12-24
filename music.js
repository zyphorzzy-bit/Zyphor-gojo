
"use strict";

const { MessageFlags, ContainerBuilder, TextDisplayBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder } = require("discord.js");

const {
  createAudioPlayer,
  createAudioResource,
  joinVoiceChannel,
  getVoiceConnection,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  NoSubscriberBehavior,
  entersState,
  StreamType
} = require("@discordjs/voice");

const play = require("play-dl");

const queues = new Map();

const DEFAULT_VOLUME = 0.5;
const MAX_QUEUE_SIZE = 100;

function getQueue(guildId) {
  return queues.get(guildId) || null;
}

function createQueue(guildId, voiceChannel, textChannel) {
  const player = createAudioPlayer({
    behaviors: {
      noSubscriber: NoSubscriberBehavior.Pause
    }
  });

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false
  });

  const queue = {
    guildId,
    voiceChannel,
    textChannel,
    connection,
    player,
    songs: [],
    current: null,
    volume: DEFAULT_VOLUME,
    playing: false,
    destroyed: false,
    idleTimer: null,
    controllerId: null,
    history: [],
    panelMessage: null,
    panelTimer: null,
    paused: false
  };

  connection.subscribe(player);

  player.on(AudioPlayerStatus.Idle, () => {
    if (queue.destroyed) return;

    if (queue.current) queue.history.push(queue.current);
    queue.history = queue.history.slice(-20);
    queue.playing = false;
    queue.current = null;

    playNext(guildId).catch(console.error);
  });

  player.on("error", error => {
    console.error("[GOJO MUSIC] Erro no player:", error);
    const failedTitle = queue.current?.title || "A faixa atual";
    queue.textChannel?.send({
      content: "A reprodução de **" + String(failedTitle).slice(0, 150) + "** falhou durante o áudio. Vou tentar a próxima música.",
      allowedMentions: { parse: [] }
    }).catch(() => null);
    if (queue.current) queue.history.push(queue.current);
    queue.history = queue.history.slice(-20);
    queue.playing = false;
    queue.current = null;
    playNext(guildId).catch(console.error);
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(
          connection,
          VoiceConnectionStatus.Signalling,
          5000
        ),
        entersState(
          connection,
          VoiceConnectionStatus.Connecting,
          5000
        )
      ]);
    } catch {
      destroyQueue(guildId);
    }
  });

  queues.set(guildId, queue);

  return queue;
}

async function searchSong(query) {
  if (typeof query !== "string" || !query.trim()) {
    throw new Error("Informe o nome ou link da música.");
  }

  const input = query.trim();

  if (input.length > 500) {
    throw new Error("A pesquisa é muito longa.");
  }

  let results;
  let searchInput = input;

  // Spotify não fornece o áudio diretamente ao bot. Para links de faixas,
  // resolvemos os metadados públicos e procuramos a faixa equivalente no YouTube.
  if (/^https?:\/\/(?:open\.)?spotify\.com\//i.test(input) || /^https?:\/\/spotify\.link\//i.test(input)) {
    let spotifyUrl;
    try { spotifyUrl = new URL(input); } catch { throw new Error("Link do Spotify inválido."); }
    if (!/\/track\//i.test(spotifyUrl.pathname) && !/spotify\.link$/i.test(spotifyUrl.hostname)) {
      throw new Error("Por enquanto, envie o link de uma faixa individual do Spotify, não de playlist ou álbum.");
    }
    try {
      const response = await fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(input), {
        headers: { "User-Agent": "ZYPhor-Gojo/1.0" },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error("Spotify oEmbed HTTP " + response.status);
      const metadata = await response.json();
      const title = String(metadata.title || "").trim();
      const author = String(metadata.author_name || "").trim();
      if (!title) throw new Error("O Spotify não retornou o nome da faixa.");
      searchInput = [title, author].filter(Boolean).join(" ");
    } catch (error) {
      console.error("[GOJO MUSIC] Falha ao resolver Spotify:", error);
      throw new Error("Não consegui identificar essa faixa do Spotify. Tente enviar o nome da música e o artista.");
    }
  }

  if (play.yt_validate(searchInput) === "video") {
    const info = await play.video_basic_info(searchInput);
    results = [{
      title: info.video_details.title,
      url: info.video_details.url,
      duration: info.video_details.durationRaw,
      durationInSec: info.video_details.durationInSec,
      thumbnail: info.video_details.thumbnails?.[0]?.url,
      source: "youtube"
    }];
  } else {
    results = await play.search(searchInput, { limit: 1 });
    results = results.map(song => ({
      title: song.title,
      url: song.url,
      duration: song.durationRaw,
      durationInSec: song.durationInSec,
      thumbnail: song.thumbnails?.[0]?.url,
      source: song.source
    }));
  }

  if (!results.length || !results[0].url) {
    throw new Error("Não encontrei uma música compatível.");
  }

  return results[0];
}

async function addToQueue({
  guildId,
  voiceChannel,
  textChannel,
  query,
  requester
}) {
  if (!guildId || !voiceChannel || !textChannel) {
    throw new Error("Dados do servidor ou canal inválidos.");
  }

  let queue = getQueue(guildId);

  if (queue && queue.voiceChannel.id !== voiceChannel.id) {
    throw new Error("O Gojo já está tocando em outro canal de voz.");
  }

  const song = await searchSong(query);

  if (!queue) {
    queue = createQueue(guildId, voiceChannel, textChannel);
  }

  if (queue.idleTimer) {
    clearTimeout(queue.idleTimer);
    queue.idleTimer = null;
  }

  if (queue.songs.length >= MAX_QUEUE_SIZE) {
    throw new Error("A fila atingiu o limite de músicas.");
  }

  queue.songs.push({
    ...song,
    requester: requester || null,
    addedAt: new Date().toISOString()
  });

  if (!queue.controllerId && requester) queue.controllerId = String(requester);

  if (!queue.playing && !queue.current) {
    await playNext(guildId);
    if (!queue.current && queue.songs.length === 0) {
      throw new Error("A música foi encontrada, mas a fonte não entregou áudio reproduzível. Tente outra versão ou outro link.");
    }
  }

  await updatePlayerPanel(queue);

  return {
    song,
    position: queue.songs.length + (queue.current ? 1 : 0),
    queue
  };
}

async function playNext(guildId) {
  const queue = getQueue(guildId);

  if (!queue || queue.destroyed) return null;

  const song = queue.songs.shift();

  if (!song) {
    queue.current = null;
    queue.playing = false;
    if (queue.idleTimer) clearTimeout(queue.idleTimer);
    queue.idleTimer = setTimeout(() => {
      const latest = getQueue(guildId);
      if (latest && !latest.current && latest.songs.length === 0) {
        destroyQueue(guildId);
        latest.textChannel?.send("💤 Fiquei 10 minutos sem músicas na fila e saí do canal de voz.").catch(() => null);
      }
    }, 10 * 60 * 1000);
    queue.idleTimer.unref?.();
    await updatePlayerPanel(queue);
    return null;
  }

  try {
    await entersState(queue.connection, VoiceConnectionStatus.Ready, 20000);
    const stream = await play.stream(song.url, {
      discordPlayerCompatibility: true
    });

    const resource = createAudioResource(stream.stream, {
      inputType: stream.type || StreamType.Arbitrary,
      inlineVolume: true,
      metadata: song
    });

    resource.volume.setVolume(queue.volume);

    queue.current = song;
    queue.playing = false;
    queue.paused = false;

    // Só marca como tocando quando o player realmente começa a enviar áudio.
    const started = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        queue.player.removeListener(AudioPlayerStatus.Playing, onPlaying);
        reject(new Error("O áudio foi carregado, mas o player não começou a reproduzir em 15 segundos."));
      }, 15000);
      timeout.unref?.();
      const onPlaying = () => {
        clearTimeout(timeout);
        queue.player.removeListener(AudioPlayerStatus.Playing, onPlaying);
        resolve();
      };
      queue.player.once(AudioPlayerStatus.Playing, onPlaying);
      if (queue.player.state.status === AudioPlayerStatus.Playing) onPlaying();
    });

    queue.player.play(resource);
    await started;
    queue.playing = true;
    await updatePlayerPanel(queue);

    return song;
  } catch (error) {
    console.error("[GOJO MUSIC] Falha ao reproduzir:", error);
    queue.current = null;
    queue.playing = false;
    await queue.textChannel?.send({
      content: "Não consegui iniciar o áudio de **" + String(song.title || "essa música").slice(0, 150) + "**. Detalhe: " + String(error?.message || "fonte indisponível").slice(0, 250) + ". Vou tentar a próxima música.",
      allowedMentions: { parse: [] }
    }).catch(() => null);
    return playNext(guildId);
  }
}

function pause(guildId) {
  const queue = getQueue(guildId);

  if (!queue || !queue.playing) {
    throw new Error("Não existe música tocando.");
  }

  queue.player.pause();
  queue.paused = true;
  updatePlayerPanel(queue).catch(() => null);

  return true;
}

function resume(guildId) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  const resumed = queue.player.unpause();

  if (!resumed) {
    throw new Error("Não foi possível continuar a reprodução.");
  }

  queue.paused = false;
  updatePlayerPanel(queue).catch(() => null);
  return true;
}

async function skip(guildId) {
  const queue = getQueue(guildId);

  if (!queue || !queue.current) {
    throw new Error("Não existe música tocando.");
  }

  queue.player.stop();

  return true;
}

function setVolume(guildId, volume) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  const value = Number(volume);

  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error("O volume precisa estar entre 0 e 100.");
  }

  queue.volume = value / 100;

  const resource = queue.player.state.resource;

  if (resource?.volume) {
    resource.volume.setVolume(queue.volume);
  }
  updatePlayerPanel(queue).catch(() => null);

  return value;
}

function removeFromQueue(guildId, position) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  const index = Number(position) - 1;

  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= queue.songs.length
  ) {
    throw new Error("Posição inválida na fila.");
  }

  const removed = queue.songs.splice(index, 1)[0];
  updatePlayerPanel(queue).catch(() => null);
  return removed;
}

function clearQueue(guildId) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  queue.songs = [];
  updatePlayerPanel(queue).catch(() => null);

  return true;
}

function shuffleQueue(guildId) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  for (let i = queue.songs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));

    [queue.songs[i], queue.songs[j]] =
      [queue.songs[j], queue.songs[i]];
  }

  updatePlayerPanel(queue).catch(() => null);
  return queue.songs;
}

function getQueueInfo(guildId) {
  const queue = getQueue(guildId);

  if (!queue) return null;

  return {
    current: queue.current,
    songs: queue.songs,
    volume: Math.round(queue.volume * 100),
    playing: queue.playing,
    voiceChannelId: queue.voiceChannel.id,
    textChannelId: queue.textChannel.id
  };
}

function formatPlaybackTime(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(value / 60);
  const remainder = value % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function buildPlayerPanel(queue) {
  const current = queue.current;
  const next = queue.songs.slice(0, 5);
  const queueLines = next.length ? next.map((song, index) => `${index + 1}. ${song.title}`).join("\n") : "Fila vazia";
  const status = queue.paused ? "Pausada" : queue.playing ? "Tocando" : "Aguardando música";
  const resource = queue.player.state.resource;
  const elapsed = Math.floor(Number(resource?.playbackDuration || 0) / 1000);
  const duration = Number(current?.durationInSec || 0);
  const progress = duration > 0 ? Math.min(1, elapsed / duration) : 0;
  const filled = Math.round(progress * 12);
  const bar = duration > 0 ? "█".repeat(filled) + "░".repeat(12 - filled) : "────────────";
  const timing = duration > 0 ? `\n${formatPlaybackTime(elapsed)} ${bar} ${formatPlaybackTime(duration)}` : "";
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `## ZYPhor MUSIC\n**Status:** ${status}\n**Agora:** ${current?.title || "Nenhuma música"}${timing}\n` +
      `${current?.duration ? `**Duração:** ${current.duration}\n` : ""}` +
      `**Pedido por:** ${current?.requester ? `<@${current.requester}>` : "—"}\n**Controlador:** ${queue.controllerId ? `<@${queue.controllerId}>` : "Aguardando alguém"}\n\n**Próximas músicas**\n${queueLines}`
    )
  );
  if (current?.thumbnail && /^https:\/\//i.test(current.thumbnail)) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(current.thumbnail)
    ));
  }
  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:toggle`).setLabel(queue.paused ? "Continuar" : "Pausar").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:previous`).setLabel("Anterior").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:skip`).setLabel("Pular").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:stop`).setLabel("Parar").setStyle(ButtonStyle.Danger)
  ));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:vol_down`).setLabel("Volume −").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:vol_up`).setLabel("Volume +").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:shuffle`).setLabel("Embaralhar").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`gojo_music:${queue.guildId}:clear`).setLabel("Limpar fila").setStyle(ButtonStyle.Secondary)
  ));
  return { flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } };
}

async function updatePlayerPanel(queue) {
  if (!queue || queue.destroyed || !queue.textChannel) return null;
  if (!queue.panelTimer) {
    queue.panelTimer = setInterval(() => {
      if (queue.current && !queue.destroyed) updatePlayerPanel(queue).catch(() => null);
    }, 15000);
    queue.panelTimer.unref?.();
  }
  const payload = buildPlayerPanel(queue);
  if (queue.panelMessage) {
    try { await queue.panelMessage.edit(payload); return queue.panelMessage; }
    catch { queue.panelMessage = null; }
  }
  queue.panelMessage = await queue.textChannel.send(payload).catch(error => {
    console.error("[GOJO MUSIC] Não foi possível publicar o painel:", error);
    return null;
  });
  return queue.panelMessage;
}

async function handleInteraction(interaction) {
  const match = String(interaction.customId || "").match(/^gojo_music:(\d{17,20}):(toggle|previous|skip|shuffle|stop|vol_down|vol_up|clear)$/);
  if (!interaction.isButton?.() || !match) return false;
  const [, guildId, action] = match;
  if (!interaction.guild || interaction.guild.id !== guildId) return false;
  const queue = getQueue(guildId);
  if (!queue) { await interaction.reply({ content: "A fila de música não está mais ativa.", flags: MessageFlags.Ephemeral }); return true; }
  if (!interaction.member?.voice?.channelId || interaction.member.voice.channelId !== queue.voiceChannel.id) {
    await interaction.reply({ content: "Entre no mesmo canal de voz do Gojo para usar o painel.", flags: MessageFlags.Ephemeral }); return true;
  }
  if (queue.controllerId && queue.controllerId !== interaction.user.id) {
    const controller = await interaction.guild.members.fetch(queue.controllerId).catch(() => null);
    if (controller?.voice?.channelId === queue.voiceChannel.id) {
      await interaction.reply({ content: `Somente <@${queue.controllerId}> controla este player.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }); return true;
    }
    queue.controllerId = interaction.user.id;
  } else if (!queue.controllerId) queue.controllerId = interaction.user.id;
  try {
    if (action === "toggle") { if (queue.paused) resume(guildId); else pause(guildId); }
    else if (action === "previous") {
      const previous = queue.history.pop();
      if (!previous) throw new Error("Não há música anterior no histórico.");
      if (queue.current) queue.songs.unshift(queue.current);
      queue.songs.unshift(previous);
      queue.current = null;
      queue.playing = false;
      queue.player.stop();
    }
    else if (action === "skip") await skip(guildId);
    else if (action === "shuffle") shuffleQueue(guildId);
    else if (action === "vol_down") setVolume(guildId, Math.max(0, Math.round(queue.volume * 100) - 10));
    else if (action === "vol_up") setVolume(guildId, Math.min(100, Math.round(queue.volume * 100) + 10));
    else if (action === "clear") clearQueue(guildId);
    else if (action === "stop") { await interaction.deferUpdate(); stop(guildId); return true; }
    await interaction.update(buildPlayerPanel(queue));
  } catch (error) {
    const response = { content: String(error.message || "Não foi possível controlar a música."), flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(response).catch(() => null);
    else await interaction.reply(response).catch(() => null);
  }
  return true;
}

function destroyQueue(guildId) {
  const queue = getQueue(guildId);

  if (!queue) return false;

  if (queue.panelTimer) clearInterval(queue.panelTimer);
  queue.panelTimer = null;
  if (queue.panelMessage) {
    const ended = new ContainerBuilder().addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## ZYPhor MUSIC\nA reprodução foi encerrada.")
    );
    queue.panelMessage.edit({ flags: MessageFlags.IsComponentsV2, components: [ended], allowedMentions: { parse: [] } }).catch(() => null);
  }
  queue.destroyed = true;
  if (queue.idleTimer) clearTimeout(queue.idleTimer);
  queue.idleTimer = null;
  queue.songs = [];
  queue.current = null;

  try {
    queue.player.stop(true);
  } catch {}

  try {
    queue.connection.destroy();
  } catch {}

  queues.delete(guildId);

  return true;
}

function stop(guildId) {
  return destroyQueue(guildId);
}

function leave(guildId) {
  return destroyQueue(guildId);
}

module.exports = {
  getQueue,
  searchSong,
  addToQueue,
  playNext,
  pause,
  resume,
  skip,
  stop,
  leave,
  setVolume,
  removeFromQueue,
  clearQueue,
  shuffleQueue,
  getQueueInfo,
  buildPlayerPanel,
  updatePlayerPanel,
  handleInteraction,
  destroyQueue
};
