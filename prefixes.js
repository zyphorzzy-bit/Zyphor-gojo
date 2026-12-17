
const storage = require("./storage");
const { CONFIG } = require("./config");
const { normalizePrefix } = require("./utils");

const MAX_PREFIXES = CONFIG.limits.maxPrefixes;

function getPrefixes(guildId) {
  const server = storage.getServer(guildId);

  if (!Array.isArray(server.prefixes)) {
    server.prefixes = ["z."];
  }

  return server.prefixes;
}

async function addPrefix(guildId, prefix) {
  const normalized = normalizePrefix(prefix);

  if (!normalized) {
    return { success: false, reason: "Prefixo vazio." };
  }

  if (normalized.length > 16) {
    return { success: false, reason: "Máximo de 16 caracteres." };
  }

  if (/\s/.test(normalized)) {
    return { success: false, reason: "Não use espaços." };
  }

  const prefixes = getPrefixes(guildId);

  if (prefixes.includes(normalized)) {
    return { success: false, reason: "Esse prefixo já existe." };
  }

  if (prefixes.length >= MAX_PREFIXES) {
    return {
      success: false,
      reason: `Limite de ${MAX_PREFIXES} prefixos atingido.`
    };
  }

  prefixes.push(normalized);

  await storage.save();

  return { success: true, prefixes };
}

async function removePrefix(guildId, prefix) {
  const normalized = normalizePrefix(prefix);
  const prefixes = getPrefixes(guildId);

  if (!prefixes.includes(normalized)) {
    return { success: false, reason: "Prefixo não encontrado." };
  }

  if (prefixes.length === 1) {
    return {
      success: false,
      reason: "O servidor precisa manter pelo menos um prefixo."
    };
  }

  const server = storage.getServer(guildId);

  server.prefixes = prefixes.filter(
    item => item !== normalized
  );

  await storage.save();

  return {
    success: true,
    prefixes: server.prefixes
  };
}

async function setPrimaryPrefix(guildId, prefix) {
  const normalized = normalizePrefix(prefix);
  const prefixes = getPrefixes(guildId);

  if (!prefixes.includes(normalized)) {
    return { success: false, reason: "Prefixo não encontrado." };
  }

  const server = storage.getServer(guildId);

  server.primaryPrefix = normalized;

  await storage.save();

  return { success: true, primaryPrefix: normalized };
}

function getPrimaryPrefix(guildId) {
  const server = storage.getServer(guildId);

  return server.primaryPrefix || getPrefixes(guildId)[0];
}

function findPrefix(guildId, messageContent) {
  const prefixes = [...getPrefixes(guildId)]
    .sort((a, b) => b.length - a.length);

  return prefixes.find(prefix =>
    messageContent.startsWith(prefix)
  ) || null;
}

module.exports = {
  getPrefixes,
  addPrefix,
  removePrefix,
  setPrimaryPrefix,
  getPrimaryPrefix,
  findPrefix
};
