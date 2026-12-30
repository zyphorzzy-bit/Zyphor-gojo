
"use strict";

const {
  ChannelType,
  PermissionFlagsBits,
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder
} = require("discord.js");

const storage = require("./storage");
const logs = require("./logs");
const messageFormat = require("./message_format");
const EMOJIS = require("./emojis");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const locks = new Set();
const assignmentLocks = new Set();

function emojiMarkup(key) {
  const value = EMOJIS[String(key || "")];
  return typeof value === "string" ? value : "";
}

function parseEmoji(value) {
  if (!value) return undefined;

  const match = String(value).match(
    /^<(a?):([a-zA-Z0-9_]+):(\d+)>$/
  );

  if (match) {
    return {
      id: match[3],
      name: match[2],
      animated: match[1] === "a"
    };
  }

  if (/^\d{17,20}$/.test(String(value))) {
    return { id: String(value) };
  }

  return { name: String(value) };
}

function getServer(guildId) {
  return storage.getServer(guildId);
}

function save() {
  return storage.save();
}

function getTicketConfig(guildId) {
  const server = getServer(guildId);

  if (!server.tickets) {
    server.tickets = {};
  }

  const config = server.tickets;

  config.enabled ??= false;
  config.format ??= "v2";
  config.categoryId ??= null;
  config.creationMode ??= "channel";
  config.parentChannelId ??= null;
  config.supportRoleId ??= null;
  config.supportRoleIds = Array.isArray(config.supportRoleIds) ? [...new Set(config.supportRoleIds.filter(Boolean).map(String))].slice(0, 4) : (config.supportRoleId ? [String(config.supportRoleId)] : []);
  config.supportRoleId = config.supportRoleIds[0] || config.supportRoleId || null;
  config.logChannelId ??= null;
  config.openTickets ??= {};
  config.records ??= {};
  config.counter ??= 0;
  config.panels ??= {};
  config.managerUserId ??= null;
  config.managerRoleId ??= null;
  config.managementMode ??= "buttons";
  config.managementActions ??= { rename: true, assume: true, release: true, transfer: true, add: true, remove: true, close: true };
  config.managementEmojis ??= { rename:"✏️", assume:"🧑‍💼", release:"🔓", transfer:"🔁", add:"➕", remove:"➖", close:"🔒" };

  return config;
}

function getTicketByChannel(guildId, channelId) {
  const config = getTicketConfig(guildId);
  return Object.values(config.records || {}).find(record =>
    record && String(record.channelId) === String(channelId) && !["closed", "deleted"].includes(String(record.status || "").toLowerCase())
  ) || null;
}

function createDefaultPanel() {
  return {
    name: "Atendimento",
    title: "Central de Atendimento",
    description:
      "Selecione abaixo o assunto desejado para abrir um atendimento com nossa equipe.",
    image: null,
    channelId: null,
    messageId: null,
    buttons: [],
    menus: [
      {
        id: "principal",
        placeholder: "Selecione o tipo de atendimento",
        options: [
          {
            label: "Suporte",
            description: "Preciso de ajuda.",
            value: "suporte",
            emoji: "ticket"
          },
          {
            label: "Compras",
            description: "Dúvidas sobre compras.",
            value: "compras",
            emoji: "compra"
          },
          {
            label: "Pagamento",
            description: "Problemas com pagamentos.",
            value: "pagamento",
            emoji: "pagamento"
          }
        ]
      }
    ]
  };
}

function validatePanel(panel) {
  if (!panel || typeof panel !== "object") {
    throw new Error("Painel inválido.");
  }

  panel.menus = Array.isArray(panel.menus) ? panel.menus : [];
  panel.buttons = Array.isArray(panel.buttons) ? panel.buttons : [];

  if (panel.menus.length > 5 || panel.menus.length + Math.ceil(panel.buttons.length / 5) > 5) {
    throw new Error("O painel ultrapassa o limite de 5 linhas de componentes do Discord.");
  }

  if (panel.buttons.length > 25) {
    throw new Error("O painel permite no máximo 25 botões.");
  }

  for (const button of panel.buttons) {
    if (!button.id || !button.label || !button.value) {
      throw new Error("Botão sem identificador, texto ou valor.");
    }
    if (String(button.label).length > 80 || String(button.value).length > 100) {
      throw new Error("O texto do botão ou valor ultrapassa o limite permitido.");
    }
  }

  for (const menu of panel.menus) {
    if (!menu.id || !menu.placeholder) {
      throw new Error("Menu sem identificador ou placeholder.");
    }

    if (!Array.isArray(menu.options) ||
        menu.options.length < 1 ||
        menu.options.length > 25) {
      throw new Error("Cada menu precisa ter de 1 a 25 opções.");
    }

    const values = new Set();

    for (const option of menu.options) {
      if (!option.label || !option.value) {
        throw new Error("Opção sem nome ou valor.");
      }

      if (values.has(option.value)) {
        throw new Error("Existem opções com valores duplicados.");
      }

      values.add(option.value);
    }
  }

  return true;
}

function createPanel(guildId, panelId, panelData = {}) {
  if (!/^[a-zA-Z0-9_-]{1,30}$/.test(panelId)) {
    throw new Error("ID do painel inválido.");
  }

  const config = getTicketConfig(guildId);

  if (config.panels[panelId]) {
    throw new Error("Esse painel já existe.");
  }

  const panel = {
    ...createDefaultPanel(),
    ...panelData
  };

  validatePanel(panel);

  config.panels[panelId] = panel;
  return save().then(() => panel);
}

