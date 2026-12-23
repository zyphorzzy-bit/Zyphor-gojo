
"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const storage = require("./storage");
const messageFormat = require("./message_format");
const CUSTOM_EMOJIS = require("./emojis");
const CUSTOM_EMOJIS = require("./emojis");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const EMOJIS = {
  festa: CUSTOM_EMOJIS.trofeu,
  certo: CUSTOM_EMOJIS.positivo,
  erro: CUSTOM_EMOJIS.alerta,
  alerta: CUSTOM_EMOJIS.alerta,
  load: CUSTOM_EMOJIS.raio
};use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const storage = require("./storage");
const messageFormat = require("./message_format");
const CUSTOM_EMOJIS = require("./emojis");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const EMOJIS = {
  festa: "<a:festaz:1581024782609162270>",
  certo: "<:certo:1580339742539522199>",
  erro: "<:erro:1580339754694611015>",
  alerta: "<:alerta:1580339737770721412>",
  load: "<a:load:1580345338219471051>"
};

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  server.giveaways ??= {
    active: {},
    history: {},
    counter: 0
  };

  server.giveaways.format ??= "v2";
  server.giveaways.active ??= {};
  server.giveaways.history ??= {};
  server.giveaways.counter ??= 0;

  return server.giveaways;
}

async function save() {
  return storage.save();
}

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function validImage(url) {
  return typeof url === "string" &&
    /^https:\/\/.+\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url);
}

function buildGiveawayComponents(giveaway) {
  const buttonRows = giveaway.status === "active"
    ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`gojo_giveaway_join:${giveaway.id}`)
          .setLabel("Participar")
          .setStyle(ButtonStyle.Success)
      )]
    : [];
  return messageFormat.buildMessage({
    format: giveaway.format || "v2",
    title: `${EMOJIS.festa} ${giveaway.title}`,
    description:
      `${giveaway.description || "Participe do sorteio!"}\n\n` +
      `**Prêmio:** ${giveaway.prize}\n` +
      `**Ganhadores:** ${giveaway.winnerCount}\n` +
      `**Participantes:** ${giveaway.participants.length}\n` +
      `**Encerramento:** <t:${Math.floor(giveaway.endsAt / 1000)}:F>\n` +
      `**Organizador:** <@${giveaway.hostId}>\n\n` +
      (giveaway.status === "active" ? "Clique no botão abaixo para participar." : "**SORTEIO ENCERRADO**"),
    image: giveaway.image && validImage(giveaway.image) ? giveaway.image : null,
    components: buttonRows,
    allowedMentions: { parse: [] }
  });
}

async function publishGiveaway(guild, channelId, options) {
  const config = getConfig(guild.id);

  const title = String(options.title || "").trim();
  const prize = String(options.prize || "").trim();
  const description = String(options.description || "").trim();
  const winnerCount = Number(options.winnerCount || 1);
  const duration = Number(options.duration);

  if (!title || title.length > 150) {
    throw new Error("O título precisa ter entre 1 e 150 caracteres.");
  }

  if (!prize || prize.length > 300) {
    throw new Error("O prêmio precisa ter entre 1 e 300 caracteres.");
  }

  if (!Number.isInteger(winnerCount) ||
      winnerCount < 1 ||
      winnerCount > 20) {
    throw new Error("A quantidade de ganhadores deve ser de 1 a 20.");
  }

  if (!Number.isFinite(duration) ||
      duration < 60000 ||
      duration > 30 * 24 * 60 * 60 * 1000) {
    throw new Error("A duração deve ser entre 1 minuto e 30 dias.");
  }

  if (options.image && !validImage(options.image)) {
    throw new Error("A imagem precisa ser uma URL HTTPS válida.");
  }

  const channel = await guild.channels.fetch(channelId);

  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal de sorteio inválido.");
  }

  const id = createId();

  const giveaway = {
    id,
    guildId: guild.id,
    channelId: channel.id,
    messageId: null,
    hostId: options.hostId,
    title,
    description,
    prize,
    image: options.image || null,
    winnerCount,
    duration,
    createdAt: Date.now(),
    endsAt: Date.now() + duration,
    participants: [],
    winners: [],
    status: "active",
    format: config.format || "v2"
  };

  config.counter++;
  config.active[id] = giveaway;

  const message = await channel.send(
    buildGiveawayComponents(giveaway)
  );

  giveaway.messageId = message.id;

  await save();

  return giveaway;
}

async function joinGiveaway(interaction, giveawayId) {
  const config = getConfig(interaction.guild.id);
  const giveaway = config.active[giveawayId];

  if (!giveaway || giveaway.status !== "active") {
    return interaction.reply({
      content: `${EMOJIS.erro} Esse sorteio não está mais ativo.`,
      flags: EPHEMERAL
    });
  }

  if (Date.now() >= giveaway.endsAt) {
    await endGiveaway(interaction.guild, giveawayId);

    return interaction.reply({
      content: "O prazo desse sorteio já terminou.",
      flags: EPHEMERAL
    });
  }

  const userId = interaction.user.id;
  const index = giveaway.participants.indexOf(userId);

  if (index !== -1) {
    giveaway.participants.splice(index, 1);

    await save();
    await refreshGiveaway(interaction.guild, giveaway);

    return interaction.reply({
      content: "Sua participação foi cancelada.",
      flags: EPHEMERAL
    });
  }

  giveaway.participants.push(userId);

  await save();
  await refreshGiveaway(interaction.guild, giveaway);

  return interaction.reply({
    content: `${EMOJIS.certo} Você está participando do sorteio!`,
    flags: EPHEMERAL
  });
}

