
"use strict";

const storage = require("./storage");

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.logs) {
    server.logs = {
      enabled: true,
      categoryId: null,
      channels: {},
      ignoredChannels: [],
      retentionDays: 30,
      history: []
    };
  }

  return server.logs;
}

async function configure(guildId, changes = {}) {
  const config = getConfig(guildId);

  if (typeof changes.enabled === "boolean") {
    config.enabled = changes.enabled;
  }

  if (changes.categoryId !== undefined) {
    config.categoryId = changes.categoryId || null;
  }

  if (changes.channels && typeof changes.channels === "object") {
    config.channels = {
      ...config.channels,
      ...changes.channels
    };
  }

  if (Array.isArray(changes.ignoredChannels)) {
    config.ignoredChannels = [
      ...new Set(changes.ignoredChannels.map(String))
    ];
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

async function record(guildId, type, details = {}) {
  const config = getConfig(guildId);

  if (!config.enabled) return null;

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: String(type).slice(0, 80),
    details,
    timestamp: Date.now()
  };

  config.history.unshift(entry);
  config.history = config.history.slice(0, 3000);

  await storage.save();
  return entry;
}

async function createServerLog(guildId, type, details = {}) {
  return record(guildId, type, details);
}

function getHistory(guildId, options = {}) {
  const config = getConfig(guildId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));

  return config.history
    .filter(entry => !options.type || entry.type === options.type)
    .slice(0, limit);
}

async function clearHistory(guildId) {
  const config = getConfig(guildId);
  config.history = [];

  await storage.save();
  return true;
}

function getChannel(guildId, type) {
  return getConfig(guildId).channels[type] || null;
}

async function cleanExpiredLogs() {
  const data = storage.getData();
  const now = Date.now();

  for (const server of Object.values(data.servers || {})) {
    const config = server?.logs;

    if (!config || !Array.isArray(config.history)) continue;

    const retention = Math.max(
      1,
      Number(config.retentionDays) || 30
    );

    const cutoff = now - retention * 86400000;

    config.history = config.history.filter(
      entry => Number(entry.timestamp) >= cutoff
    );
  }

  await storage.save();
}

module.exports = {
  getConfig,
  configure,
  record,
  createServerLog,
  getHistory,
  clearHistory,
  getChannel,
  cleanExpiredLogs
};