async function updatePanel(guildId, panelId, changes) {
  const config = getTicketConfig(guildId);
  const panel = config.panels[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  const updated = {
    ...panel,
    ...changes
  };

  validatePanel(updated);

  if (updated.image && !messageFormat.isSafeImageUrl(updated.image)) {
    throw new Error("A imagem precisa ser uma URL HTTPS válida e segura.");
  }

  config.panels[panelId] = updated;

  await save();

  if (updated.channelId && updated.messageId) {
    const channel = await global.client?.channels
      ?.fetch(updated.channelId)
      .catch(() => null);

    const message = await channel?.messages
      ?.fetch(updated.messageId)
      .catch(() => null);

    if (message) {
      await message.edit(buildPanelMessage(updated, panelId));
    }
  }

  return updated;
}

async function deletePanel(guildId, panelId) {
  const config = getTicketConfig(guildId);

  if (!config.panels[panelId]) {
    throw new Error("Painel não encontrado.");
  }

  delete config.panels[panelId];
  await save();
}

function buildPanelComponents(panel, panelId) {
  const rows = [];
  for (const menu of (panel.menus || [])) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`gojo_ticket_select:${panelId}:${menu.id}`)
      .setPlaceholder(menu.placeholder.slice(0, 150))
      .setMinValues(1)
      .setMaxValues(1);
    select.addOptions(menu.options.map(option => {
      const item = { label: option.label.slice(0, 100), value: option.value.slice(0, 100) };
      if (option.description) item.description = option.description.slice(0, 100);
      if (option.emoji) item.emoji = parseEmoji(
        EMOJIS[option.emoji]
          ? `<:${EMOJIS[option.emoji].name}:${EMOJIS[option.emoji].id}>`
          : option.emoji
      );
      return item;
    }));
    rows.push(new ActionRowBuilder().addComponents(select));
  }

  const styles = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success: ButtonStyle.Success,
    danger: ButtonStyle.Danger
  };
  const buttons = (panel.buttons || []).map(button => {
    const item = new ButtonBuilder()
      .setCustomId(`gojo_ticket_button:${panelId}:${button.id}`)
      .setLabel(String(button.label).slice(0, 80))
      .setStyle(styles[button.style] || ButtonStyle.Primary);
    if (button.emoji) item.setEmoji(parseEmoji(
      EMOJIS[button.emoji]
        ? `<:${EMOJIS[button.emoji].name}:${EMOJIS[button.emoji].id}>`
        : button.emoji
    ));
    return item;
  });
  for (let index = 0; index < buttons.length; index += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(index, index + 5)));
  }
  if (rows.length > 5) throw new Error("O painel ultrapassa o limite de componentes do Discord.");
  return rows;
}

function buildPanelMessage(panel, panelId) {
  return messageFormat.buildMessage({
    format: panel.format || "v2",
    title: panel.title || "Central de Atendimento",
    description: panel.description || "Escolha uma opção abaixo.",
    image: panel.image || null,
    components: buildPanelComponents(panel, panelId),
    allowedMentions: { parse: [] }
  });
}

async function publishTicketPanel(guild, panelId, channelId) {
  const config = getTicketConfig(guild.id);
  const panel = config.panels[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  const channel = await guild.channels.fetch(channelId);

  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal inválido.");
  }

  let message = null;

  if (panel.messageId && panel.channelId) {
    const oldChannel = await guild.channels
      .fetch(panel.channelId)
      .catch(() => null);

    message = await oldChannel?.messages
      ?.fetch(panel.messageId)
      .catch(() => null);
  }

  if (!(panel.menus || []).length && !(panel.buttons || []).length) {
    throw new Error("Adicione pelo menos um botão ou select menu antes de publicar o painel.");
  }

  const payload = buildPanelMessage({ ...panel, format: panel.format || config.format }, panelId);

  if (message && message.channelId === channel.id) {
    await message.edit(payload);
  } else {
    message = await channel.send(payload);
  }

  panel.channelId = channel.id;
  panel.messageId = message.id;

  await save();

  return message;
}

async function configureTickets(guildId, changes) {
  const config = getTicketConfig(guildId);

  const allowed = [
    "enabled",
    "format",
    "categoryId",
    "creationMode",
    "parentChannelId",
    "supportRoleId",
    "supportRoleIds",
    "logChannelId",
    "managerUserId",
    "managerRoleId",
    "managementMode",
    "managementActions",
    "managementEmojis"
  ];

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(changes, key)) {
      if (key === "managementMode" && !["buttons", "select"].includes(changes[key])) throw new Error("Formato de gerenciamento inválido.");
      if (key === "managementEmojis") {
        const emojiKeys = ["rename","assume","release","transfer","add","remove","close"];
        if (!changes[key] || typeof changes[key] !== "object" || Array.isArray(changes[key])) throw new Error("Emojis de gerenciamento inválidos.");
        config.managementEmojis = Object.fromEntries(emojiKeys.map(action => [action, String(changes[key][action] || "").slice(0,100)]));
        continue;
      }
      if (key === "managementActions") {
        const allowedActions = ["rename", "assume", "release", "transfer", "add", "remove", "close"];
        if (!changes[key] || typeof changes[key] !== "object" || Array.isArray(changes[key])) throw new Error("Ações de gerenciamento inválidas.");
        config.managementActions = Object.fromEntries(allowedActions.map(action => [action, changes[key][action] !== false]));
        continue;
      }
      if (key === "supportRoleIds") {
        config.supportRoleIds = [...new Set((Array.isArray(changes[key]) ? changes[key] : []).filter(Boolean).map(String))].slice(0, 4);
        config.supportRoleId = config.supportRoleIds[0] || null;
        continue;
      }
      config[key] = key === "format" ? messageFormat.normalizeFormat(changes[key]) : changes[key];
    }
  }

  await save();
  return config;
}

