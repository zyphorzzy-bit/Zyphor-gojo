
"use strict";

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
    selfDeaf: true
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
    idleTimer: null
  };

  connection.subscribe(player);

  player.on(AudioPlayerStatus.Idle, () => {
    if (queue.destroyed) return;

    queue.playing = false;
    queue.current = null;

    playNext(guildId).catch(console.error);
  });

  player.on("error", error => {
    console.error("[GOJO MUSIC] Erro no player:", error);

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

  if (play.yt_validate(input) === "video") {
    const info = await play.video_basic_info(input);

    results = [{
      title: info.video_details.title,
      url: info.video_details.url,
      duration: info.video_details.durationRaw,
      thumbnail: info.video_details.thumbnails?.[0]?.url,
      source: "youtube"
    }];
  } else {
    results = await play.search(input, {
      limit: 1
    });

    results = results.map(song => ({
      title: song.title,
      url: song.url,
      duration: song.durationRaw,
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

  if (!queue.playing && !queue.current) {
    await playNext(guildId);
  }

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
    return null;
  }

  try {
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
    queue.playing = true;

    queue.player.play(resource);

    return song;
  } catch (error) {
    console.error("[GOJO MUSIC] Falha ao reproduzir:", error);

    queue.current = null;
    queue.playing = false;

    return playNext(guildId);
  }
}

function pause(guildId) {
  const queue = getQueue(guildId);

  if (!queue || !queue.playing) {
    throw new Error("Não existe música tocando.");
  }

  queue.player.pause();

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

  return queue.songs.splice(index, 1)[0];
}

function clearQueue(guildId) {
  const queue = getQueue(guildId);

  if (!queue) {
    throw new Error("Não existe uma fila ativa.");
  }

  queue.songs = [];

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

function destroyQueue(guildId) {
  const queue = getQueue(guildId);

  if (!queue) return false;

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
  destroyQueue
};
