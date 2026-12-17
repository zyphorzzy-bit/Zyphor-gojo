
"use strict";

const crypto = require("crypto");
const storage = require("./storage");
const config = require("./config");

const LICENSE_DAYS = 30;

const FEATURES = {
  vip: ["vip"],
  tools: ["tools"],
  orbs: ["orbs"],
  bundle: ["tools", "orbs"]
};

function getLicenseData() {
  const data = storage.getData();

  if (!data.licenses || typeof data.licenses !== "object") {
    data.licenses = {};
  }

  return data.licenses;
}

function hashKey(key) {
  return crypto
    .createHash("sha256")
    .update(String(key).trim())
    .digest("hex");
}

function generateKey(type) {
  const prefix = {
    vip: "GOJO-VIP",
    tools: "GOJO-TOOLS",
    orbs: "GOJO-ORBS",
    bundle: "GOJO-FULL"
  }[type];

  if (!prefix) {
    throw new Error("Tipo de licença inválido.");
  }

  const parts = [];

  for (let i = 0; i < 3; i++) {
    parts.push(
      crypto.randomBytes(3).toString("hex").toUpperCase()
    );
  }

  return `${prefix}-${parts.join("-")}`;
}

function normalizeFeature(feature) {
  return String(feature || "").trim().toLowerCase();
}

function isOwner(userId) {
  return String(userId) === String(config.OWNER_ID);
}

function getExpiration(days = LICENSE_DAYS) {
  return Date.now() + days * 24 * 60 * 60 * 1000;
}

function isExpired(license) {
  return !license.expiresAt || Date.now() >= license.expiresAt;
}

async function createLicense(options = {}) {
  const type = normalizeFeature(options.type);
  const duration = Number(options.days || LICENSE_DAYS);

  if (!FEATURES[type]) {
    throw new Error("Tipo de licença inválido.");
  }

  if (!Number.isInteger(duration) || duration < 1 || duration > 3650) {
    throw new Error("Duração da licença inválida.");
  }

  const key = generateKey(type);
  const keyHash = hashKey(key);
  const licenses = getLicenseData();

  licenses[keyHash] = {
    id: crypto.randomUUID(),
    type,
    features: FEATURES[type],
    status: "available",
    createdAt: Date.now(),
    expiresAt: null,
    durationDays: duration,
    activatedAt: null,
    userId: options.userId ? String(options.userId) : null,
    guildId: options.guildId ? String(options.guildId) : null,
    createdBy: options.createdBy ? String(options.createdBy) : null,
    note: String(options.note || "").slice(0, 300)
  };

  await storage.save();

  // A chave em texto puro só é entregue nesta resposta.
  return {
    key,
    id: licenses[keyHash].id,
    type,
    durationDays: duration
  };
}

async function activateLicense(key, userId, guildId = null) {
  if (!key || !userId) {
    throw new Error("Informe a key e o usuário.");
  }

  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Key inválida.");
  }

  if (license.status === "revoked") {
    throw new Error("Esta licença foi revogada.");
  }

  if (license.status === "active") {
    if (isExpired(license)) {
      license.status = "expired";
      await storage.save();
      throw new Error("Esta licença expirou.");
    }

    if (license.userId !== String(userId)) {
      throw new Error("Esta licença já está vinculada a outro usuário.");
    }

    return {
      success: true,
      alreadyActive: true,
      license: {
        id: license.id,
        type: license.type,
        features: license.features,
        expiresAt: license.expiresAt
      }
    };
  }

  if (license.status !== "available") {
    throw new Error("Esta licença não pode ser ativada.");
  }

  if (license.userId && license.userId !== String(userId)) {
    throw new Error("Esta key foi reservada para outro usuário.");
  }

  if (license.guildId && license.guildId !== String(guildId)) {
    throw new Error("Esta key foi reservada para outro servidor.");
  }

  const now = Date.now();

  license.status = "active";
  license.userId = String(userId);
  license.guildId = guildId ? String(guildId) : null;
  license.activatedAt = now;
  license.expiresAt = getExpiration(license.durationDays);

  await storage.save();

  return {
    success: true,
    alreadyActive: false,
    license: {
      id: license.id,
      type: license.type,
      features: license.features,
      activatedAt: license.activatedAt,
      expiresAt: license.expiresAt
    }
  };
}

function hasFeature(userId, feature, guildId = null) {
  if (isOwner(userId)) {
    return true;
  }

  const wantedFeature = normalizeFeature(feature);
  const licenses = getLicenseData();

  return Object.values(licenses).some(license => {
    if (license.status !== "active") return false;
    if (isExpired(license)) return false;
    if (license.userId !== String(userId)) return false;

    if (
      license.guildId &&
      license.guildId !== String(guildId)
    ) {
      return false;
    }

    return Array.isArray(license.features) &&
      license.features.includes(wantedFeature);
  });
}

function getUserLicenses(userId) {
  const licenses = getLicenseData();

  return Object.values(licenses)
    .filter(license => license.userId === String(userId))
    .map(license => ({
      id: license.id,
      type: license.type,
      status: isExpired(license) && license.status === "active"
        ? "expired"
        : license.status,
      features: license.features,
      activatedAt: license.activatedAt,
      expiresAt: license.expiresAt
    }));
}

async function revokeLicense(key, reason = "Revogada pelo administrador.") {
  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Licença não encontrada.");
  }

  license.status = "revoked";
  license.revokedAt = Date.now();
  license.revokeReason = String(reason).slice(0, 300);

  await storage.save();

  return {
    success: true,
    id: license.id,
    userId: license.userId
  };
}

async function renewLicense(key, days = LICENSE_DAYS) {
  const duration = Number(days);

  if (!Number.isInteger(duration) || duration < 1 || duration > 3650) {
    throw new Error("Duração inválida.");
  }

  const licenses = getLicenseData();
  const license = licenses[hashKey(key)];

  if (!license) {
    throw new Error("Licença não encontrada.");
  }

  if (license.status === "revoked" || license.status === "available") {
    throw new Error("Esta licença não pode ser renovada.");
  }

  const now = Date.now();
  const base = Math.max(now, Number(license.expiresAt || 0));

  license.expiresAt = base + duration * 24 * 60 * 60 * 1000;
  license.durationDays += duration;
  license.status = "active";

  await storage.save();

  return {
    success: true,
    expiresAt: license.expiresAt
  };
}

async function cleanExpiredLicenses() {
  const licenses = getLicenseData();
  let changed = 0;

  for (const license of Object.values(licenses)) {
    if (
      license.status === "active" &&
      isExpired(license)
    ) {
      license.status = "expired";
      license.expiredAt = Date.now();
      changed++;
    }
  }

  if (changed > 0) {
    await storage.save();
  }

  return changed;
}

function getLicenseById(id) {
  const licenses = getLicenseData();

  const license = Object.values(licenses).find(
    item => item.id === String(id)
  );

  if (!license) return null;

  return {
    id: license.id,
    type: license.type,
    status: license.status,
    userId: license.userId,
    guildId: license.guildId,
    features: license.features,
    createdAt: license.createdAt,
    activatedAt: license.activatedAt,
    expiresAt: license.expiresAt,
    durationDays: license.durationDays,
    note: license.note
  };
}

module.exports = {
  LICENSE_DAYS,
  FEATURES,
  createLicense,
  activateLicense,
  hasFeature,
  getUserLicenses,
  revokeLicense,
  renewLicense,
  cleanExpiredLicenses,
  getLicenseById
};
