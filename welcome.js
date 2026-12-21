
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
  server.welcome ??= {
    enabled: false,
    format: "v2",
    channelId: null,
    message: "Seja bem-vindo(a), {user}! Você é o membro {memberCount} de {server}!",
    image: null,
    title: "Boas-vindas!", author: "", footer: "", thumbnail: "", color: 0x22d3ee, fields: [], deleteAfterSeconds: 0,
    goodbyeEnabled: false,
    goodbyeFormat: "v2",
    goodbyeChannelId: null,
    goodbyeMessage: "{username} saiu do servidor. Sentiremos sua falta!",
    goodbyeImage: null,
    goodbyeTitle: "Até logo!", goodbyeDescription: "", goodbyeAuthor: "", goodbyeFooter: "", goodbyeThumbnail: "", goodbyeColor: 0x22d3ee, goodbyeFields: [], goodbyeDeleteAfterSeconds: 0
  };
  server.welcome.format ??= "v2";
  server.welcome.goodbyeFormat ??= server.welcome.format;
  const defaults = { title: "Boas-vindas!", author: "", footer: "", thumbnail: "", color: 0x22d3ee, fields: [], deleteAfterSeconds: 0, goodbyeTitle: "Até logo!", goodbyeDescription: "", goodbyeAuthor: "", goodbyeFooter: "", goodbyeThumbnail: "", goodbyeColor: 0x22d3ee, goodbyeFields: [], goodbyeDeleteAfterSeconds: 0 };
  for (const [key, value] of Object.entries(defaults)) if (server.welcome[key] === undefined) server.welcome[key] = value;
  return server.welcome;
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

function createWelcomeMessage(config, member, goodbye = false) {
  const p = goodbye ? "goodbye" : "";
  const read = key => config[p ? p + key[0].toUpperCase() + key.slice(1) : key];
  const fields = Array.isArray(read("fields")) ? read("fields") : [];
  return messageFormat.buildMessage({
    format: goodbye ? config.goodbyeFormat : config.format,
    title: formatMessage(read("title") || "", member),
    description: formatMessage(read("description") || read("message") || "", member),
    author: formatMessage(read("author") || "", member),
    footer: formatMessage(read("footer") || "", member),
    thumbnail: isValidImageUrl(read("thumbnail")) ? read("thumbnail") : null,
    image: isValidImageUrl(read("image")) ? read("image") : null,
    color: Number.isInteger(read("color")) ? read("color") : 0x22d3ee,
    fields: fields.map(f => ({ name: formatMessage(f.name || "", member), value: formatMessage(f.value || "", member), inline: Boolean(f.inline) })),
    allowedMentions: { parse: [], users: goodbye ? [] : [member.id], roles: [], repliedUser: false }
  });
}
function scheduleDelete(message, seconds) {
  const delay = Number(seconds);
  if (!Number.isFinite(delay) || delay <= 0) return;
  setTimeout(() => message.delete().catch(() => null), Math.min(604800, Math.max(1, Math.floor(delay))) * 1000);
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

    const sent = await channel.send(createWelcomeMessage(config, member, false));
    scheduleDelete(sent, config.deleteAfterSeconds);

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

    const sent = await channel.send(createWelcomeMessage(config, member, true));
    scheduleDelete(sent, config.goodbyeDeleteAfterSeconds);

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
    "message", "title", "author", "footer", "thumbnail", "color", "fields", "deleteAfterSeconds",
    "image",
    "goodbyeEnabled",
    "goodbyeChannelId",
    "goodbyeMessage", "goodbyeTitle", "goodbyeDescription", "goodbyeAuthor", "goodbyeFooter", "goodbyeThumbnail", "goodbyeColor", "goodbyeFields", "goodbyeDeleteAfterSeconds",
    "goodbyeImage", "format", "goodbyeFormat"
  ];

  for (const [key, value] of Object.entries(changes)) {
    if (!allowedFields.includes(key)) continue;
    if (key === "format" || key === "goodbyeFormat") {
      config[key] = messageFormat.normalizeFormat(value);
      continue;
    }

    if (
      ["enabled", "goodbyeEnabled"].includes(key) &&
      typeof value !== "boolean"
    ) {
      throw new Error(`Valor inválido para ${key}.`);
    }

    if (["message", "title", "author", "footer", "goodbyeMessage", "goodbyeTitle", "goodbyeDescription", "goodbyeAuthor", "goodbyeFooter"].includes(key) && (typeof value !== "string" || value.length > 4000)) throw new Error("Texto inválido para " + key + ".");
    if (["deleteAfterSeconds", "goodbyeDeleteAfterSeconds"].includes(key)) { const n = Number(value); if (!Number.isInteger(n) || n < 0 || n > 604800) throw new Error("Tempo inválido."); config[key] = n; continue; }
    if (["color", "goodbyeColor"].includes(key)) { const n = Number(value); if (!Number.isInteger(n) || n < 0 || n > 0xffffff) throw new Error("Cor inválida."); config[key] = n; continue; }
    if (["fields", "goodbyeFields"].includes(key)) { if (!Array.isArray(value) || value.length > 25 || value.some(f => !f || typeof f.name !== "string" || typeof f.value !== "string" || f.name.length > 256 || f.value.length > 1024)) throw new Error("Campos inválidos."); config[key] = value; continue; }
    if (["thumbnail", "goodbyeThumbnail"].includes(key) && value !== null && !isValidImageUrl(value)) throw new Error("URL de thumbnail inválida.");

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