function isSupportMember(member, config, record) {
  if (!member || !config) return false;

  if (member.id === member.guild.ownerId) {
    return true;
  }

  if (config.managerUserId &&
      member.id === config.managerUserId) {
    return true;
  }

  if (config.managerRoleId &&
      member.roles.cache.has(config.managerRoleId)) {
    return true;
  }

  const roles = [
    ...(Array.isArray(record?.supportRoleIds) ? record.supportRoleIds : []),
    record?.supportRoleId,
    ...(Array.isArray(config.supportRoleIds) ? config.supportRoleIds : []),
    config.supportRoleId
  ].filter(Boolean);

  return [...new Set(roles.map(String))].some(roleId => member.roles.cache.has(roleId));
}

function slug(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 35) || "atendimento";
}

function createRecordId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildTicketWelcome(record, config = {}) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${emojiMarkup("ticket")} Atendimento #${record.number}\n` +
        `**Responsável:** <@${record.userId}>\n` +
        `**Assunto:** ${record.subject}\n` +
        `**Categoria:** ${record.category}\n` +
        `**Equipe:** ${(record.supportRoleIds?.length ? record.supportRoleIds : (record.supportRoleId ? [record.supportRoleId] : [])).map(roleId => `<@&${roleId}>`).join(", ") || "Equipe configurada"}\n` +
        `**Situação:** Aberto\n\n` +
        "A equipe foi notificada. Aguarde o atendimento."
      )
    );

  const actionDefinitions = [
    ["rename", "Renomear", ButtonStyle.Secondary],
    ["assume", "Assumir", ButtonStyle.Success],
    ["release", "Liberar", ButtonStyle.Secondary],
    ["transfer", "Transferir", ButtonStyle.Secondary],
    ["add", "Adicionar", ButtonStyle.Secondary],
    ["remove", "Remover", ButtonStyle.Secondary],
    ["close", "Fechar ticket", ButtonStyle.Danger]
  ];
  const enabledActions = actionDefinitions.filter(([action]) =>
    config.managementActions?.[action] !== false
  );
  const rows = [];

  if ((config.managementMode || "buttons") === "select") {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`gojo_ticket_manage:${record.id}`)
      .setPlaceholder("Gerenciar este ticket")
      .addOptions(enabledActions.map(([action, label]) => ({
        label,
        value: action,
        emoji: parseEmoji(config.managementEmojis?.[action] || ({rename:"✏️",assume:"🧑‍💼",release:"🔓",transfer:"🔁",add:"➕",remove:"➖",close:"🔒"})[action])
      })));
    rows.push(new ActionRowBuilder().addComponents(select));
  } else {
    const buttons = enabledActions.map(([action, label, style]) =>
      new ButtonBuilder()
        .setCustomId(`gojo_ticket_action:${record.id}:${action}`)
        .setLabel(label)
        .setStyle(style)
        .setEmoji(parseEmoji(config.managementEmojis?.[action] || ({rename:"✏️",assume:"🧑‍💼",release:"🔓",transfer:"🔁",add:"➕",remove:"➖",close:"🔒"})[action]))
    );
    for (let index = 0; index < buttons.length; index += 5) {
      rows.push(new ActionRowBuilder().addComponents(buttons.slice(index, index + 5)));
    }
  }

  container.addActionRowComponents(...rows);

  return {
    flags: V2,
    components: [container]
  };
}

async function sendLog(guild, config, description, files = []) {
  await logs.publish(guild, "ticket_activity", String(description).slice(0, 3000), {}).catch(error => console.error("[GOJO TICKETS LOGS]", error));
  const centralLogChannelId = logs.getChannel(guild.id, "tickets");
  if (!config.logChannelId || String(config.logChannelId) === String(centralLogChannelId || "")) return;

  const channel = await guild.channels
    .fetch(config.logChannelId)
    .catch(() => null);

  if (!channel || !channel.isTextBased()) return;

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${emojiMarkup("ticket")} CENTRAL DE ATENDIMENTO · REGISTRO\n${description}\n-# ZYPhor • ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
      )
    );

  await channel.send({
    flags: V2,
    components: [container],
    files,
    allowedMentions: { parse: [] }
  }).catch(() => null);
}

