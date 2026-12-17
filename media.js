const storage = require("./storage");

const ALLOWED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm"
];

const MAX_FILE_SIZE = 25 * 1024 * 1024;

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.media) {
    server.media = {
      enabled: true,
      maxFileSize: MAX_FILE_SIZE,
      allowedTypes: [...ALLOWED_TYPES],
      moderationRequired: false,
      blockedDomains: [],
      history: []
    };
  }

  return server.media;
}

async function configure(guildId, changes = {}) {
  const config = getConfig(guildId);

  if (typeof changes.enabled === "boolean") {
    config.enabled = changes.enabled;
  }

  if (typeof changes.moderationRequired === "boolean") {
    config.moderationRequired = changes.moderationRequired;
  }

  if (changes.maxFileSize !== undefined) {
    const size = Number(changes.maxFileSize);

    if (!Number.isInteger(size) || size < 1024 || size > 100 * 1024 * 1024) {
      throw new Error("O limite deve ficar entre 1 KB e 100 MB.");
    }

    config.maxFileSize = size;
  }

  if (Array.isArray(changes.allowedTypes)) {
    config.allowedTypes = changes.allowedTypes.filter(type =>
      ALLOWED_TYPES.includes(type)
    );
  }

  if (Array.isArray(changes.blockedDomains)) {
    config.blockedDomains = [...new Set(
      changes.blockedDomains.map(domain =>
        String(domain).toLowerCase().trim()
      ).filter(Boolean)
    )];
  }

  await storage.save();
  return config;
}

function validateAttachment(guildId, attachment) {
  const config = getConfig(guildId);

  if (!config.enabled) {
    return { allowed: false, reason: "Sistema de mídia desativado." };
  }

  if (!attachment || !attachment.url) {
    return { allowed: false, reason: "Arquivo inválido." };
  }

  if (!config.allowedTypes.includes(attachment.contentType)) {
    return { allowed: false, reason: "Formato de arquivo não permitido." };
  }

  if (attachment.size > config.maxFileSize) {
    return { allowed: false, reason: "Arquivo acima do limite permitido." };
  }

  return { allowed: true };
}

function validateUrl(guildId, value) {
  const config = getConfig(guildId);

  try {
    const url = new URL(value);

    if (!["http:", "https:"].includes(url.protocol)) {
      return { allowed: false, reason: "Protocolo não permitido." };
    }

    const hostname = url.hostname.toLowerCase();

    const blocked = config.blockedDomains.some(domain =>
      hostname === domain || hostname.endsWith(`.${domain}`)
    );

    if (blocked) {
      return { allowed: false, reason: "Domínio bloqueado." };
    }

    return { allowed: true, url: url.toString() };
  } catch {
    return { allowed: false, reason: "URL inválida." };
  }
}

async function registerMedia(guildId, data = {}) {
  const config = getConfig(guildId);

  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId: String(data.userId || ""),
    channelId: String(data.channelId || ""),
    url: String(data.url || ""),
    type: String(data.type || "unknown"),
    status: config.moderationRequired ? "pending" : "approved",
    createdAt: Date.now()
  };

  config.history.unshift(record);
  config.history = config.history.slice(0, 1000);

  await storage.save();
  return record;
}

async function moderateMedia(guildId, mediaId, approved, moderatorId) {
  const config = getConfig(guildId);

  const media = config.history.find(item => item.id === String(mediaId));

  if (!media) {
    throw new Error("Mídia não encontrada.");
  }

  if (media.status !== "pending") {
    throw new Error("Esta mídia já foi analisada.");
  }

  media.status = approved ? "approved" : "rejected";
  media.moderatorId = String(moderatorId);
  media.moderatedAt = Date.now();

  await storage.save();
  return media;
}

function getPendingMedia(guildId, limit = 50) {
  const config = getConfig(guildId);
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  return config.history
    .filter(item => item.status === "pending")
    .slice(0, safeLimit);
}

module.exports = {
  getConfig,
  configure,
  validateAttachment,
  validateUrl,
  registerMedia,
  moderateMedia,
  getPendingMedia
};
