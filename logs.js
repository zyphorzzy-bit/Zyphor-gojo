"use strict";

const { ChannelType, PermissionFlagsBits, EmbedBuilder } = require("discord.js");
const storage = require("./storage");

const CHANNELS = {
  messages: "mensagens",
  members: "membros",
  moderation: "moderacao",
  server: "servidor",
  voice: "voz",
  security: "seguranca"
};

const EVENT_LABELS = {
  message_delete: "Mensagem apagada", message_edit: "Mensagem editada",
  member_join: "Membro entrou", member_leave: "Membro saiu", member_update: "Membro atualizado",
  moderation_ban: "Banimento", moderation_kick: "Expulsão", moderation_timeout: "Timeout",
  moderation_mute: "Silenciamento", moderation_warn: "Advertência", moderation_purge: "Limpeza de mensagens",
  security_blocked_word: "Filtro de palavras", security_spam: "Anti-spam", security_link: "Link bloqueado",
  welcome_sent: "Boas-vindas enviadas", goodbye_sent: "Despedida enviada"
};
const DEFAULT_TYPES = {
  messages: true,
  members: true,
  moderation: true,
  server: true,
  voice: true,
  security: true
};

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.logs || typeof server.logs !== "object") {
    server.logs = {
      enabled: false,
      categoryId: null,
      channels: {},
      createdChannels: [],
      enabledTypes: { ...DEFAULT_TYPES },
      accessRoleIds: [],
      ignoredChannels: [],
      retentionDays: 30,
      history: []
    };
  }
  const config = server.logs;
  config.channels ||= {};
  if (!Array.isArray(config.createdChannels)) config.createdChannels = Object.values(config.channels).filter(Boolean);
  config.enabledTypes = { ...DEFAULT_TYPES, ...(config.enabledTypes || {}) };
  config.accessRoleIds = Array.isArray(config.accessRoleIds) ? config.accessRoleIds : [];
  config.ignoredChannels = Array.isArray(config.ignoredChannels) ? config.ignoredChannels : [];
  config.history = Array.isArray(config.history) ? config.history : [];
  return config;
}

async function configure(guildId, changes = {}) {
  const config = getConfig(guildId);
  if (typeof changes.enabled === "boolean") config.enabled = changes.enabled;
  if (changes.channels && typeof changes.channels === "object") {
    for (const [key, id] of Object.entries(changes.channels)) {
      if (!Object.prototype.hasOwnProperty.call(CHANNELS, key) || typeof id !== "string") throw new Error("Canal de log inválido.");
      config.channels[key] = id;
    }
  }
  if (changes.enabledTypes && typeof changes.enabledTypes === "object") {
    for (const [key, value] of Object.entries(changes.enabledTypes)) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_TYPES, key) || typeof value !== "boolean") {
        throw new Error("Tipo de log inválido.");
      }
      config.enabledTypes[key] = value;
    }
  }
  if (Array.isArray(changes.accessRoleIds)) {
    config.accessRoleIds = [...new Set(changes.accessRoleIds.map(String))];
  }
  if (Array.isArray(changes.ignoredChannels)) {
    config.ignoredChannels = [...new Set(changes.ignoredChannels.map(String))];
  }
  if (changes.retentionDays !== undefined) {
    const days = Number(changes.retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new Error("A retenção deve ficar entre 1 e 365 dias.");
    }
    config.retentionDays = days;
  }
  await storage.save();
  return config;
}

async function setupGuild(guild) {
  if (!guild?.channels) throw new Error("Servidor inválido.");
  const config = getConfig(guild.id);
  let category = config.categoryId ? guild.channels.cache.get(config.categoryId) : null;
  if (!category) {
    category = await guild.channels.create({
      name: "logs・ZYPhor",
      type: ChannelType.GuildCategory,
      reason: "Configuração automática dos logs do Gojo"
    });
    config.categoryId = category.id;
  }
  const me = guild.members.me || await guild.members.fetchMe();
  const overwrite = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory] },
    ...config.accessRoleIds.filter(id => guild.roles.cache.has(id)).map(id => ({
      id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
    }))
  ];
  const serverPermissions = storage.getServer(guild.id).permissions || {};
  const managerRoleId = serverPermissions.managerRoleId;
  const managerUserId = serverPermissions.managerUserId;
  if (managerRoleId && guild.roles.cache.has(managerRoleId) && !overwrite.some(item => item.id === managerRoleId)) {
    overwrite.push({ id: managerRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] });
  }
  if (managerUserId && !overwrite.some(item => item.id === managerUserId)) {
    overwrite.push({ id: managerUserId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] });
  }

  for (const [key, name] of Object.entries(CHANNELS)) {
    let channel = config.channels[key] ? guild.channels.cache.get(config.channels[key]) : null;
    if (!channel) {
      channel = await guild.channels.create({
        name: "🗄・logs・" + name,
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: overwrite,
        reason: "Criação automática dos canais de logs do Gojo"
      });
      config.channels[key] = channel.id;
      if (!config.createdChannels.includes(channel.id)) config.createdChannels.push(channel.id);
    } else if (config.createdChannels.includes(channel.id)) {
      await channel.permissionOverwrites.set(overwrite).catch(() => null);
      if (channel.parentId !== category.id) await channel.setParent(category.id).catch(() => null);
    }
  }
  config.enabled = true;
  await storage.save();
  return config;
}

