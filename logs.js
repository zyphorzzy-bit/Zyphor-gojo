"use strict";

const { ChannelType, PermissionFlagsBits, EmbedBuilder } = require("discord.js");
const storage = require("./storage");

const CHANNELS = {
  messages: "mensagens",
  members: "membros",
  moderation: "moderacao",
  server: "servidor",
  voice: "voz",
  security: "seguranca",
  economy: "economia",
  tickets: "tickets"
};

const EVENT_LABELS = {
  message_delete: "Mensagem apagada",
  message_edit: "Mensagem editada",
  message_bulk_delete: "Mensagens apagadas em massa",
  member_join: "Membro entrou",
  member_leave: "Membro saiu",
  member_kick: "Membro expulso",
  member_update: "Perfil do membro atualizado",
  moderation_ban: "Banimento aplicado",
  moderation_kick: "Expulsão aplicada",
  moderation_timeout: "Timeout aplicado",
  moderation_untimeout: "Timeout removido",
  moderation_unban: "Banimento removido",
  moderation_mute: "Silenciamento aplicado",
  moderation_warn: "Advertência aplicada",
  moderation_purge: "Limpeza de mensagens",
  moderation_clear_warnings: "Advertências removidas",
  moderation_dm_failed: "Falha no aviso por DM",
  security_detection: "Proteção detectou uma infração",
  security_blocked_word: "Palavra bloqueada",
  security_spam: "Spam detectado",
  security_link: "Link bloqueado",
  security_action_applied: "Ação automática aplicada",
  security_action_failed: "Falha na ação automática",
  security_delete_failed: "Falha ao apagar mensagem",
  security_role_restored: "Cargo protegido restaurado",
  welcome_sent: "Boas-vindas enviadas",
  goodbye_sent: "Despedida enviada",
  welcome_error: "Falha nas boas-vindas",
  goodbye_error: "Falha na despedida",
  voice_update: "Movimentação em chamada",
  economy_voice_reward: "Recompensa de atividade em voz",
  economy_message_reward: "Recompensa de atividade no chat",
  economy_daily: "Recompensa diária",
  economy_work: "Recompensa de trabalho",
  economy_purchase: "Compra na loja",
  economy_transfer: "Transferência de ZCoins",
  ticket_create: "Ticket aberto",
  ticket_claim: "Ticket assumido",
  ticket_close: "Ticket fechado",
  ticket_delete: "Ticket removido",
  ticket_transcript: "Transcrição do ticket gerada",
  ticket_activity: "Atividade de ticket",
  channel_create: "Canal criado",
  channel_delete: "Canal removido",
  channel_update: "Canal atualizado",
  role_create: "Cargo criado",
  role_delete: "Cargo removido",
  role_update: "Cargo atualizado",
  guild_update: "Servidor atualizado",
  emoji_update: "Emojis atualizados",
  sticker_update: "Figurinhas atualizadas",
  invite_create: "Convite criado",
  invite_delete: "Convite removido",
  thread_create: "Tópico criado",
  thread_delete: "Tópico removido",
  thread_update: "Tópico atualizado",
  webhook_update: "Webhooks atualizados"
};

const DEFAULT_TYPES = Object.fromEntries(Object.keys(CHANNELS).map(key => [key, true]));

const FIELD_LABELS = {
  userId: "Membro",
  authorId: "Autor",
  targetId: "Alvo",
  moderatorId: "Responsável",
  channelId: "Canal",
  roleId: "Cargo",
  reason: "Motivo",
  action: "Ação executada",
  duration: "Duração",
  amount: "Quantidade",
  balance: "Saldo após evento",
  deleted: "Mensagens removidas",
  failed: "Falhas",
  from: "Origem",
  to: "Destino",
  error: "Detalhe do erro",
  messageId: "ID da mensagem",
  detection: "Detecção",
  punishment: "Punição",
  incidentId: "Incidente",
  ticketId: "Ticket",
  category: "Categoria",
  status: "Status",
  before: "Antes",
  after: "Depois",
  content: "Conteúdo",
  attachments: "Anexos",
  nicknameBefore: "Apelido anterior",
  nicknameAfter: "Apelido atual",
  rolesAdded: "Cargos adicionados",
  rolesRemoved: "Cargos removidos"
};

