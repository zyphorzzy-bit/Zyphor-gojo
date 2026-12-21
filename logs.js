"use strict";

const { ChannelType, PermissionFlagsBits } = require("discord.js");
const storage = require("./storage");

const CHANNELS = {
  messages: "mensagens",
  members: "membros",
  moderation: "moderacao",
  server: "servidor",
  voice: "voz",
  security: "seguranca"
};

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.logs) server.logs = {
    enabled: false, categoryId: null, channels: {},
    ignoredChannels: [], retentionDays: 30, history: []
  };
  return server.logs;
}

async function configure(guildId, changes = {}) {
  const config = getConfig(guildId);
  if (typeof changes.enabled === "boolean") config.enabled = changes.enabled;
  if (changes.categoryId !== undefined) config.categoryId = changes.categoryId || null;
  if (changes.channels && typeof changes.channels === "object") config.channels = { ...config.channels, ...changes.channels };
  if (Array.isArray(changes.ignoredChannels)) config.ignoredChannels = [...new Set(changes.ignoredChannels.map(String))];
  if (changes.retentionDays !== undefined) {
    const days = Number(changes.retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("A retenção deve ficar entre 1 e 365 dias.");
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
  const overwrite = [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory] }];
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
    }
  }
  config.enabled = true;
  await storage.save();
  return config;
}

async function record(guildId, type, details = {}) {
  const config = getConfig(guildId);
  if (!config.enabled) return null;
  const entry = { id: Date.now() + "-" + Math.random().toString(36).slice(2, 8), type: String(type).slice(0, 80), details, timestamp: Date.now() };
  config.history.unshift(entry);
  config.history = config.history.slice(0, 3000);
  await storage.save();
  return entry;
}

async function publish(guild, type, content, details = {}) {
  const entry = await record(guild.id, type, details);
  if (!entry) return null;
  const config = getConfig(guild.id);
  const key = type.startsWith("security") ? "security" :
    ["message_delete", "message_edit"].includes(type) ? "messages" :
    ["member_join", "member_leave", "member_update"].includes(type) ? "members" :
    type.startsWith("voice") ? "voice" :
    ["channel_create", "channel_delete", "role_create", "role_delete"].includes(type) ? "server" : "moderation";
  const channel = guild.channels.cache.get(config.channels[key]);
  if (!channel?.isTextBased()) return entry;
  await channel.send({ content: String(content).slice(0, 1900), allowedMentions: { parse: [] } }).catch(error => console.error("[GOJO LOGS]", error));
  return entry;
}

function getHistory(guildId, options = {}) {
  const config = getConfig(guildId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
  return config.history.filter(entry => !options.type || entry.type === options.type).slice(0, limit);
}
async function clearHistory(guildId) { getConfig(guildId).history = []; await storage.save(); return true; }
function getChannel(guildId, type) { return getConfig(guildId).channels[type] || null; }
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
module.exports = { getConfig, configure, setupGuild, record, publish, getHistory, clearHistory, getChannel, cleanExpiredLogs };
