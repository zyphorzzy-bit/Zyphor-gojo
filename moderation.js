"use strict";

const {
  PermissionFlagsBits
} = require("discord.js");

const storage = require("./storage");
const logs = require("./logs");
const utils = require("./utils");

function getAntiBanConfig(guildId) {
  const server = storage.getServer(String(guildId));
  if (!server.antiBan || typeof server.antiBan !== "object") {
    server.antiBan = { enabled: false, protectedRoleId: null, authorizedRoleId: null };
  }
  server.antiBan.enabled ??= false;
  server.antiBan.protectedRoleId ??= null;
  server.antiBan.authorizedRoleId ??= null;
  return server.antiBan;
}

async function configureAntiBan(guildId, changes = {}) {
  const config = getAntiBanConfig(guildId);

  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    throw new Error("Configuração anti-ban inválida.");
  }

  const allowed = new Set(["enabled", "protectedRoleId", "authorizedRoleId"]);
  for (const key of Object.keys(changes)) {
    if (!allowed.has(key)) throw new Error("Campo anti-ban não permitido: " + key);
  }

  // Com a proteção desligada, não é permitido alterar cargos ou opções.
  // Primeiro é necessário reativar o módulo.
  if (config.enabled === false) {
    const onlyEnable = changes.enabled === true;
    if (!onlyEnable) {
      throw new Error("O anti-ban está desativado. Reative a proteção antes de alterar suas configurações.");
    }
  }

  if (changes.enabled !== undefined) {
    if (typeof changes.enabled !== "boolean") {
      throw new Error("Estado da proteção inválido.");
    }
    config.enabled = changes.enabled;
  }

  if (changes.protectedRoleId !== undefined) {
    config.protectedRoleId = changes.protectedRoleId
      ? String(changes.protectedRoleId)
      : null;
  }

  if (changes.authorizedRoleId !== undefined) {
    config.authorizedRoleId = changes.authorizedRoleId
      ? String(changes.authorizedRoleId)
      : null;
  }

  if (config.enabled && (!config.protectedRoleId || !config.authorizedRoleId)) {
    throw new Error("Selecione o cargo protegido e o único cargo autorizado a banir.");
  }

  await storage.save();
  return config;
}

async function notifyPunished(member, action, reason, duration, moderatorId = null) {
  const labels = { ban: "Banimento", kick: "Expulsão", timeout: "Timeout", untimeout: "Timeout removido", warn: "Aviso" };
  const durationText = action === "timeout" && duration
    ? `\\n**Duração:** ${Math.round(Number(duration) / 60000)} minuto(s)`
    : "";
  const content =
    `## Notificação de moderação — ${member.guild.name}\\n` +
    `**Ação:** ${labels[action] || action}\\n` +
    `**Motivo:** ${utils.truncate(reason || "Não informado", 500)}` +
    durationText +
    `\\n**Responsável:** ${moderatorId ? `<@${moderatorId}>` : "Gojo / Automod"}\\n` +
    `**Data:** <t:${Math.floor(Date.now() / 1000)}:F>`;
  try {
    await member.send({ content, allowedMentions: { parse: [] } });
    return true;
  } catch (error) {
    console.warn(`[GOJO] Não foi possível enviar DM de moderação para ${member.id}.`);
    await logs.createServerLog(member.guild.id, "moderation_dm_failed", {
      targetId: member.id,
      moderatorId,
      action,
      reason: utils.truncate(reason || "Não informado", 500),
      error: utils.truncate(error?.message || "Falha ao enviar DM", 300)
    }).catch(logError => {
      console.error("[GOJO] Falha ao registrar erro de DM:", logError);
    });
    return false;
  }
}

function checkModerator(member, target) {
  if (!member || !target || !member.guild || !target.guild) {
    throw new Error("Membro ou moderador inválido.");
  }

  if (member.guild.id !== target.guild.id) {
    throw new Error("Os membros precisam estar no mesmo servidor.");
  }

  if (member.id === target.id) {
    throw new Error("Você não pode executar essa ação em si mesmo.");
  }

  if (target.id === member.guild.ownerId) {
    throw new Error("Não é possível moderar o dono do servidor.");
  }

  if (
    member.id !== member.guild.ownerId &&
    member.roles.highest.position <= target.roles.highest.position
  ) {
    throw new Error("Seu cargo precisa estar acima do cargo do membro.");
  }
}

