
const storage = require("./storage");
const { CONFIG } = require("./config");

function getPrefixes(guildId) {
  const server = storage.getServer(guildId);

  if (!Array.isArray(server.prefixes) || server.prefixes.length === 0) {
    server.prefixes = [CONFIG.prefix || "z."];
  }

  return server.prefixes;
}

async function addPrefix(guildId, prefix) {
  const value = String(prefix || "").trim();

  if (!value || value.length > 10 || /\s/.test(value)) {
    throw new Error("Prefixo inválido. Use até 10 caracteres, sem espaços.");
  }

  const prefixes = getPrefixes(guildId);

  if (prefixes.includes(value)) {
    throw new Error("Esse prefixo já está cadastrado.");
  }

  if (prefixes.length >= CONFIG.limits.maxPrefixes) {
    throw new Error("Limite de prefixos atingido.");
  }

  prefixes.push(value);
  await storage.save();

  return prefixes;
}

async function removePrefix(guildId, prefix) {
  const prefixes = getPrefixes(guildId);
  const value = String(prefix || "").trim();

  if (!prefixes.includes(value)) {
    throw new Error("Prefixo não encontrado.");
  }

  if (prefixes.length === 1) {
    throw new Error("O servidor precisa manter pelo menos um prefixo.");
  }

  const updated = prefixes.filter(item => item !== value);
  storage.getServer(guildId).prefixes = updated;

  await storage.save();
  return updated;
}

async function setPrefixes(guildId, values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("Informe pelo menos um prefixo.");
  }

  const normalized = [...new Set(
    values.map(value => String(value).trim())
  )];

  if (
    normalized.length > CONFIG.limits.maxPrefixes ||
    normalized.some(value =>
      !value || value.length > 10 || /\s/.test(value)
    )
  ) {
    throw new Error("Lista de prefixos inválida.");
  }

  storage.getServer(guildId).prefixes = normalized;

  await storage.save();
  return normalized;
}

function getPrefix(guildId, messageContent = "") {
  // Em DMs não existe configuração por servidor: usa somente o prefixo padrão.
  if (!guildId) {
    const defaultPrefix = CONFIG.prefix || "z.";
    return String(messageContent).startsWith(defaultPrefix) ? defaultPrefix : null;
  }

  const prefixes = getPrefixes(guildId);
  return prefixes
    .filter(prefix => messageContent.startsWith(prefix))
    .sort((a, b) => b.length - a.length)[0] || null;
}

module.exports = {
  getPrefixes,
  getPrefix,
  addPrefix,
  removePrefix,
  setPrefixes
};
