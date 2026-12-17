const storage = require("./storage");

function getDatabase(guildId) {
  const server = storage.getServer(guildId);

  if (!server.notifications) {
    server.notifications = {
      enabled: true,
      channels: {},
      preferences: {},
      history: []
    };
  }

  return server.notifications;
}

async function configure(guildId, changes = {}) {
  const db = getDatabase(guildId);

  if (typeof changes.enabled === "boolean") {
    db.enabled = changes.enabled;
  }

  if (changes.channels && typeof changes.channels === "object") {
    db.channels = {
      ...db.channels,
      ...changes.channels
    };
  }

  await storage.save();
  return db;
}

async function setPreference(guildId, userId, key, enabled) {
  const db = getDatabase(guildId);

  if (!db.preferences[userId]) {
    db.preferences[userId] = {};
  }

  db.preferences[userId][key] = Boolean(enabled);

  await storage.save();
  return db.preferences[userId];
}

function isEnabled(guildId, userId, key) {
  const db = getDatabase(guildId);

  if (!db.enabled) return false;

  const preference = db.preferences[userId];

  if (preference && preference[key] === false) {
    return false;
  }

  return true;
}

async function createNotification(guildId, data = {}) {
  const db = getDatabase(guildId);

  if (!db.enabled) return null;

  const notification = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: String(data.type || "general"),
    title: String(data.title || "Notificação").slice(0, 100),
    message: String(data.message || "").slice(0, 2000),
    userId: data.userId ? String(data.userId) : null,
    channelId: data.channelId ? String(data.channelId) : null,
    createdAt: Date.now(),
    read: false
  };

  db.history.unshift(notification);
  db.history = db.history.slice(0, 1000);

  await storage.save();
  return notification;
}

async function markAsRead(guildId, notificationId) {
  const db = getDatabase(guildId);

  const notification = db.history.find(
    item => item.id === String(notificationId)
  );

  if (!notification) {
    throw new Error("Notificação não encontrada.");
  }

  notification.read = true;
  notification.readAt = Date.now();

  await storage.save();
  return notification;
}

function getNotifications(guildId, userId = null, limit = 50) {
  const db = getDatabase(guildId);
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  return db.history
    .filter(item => !userId || item.userId === String(userId))
    .slice(0, safeLimit);
}

async function deleteNotification(guildId, notificationId) {
  const db = getDatabase(guildId);

  const index = db.history.findIndex(
    item => item.id === String(notificationId)
  );

  if (index === -1) return false;

  db.history.splice(index, 1);
  await storage.save();

  return true;
}

module.exports = {
  getDatabase,
  configure,
  setPreference,
  isEnabled,
  createNotification,
  markAsRead,
  getNotifications,
  deleteNotification
};
