
"use strict";

const crypto = require("crypto");
const storage = require("./storage");

function getVIPDatabase(guildId) {
  if (!guildId) {
    throw new Error("Servidor não identificado.");
  }

  const server = storage.getServer(guildId);

  if (!server.vip) {
    server.vip = {
      enabled: true,
      roleId: null,
      subscribers: {},
      history: [],
      settings: {
        defaultDurationDays: 30,
        notifyBeforeExpiration: true
      }
    };
  }

  server.vip.subscribers ||= {};
  server.vip.history ||= [];
  server.vip.settings ||= {};

  return server.vip;
}

function createId() {
  return crypto.randomBytes(12).toString("hex");
}

function calculateExpiration(days) {
  const duration = Number(days);

  if (!Number.isFinite(duration) || duration <= 0 || duration > 3650) {
    throw new Error("Duração do VIP inválida.");
  }

  return new Date(Date.now() + duration * 86400000).toISOString();
}

function addHistory(database, entry) {
  database.history.unshift({
    id: createId(),
    ...entry,
    createdAt: new Date().toISOString()
  });

  database.history = database.history.slice(0, 500);
}

function getVIP(guildId, userId) {
  const database = getVIPDatabase(guildId);
  const vip = database.subscribers[userId];

  if (!vip) return null;

  if (vip.expiresAt && Date.now() >= new Date(vip.expiresAt).getTime()) {
    return {
      ...vip,
      active: false
    };
  }

  return {
    ...vip,
    active: vip.active !== false
  };
}

function hasVIP(guildId, userId) {
  const vip = getVIP(guildId, userId);

  return Boolean(vip && vip.active);
}

async function grantVIP({
  guildId,
  userId,
  grantedBy,
  durationDays,
  reason = "Concessão manual",
  source = "manual"
}) {
  if (!guildId || !userId) {
    throw new Error("Servidor ou usuário não identificado.");
  }

  const database = getVIPDatabase(guildId);

  if (!database.enabled) {
    throw new Error("O sistema VIP está desativado neste servidor.");
  }

  const days = durationDays ?? database.settings.defaultDurationDays;
  const existing = database.subscribers[userId];

  const now = Date.now();

  const previousExpiration =
    existing?.expiresAt &&
    new Date(existing.expiresAt).getTime() > now
      ? new Date(existing.expiresAt).getTime()
      : now;

  const expiresAt = new Date(
    previousExpiration + Number(days) * 86400000
  );

  if (
    !Number.isFinite(Number(days)) ||
    Number(days) <= 0 ||
    Number(days) > 3650
  ) {
    throw new Error("Duração do VIP inválida.");
  }

  const record = {
    userId,
    active: true,
    grantedBy: grantedBy || null,
    source,
    reason: String(reason).slice(0, 300),
    startedAt: existing?.startedAt || new Date(now).toISOString(),
    expiresAt: expiresAt.toISOString(),
    renewedAt: existing ? new Date().toISOString() : null
  };

  database.subscribers[userId] = record;

  addHistory(database, {
    type: existing ? "renewed" : "granted",
    userId,
    actorId: grantedBy || null,
    source,
    reason: record.reason,
    expiresAt: record.expiresAt
  });

  await storage.save();

  return record;
}

async function revokeVIP(guildId, userId, revokedBy, reason = "Removido manualmente") {
  const database = getVIPDatabase(guildId);
  const existing = database.subscribers[userId];

  if (!existing || !getVIP(guildId, userId)?.active) {
    throw new Error("Esse usuário não possui VIP ativo.");
  }

  existing.active = false;
  existing.revokedAt = new Date().toISOString();
  existing.revokedBy = revokedBy || null;
  existing.revokeReason = String(reason).slice(0, 300);

  addHistory(database, {
    type: "revoked",
    userId,
    actorId: revokedBy || null,
    reason: existing.revokeReason
  });

  await storage.save();

  return existing;
}

async function renewVIP(guildId, userId, days, renewedBy) {
  const current = getVIP(guildId, userId);

  return grantVIP({
    guildId,
    userId,
    grantedBy: renewedBy,
    durationDays: days,
    reason: "Renovação de VIP",
    source: current?.source || "renewal"
  });
}

async function configureVIP(guildId, changes = {}) {
  const database = getVIPDatabase(guildId);

  if (typeof changes.enabled === "boolean") {
    database.enabled = changes.enabled;
  }

  if (changes.roleId !== undefined) {
    if (
      changes.roleId !== null &&
      typeof changes.roleId !== "string"
    ) {
      throw new Error("Cargo VIP inválido.");
    }

    database.roleId = changes.roleId;
  }

  if (changes.defaultDurationDays !== undefined) {
    const days = Number(changes.defaultDurationDays);

    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new Error("Duração padrão inválida.");
    }

    database.settings.defaultDurationDays = days;
  }

  if (typeof changes.notifyBeforeExpiration === "boolean") {
    database.settings.notifyBeforeExpiration =
      changes.notifyBeforeExpiration;
  }

  await storage.save();

  return database;
}

function getSubscribers(guildId, includeExpired = false) {
  const database = getVIPDatabase(guildId);

  return Object.values(database.subscribers)
    .map(vip => ({
      ...vip,
      active: Boolean(
        vip.active !== false &&
        (!vip.expiresAt || Date.now() < new Date(vip.expiresAt).getTime())
      )
    }))
    .filter(vip => includeExpired || vip.active)
    .sort((a, b) =>
      new Date(a.expiresAt || 0) - new Date(b.expiresAt || 0)
    );
}

function getVIPHistory(guildId, limit = 50) {
  const database = getVIPDatabase(guildId);

  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 50, 200)
  );

  return database.history.slice(0, safeLimit);
}

async function cleanExpiredVIPs(guildId) {
  const database = getVIPDatabase(guildId);
  const now = Date.now();

  const expired = [];

  for (const [userId, vip] of Object.entries(database.subscribers)) {
    if (
      vip.active !== false &&
      vip.expiresAt &&
      now >= new Date(vip.expiresAt).getTime()
    ) {
      vip.active = false;
      vip.expiredAt = new Date().toISOString();

      expired.push(userId);

      addHistory(database, {
        type: "expired",
        userId,
        reason: "Período VIP encerrado"
      });
    }
  }

  if (expired.length) {
    await storage.save();
  }

  return expired;
}

async function setVIPRole(guildId, roleId) {
  return configureVIP(guildId, { roleId });
}

function getVIPStatus(guildId) {
  const database = getVIPDatabase(guildId);
  const subscribers = getSubscribers(guildId, true);

  return {
    enabled: database.enabled,
    roleId: database.roleId,
    total: subscribers.length,
    active: subscribers.filter(vip => vip.active).length,
    expired: subscribers.filter(vip => !vip.active).length,
    settings: database.settings
  };
}

module.exports = {
  getVIPDatabase,
  getVIP,
  hasVIP,
  grantVIP,
  revokeVIP,
  renewVIP,
  configureVIP,
  getSubscribers,
  getVIPHistory,
  cleanExpiredVIPs,
  setVIPRole,
  getVIPStatus
};
