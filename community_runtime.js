"use strict";

const storage = require("./storage");
const communityModules = require("./community_modules");

const inviteSnapshots = new Map();

function getModule(guildId, id) {
  return communityModules.getConfig(guildId).modules[id];
}

function getAfkStore(guildId) {
  const server = storage.getServer(guildId);
  const module = server.communityModules?.afk;
  if (!module || !module.settings || typeof module.settings !== "object" || Array.isArray(module.settings)) {
    if (!server.communityModules) server.communityModules = communityModules.defaults();
    server.communityModules.afk = { ...(server.communityModules.afk || {}), settings: {} };
  }
  const settings = server.communityModules.afk.settings;
  if (!settings.active || typeof settings.active !== "object" || Array.isArray(settings.active)) settings.active = {};
  return settings.active;
}

async function cacheGuildInvites(guild) {
  const config = getModule(guild.id, "invites");
  if (!config.enabled) {
    inviteSnapshots.delete(guild.id);
    return;
  }
  try {
    const invites = await guild.invites.fetch();
    inviteSnapshots.set(guild.id, new Map(invites.map(invite => [invite.code, Number(invite.uses || 0)])));
  } catch (error) {
    console.error("[GOJO INVITES] Não foi possível atualizar convites:", guild.id, error.message);
  }
}

async function handleMemberJoin(member) {
  const config = getModule(member.guild.id, "invites");
  if (!config.enabled) return;
  try {
    const before = inviteSnapshots.get(member.guild.id) || new Map();
    const invites = await member.guild.invites.fetch();
    const used = invites.find(invite => Number(invite.uses || 0) > Number(before.get(invite.code) || 0));
    inviteSnapshots.set(member.guild.id, new Map(invites.map(invite => [invite.code, Number(invite.uses || 0)])));
    if (!used) return;

    const server = storage.getServer(member.guild.id);
    const current = server.communityModules.invites.settings || {};
    const tracked = current.tracked && typeof current.tracked === "object" ? current.tracked : {};
    const inviterId = used.inviter?.id || "unknown";
    const old = tracked[inviterId] || { joins: 0, codes: [] };
    tracked[inviterId] = {
      joins: Number(old.joins || 0) + 1,
      codes: [...new Set([...(Array.isArray(old.codes) ? old.codes : []), used.code])].slice(-30)
    };
    server.communityModules.invites.settings = { ...current, tracked };
    await storage.save();

    const channel = config.channelId ? await member.guild.channels.fetch(config.channelId).catch(() => null) : null;
    if (channel?.isTextBased()) {
      await channel.send({
        content: "📨 " + member.user.tag + " entrou pelo convite de <@" + inviterId + "> (" + used.code + "). Total atribuído: **" + tracked[inviterId].joins + "**.",
        allowedMentions: { users: inviterId === "unknown" ? [] : [inviterId], parse: [] }
      }).catch(() => null);
    }
  } catch (error) {
    console.error("[GOJO INVITES] Falha ao rastrear entrada:", error);
  }
}

async function handleMessage(message, prefix = "") {
  if (!message.guild || message.author.bot) return false;
  const afkConfig = getModule(message.guild.id, "afk");
  const normalizedPrefix = String(prefix || "");
  const content = String(message.content || "");

  if (afkConfig.enabled && normalizedPrefix && content.toLowerCase().startsWith(normalizedPrefix.toLowerCase())) {
    const commandText = content.slice(normalizedPrefix.length).trim();
    const match = /^afk(?:\s+([\s\S]*))?$/i.exec(commandText);
    if (match) {
      const active = getAfkStore(message.guild.id);
      const reason = String(match[1] || "").trim().slice(0, 180) || "Ausente no momento.";
      active[message.author.id] = { reason, since: Date.now() };
      await storage.save();
      await message.reply({ content: "💤 Seu status AFK foi ativado: " + reason, allowedMentions: { repliedUser: false, parse: [] } }).catch(() => null);
      return true;
    }
  }

  if (afkConfig.enabled) {
    const active = getAfkStore(message.guild.id);
    if (active[message.author.id]) {
      delete active[message.author.id];
      await storage.save();
      await message.reply({ content: "👋 Seu status AFK foi removido. Bem-vindo de volta!", allowedMentions: { repliedUser: false, parse: [] } }).catch(() => null);
    }
    for (const user of message.mentions.users.values()) {
      if (user.bot) continue;
      const status = active[user.id];
      if (status) {
        await message.reply({
          content: "💤 " + user.username + " está AFK: " + String(status.reason || "Ausente no momento."),
          allowedMentions: { repliedUser: false, parse: [] }
        }).catch(() => null);
        break;
      }
    }
  }
  return false;
}

async function initialize(client) {
  for (const guild of client.guilds.cache.values()) await cacheGuildInvites(guild);
}

module.exports = { initialize, cacheGuildInvites, handleMemberJoin, handleMessage };