async function createTicket(interaction, panelId, menuId, buttonId = null) {
  const guild = interaction.guild;
  const user = interaction.user;

  if (!guild) {
    return interaction.reply({
      content: "Esse sistema só funciona dentro de um servidor.",
      flags: EPHEMERAL
    });
  }

  const config = getTicketConfig(guild.id);

  if (!config.enabled) {
    return interaction.reply({
      content: `${emojiMarkup("erro")} O sistema de tickets está desativado.`,
      flags: EPHEMERAL
    });
  }

  const panel = config.panels[panelId];
  const menu = menuId ? panel?.menus?.find(item => item.id === menuId) : null;
  const selected = buttonId
    ? panel?.buttons?.find(item => item.id === buttonId)
    : menu?.options.find(item => item.value === interaction.values?.[0]);

  if (!selected) {
    return interaction.reply({
      content: "Essa opção não está mais disponível.",
      flags: EPHEMERAL
    });
  }

  const lockKey = `${guild.id}:${user.id}`;

  if (locks.has(lockKey) || config.openTickets[user.id]) {
    return interaction.reply({
      content: `${emojiMarkup("alerta")} Você já possui um ticket aberto neste servidor.`,
      flags: EPHEMERAL
    });
  }

  locks.add(lockKey);

  let record;

  try {
    await interaction.deferReply({ flags: EPHEMERAL });

    const number = ++config.counter;
    const id = createRecordId();

    record = {
      id,
      number,
      guildId: guild.id,
      userId: user.id,
      username: interaction.member?.displayName || user.globalName || user.username || user.id,
      userTag: user.tag || user.username,
      subject: selected.label,
      category: selected.value,
      supportRoleIds: [...new Set([...(Array.isArray(selected.supportRoleIds) ? selected.supportRoleIds : []), selected.supportRoleId, ...(config.supportRoleIds || []), config.supportRoleId].filter(Boolean).map(String))].slice(0, 4),
      supportRoleId: selected.supportRoleId || config.supportRoleIds?.[0] || config.supportRoleId || null,
      panelId,
      status: "creating",
      createdAt: new Date().toISOString(),
      assignedTo: null,
      participants: []
    };

    // Reserva imediatamente o ticket para impedir duplicações.
    config.openTickets[user.id] = id;
    config.records[id] = record;

    await save();

    const overwrites = [
      {
        id: guild.id,
        deny: [
          PermissionFlagsBits.ViewChannel
        ]
      },
      {
        id: user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks
        ]
      },
      {
        id: interaction.client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages
        ]
      }
    ];

    for (const roleId of record.supportRoleIds || (record.supportRoleId ? [record.supportRoleId] : [])) {
      if (!roleId || roleId === guild.id) continue;
      overwrites.push({
        id: roleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles
        ]
      });
    }

    const ticketName = `ticket-${slug(interaction.member?.displayName || user.globalName || user.username || user.id)}-${String(number).padStart(4, "0")}`;
    let channel;
    if (config.creationMode === "thread") {
      const parent = config.parentChannelId
        ? await guild.channels.fetch(config.parentChannelId).catch(() => null)
        : null;
      if (!parent || parent.type !== ChannelType.GuildText) {
        throw new Error("Configure um canal de texto válido como base dos tópicos privados de ticket.");
      }
      channel = await parent.threads.create({
        name: ticketName,
        type: ChannelType.PrivateThread,
        invitable: false,
        autoArchiveDuration: 10080,
        reason: `Ticket aberto por ${user.tag}`
      });
      await channel.members.add(user.id);
      // Nunca tratar @everyone como equipe de suporte. Em tópicos privados,
      // somente o autor e membros reais do cargo de suporte configurado são convidados.
      for (const roleId of record.supportRoleIds || (record.supportRoleId ? [record.supportRoleId] : [])) {
        if (!roleId || roleId === guild.id) continue;
        const supportRole = await guild.roles.fetch(roleId).catch(() => null);
        if (!supportRole || supportRole.managed) continue;
        const supportMembers = await guild.members.fetch({ role: supportRole.id }).catch(() => supportRole.members || new Map());
        for (const member of supportMembers.values()) {
          if (!member.roles.cache.has(supportRole.id)) continue;
          await channel.members.add(member.id).catch(error => {
            console.warn("[GOJO TICKETS] Não foi possível adicionar membro da equipe ao tópico:", member.id, error.message);
          });
        }
      }
    } else {
      channel = await guild.channels.create({
        name: ticketName,
        type: ChannelType.GuildText,
        parent: config.categoryId || undefined,
        topic: `Gojo Ticket ${id} | Usuário ${user.id}`,
        permissionOverwrites: overwrites,
        reason: `Ticket aberto por ${user.tag}`
      });
    }

    record.channelId = channel.id;
    record.status = "open";

    await save();

    const welcomeMessage = await channel.send({
      ...buildTicketWelcome(record, config),
      allowedMentions: { users: [user.id], roles: [], parse: [] }
    });
    record.welcomeMessageId = welcomeMessage.id;
    await save();
    const supportRoleIds = record.supportRoleIds || (record.supportRoleId ? [record.supportRoleId] : []);
    if (supportRoleIds.length) {
      await channel.send({
        content: supportRoleIds.map(roleId => `<@&${roleId}>`).join(" ") + ` novo atendimento aberto por <@${user.id}>. Alguém da equipe pode assumir?`,
        allowedMentions: { users: [user.id], roles: supportRoleIds, parse: [] }
      }).catch(error => console.warn("[GOJO TICKETS] Falha ao notificar equipe:", error.message));
    }

    await sendLog(
      guild,
      config,
      `**Aberto:** #${number}\n` +
      `**Usuário:** <@${user.id}>\n` +
      `**Assunto:** ${selected.label}\n` +
      `**Canal:** <#${channel.id}>`
    );

    await interaction.editReply({
      content: `${emojiMarkup("certo")} Seu atendimento foi criado: <#${channel.id}>`
    });

  } catch (error) {
    if (record) {
      delete config.openTickets[user.id];
      delete config.records[record.id];
      await save().catch(() => null);

      if (record.channelId) {
        const channel = await guild.channels
          .fetch(record.channelId)
          .catch(() => null);

        await channel?.delete("Falha ao concluir criação do ticket")
          .catch(() => null);
      }
    }

    console.error("[GOJO TICKETS]", error);

    const message = `${emojiMarkup("erro")} Não consegui criar seu ticket. Verifique as permissões do Gojo.`;

    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: message }).catch(() => null);
    } else {
      await interaction.reply({
        content: message,
        flags: EPHEMERAL
      }).catch(() => null);
    }
  } finally {
    locks.delete(lockKey);
  }
}