function typeForEvent(type) {
  if (String(type).startsWith("security")) return "security";
  if (["message_delete", "message_edit"].includes(type)) return "messages";
  if (["member_join", "member_leave", "member_update", "welcome_sent", "goodbye_sent", "welcome_error", "goodbye_error"].includes(type)) return "members";
  if (String(type).startsWith("voice")) return "voice";
  if (["channel_create", "channel_delete", "role_create", "role_delete", "guild_update", "emoji_update", "sticker_update"].includes(type)) return "server";
  if (String(type).startsWith("moderation_")) return "moderation";
  return "server";
}

async function record(guildId, type, details = {}) {
  const config = getConfig(guildId);
  const group = typeForEvent(type);
  if (!config.enabled || config.enabledTypes[group] === false) return null;
  const entry = {
    id: Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    type: String(type).slice(0, 80),
    details,
    timestamp: Date.now()
  };
  config.history.unshift(entry);
  config.history = config.history.slice(0, 3000);
  await storage.save();

  // Todo registro interno também é publicado no canal correspondente.
  const guild = global.client?.guilds?.cache?.get(String(guildId));
  const channelId = config.channels[group];
  const channel = guild && channelId && !config.ignoredChannels.includes(channelId)
    ? guild.channels.cache.get(channelId)
    : null;
  if (channel?.type === ChannelType.GuildForum || channel?.type === ChannelType.GuildMedia) {
    const label = EVENT_LABELS[type] || String(type).replace(/[_-]+/g, " ");
    const supplied = details && typeof details._content === "string" ? details._content : "";
    const safeDetails = Object.entries(details || {}).filter(([key, value]) => key !== "_content" && value !== undefined && value !== null && typeof value !== "object").slice(0, 12).map(([key, value]) => `**${key}:** ${String(value).slice(0, 300)}`).join("\n");
    const embed = new EmbedBuilder().setColor(String(type).startsWith("moderation_") ? 0xE05D5D : String(type).startsWith("security") ? 0xE5A63B : 0x22C7D8).setAuthor({ name: "ZYPhor • Central de Registros", iconURL: guild.iconURL?.({ size: 128 }) || undefined }).setTitle(label).setDescription((supplied || safeDetails || "Evento registrado.").slice(0, 3800)).setFooter({ text: `Gojo Logs • ${guild.name}` }).setTimestamp(new Date(entry.timestamp));
    await channel.threads.create({ name: `${label} • ${new Date(entry.timestamp).toLocaleString("pt-BR")}`.slice(0, 100), message: { embeds: [embed], allowedMentions: { parse: [] } }, reason: "Registro automático do Gojo" }).catch(error => console.error("[GOJO LOGS FORUM]", error));
  } else if (channel?.isTextBased()) {
    const label = EVENT_LABELS[type] || String(type).replace(/[_-]+/g, " ").replace(/\\b\\w/g, letter => letter.toUpperCase());
    const supplied = details && typeof details._content === "string" ? details._content : "";
    const safeDetails = Object.entries(details || {})
      .filter(([key, value]) => key !== "_content" && value !== undefined && value !== null && typeof value !== "object")
      .slice(0, 12)
      .map(([key, value]) => `**${key}:** ${String(value).slice(0, 300)}`)
      .join("\\n");
    const embed = new EmbedBuilder()
      .setColor(String(type).startsWith("moderation_") ? 0xE05D5D : String(type).startsWith("security") ? 0xE5A63B : 0x22C7D8)
      .setAuthor({ name: "ZYPhor • Central de Registros", iconURL: guild.iconURL?.({ size: 128 }) || undefined })
      .setTitle(label)
      .setDescription((supplied || safeDetails || "Evento registrado.").slice(0, 3800))
      .setFooter({ text: `Gojo Logs • ${guild.name}` })
      .setTimestamp(new Date(entry.timestamp));
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } })
      .catch(error => console.error("[GOJO LOGS]", error));
  }
  return entry;
}

async function publish(guild, type, content, details = {}) {
  return record(guild.id, type, { ...details, _content: String(content).slice(0, 3800) });
}

function getHistory(guildId, options = {}) {
  const config = getConfig(guildId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
  return config.history
    .filter(entry => !options.type || entry.type === options.type)
    .slice(0, limit);
}

async function clearHistory(guildId) {
  getConfig(guildId).history = [];
  await storage.save();
  return true;
}

function getChannel(guildId, type) {
  return getConfig(guildId).channels[type] || null;
}

async function cleanExpiredLogs() {
  const now = Date.now();
  for (const server of Object.values(storage.getData().servers || {})) {
    const cfg = server?.logs;
    if (!cfg || !Array.isArray(cfg.history)) continue;
    const cutoff = now - Math.max(1, Number(cfg.retentionDays) || 30) * 86400000;
    cfg.history = cfg.history.filter(entry => Number(entry.timestamp) >= cutoff);
  }
  await storage.save();
}

module.exports = {
  getConfig,
  configure,
  setupGuild,
  record,
  publish,
  getHistory,
  clearHistory,
  getChannel,
  cleanExpiredLogs,
  createServerLog: async (guildId, type, details = {}) => record(guildId, type, details)
};
