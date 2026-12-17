
const { PermissionFlagsBits } = require("discord.js");
const { OWNER_ID } = require("./config");
const storage = require("./storage");

function isGlobalOwner(userId) {
  return userId === OWNER_ID;
}

function isServerOwner(member) {
  return Boolean(
    member?.guild &&
    member.guild.ownerId === member.id
  );
}

function isAdministrator(member) {
  return Boolean(
    member?.permissions?.has(
      PermissionFlagsBits.Administrator
    )
  );
}

function isServerManager(member) {
  if (!member?.guild || !member?.id) return false;

  if (isGlobalOwner(member.id)) return true;
  if (isServerOwner(member)) return true;

  const server = storage.getServer(member.guild.id);
  const manager = server.manager || {};

  if (manager.userId === member.id) return true;

  if (
    manager.roleId &&
    member.roles?.cache?.has(manager.roleId)
  ) {
    return true;
  }

  return false;
}

function canManageServer(member) {
  return isServerManager(member);
}

function canManageGlobal(userId) {
  return isGlobalOwner(userId);
}

function canManageRoles(member) {
  return Boolean(
    isServerManager(member) &&
    member.permissions?.has(
      PermissionFlagsBits.ManageRoles
    )
  );
}

function canManageMessages(member) {
  return Boolean(
    isServerManager(member) ||
    member.permissions?.has(
      PermissionFlagsBits.ManageMessages
    )
  );
}

function canModerate(member) {
  return Boolean(
    isServerManager(member) ||
    member.permissions?.has(
      PermissionFlagsBits.ModerateMembers
    )
  );
}

module.exports = {
  isGlobalOwner,
  isServerOwner,
  isAdministrator,
  isServerManager,
  canManageServer,
  canManageGlobal,
  canManageRoles,
  canManageMessages,
  canModerate
};