function buildModal(recordId, type) {
  const configs = {
    rename: {
      title: "Renomear atendimento",
      label: "Novo nome do ticket",
      placeholder: "Ex: suporte-pagamento"
    },
    transfer: {
      title: "Transferir atendimento",
      label: "ID do novo responsável ou cargo",
      placeholder: "Cole o ID do usuário ou cargo"
    },
    add: {
      title: "Adicionar participante",
      label: "ID do usuário",
      placeholder: "Cole o ID do usuário"
    },
    remove: {
      title: "Remover participante",
      label: "ID do usuário",
      placeholder: "Cole o ID do usuário"
    }
  };

  const data = configs[type];
  if (!data) return null;

  const input = new TextInputBuilder()
    .setCustomId("value")
    .setLabel(data.label)
    .setPlaceholder(data.placeholder)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  return new ModalBuilder()
    .setCustomId(`gojo_ticket_modal:${recordId}:${type}`)
    .setTitle(data.title)
    .addComponents(
      new ActionRowBuilder().addComponents(input)
    );
}

async function handleTicketManagement(interaction, recordId, actionOverride = null) {
  const config = getTicketConfig(interaction.guild.id);
  const record = config.records[recordId];

  if (!record || record.status !== "open") {
    return interaction.reply({
      content: "Esse ticket não está mais aberto.",
      flags: EPHEMERAL
    });
  }

  if (!isSupportMember(interaction.member, config, record)) {
    return interaction.reply({
      content: `${emojiMarkup("erro")} Somente a equipe de suporte autorizada pode gerenciar este ticket.`,
      flags: EPHEMERAL
    });
  }

  const action = actionOverride || interaction.values?.[0];

  if (action === "close") {
    return closeTicket(interaction, recordId);
  }

  if (action === "assume") {
    if (record.assignedTo && record.assignedTo !== interaction.user.id) {
      return interaction.reply({
        content: `${emojiMarkup("alerta")} Este atendimento já foi assumido por <@${record.assignedTo}>. O responsável atual precisa liberar o ticket antes de outra pessoa assumir.` ,
        flags: EPHEMERAL,
        allowedMentions: { parse: [] }
      });
    }

    if (assignmentLocks.has(recordId)) {
      return interaction.reply({
        content: `${emojiMarkup("alerta")} Outra pessoa está assumindo este atendimento. Tente novamente em instantes.`,
        flags: EPHEMERAL
      });
    }

    assignmentLocks.add(recordId);
    try {
      record.assignedTo = interaction.user.id;
      await save();
      const ticketChannel=await interaction.guild.channels.fetch(record.channelId).catch(()=>null);
      const welcomeMessage=record.welcomeMessageId?await ticketChannel?.messages.fetch(record.welcomeMessageId).catch(()=>null):null;
      if(welcomeMessage) await welcomeMessage.edit(buildTicketWelcome(record,config)).catch(()=>null);
      await ticketChannel?.send({content:`Atendimento assumido por <@${interaction.user.id}>.`,allowedMentions:{users:[interaction.user.id],parse:[]}}).catch(()=>null);
      await interaction.reply({
        content: `${emojiMarkup("certo")} Você assumiu este atendimento.`,
        flags: EPHEMERAL
      });
      await sendLog(interaction.guild, config, `**Ticket #${record.number} assumido por:** <@${interaction.user.id}>`);
    } finally {
      assignmentLocks.delete(recordId);
    }
    return;
  }

  if (action === "release") {
    if (!record.assignedTo) {
      return interaction.reply({ content: `${emojiMarkup("alerta")} Este atendimento ainda não foi assumido.`, flags: EPHEMERAL });
    }
    if (record.assignedTo !== interaction.user.id) {
      return interaction.reply({
        content: `${emojiMarkup("erro")} Somente <@${record.assignedTo}> pode liberar o atendimento.`,
        flags: EPHEMERAL,
        allowedMentions: { parse: [] }
      });
    }
    record.assignedTo = null;
    await save();
    const ticketChannel=await interaction.guild.channels.fetch(record.channelId).catch(()=>null);
    const welcomeMessage=record.welcomeMessageId?await ticketChannel?.messages.fetch(record.welcomeMessageId).catch(()=>null):null;
    if(welcomeMessage) await welcomeMessage.edit(buildTicketWelcome(record,config)).catch(()=>null);
    await interaction.reply({
      content: `${emojiMarkup("certo")} Você liberou o atendimento para outro membro da equipe.`,
      flags: EPHEMERAL
    });
    await sendLog(interaction.guild, config, `**Ticket #${record.number} liberado por:** <@${interaction.user.id}>`);
    return;
  }

  const modal = buildModal(recordId, action);

  if (!modal) {
    return interaction.reply({
      content: "Ação inválida.",
      flags: EPHEMERAL
    });
  }

  return interaction.showModal(modal);
}

