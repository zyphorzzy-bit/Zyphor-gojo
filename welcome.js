
const {
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags
} = require("discord.js");

const storage = require("./storage");
const logs = require("./logs");
const messageFormat = require("./message_format");

function getWelcomeConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.welcome) {
    server.welcome = {
      enabled: false,\n      format: "v2",\n      goodbyeFormat: "v2",
      channelId: null,
      message: "Seja bem-vindo(a), {user}! Você é o membro {memberCount} de {server}!",
      image: null,
      goodbyeEnabled: false,
      goodbyeChannelId: null,
      goodbyeMessage: "{username} saiu do servidor. Sentiremos sua falta!",
      goodbyeImage: null
    };
  }

  server.welcome.format ??= "v2";\n  server.welcome.goodbyeFormat ??= server.welcome.format;\n  return server.welcome;
}

function formatMessage(template, member) {
  return String(template || "")
    .replaceAll("{user}", `<@${member.id}>`)
    .replaceAll("{username}", member.user.username)
    .replaceAll("{server}", member.guild.name)
    .replaceAll("{memberCount}", String(member.guild.memberCount))
    .replaceAll("{userId}", member.id);
}

function isValidImageUrl(value) {
  if (!value) return false;

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url.href)
    );
  } catch {
    return false;
  }
}

function createWelcomeMessage(text, imageUrl) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(text)
    );

  if (imageUrl && isValidImageUrl(imageUrl)) {
    const gallery = new MediaGalleryBuilder()
      .addItems(
        new MediaGalleryItemBuilder().setURL(imageUrl)
      );

    container.addMediaGalleryComponents(gallery);
  }

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: {
      parse: [],
      users: [],
      roles: [],
      repliedUser: false
    }
  };
}

async function sendWelcome(member) {
  if (!member.guild) return;

  const config = getWelcomeConfig(member.guild.id);

  if (!config.enabled || !config.channelId) return;

  try {
    const channel = await member.guild.channels.fetch(
      config.channelId
    );

    if (!channel || !channel.isTextBased() || !channel.send) {
      throw new Error("Canal de boas-vindas inválido.");
    }

    const text = formatMessage(config.message, member);

    const payload = createWelcomeMessage(
      text,
      config.image
    );

    payload.allowedMentions.users = [member.id];

    await channel.send(payload);

    await logs.createServerLog(
      member.guild.id,
      "welcome_sent",
      {
        userId: member.id,
        channelId: channel.id
      }
    );

    return true;
  } catch (error) {
    console.error("[WELCOME] Erro ao enviar boas-vindas:", error);

    await logs.createServerLog(
      member.guild.id,
      "welcome_error",
      {
        userId: member.id,
        error: error.message
      }
    ).catch(() => {});

    return false;
  }
}

async function sendGoodbye(member) {
  if (!member.guild) return;

  const config = getWelcomeConfig(member.guild.id);

  if (!config.goodbyeEnabled || !config.goodbyeChannelId) return;

  try {
    const channel = await member.guild.channels.fetch(
      config.goodbyeChannelId
    );

    if (!channel || !channel.isTextBased() || !channel.send) {
      throw new Error("Canal de despedida inválido.");
    }

    const text = formatMessage(
      config.goodbyeMessage,
      member
    );

    await channel.send(
      createWelcomeMessage(text, config.goodbyeImage, config.goodbyeFormat)
    );

    await logs.createServerLog(
      member.guild.id,
      "goodbye_sent",
      {
        userId: member.id,
        channelId: channel.id
      }
    );

    return true;
  } catch (error) {
    console.error("[WELCOME] Erro ao enviar despedida:", error);

    await logs.createServerLog(
      member.guild.id,
      "goodbye_error",
      {
        userId: member.id,
        error: error.message
      }
    ).catch(() => {});

    return false;
  }
}

async function updateWelcomeConfig(guildId, changes) {
  const config = getWelcomeConfig(guildId);

  const allowedFields = [
    "enabled",
    "channelId",
    "message",
    "image",
    "goodbyeEnabled",
    "goodbyeChannelId",
    "goodbyeMessage",
    "goodbyeImage"
  ];

  for (const [key, value] of Object.entries(changes)) {
    if (!allowedFields.includes(key)) continue;\n    if (key === "format" || key === "goodbyeFormat") { config[key] = messageFormat.normalizeFormat(value); continue; }

    if (
      ["enabled", "goodbyeEnabled"].includes(key) &&
      typeof value !== "boolean"
    ) {
      throw new Error(`Valor inválido para ${key}.`);
    }

    if (
      ["message", "goodbyeMessage"].includes(key) &&
      (typeof value !== "string" || value.length > 1800)
    ) {
      throw new Error(`Mensagem inválida para ${key}.`);
    }

    if (
      ["image", "goodbyeImage"].includes(key) &&
      value !== null &&
      !isValidImageUrl(value)
    ) {
      throw new Error(`URL de imagem inválida para ${key}.`);
    }

    config[key] = value;
  }

  await storage.save();

  return config;
}

module.exports = {
  getWelcomeConfig,
  updateWelcomeConfig,
  sendWelcome,
  sendGoodbye
};
