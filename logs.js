
const storage = require("./storage");

function createLog(type, details = {}) {
  const data = storage.getData();

  const entry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    timestamp: new Date().toISOString(),
    details
  };

  if (!Array.isArray(data.global.logs)) {
    data.global.logs = [];
  }

  data.global.logs.push(entry);

  if (data.global.logs.length > 5000) {
    data.global.logs.splice(
      0,
      data.global.logs.length - 5000
    );
  }

  return storage.save();
}

function createServerLog(guildId, type, details = {}) {
  if (!guildId) {
    throw new Error("guildId é obrigatório.");
  }

  const server = storage.getServer(guildId);

  if (!Array.isArray(server.logs)) {
    server.logs = [];
  }

  const entry = {
    id: `slog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    timestamp: new Date().toISOString(),
    details
  };

  server.logs.push(entry);

  if (server.logs.length > 2000) {
    server.logs.splice(0, server.logs.length - 2000);
  }

  return storage.save();
}

function getGlobalLogs(limit = 50) {
  const logs = storage.getData().global.logs || [];

  return logs.slice(-Math.max(1, limit)).reverse();
}

function getServerLogs(guildId, limit = 50) {
  const server = storage.getServer(guildId);
  const logs = server.logs || [];

  return logs.slice(-Math.max(1, limit)).reverse();
}

module.exports = {
  createLog,
  createServerLog,
  getGlobalLogs,
  getServerLogs
};