async function handleTicketModal(interaction, recordId, action) {
  const config = getTicketConfig(interaction.guild.id);
  const record = config.records[recordId];

  if (!record || record.status !== "open") {
    return interaction.reply({
      content: "Esse ticket não está mais aberto.",
      flags: EPHEMERAL
    });
  }

  if (!isSupportMember(interaction.member, config, record)) {
    return interaction.reply({
      content: "Você não tem autorização para isso.",
      flags: EPHEMERAL
    });
  }

  const value = interaction.fields.getTextInputValue("value").trim();
  const channel = await interaction.guild.channels
    .fetch(record.channelId)
    .catch(() => null);

  if (!channel) {
    return interaction.reply({
      content: "Canal do ticket não encontrado.",
      flags: EPHEMERAL
    });
  }

  if (action === "rename") {
    const name = slug(value);

    await channel.setName(name);

    record.channelName = name;
    await save();

    await interaction.reply({
      content: `${emojiMarkup("certo")} Ticket renomeado para **${name}**.`,
      flags: EPHEMERAL
    });

    await sendLog(
      interaction.guild,
      config,
      `**Ticket #${record.number} renomeado por:** <@${interaction.user.id}>\n**Novo nome:** ${name}`
    );

    return;
  }

  if (!/^\d{17,20}$/.test(value)) {
    return interaction.reply({
      content: "ID inválido. Confira o ID informado.",
      flags: EPHEMERAL
    });
  }

  if (action === "transfer") {
    const role = await interaction.guild.roles.fetch(value).catch(() => null);
    const member = await interaction.guild.members.fetch(value).catch(() => null);

    if (!role && !member) {
      return interaction.reply({
        content: "Não encontrei esse usuário ou cargo.",
        flags: EPHEMERAL
      });
    }

    if (role) {
      await channel.permissionOverwrites.edit(role.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true
      });

      record.supportRoleId = role.id;
      record.assignedTo = null;
    } else {
      await channel.permissionOverwrites.edit(member.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true
      });

      record.assignedTo = member.id;
    }

    await save();

    await interaction.reply({
      content: `${emojiMarkup("certo")} Atendimento transferido.`,
      flags: EPHEMERAL
    });

    await sendLog(
      interaction.guild,
      config,
      `**Ticket #${record.number} transferido por:** <@${interaction.user.id}>\n**Destino:** ${role ? `<@&${role.id}>` : `<@${member.id}>`}`
    );

    return;
  }

  if (action === "add") {
    const member = await interaction.guild.members.fetch(value).catch(() => null);

    if (!member) {
      return interaction.reply({
        content: "Usuário não encontrado.",
        flags: EPHEMERAL
      });
    }

    if (member.id === record.userId) {
      return interaction.reply({
        content: "Essa pessoa já é responsável pelo ticket.",
        flags: EPHEMERAL
      });
    }

    await channel.permissionOverwrites.edit(member.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true
    });

    if (!record.participants.includes(member.id)) {
      record.participants.push(member.id);
    }

    await save();

    await interaction.reply({
      content: `${emojiMarkup("certo")} Participante adicionado.`,
      flags: EPHEMERAL
    });

    await sendLog(
      interaction.guild,
      config,
      `**Participante adicionado ao ticket #${record.number}:** <@${member.id}>`
    );

    return;
  }

  if (action === "remove") {
    if (value === record.userId) {
      return interaction.reply({
        content: "Não é possível remover o autor do ticket.",
        flags: EPHEMERAL
      });
    }

    await channel.permissionOverwrites.delete(value).catch(() => null);

    record.participants = record.participants.filter(
      id => id !== value
    );

    await save();

    await interaction.reply({
      content: `${emojiMarkup("certo")} Participante removido.`,
      flags: EPHEMERAL
    });

    await sendLog(
      interaction.guild,
      config,
      `**Participante removido do ticket #${record.number}:** <@${value}>`
    );
  }
}

async function buildTicketTranscript(channel, record) {
  const collected = [];
  let before;
  for (let page = 0; page < 10; page += 1) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch || !batch.size) break;
    collected.push(...batch.values());
    before = batch.last()?.id;
    if (batch.size < 100) break;
  }
  const ordered = collected.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const lines = [
    "ZYPhor • TRANSCRIPT DO ATENDIMENTO",
    "===================================",
    `Ticket: #${record.number}`,
    `Autor: ${record.username || record.userTag || record.userId} (${record.userId})`,
    `Assunto: ${record.subject || record.category || "Não informado"}`,
    `Criado em: ${record.createdAt || "Não informado"}`,
    `Fechado por: ${record.closedByTag || record.closedBy || "Não informado"}`,
    `Fechado em: ${record.closedAt || "Não informado"}`,
    "",
    "HISTÓRICO",
    "---------"
  ];
  for (const message of ordered) {
    const stamp = new Date(message.createdTimestamp).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const author = message.author?.tag || message.author?.username || "Usuário";
    const body = String(message.content || "");
    const attachments = [...message.attachments.values()].map(file => file.url).join(" | ");
    const embeds = message.embeds.map(embed => [embed.title, embed.description].filter(Boolean).join(" — ")).filter(Boolean).join(" | ");
    lines.push(`[${stamp}] ${author}:`);
    if (body) lines.push(body);
    if (embeds) lines.push(`[Conteúdo incorporado] ${embeds}`);
    if (attachments) lines.push(`[Anexos] ${attachments}`);
    if (!body && !embeds && !attachments) lines.push("[Mensagem sem texto]");
    lines.push("");
  }
  return new AttachmentBuilder(Buffer.from(lines.join("\\n"), "utf8"), {
    name: `ticket-${record.number}-transcript.txt`
  });
}

