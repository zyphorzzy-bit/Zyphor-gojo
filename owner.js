
const storage = require("./storage");
const { OWNER_ID } = require("./config");

function isOwner(userId) {
  return String(userId) === String(OWNER_ID);
}

function getGlobal() {
  const data = storage.getData();

  if (!data.global) {
    data.global = {
      maintenance: false,
      settings: {},
      logs: []
    };
  }

  if (!data.global.settings) data.global.settings = {};
  if (!Array.isArray(data.global.logs)) data.global.logs = [];

  return data.global;
}

async function saveGlobal() {
  await storage.save();
  return getGlobal();
}

async function setMaintenance(userId, enabled, reason = "") {
  if (!isOwner(userId)) {
    throw new Error("Você não tem permissão para executar essa ação.");
  }

  const global = getGlobal();

  global.maintenance = Boolean(enabled);
  global.maintenanceInfo = enabled
    ? {
        reason: String(reason).slice(0, 500),
        enabledAt: Date.now(),
        enabledBy: String(userId)
      }
    : null;

  await saveGlobal();

  return {
    enabled: global.maintenance,
    info: global.maintenanceInfo
  };
}

function isMaintenanceEnabled() {
  return Boolean(getGlobal().maintenance);
}

function getMaintenanceInfo() {
  return getGlobal().maintenanceInfo || null;
}

async function setGlobalSetting(userId, key, value) {
  if (!isOwner(userId)) {
    throw new Error("Apenas o dono global pode alterar isso.");
  }

  if (typeof key !== "string" || !key.trim()) {
    throw new Error("Nome da configuração inválido.");
  }

  const global = getGlobal();
  global.settings[key.trim()] = value;

  await saveGlobal();

  return {
    key: key.trim(),
    value
  };
}

function getGlobalSetting(key, fallback = null) {
  const global = getGlobal();

  return Object.prototype.hasOwnProperty.call(global.settings, key)
    ? global.settings[key]
    : fallback;
}

async function removeGlobalSetting(userId, key) {
  if (!isOwner(userId)) {
    throw new Error("Apenas o dono global pode executar isso.");
  }

  const global = getGlobal();
  delete global.settings[key];

  await saveGlobal();

  return true;
}

function getGlobalStats() {
  const data = storage.getData();

  const servers = data.servers || {};
  const users = data.users || {};
  const orders = data.orders || {};
  const payments = data.payments || {};
  const licenses = data.licenses || {};

  return {
    servers: Object.keys(servers).length,
    users: Object.keys(users).length,
    orders: Object.keys(orders).length,
    payments: Object.keys(payments).length,
    licenses: Object.keys(licenses).length,
    maintenance: Boolean(getGlobal().maintenance)
  };
}

function getRegisteredServers() {
  const data = storage.getData();

  return Object.entries(data.servers || {}).map(([guildId, server]) => ({
    guildId,
    name: server.name || "Servidor sem nome",
    configured: Boolean(server.config),
    createdAt: server.createdAt || null
  }));
}

async function addOwnerLog(userId, action, details = {}) {
  if (!isOwner(userId)) {
    throw new Error("Apenas o dono global pode registrar ações administrativas.");
  }

  const global = getGlobal();

  global.logs.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId: String(userId),
    action: String(action).slice(0, 100),
    details,
    timestamp: Date.now()
  });

  global.logs = global.logs.slice(0, 1000);

  await saveGlobal();

  return global.logs[0];
}

function getOwnerLogs(limit = 50) {
  const global = getGlobal();

  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  return global.logs.slice(0, safeLimit);
}

function getOwnerStatus(userId) {
  if (!isOwner(userId)) {
    return {
      authorized: false
    };
  }

  return {
    authorized: true,
    maintenance: isMaintenanceEnabled(),
    maintenanceInfo: getMaintenanceInfo(),
    stats: getGlobalStats(),
    settings: getGlobal().settings
  };
}

module.exports = {
  isOwner,
  getGlobal,
  setMaintenance,
  isMaintenanceEnabled,
  getMaintenanceInfo,
  setGlobalSetting,
  getGlobalSetting,
  removeGlobalSetting,
  getGlobalStats,
  getRegisteredServers,
  addOwnerLog,
  getOwnerLogs,
  getOwnerStatus
};
