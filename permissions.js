
const storage = require("./storage");

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  if (!server.permissions) {
    server.permissions = {
      managerUserId: null,
      managerRoleId: null
    };
  }

  return server.permissions;
}

function isGuildOwner(guild, userId) {
  return Boolean(guild && String(guild.ownerId) === String(userId));
}

function isAdministrator(member) {
  return Boolean(
    member &&
    member.permissions &&
    member.permissions.has("Administrator")
  );
}

function isManager(guild, member) {
  if (!guild || !member) return false;

  const config = getConfig(guild.id);

  if (
    config.managerUserId &&
    String(config.managerUserId) === String(member.id)
  ) {
    return true;
  }

  if (
    config.managerRoleId &&
    member.roles &&
    member.roles.cache.has(config.managerRoleId)
  ) {
    return true;
  }

  return false;
}

function canManageServer(guild, member) {
  if (!guild || !member) return false;

  return (
    isGuildOwner(guild, member.id) ||
    isAdministrator(member) ||
    isManager(guild, member)
  );
}

async function setManager(guild, userId, managerUserId = null, managerRoleId = null) {
  if (!guild || !userId) {
    throw new Error("Servidor ou usuário inválido.");
  }

  if (!isGuildOwner(guild, userId)) {
    throw new Error("Somente o dono do servidor pode escolher a posse.");
  }

  if (managerUserId && managerRoleId) {
    throw new Error("Escolha um usuário ou um cargo, não os dois.");
  }

  if (managerUserId && !guild.members.cache.has(managerUserId)) {
    throw new Error("O usuário precisa estar no servidor.");
  }

  if (managerRoleId && !guild.roles.cache.has(managerRoleId)) {
    throw new Error("O cargo informado não existe neste servidor.");
  }

  const config = getConfig(guild.id);

  config.managerUserId = managerUserId
    ? String(managerUserId)
    : null;

  config.managerRoleId = managerRoleId
    ? String(managerRoleId)
    : null;

  await storage.save();

  return config;
}

async function removeManager(guild, userId) {
  if (!guild || !userId) {
    throw new Error("Servidor ou usuário inválido.");
  }

  if (!isGuildOwner(guild, userId)) {
    throw new Error("Somente o dono do servidor pode remover a posse.");
  }

  const config = getConfig(guild.id);

  config.managerUserId = null;
  config.managerRoleId = null;

  await storage.save();

  return true;
}

function getManager(guildId) {
  return getConfig(guildId);
}

function canUseOwnerPanel(userId) {
  return String(userId) === "1533306874513068093";
}

function canManageGlobalSettings(userId) {
  return canUseOwnerPanel(userId);
}

module.exports = {
  getConfig,
  isGuildOwner,
  isAdministrator,
  isManager,
  canManageServer,
  setManager,
  removeManager,
  getManager,
  canUseOwnerPanel,
  canManageGlobalSettings
};