async function closeTicket(interaction, recordId) {
  const config = getTicketConfig(interaction.guild.id);
  const record = config.records[recordId];

  if (!record || record.status !== "open") {
    return interaction.reply({ content: "Esse ticket já foi fechado ou não existe.", flags: EPHEMERAL });
  }
  if (!isSupportMember(interaction.member, config, record)) {
    return interaction.reply({ content: "Somente a equipe autorizada pode fechar tickets.", flags: EPHEMERAL });
  }

  await interaction.deferReply({ flags: EPHEMERAL });
  const channel = await interaction.guild.channels.fetch(record.channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.messages) {
    return interaction.editReply({ content: "Não encontrei o canal do ticket para excluir." });
  }

  record.status = "closed";
  record.closedAt = new Date().toISOString();
  record.closedBy = interaction.user.id;
  record.closedByTag = interaction.user.tag || interaction.user.username;
  if (config.openTickets[record.userId] === record.id) delete config.openTickets[record.userId];

  const transcript = await buildTicketTranscript(channel, record).catch(error => {
    console.error("[GOJO TICKETS] Falha ao gerar transcript:", error);
    return null;
  });

  // Registra o fechamento antes de excluir o canal, preservando o histórico no data.json.
  await save();

  const ratingMenu = new StringSelectMenuBuilder()
    .setCustomId(`gojo_ticket_rating:${interaction.guild.id}:${record.id}`)
    .setPlaceholder("Escolha uma nota de 1 a 5")
    .addOptions([1, 2, 3, 4, 5].map(value => ({
      label: `${value} ${value === 1 ? "estrela" : "estrelas"}`,
      value: String(value),
      description: value === 5 ? "Atendimento excelente" : value === 1 ? "Atendimento ruim" : "Avaliar atendimento"
    })));

  const ratingUser = await interaction.client.users.fetch(record.userId).catch(() => null);
  if (ratingUser) {
    await ratingUser.send({
      content: `**Como foi seu atendimento?**\nO ticket **#${record.number}** foi encerrado. Escolha uma nota de 1 a 5. Você só poderá avaliar este ticket uma vez.`,
      components: [new ActionRowBuilder().addComponents(ratingMenu)],
      allowedMentions: { parse: [] }
    }).then(() => {
      record.feedbackRequestedAt = new Date().toISOString();
      return save();
    }).catch(error => console.error("[GOJO TICKETS] Não foi possível enviar avaliação por DM:", error));
  }

  // Atualiza a resposta da interação antes de excluir o canal de origem.
  // Assim o webhook da interação não tenta editar uma mensagem invalidada pela exclusão.
  await interaction.editReply({
    content: `${emojiMarkup("load")} Encerrando o ticket #${record.number} e registrando o histórico...`
  }).catch(error => {
    console.warn("[GOJO TICKETS] Não foi possível atualizar a confirmação antes do fechamento:", error.message || error);
  });

  let deleted = false;
  try {
    await channel.delete(`Ticket #${record.number} fechado por ${interaction.user.tag || interaction.user.id}`);
    deleted = true;
    record.status = "deleted";
    record.deletedAt = new Date().toISOString();
    await save();
  } catch (error) {
    console.error("[GOJO TICKETS] Não foi possível excluir o canal do ticket:", error);
    record.status = "closed";
    record.deleteError = String(error.message || error).slice(0, 500);
    await save().catch(() => null);
  }

  await sendLog(
    interaction.guild,
    config,
    `**STATUS:** ${deleted ? "FECHADO E CANAL EXCLUÍDO" : "FECHADO, MAS O CANAL NÃO PÔDE SER EXCLUÍDO"}\n**Ticket:** #${record.number}\n**Autor:** <@${record.userId}>\n**Assunto:** ${record.subject || record.category || "Não informado"}\n**Fechado por:** <@${interaction.user.id}>\n**Canal:** ${channel.id}\n**Transcript:** ${transcript ? "anexado abaixo" : "não foi possível gerar"}`,
    transcript ? [transcript] : []
  );

  if (!deleted) {
    await interaction.followUp({
      content: `${emojiMarkup("alerta")} Ticket #${record.number} foi marcado como fechado, mas não consegui excluir o canal. Verifique a permissão Gerenciar canais do Gojo.`,
      flags: EPHEMERAL
    }).catch(error => {
      console.warn("[GOJO TICKETS] Não foi possível enviar o aviso de exclusão:", error.message || error);
    });
  }
}

