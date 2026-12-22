"use strict";

const { ChannelType, PermissionFlagsBits } = require("discord.js");
const storage = require("./storage");
const plans = require("./plans");

function suggestUsernames(username) {
  const base = String(username || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24);
  if (!base) return [];
  const candidates = [
    `${base}_`, `_${base}`, `${base}.`, `${base}x`, `its${base}`, `the${base}`,
    `${base}01`, `${base}07`, `${base}zz`, `${base}br`
  ];
  return [...new Set(candidates)].filter(value => value !== base && value.length >= 2 && value.length <= 32).slice(0, 6);
}

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.usernameSniper) server.usernameSniper = { enabled: false, forumId: null, lastSeen: {} };
  return server.usernameSniper;
}

async function enable(guild) {
  if (guild?.id && !plans.hasFeature(guild.id, "username_sniper")) throw new Error("Username Sniper exige VIP ativo.");
  if (!guild?.channels) throw new Error("Servidor inválido.");
  const config = getConfig(guild.id);
  let forum = config.forumId ? guild.channels.cache.get(config.forumId) : null;
  if (!forum) {
    const me = guild.members.me || await guild.members.fetchMe();
    forum = await guild.channels.create({
      name: "username-sniper",
      type: ChannelType.GuildForum,
      topic: "Monitoramento de alterações de nomes de usuários do Discord. O Gojo registra mudanças observadas; não tenta reivindicar nomes.",
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads] },
        { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageThreads] }
      ],
      reason: "Ativação do monitor de usernames do Gojo"
    });
    config.forumId = forum.id;
  }
  config.enabled = true;
  await storage.save();
  return config;
}

async function disable(guildId) {
  const config = getConfig(guildId);
  config.enabled = false;
  await storage.save();
  return config;
}

async function handleUserUpdate(oldUser, newUser, client) {
  if (oldUser.username === newUser.username && oldUser.globalName === newUser.globalName) return;
  for (const guild of client.guilds.cache.values()) {
    const config = getConfig(guild.id);
    if (config.enabled && !plans.hasFeature(guild.id, "username_sniper")) {
      config.enabled = false;
      await storage.save();
      continue;
    }
    if (!config.enabled || !config.forumId) continue;
    let member = guild.members.cache.get(newUser.id);
    if (!member) member = await guild.members.fetch({ user: newUser.id, force: false }).catch(() => null);
    if (!member) continue;
    let forum = guild.channels.cache.get(config.forumId);
    if (!forum) forum = await guild.channels.fetch(config.forumId).catch(() => null);
    if (!forum || forum.type !== ChannelType.GuildForum) {
      console.warn(`[GOJO USERNAME SNIPER] Fórum ausente/inválido no servidor ${guild.id}.`);
      continue;
    }
    const before = oldUser.username;
    const after = newUser.username;
    if (before === after) continue;
    const ideas = suggestUsernames(after);
    const title = ("Nome alterado: " + before + " → " + after).slice(0, 100);
    const content = [
      "## Alteração de username detectada",
      "**Usuário:** <@" + newUser.id + ">",
      "**Antes:** `" + before + "`",
      "**Agora:** `" + after + "`",
      "**ID:** " + newUser.id,
      "**Data:** <t:" + Math.floor(Date.now() / 1000) + ":F>",
      "",
      "### Ideias de username",
      ideas.length ? ideas.map((idea, index) => `${index + 1}. \`${idea}\``).join("\n") : "Não foi possível gerar sugestões para este nome.",
      "",
      "As sugestões são ideias, não uma confirmação de disponibilidade. O Gojo não tenta reservar nem reivindicar nomes."
    ].join("\n");
    await forum.threads.create({ name: title, message: { content, allowedMentions: { parse: [] } }, reason: "Registro de alteração de username" }).catch(error => console.error(`[GOJO USERNAME SNIPER] Falha ao publicar no servidor ${guild.id}:`, error));
  }
}

module.exports = { getConfig, enable, disable, handleUserUpdate, suggestUsernames };
