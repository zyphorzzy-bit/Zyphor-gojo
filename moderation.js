
const {
  PermissionFlagsBits
} = require("discord.js");

const storage = require("./storage");
const logs = require("./logs");
const utils = require("./utils");

async function punish(member, action, reason = "Não informado", duration = null) {
  if (!member || !member.guild) {
    throw new Error("Membro inválido.");
  }

  const guild = member.guild;
  const moderator = member.client.user;

  const me = guild.members.me;

  if (!me) {
    throw new Error("Não foi possível verificar as permissões do Gojo.");
  }

  if (member.id === guild.ownerId) {
    throw new Error("Não é possível moderar o dono do servidor.");
  }

  if (member.id === moderator.id) {
    throw new Error("O Gojo não pode moderar a si mesmo.");
  }

  if (
    member.roles.highest.position >= me.roles.highest.position
  ) {
    throw new Error("O cargo do membro está acima ou igual ao cargo do Gojo.");
  }

  const cleanReason = utils.truncate(reason, 500);

  switch (action) {
    case "ban": {
      if (!me.permissions.has(PermissionFlagsBits.BanMembers)) {
        throw new Error("O Gojo não possui permissão para banir.");
      }

      await member.ban({ reason: cleanReason });
      break;
    }

    case "kick": {
      if (!me.permissions.has(PermissionFlagsBits.KickMembers)) {
        throw new Error("O Gojo não possui permissão para expulsar.");
      }

      await member.kick(cleanReason);
      break;
    }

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

    case "untimeout": {
      if (!me.permissions.has(PermissionFlagsBits.ModerateMembers)) {
        throw new Error("O Gojo não possui permissão para remover timeout.");
      }

      await member.timeout(null, cleanReason);
      break;
    }

    default:
      throw new Error("Ação de moderação desconhecida.");
  }

  await logs.createServerLog(guild.id, `moderation_${action}`, {
    moderatorId: null,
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

async function warn(member, reason = "Não informado", moderatorId = null) {
  if (!member || !member.guild) {
    throw new Error("Membro inválido.");
  }

  const data = storage.getData();
  const guildId = member.guild.id;
  const userId = member.id;

  if (!data.servers[guildId]) {
    storage.getServer(guildId);
  }

  const server = storage.getServer(guildId);

  if (!server.warnings) {
    server.warnings = {};
  }

  if (!Array.isArray(server.warnings[userId])) {
    server.warnings[userId] = [];
  }

  const warning = {
    id: utils.createId("warn"),
    reason: utils.truncate(reason, 500),
    moderatorId,
    createdAt: utils.now()
  };

  server.warnings[userId].push(warning);

  await storage.save();

  await logs.createServerLog(guildId, "moderation_warn", {
    targetId: userId,
    moderatorId,
    reason: warning.reason,
    warningId: warning.id
  });

  return warning;
}

async function purge(channel, amount, moderatorId = null) {
  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal inválido.");
  }

  const quantity = Number(amount);

  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 100
  ) {
    throw new Error("Informe uma quantidade entre 1 e 100.");
  }

  if (!channel.messages || !channel.bulkDelete) {
    throw new Error("Este canal não permite limpeza em massa.");
  }

  const messages = await channel.messages.fetch({
    limit: quantity
  });

  const result = await channel.bulkDelete(messages, true);

  await logs.createServerLog(channel.guild.id, "moderation_purge", {
    channelId: channel.id,
    moderatorId,
    requested: quantity,
    deleted: result.size
  });

  return {
    success: true,
    deleted: result.size
  };
}

function getWarnings(guildId, userId) {
  const server = storage.getServer(guildId);

  return server.warnings?.[userId] || [];
}

async function clearWarnings(guildId, userId) {
  const server = storage.getServer(guildId);

  if (!server.warnings?.[userId]) {
    return false;
  }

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
  purge,
  getWarnings,
  clearWarnings
};