const COLORS = {
  messages: 0x8296A5,
  members: 0x42B8A8,
  moderation: 0xD96B75,
  server: 0x35BFD0,
  voice: 0x8193B2,
  security: 0xD7A34B,
  economy: 0x55B9A5,
  tickets: 0x6C9FD0
};

const GROUP_LABELS = {
  messages: "MENSAGENS",
  members: "MEMBROS",
  moderation: "MODERAÇÃO",
  server: "SERVIDOR",
  voice: "VOZ",
  security: "SEGURANÇA",
  economy: "ECONOMIA",
  tickets: "TICKETS"
};

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.logs || typeof server.logs !== "object") {
    server.logs = {
      enabled: false,
      categoryId: null,
      channelMode: "normal",
      channels: {},
      createdChannels: [],
      enabledTypes: { ...DEFAULT_TYPES },
      accessRoleIds: [],
      ignoredChannels: [],
      retentionDays: 30,
      history: []
    };
  }
  const config = server.logs;
  config.channels = config.channels && typeof config.channels === "object" ? config.channels : {};
  config.forumThreads = config.forumThreads && typeof config.forumThreads === "object" ? config.forumThreads : {};
  if (!["normal", "forum"].includes(config.channelMode)) config.channelMode = "normal";
  if (!Array.isArray(config.createdChannels)) config.createdChannels = Object.values(config.channels).filter(Boolean);
  config.enabledTypes = { ...DEFAULT_TYPES, ...(config.enabledTypes || {}) };
  config.accessRoleIds = Array.isArray(config.accessRoleIds) ? config.accessRoleIds : [];
  config.ignoredChannels = Array.isArray(config.ignoredChannels) ? config.ignoredChannels : [];
  config.history = Array.isArray(config.history) ? config.history : [];
  config.retentionDays = Number.isInteger(Number(config.retentionDays)) ? Math.max(1, Math.min(365, Number(config.retentionDays))) : 30;
  return config;
}

async function configure(guildId, changes = {}) {
  const config = getConfig(guildId);
  if (typeof changes.enabled === "boolean") config.enabled = changes.enabled;
  if (changes.channelMode !== undefined) {
    if (!["normal", "forum"].includes(changes.channelMode)) throw new Error("Escolha canal normal ou fórum.");
    config.channelMode = changes.channelMode;
  }
  if (changes.channels && typeof changes.channels === "object") {
    for (const [key, id] of Object.entries(changes.channels)) {
      if (!Object.prototype.hasOwnProperty.call(CHANNELS, key) || (id !== null && typeof id !== "string")) {
        throw new Error("Canal de log inválido.");
      }
      if (id) config.channels[key] = id;
      else delete config.channels[key];
    }
  }
  if (changes.enabledTypes && typeof changes.enabledTypes === "object") {
    for (const [key, value] of Object.entries(changes.enabledTypes)) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_TYPES, key) || typeof value !== "boolean") {
        throw new Error("Tipo de log inválido.");
      }
      config.enabledTypes[key] = value;
    }
  }
  if (Array.isArray(changes.accessRoleIds)) config.accessRoleIds = [...new Set(changes.accessRoleIds.map(String))];
  if (Array.isArray(changes.ignoredChannels)) config.ignoredChannels = [...new Set(changes.ignoredChannels.map(String))];
  if (changes.retentionDays !== undefined) {
    const days = Number(changes.retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("A retenção deve ficar entre 1 e 365 dias.");
    config.retentionDays = days;
  }
  await storage.save();
  return config;
}