async function closeAllOpenTickets(guild, actor) {
  if (!guild) throw new Error("Servidor inválido.");
  const config = getTicketConfig(guild.id);
  const actorId = String(actor?.id || guild.client?.user?.id || "");
  const actorTag = String(actor?.tag || actor?.username || "Dashboard");
  const records = Object.values(config.records || {}).filter(record => record && ["open", "creating"].includes(String(record.status || "").toLowerCase()));
  let closed = 0;
  let failed = 0;
  for (const record of records) {
    const channel = await guild.channels.fetch(record.channelId).catch(() => null);
    record.status = "closed";
    record.closedAt = new Date().toISOString();
    record.closedBy = actorId;
    record.closedByTag = actorTag;
    if (config.openTickets[record.userId] === record.id) delete config.openTickets[record.userId];
    const transcript = channel?.isTextBased?.() && channel.messages ? await buildTicketTranscript(channel, record).catch(() => null) : null;
    await save();
    let deleted = false;
    if (channel?.deletable) {
      try {
        await channel.delete("Ticket #" + record.number + " encerrado em massa pelo Dashboard");
        deleted = true;
        record.status = "deleted";
        record.deletedAt = new Date().toISOString();
        await save();
      } catch (error) {
        record.deleteError = String(error.message || error).slice(0, 500);
        await save().catch(() => null);
      }
    } else {
      record.deleteError = channel ? "O bot não tem permissão para excluir este canal." : "Canal do ticket não encontrado.";
      await save().catch(() => null);
    }
    if (deleted) closed++; else failed++;
    await sendLog(guild, config, "**STATUS:** " + (deleted ? "FECHADO E CANAL EXCLUÍDO" : "MARCADO COMO FECHADO; CANAL NÃO EXCLUÍDO") + "\\n**Ticket:** #" + record.number + "\\n**Autor:** <@" + record.userId + ">\\n**Assunto:** " + (record.subject || record.category || "Não informado") + "\\n**Fechado por:** <@" + actorId + ">\\n**Fechamento em massa pelo Dashboard.**", transcript ? [transcript] : []);
  }
  return { total: records.length, closed, failed };
}
async function handleTicketInteraction(interaction) {
  const id = interaction.customId || "";
  if (interaction.isStringSelectMenu() && id.startsWith("gojo_ticket_rating:")) {
    const [, guildId, recordId] = id.split(":");
    const config = getTicketConfig(guildId);
    const record = config.records[recordId];
    if (!record || !["closed", "deleted"].includes(record.status)) {
      await interaction.reply({ content: "Este ticket não está disponível para avaliação.", flags: EPHEMERAL });
      return true;
    }
    if (String(interaction.user.id) !== String(record.userId)) {
      await interaction.reply({ content: "Somente quem abriu o ticket pode avaliar este atendimento.", flags: EPHEMERAL });
      return true;
    }
    if (record.feedback?.submittedAt) {
      await interaction.reply({ content: "Você já avaliou este atendimento. Obrigado pelo feedback!", flags: EPHEMERAL });
      return true;
    }
    const rating = Number(interaction.values?.[0]);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      await interaction.reply({ content: "Nota inválida.", flags: EPHEMERAL });
      return true;
    }
    record.feedback = { rating, submittedAt: new Date().toISOString(), userId: interaction.user.id };
    await save();
    const guild = global.client?.guilds?.cache?.get(String(guildId));
    if (guild) {
      await sendLog(guild, config,
        `**AVALIAÇÃO DE ATENDIMENTO**\\n**Nota:** ${rating}/5 ${"★".repeat(rating)}\\n**Ticket:** #${record.number}\\n**Usuário:** <@${record.userId}>\\n**Staff responsável:** ${record.assignedTo ? `<@${record.assignedTo}>` : record.closedBy ? `<@${record.closedBy}>` : "Não identificado"}\\n**Assunto:** ${record.subject || record.category || "Não informado"}`);
    }
    await interaction.update({ content: `Obrigado! Sua avaliação de **${rating}/5** foi registrada.`, components: [] });
    return true;
  }
  if (!interaction.guild) return false;

  try {
    if (interaction.isButton() && id.startsWith("gojo_ticket_button:")) {
      const [, panelId, buttonId] = id.split(":");
      await createTicket(interaction, panelId, null, buttonId);
      return true;
    }

    if (interaction.isButton() && id.startsWith("gojo_ticket_action:")) {
      const [, recordId, action] = id.split(":");
      await handleTicketManagement(interaction, recordId, action);
      return true;
    }

    if (interaction.isStringSelectMenu()) {
      if (id.startsWith("gojo_ticket_select:")) {
        const [, panelId, menuId] = id.split(":");

        await createTicket(interaction, panelId, menuId);
        return true;
      }

      if (id.startsWith("gojo_ticket_manage:")) {
        const recordId = id.split(":")[1];

        await handleTicketManagement(interaction, recordId);
        return true;
      }
    }

    if (interaction.isModalSubmit() &&
        id.startsWith("gojo_ticket_modal:")) {
      const [, recordId, action] = id.split(":");

      await handleTicketModal(interaction, recordId, action);
      return true;
    }

    return false;
  } catch (error) {
    console.error("[GOJO TICKETS]", error);

    const response = {
      content: `${emojiMarkup("erro")} Ocorreu um erro ao executar essa ação.`,
      flags: EPHEMERAL
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }

    return true;
  }
}

module.exports = {
  EMOJIS,
  emojiMarkup,
  getTicketConfig,
  getTicketByChannel,
  createDefaultPanel,
  createPanel,
  updatePanel,
  deletePanel,
  configureTickets,
  publishTicketPanel,
  buildPanelComponents,
  buildPanelMessage,
  buildTicketWelcome,
  handleTicketInteraction,
  openTicket: createTicket,
  closeTicket,
  closeAllOpenTickets,
  isSupportMember
};
