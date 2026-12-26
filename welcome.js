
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
    titleEnabled: true, descriptionEnabled: true, authorEnabled: true, thumbnailEnabled: true, imageEnabled: true, footerEnabled: true, fieldsEnabled: true,
    goodbyeTitleEnabled: true, goodbyeDescriptionEnabled: true, goodbyeAuthorEnabled: true, goodbyeThumbnailEnabled: true, goodbyeImageEnabled: true, goodbyeFooterEnabled: true, goodbyeFieldsEnabled: true,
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
  const defaults = { titleEnabled: true, descriptionEnabled: true, authorEnabled: true, thumbnailEnabled: true, imageEnabled: true, footerEnabled: true, fieldsEnabled: true, goodbyeTitleEnabled: true, goodbyeDescriptionEnabled: true, goodbyeAuthorEnabled: true, goodbyeThumbnailEnabled: true, goodbyeImageEnabled: true, goodbyeFooterEnabled: true, goodbyeFieldsEnabled: true, title: "Boas-vindas!", author: "", footer: "", thumbnail: "", color: 0x22d3ee, fields: [], deleteAfterSeconds: 0, goodbyeTitle: "Até logo!", goodbyeDescription: "", goodbyeAuthor: "", goodbyeFooter: "", goodbyeThumbnail: "", goodbyeColor: 0x22d3ee, goodbyeFields: [], goodbyeDeleteAfterSeconds: 0 };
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
  if (typeof value !== "string" || !value.trim()) return false;

  try {
    const url = new URL(value.trim());
    // Discord and common image CDNs often use signed URLs without a file
    // extension, so validate the secure URL shape instead of its pathname.
    return url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443");
  } catch {
    return false;
  }
}

function createWelcomeMessage(config, member, goodbye = false) {
  const p = goodbye ? "goodbye" : "";
  const read = key => config[p ? p + key[0].toUpperCase() + key.slice(1) : key];
  const fields = config[goodbye ? "goodbyeFieldsEnabled" : "fieldsEnabled"] === false ? [] : (Array.isArray(read("fields")) ? read("fields") : []);
  return messageFormat.buildMessage({
    format: goodbye ? config.goodbyeFormat : config.format,
    title: config[goodbye ? "goodbyeTitleEnabled" : "titleEnabled"] === false ? "" : formatMessage(read("title") || "", member),
    description: config[goodbye ? "goodbyeDescriptionEnabled" : "descriptionEnabled"] === false ? "" : formatMessage(read("description") || read("message") || "", member),
    author: config[goodbye ? "goodbyeAuthorEnabled" : "authorEnabled"] === false ? "" : formatMessage(read("author") || "", member),
    footer: config[goodbye ? "goodbyeFooterEnabled" : "footerEnabled"] === false ? "" : formatMessage(read("footer") || "", member),
    thumbnail: config[goodbye ? "goodbyeThumbnailEnabled" : "thumbnailEnabled"] === false ? null : (isValidImageUrl(read("thumbnail")) ? read("thumbnail") : null),
    image: config[goodbye ? "goodbyeImageEnabled" : "imageEnabled"] === false ? null : (isValidImageUrl(read("image")) ? read("image") : null),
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
    "goodbyeImage", "format", "goodbyeFormat",
    "titleEnabled", "descriptionEnabled", "authorEnabled", "thumbnailEnabled", "imageEnabled", "footerEnabled", "fieldsEnabled",
    "goodbyeTitleEnabled", "goodbyeDescriptionEnabled", "goodbyeAuthorEnabled", "goodbyeThumbnailEnabled", "goodbyeImageEnabled", "goodbyeFooterEnabled", "goodbyeFieldsEnabled"
  ];

  for (const [key, value] of Object.entries(changes)) {
    if (!allowedFields.includes(key)) continue;
    if (key === "format" || key === "goodbyeFormat") {
      config[key] = messageFormat.normalizeFormat(value);
      continue;
    }

    if (/^(goodbye)?(Title|Description|Author|Thumbnail|Image|Footer|Fields)Enabled$/.test(key) && typeof value !== "boolean") throw new Error("Opção inválida para " + key + ".");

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
    if (["thumbnail", "goodbyeThumbnail", "image", "goodbyeImage"].includes(key)) {
      // Se o recurso estiver desativado, descarta o valor antigo sem validar a URL.
      const featureDisabled =
        (key === "thumbnail" && changes.thumbnailEnabled === false) ||
        (key === "goodbyeThumbnail" && changes.goodbyeThumbnailEnabled === false) ||
        (key === "image" && changes.imageEnabled === false) ||
        (key === "goodbyeImage" && changes.goodbyeImageEnabled === false);
      const normalizedUrl = featureDisabled || value == null || (typeof value === "string" && !value.trim())
        ? null
        : String(value).trim();
      if (normalizedUrl !== null && !isValidImageUrl(normalizedUrl)) {
        throw new Error(
          ["thumbnail", "goodbyeThumbnail"].includes(key)
            ? "URL de thumbnail inválida."
            : `URL de imagem inválida para ${key}.`
        );
      }
      config[key] = normalizedUrl;
      continue;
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