async function setupGuild(guild, channelMode) {
  if (!guild?.channels || !guild?.roles) throw new Error("Servidor inválido.");
  const config = getConfig(guild.id);
  if (!config.enabled) return { skipped: true, reason: "Logs desativados" };
  if (channelMode !== undefined) {
    if (!["normal", "forum"].includes(channelMode)) throw new Error("Escolha canal normal ou fórum.");
    config.channelMode = channelMode;
  }
  const forumMode = config.channelMode === "forum";
  let category = config.categoryId ? guild.channels.cache.get(config.categoryId) : null;
  if (!category || category.type !== ChannelType.GuildCategory) {
    category = await guild.channels.create({
      name: "logs・Zyphor",
      type: ChannelType.GuildCategory,
      reason: "Configuração automática dos logs do Gojo"
    });
    config.categoryId = category.id;
  } else if (category.name !== "logs・Zyphor") {
    await category.setName("logs・Zyphor", "Padronização da central de logs do Gojo").catch(() => null);
  }

  const me = guild.members.me || await guild.members.fetchMe();
  const overwrite = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] },
    ...config.accessRoleIds.filter(id => guild.roles.cache.has(id)).map(id => ({
      id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
    }))
  ];

  const serverPermissions = storage.getServer(guild.id).permissions || {};
  const managerRoleId = serverPermissions.managerRoleId;
  const managerUserId = serverPermissions.managerUserId;
  if (managerRoleId && guild.roles.cache.has(managerRoleId) && !overwrite.some(item => item.id === managerRoleId)) {
    overwrite.push({ id: managerRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] });
  }
  if (managerUserId && !overwrite.some(item => item.id === managerUserId)) {
    overwrite.push({ id: managerUserId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] });
  }

  await category.permissionOverwrites.set(overwrite).catch(error => {
    console.error("[GOJO LOGS] Não foi possível ajustar a privacidade da categoria:", error);
  });

  if (forumMode) {
    let forum = config.forumChannelId ? await guild.channels.fetch(config.forumChannelId).catch(() => null) : null;
    if (!forum || forum.type !== ChannelType.GuildForum) {
      forum = await guild.channels.create({
        name: "📰・logs・Zyphor",
        type: ChannelType.GuildForum,
        parent: category.id,
        permissionOverwrites: overwrite,
        reason: "Criação da central única de logs em fórum do Gojo"
      });
      config.forumChannelId = forum.id;
      if (!config.createdChannels.includes(forum.id)) config.createdChannels.push(forum.id);
      config.forumThreads = {};
    } else {
      if (forum.name !== "📰・logs・Zyphor") await forum.setName("📰・logs・Zyphor", "Padronização da central de logs").catch(() => null);
      if (forum.parentId !== category.id) await forum.setParent(category.id, { lockPermissions: false }).catch(() => null);
      await forum.permissionOverwrites.set(overwrite).catch(error => console.error("[GOJO LOGS] Não foi possível atualizar as permissões do fórum:", error));
    }

    // Um fórum central com apenas uma postagem por categoria (8 no total).
    for (const key of Object.keys(CHANNELS)) config.channels[key] = forum.id;
    for (const [group, label] of Object.entries(GROUP_LABELS)) {
      let thread = config.forumThreads[group]
        ? await guild.channels.fetch(config.forumThreads[group]).catch(() => null)
        : null;
      if (!thread || thread.parentId !== forum.id || typeof thread.send !== "function") {
        const starter = new EmbedBuilder()
          .setColor(COLORS[group] || COLORS.server)
          .setTitle("Logs • " + label)
          .setDescription("Todos os registros da categoria **" + label.toLowerCase() + "** serão publicados nesta única postagem.")
          .setFooter({ text: "ZYPhor • GOJO • Registro contínuo" });
        thread = await forum.threads.create({
          name: "📰・logs・" + group,
          message: { embeds: [starter], allowedMentions: { parse: [] } },
          autoArchiveDuration: 10080,
          reason: "Criação da postagem única da categoria: " + group
        });
        config.forumThreads[group] = thread.id;
        await storage.save();
      }
    }
  } else {
    for (const [key, suffix] of Object.entries(CHANNELS)) {
      const expectedName = "📰・logs・" + suffix;
      let channel = config.channels[key] ? guild.channels.cache.get(config.channels[key]) : null;
      if (!channel || channel.type !== ChannelType.GuildText) {
        channel = await guild.channels.create({
          name: expectedName,
          type: ChannelType.GuildText,
          parent: category.id,
          permissionOverwrites: overwrite,
          reason: "Criação automática dos canais de logs do Gojo (normal)"
        });
        config.channels[key] = channel.id;
        if (!config.createdChannels.includes(channel.id)) config.createdChannels.push(channel.id);
        continue;
      }

      // Só altera nome, categoria e permissões de canais que o próprio Gojo criou.
      if (config.createdChannels.includes(channel.id)) {
        if (channel.name !== expectedName) await channel.setName(expectedName, "Padronização dos canais de logs").catch(() => null);
        if (channel.parentId !== category.id) await channel.setParent(category.id, { lockPermissions: false }).catch(() => null);
        await channel.permissionOverwrites.set(overwrite).catch(() => null);
      }
    }
  }

  config.enabled = true;
  await storage.save();
  return config;
}