async function refreshGiveaway(guild, giveaway) {
  const channel = await guild.channels
    .fetch(giveaway.channelId)
    .catch(() => null);

  if (!channel) return;

  const message = await channel.messages
    .fetch(giveaway.messageId)
    .catch(() => null);

  if (!message) return;

  await message.edit(
    buildGiveawayComponents(giveaway)
  ).catch(console.error);
}

function chooseWinners(participants, amount) {
  const pool = [...participants];
  const winners = [];

  while (pool.length && winners.length < amount) {
    const index = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(index, 1)[0]);
  }

  return winners;
}

async function endGiveaway(guild, giveawayId, options = {}) {
  const config = getConfig(guild.id);
  const giveaway = config.active[giveawayId];

  if (!giveaway || giveaway.status !== "active") {
    return null;
  }

  giveaway.status = "ended";
  giveaway.endedAt = Date.now();

  giveaway.winners = options.winners
    ? [...new Set(options.winners)].filter(id =>
        giveaway.participants.includes(id)
      ).slice(0, giveaway.winnerCount)
    : chooseWinners(
        giveaway.participants,
        giveaway.winnerCount
      );

  const channel = await guild.channels
    .fetch(giveaway.channelId)
    .catch(() => null);

  const message = await channel?.messages
    ?.fetch(giveaway.messageId)
    .catch(() => null);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJIS.festa} Sorteio encerrado!\n` +
        `**${giveaway.title}**\n\n` +
        `**Prêmio:** ${giveaway.prize}\n` +
        `**Participantes:** ${giveaway.participants.length}\n` +
        `**Ganhadores:**\n` +
        (giveaway.winners.length
          ? giveaway.winners.map(id => `<@${id}>`).join("\n")
          : "Nenhum participante elegível.")
      )
    );

  if (giveaway.image && validImage(giveaway.image)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(giveaway.image)
      )
    );
  }

  if (message) {
    await message.edit({
      flags: V2,
      components: [container],
      allowedMentions: {
        users: giveaway.winners,
        parse: []
      }
    }).catch(console.error);
  }

  giveaway.status = "ended";
  config.history[giveawayId] = giveaway;
  delete config.active[giveawayId];

  await save();

  if (channel && giveaway.winners.length) {
    await channel.send({
      content: `Parabéns ${giveaway.winners.map(id => `<@${id}>`).join(", ")}!`,
      allowedMentions: {
        users: giveaway.winners,
        parse: []
      }
    }).catch(() => null);
  }

  return giveaway;
}

async function rerollGiveaway(guild, giveawayId) {
  const config = getConfig(guild.id);
  const giveaway = config.history[giveawayId];

  if (!giveaway) {
    throw new Error("Sorteio não encontrado no histórico.");
  }

  const previous = new Set(giveaway.winners);
  const available = giveaway.participants.filter(
    id => !previous.has(id)
  );

  if (!available.length) {
    throw new Error("Não existem outros participantes para sortear.");
  }

  const winners = chooseWinners(
    available,
    giveaway.winnerCount
  );

  giveaway.winners = winners;
  giveaway.rerolledAt = Date.now();

  await save();

  const channel = await guild.channels
    .fetch(giveaway.channelId)
    .catch(() => null);

  if (channel) {
    await channel.send({
      content:
        `**Novo resultado de ${giveaway.title}:**\n` +
        winners.map(id => `<@${id}>`).join(", "),
      allowedMentions: {
        users: winners,
        parse: []
      }
    });
  }

  return winners;
}

async function checkExpiredGiveaways(client) {
  for (const guild of client.guilds.cache.values()) {
    const config = getConfig(guild.id);

    const expired = Object.values(config.active).filter(
      giveaway =>
        giveaway.status === "active" &&
        giveaway.endsAt <= Date.now()
    );

    for (const giveaway of expired) {
      await endGiveaway(guild, giveaway.id).catch(error => {
        console.error("[GOJO GIVEAWAY]", error);
      });
    }
  }
}

async function handleInteraction(interaction) {
  if (!interaction.isButton() || !interaction.guild) {
    return false;
  }

  if (!interaction.customId.startsWith("gojo_giveaway_join:")) {
    return false;
  }

  const giveawayId = interaction.customId.split(":")[1];

  try {
    await joinGiveaway(interaction, giveawayId);
  } catch (error) {
    console.error("[GOJO GIVEAWAY]", error);

    const response = {
      content: `${EMOJIS.erro} Não consegui registrar sua participação.`,
      flags: EPHEMERAL
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }
  }

  return true;
}

module.exports = {
  getConfig,
  publishGiveaway,
  joinGiveaway,
  endGiveaway,
  rerollGiveaway,
  checkExpiredGiveaways,
  handleInteraction,
  buildGiveawayComponents
};