async function punish(member, action, reason = "Não informado", duration = null, moderatorId = null) {
  if (!member || !member.guild) {
    throw new Error("Membro inválido.");
  }

  const guild = member.guild;
  const me = guild.members.me;

  if (!me) {
    throw new Error("Não foi possível verificar as permissões do Gojo.");
  }

  if (member.id === guild.ownerId) {
    throw new Error("Não é possível moderar o dono do servidor.");
  }

  if (member.id === me.id) {
    throw new Error("O Gojo não pode moderar a si mesmo.");
  }

  if (member.roles.highest.position >= me.roles.highest.position) {
    throw new Error("O cargo do membro está acima ou igual ao cargo do Gojo.");
  }

  const cleanReason = utils.truncate(reason, 500);

  switch (action) {
    case "ban": {
      const antiBan = getAntiBanConfig(guild.id);
      if (antiBan.enabled && antiBan.protectedRoleId && member.roles.cache.has(antiBan.protectedRoleId)) {
        const actor = moderatorId ? await guild.members.fetch(String(moderatorId)).catch(() => null) : null;
        const authorized = actor && (actor.id === guild.ownerId || (antiBan.authorizedRoleId && actor.roles.cache.has(antiBan.authorizedRoleId)));
        if (!authorized) throw new Error("Este membro possui cargo protegido. Somente o dono do servidor ou o cargo autorizado pode bani-lo.");
      }
      if (!me.permissions.has(PermissionFlagsBits.BanMembers)) {
        throw new Error("O Gojo não possui permissão para banir.");
      }
      await member.ban({ reason: cleanReason });
      break;
    }

    case "kick":
      if (!me.permissions.has(PermissionFlagsBits.KickMembers)) {
        throw new Error("O Gojo não possui permissão para expulsar.");
      }
      await member.kick(cleanReason);
      break;

    case "timeout": {
      if (!me.permissions.has(PermissionFlagsBits.ModerateMembers)) {
        throw new Error("O Gojo não possui permissão para aplicar timeout.");
      }

      const milliseconds = Number(duration);

      if (
        !Number.isFinite(milliseconds) ||
        milliseconds <= 0 ||
        milliseconds > 28 * 24 * 60 * 60 * 1000
      ) {
        throw new Error("Duração de timeout inválida.");
      }

      await member.timeout(milliseconds, cleanReason);
      break;
    }

    case "untimeout":
      if (!me.permissions.has(PermissionFlagsBits.ModerateMembers)) {
        throw new Error("O Gojo não possui permissão para remover timeout.");
      }
      await member.timeout(null, cleanReason);
      break;

    default:
      throw new Error("Ação de moderação desconhecida.");
  }

  await notifyPunished(member, action, cleanReason, duration, moderatorId);

  await logs.createServerLog(guild.id, `moderation_${action}`, {
    moderatorId,
    targetId: member.id,
    reason: cleanReason,
    duration: duration || null
  });

  return {
    success: true,
    action,
    targetId: member.id,
    reason: cleanReason
  };
}

async function warn(guild, target, moderator, reason = "Não informado") {
  if (!guild || !target || !moderator) {
    throw new Error("Dados do aviso inválidos.");
  }

  const moderatorMember = await guild.members.fetch(moderator.id);
  checkModerator(moderatorMember, target);

  const server = storage.getServer(guild.id);

  if (!server.warnings) server.warnings = {};
  if (!Array.isArray(server.warnings[target.id])) {
    server.warnings[target.id] = [];
  }

  const warning = {
    id: utils.createId("warn"),
    reason: utils.truncate(reason, 500),
    moderatorId: moderator.id,
    createdAt: utils.now()
  };

  server.warnings[target.id].push(warning);
  await storage.save();

  await notifyPunished(target, "warn", warning.reason, null, moderator.id);

  await logs.createServerLog(guild.id, "moderation_warn", {
    targetId: target.id,
    moderatorId: moderator.id,
    reason: warning.reason,
    warningId: warning.id
  });

  return warning;
}

async function kick(guild, target, moderator, reason = "Não informado") {
  const moderatorMember = await guild.members.fetch(moderator.id);
  checkModerator(moderatorMember, target);
  return punish(target, "kick", reason, null, moderator.id);
}

async function ban(guild, target, moderator, reason = "Não informado") {
  const moderatorMember = await guild.members.fetch(moderator.id);
  checkModerator(moderatorMember, target);
  return punish(target, "ban", reason, null, moderator.id);
}

function parseDuration(value) {
  const match = String(value || "").trim().match(/^(\d+)(s|m|h|d)$/i);

  if (!match) {
    throw new Error("Use uma duração como 30s, 10m, 2h ou 1d.");
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();

  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  const milliseconds = amount * multipliers[unit];

  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds <= 0 ||
    milliseconds > 28 * 24 * 60 * 60 * 1000
  ) {
    throw new Error("O timeout deve ser de até 28 dias.");
  }

  return milliseconds;
}

async function timeout(guild, target, duration, moderator, reason = "Não informado") {
  const moderatorMember = await guild.members.fetch(moderator.id);
  checkModerator(moderatorMember, target);

  return punish(
    target,
    "timeout",
    reason,
    parseDuration(duration),
    moderator.id
  );
}

async function untimeout(guild, target, moderator, reason = "Não informado") {
  const moderatorMember = await guild.members.fetch(moderator.id);
  checkModerator(moderatorMember, target);

  return punish(target, "untimeout", reason, null, moderator.id);
}

async function purge(channel, amount, moderatorId = null) {
  if (!channel || !channel.isTextBased() || !channel.guild) {
    throw new Error("Canal inválido.");
  }

  const quantity = Number(amount);

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new Error("Informe uma quantidade entre 1 e 100.");
  }

  if (!channel.messages || !channel.bulkDelete) {
    throw new Error("Este canal não permite limpeza em massa.");
  }

  const me = channel.guild.members.me;

  if (!me || !me.permissionsIn(channel).has(PermissionFlagsBits.ManageMessages)) {
    throw new Error("O Gojo não possui permissão para gerenciar mensagens neste canal.");
  }

  const messages = await channel.messages.fetch({ limit: quantity });
  const result = await channel.bulkDelete(messages, true);

  await logs.createServerLog(channel.guild.id, "moderation_purge", {
    channelId: channel.id,
    moderatorId: moderatorId?.id || moderatorId,
    requested: quantity,
    deleted: result.size
  });

  return result.size;
}

function getWarnings(guildId, userId) {
  return storage.getServer(guildId).warnings?.[userId] || [];
}

async function clearWarnings(guildId, userId) {
  const server = storage.getServer(guildId);

  if (!server.warnings?.[userId]) return false;

  delete server.warnings[userId];
  await storage.save();

  await logs.createServerLog(guildId, "moderation_clear_warnings", {
    targetId: userId
  });

  return true;
}

module.exports = {
  getAntiBanConfig,
  configureAntiBan,
  punish,
  warn,
  kick,
  ban,
  timeout,
  untimeout,
  purge,
  getWarnings,
  clearWarnings
};