function typeForEvent(type) {
  const value = String(type || "");
  if (value.startsWith("security")) return "security";
  if (value.startsWith("moderation_")) return "moderation";
  if (value.startsWith("ticket_")) return "tickets";
  if (value.startsWith("economy_")) return "economy";
  if (["message_delete", "message_edit", "message_bulk_delete"].includes(value)) return "messages";
  if (["member_join", "member_leave", "member_update", "welcome_sent", "goodbye_sent", "welcome_error", "goodbye_error"].includes(value)) return "members";
  if (value.startsWith("voice")) return "voice";
  if (["channel_create", "channel_delete", "channel_update", "role_create", "role_delete", "role_update", "guild_update", "emoji_update", "sticker_update", "invite_create", "invite_delete", "thread_create", "thread_delete", "thread_update", "webhook_update"].includes(value)) return "server";
  return "server";
}

function titleFor(type) {
  return EVENT_LABELS[type] || String(type).replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function threadNameFor(type) {
  const slug = titleFor(type).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return ("📰・" + (slug || String(type).toLowerCase())).slice(0, 100);
}

function formatValue(key, value) {
  const text = String(value).slice(0, 900);
  if (/(channelId|ChannelId|^from$|^to$)/i.test(key) && /^\d{17,20}$/.test(text)) return `<#${text}>`;
  if (/roleId|RoleId/i.test(key) && /^\d{17,20}$/.test(text)) return `<@&${text}>`;
  if ((key === "rolesAdded" || key === "rolesRemoved") && text !== "Nenhum") return text.split(",").map(id => id.trim()).filter(id => /^\d{17,20}$/.test(id)).map(id => `<@&${id}>`).join(", ") || text;
  if (/(userId|targetId|moderatorId|authorId)/i.test(key) && /^\d{17,20}$/.test(text)) return `<@${text}>`;
  if (/^incidentId$/.test(key) && text.length > 40) return text.slice(0, 40) + "…";
  return text;
}

function makeLogEmbed(guild, type, details = {}, timestamp = Date.now()) {
  const group = typeForEvent(type);
  const summary = typeof details._content === "string" ? details._content.trim() : "";
  const fields = Object.entries(details)
    .filter(([key, value]) => key !== "_content" && value !== undefined && value !== null && typeof value !== "object")
    .slice(0, 12)
    .map(([key, value]) => ({
      name: FIELD_LABELS[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, letter => letter.toUpperCase()).slice(0, 256),
      value: formatValue(key, value).slice(0, 1024) || "—",
      inline: ["userId", "targetId", "moderatorId", "channelId", "roleId", "action", "duration", "amount", "balance"].includes(key)
    }));

  const embed = new EmbedBuilder()
    .setColor(COLORS[group] || COLORS.server)
    .setAuthor({
      name: `ZYPhor  •  GOJO  •  ${GROUP_LABELS[group] || "REGISTRO"}`,
      iconURL: guild.iconURL?.({ size: 128 }) || undefined
    })
    .setTitle(titleFor(type))
    .setDescription((summary || "O Gojo registrou uma alteração neste servidor.").slice(0, 3800))
    .setFooter({ text: `${guild.name}  •  Log automático` })
    .setTimestamp(new Date(timestamp));

  if (fields.length) embed.addFields(...fields.slice(0, 25));
  return embed;
}

async function record(guildId, type, details = {}) {
  const config = getConfig(guildId);
  const group = typeForEvent(type);
  if (!config.enabled || config.enabledTypes[group] === false) return null;
  const sourceChannelId = details?.channelId ? String(details.channelId) : (details?.to || details?.from ? String(details.to || details.from) : null);
  if (sourceChannelId && config.ignoredChannels.includes(sourceChannelId)) return null;

  const targetId = details?.targetId || details?.userId || null;
  if (targetId) {
    const duplicate = config.history.find(item =>
      item.type === String(type) &&
      String(item.details?.targetId || item.details?.userId || "") === String(targetId) &&
      Date.now() - Number(item.timestamp || 0) < 2500
    );
    if (duplicate) return duplicate;
  }

  const entry = {
    id: Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    type: String(type).slice(0, 80),
    details,
    timestamp: Date.now()
  };
  config.history.unshift(entry);
  config.history = config.history.slice(0, 3000);
  await storage.save();

  const guild = global.client?.guilds?.cache?.get(String(guildId));
  const channelId = config.channels[group];
  const channel = guild && channelId && !config.ignoredChannels.includes(channelId)
    ? await guild.channels.fetch(channelId).catch(() => null)
    : null;
  const isForumChannel = channel?.type === ChannelType.GuildForum;
  if (!channel || (!channel.isTextBased?.() && !isForumChannel)) {
    console.error("[GOJO LOGS] Canal de destino inválido para o evento " + type + " no servidor " + guildId + ".");
    return entry;
  }

  const embed = makeLogEmbed(guild, type, details, entry.timestamp);
  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (channel.type === ChannelType.GuildForum) {
    const forumGroup = group;
    let thread = config.forumThreads?.[forumGroup]
      ? await guild.channels.fetch(config.forumThreads[forumGroup]).catch(() => null)
      : null;

    if (!thread || thread.parentId !== channel.id || typeof thread.send !== "function") {
      thread = await channel.threads.create({
        name: threadNameFor(type),
        message: {
          embeds: [new EmbedBuilder()
            .setColor(COLORS[group] || COLORS.server)
            .setTitle("Log • " + titleFor(type))
            .setDescription("Postagem fixa para os registros: **" + titleFor(type).toLowerCase() + "**.")
            .setFooter({ text: "ZYPhor • GOJO • Registro contínuo" })],
          allowedMentions: { parse: [] }
        },
        autoArchiveDuration: 10080,
        reason: "Recriação da postagem fixa do evento: " + type
      }).catch(error => {
        console.error("[GOJO LOGS] Falha ao criar postagem do evento " + type + ":", error);
        return null;
      });
      if (thread) {
        config.forumThreads[forumGroup] = thread.id;
        await storage.save();
      }
    }
    if (thread) {
      if (thread.archived) {
        await thread.setArchived(false).catch(error => {
          console.error("[GOJO LOGS] Não foi possível reabrir a postagem:", error);
          thread = null;
        });
      }
      if (thread) {
        await thread.send(payload).catch(async error => {
          console.error("[GOJO LOGS] Falha ao publicar no tópico de logs:", error);
          if ([10003, 10008, 50083].includes(Number(error?.code))) {
            delete config.forumThreads[forumGroup];
            await storage.save().catch(() => null);
          }
        });
      }
    }
  } else {
    await channel.send(payload).catch(error => console.error("[GOJO LOGS] Falha ao publicar:", error));
  }
  return entry;
}

async function publish(guild, type, content, details = {}) {
  return record(guild.id, type, { ...details, _content: String(content).slice(0, 3800) });
}

function getHistory(guildId, options = {}) {
  const config = getConfig(guildId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
  return config.history.filter(entry => !options.type || entry.type === options.type).slice(0, limit);
}

async function clearHistory(guildId) {
  getConfig(guildId).history = [];
  await storage.save();
  return true;
}

function getChannel(guildId, type) {
  return getConfig(guildId).channels[type] || null;
}

async function cleanExpiredLogs() {
  const now = Date.now();
  for (const server of Object.values(storage.getData().servers || {})) {
    const cfg = server?.logs;
    if (!cfg || !Array.isArray(cfg.history)) continue;
    const cutoff = now - Math.max(1, Number(cfg.retentionDays) || 30) * 86400000;
    cfg.history = cfg.history.filter(entry => Number(entry.timestamp) >= cutoff);
  }
  await storage.save();
}

module.exports = {
  getConfig,
  configure,
  setupGuild,
  record,
  publish,
  getHistory,
  clearHistory,
  getChannel,
  cleanExpiredLogs,
  createServerLog: async (guildId, type, details = {}) => record(guildId, type, details)
};
