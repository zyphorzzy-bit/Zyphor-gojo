"use strict";

const {
  PermissionFlagsBits,
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder
} = require("discord.js");

const storage = require("./storage");
const logs = require("./logs");
const utils = require("./utils");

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

async function sendPunishmentDM(member, action, reason, duration, moderatorId) {
  const guild = member.guild;
  const settings = storage.getServer(guild.id).punishmentDM || {};

  if (settings.enabled === false) {
    return { sent: false, skipped: true, reason: "disabled" };
  }

  const labels = {
    ban: "Banimento",
    warn: "Aviso",
    kick: "Expulsão",
    timeout: "Timeout",
    untimeout: "Remoção de timeout"
  };

  const timestamp = Math.floor(Date.now() / 1000);
  const details = [
    `## Aviso de moderação — ${labels[action] || action}`,
    `**Servidor:** ${guild.name}`,
    `**Motivo:** ${utils.truncate(reason || "Não informado", 500)}`,
    `**Responsável:** ${moderatorId ? `<@${moderatorId}>` : "Gojo / sistema automático"}`,
    `**Data:** <t:${timestamp}:F>`
  ];

  if (action === "timeout" && duration) {
    details.push(`**Duração:** ${utils.formatDuration(duration)}`);
  }

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(details.join("\n"))
    );

  const imageUrl = settings.imageUrl;
  if (typeof imageUrl === "string" && imageUrl.startsWith("https://")) {
    try {
      const parsed = new URL(imageUrl);
      if (parsed.protocol === "https:") {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL(parsed.toString())
          )
        );
      }
    } catch {
      // URL de imagem inválida é ignorada sem bloquear a punição.
    }
  }

  const supportUrl = settings.supportEnabled === false
    ? null
    : settings.supportUrl;

  if (action === "ban" && typeof supportUrl === "string") {
    try {
      const parsed = new URL(supportUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        const label = String(settings.supportLabel || "Suporte").slice(0, 80);
        container.addActionRowComponents(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setLabel(label || "Suporte")
              .setStyle(ButtonStyle.Link)
              .setURL(parsed.toString())
          )
        );
      }
    } catch {
      // Link opcional inválido: a DM é enviada sem botão.
    }
  }

  try {
    await member.user.send({
      flags: MessageFlags.IsComponentsV2,
      components: [container],
      allowedMentions: {
        parse: [],
        users: moderatorId ? [String(moderatorId)] : []
      }
    });
    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error: String(error?.message || "DM não entregue").slice(0, 300)
    };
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
    case "ban":
      if (!me.permissions.has(PermissionFlagsBits.BanMembers)) {
        throw new Error("O Gojo não possui permissão para banir.");
      }
      await member.ban({ reason: cleanReason });
      break;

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

  await logs.createServerLog(guild.id, `moderation_${action}`, {
    moderatorId,
    targetId: member.id,
    reason: cleanReason,
    duration: duration || null
  });

  const dmResult = await sendPunishmentDM(
    member,
    action,
    cleanReason,
    duration,
    moderatorId
  );

  await logs.createServerLog(guild.id, "punishment_dm", {
    moderatorId,
    targetId: member.id,
    action,
    sent: dmResult.sent,
    skipped: Boolean(dmResult.skipped),
    error: dmResult.error || null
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

  await logs.createServerLog(guild.id, "moderation_warn", {
    targetId: target.id,
    moderatorId: moderator.id,
    reason: warning.reason,
    warningId: warning.id
  });

  const dmResult = await sendPunishmentDM(
    target,
    "warn",
    warning.reason,
    null,
    moderator.id
  );

  await logs.createServerLog(guild.id, "punishment_dm", {
    moderatorId: moderator.id,
    targetId: target.id,
    action: "warn",
    sent: dmResult.sent,
    skipped: Boolean(dmResult.skipped),
    error: dmResult.error || null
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
