
"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const storage = require("./storage");
const messageFormat = require("./message_format");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

const EMOJIS = {
  certo: "<:certo:1580339742539522199>",
  erro: "<:erro:1580339754694611015>",
  alerta: "<:alerta:1580339737770721412>",
  load: "<a:load:1580345338219471051>",
  voltar: "<:voltare:1580339789218189434>",
  avancar: "<:voltard:1580339787485679676>",
  config: "<:config:1580339747845574887>"
};

const MAX_PAGES = 50;
const MAX_COMPONENTS = 5;
const MAX_OPTIONS = 25;

function getPanelConfig(guildId) {
  const server = storage.getServer(guildId);

  server.panels ??= {};
  server.panels.items ??= {};
  server.panels.history ??= [];

  return server.panels;
}

async function save() {
  return storage.save();
}

function createPanelId() {
  return `panel-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function validImage(url) {
  return typeof url === "string" &&
    /^https:\/\/.+\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url);
}

function cleanText(value, max = 2000) {
  return String(value || "").trim().slice(0, max);
}

function validatePanel(panel) {
  if (!panel || typeof panel !== "object") {
    throw new Error("Painel inválido.");
  }

  if (!panel.title || panel.title.length > 150) {
    throw new Error("O título precisa ter até 150 caracteres.");
  }

  if (panel.description && panel.description.length > 2000) {
    throw new Error("A descrição excede o limite.");
  }

  if (panel.image && !validImage(panel.image)) {
    throw new Error("Imagem inválida. Use uma URL HTTPS de imagem.");
  }

  if (!Array.isArray(panel.pages) ||
      panel.pages.length < 1 ||
      panel.pages.length > MAX_PAGES) {
    throw new Error("O painel precisa ter entre 1 e 50 páginas.");
  }

  for (const page of panel.pages) {
    if (!page.title || page.title.length > 150) {
      throw new Error("Uma página possui título inválido.");
    }

    if (!Array.isArray(page.menus)) {
      throw new Error("Menus da página inválidos.");
    }

    if (page.menus.length > MAX_COMPONENTS) {
      throw new Error("Limite de menus excedido.");
    }

    for (const menu of page.menus) {
      if (!menu.id || !menu.placeholder) {
        throw new Error("Menu sem ID ou placeholder.");
      }

      if (!Array.isArray(menu.options) ||
          menu.options.length < 1 ||
          menu.options.length > MAX_OPTIONS) {
        throw new Error("Cada menu precisa ter de 1 a 25 opções.");
      }

      const values = new Set();

      for (const option of menu.options) {
        if (!option.label || !option.value) {
          throw new Error("Opção de menu inválida.");
        }

        if (values.has(option.value)) {
          throw new Error("Valores duplicados em um menu.");
        }

        values.add(option.value);
      }
    }
  }

  return true;
}

function createDefaultPanel(options = {}) {
  return {
    id: options.id || createPanelId(),
    title: cleanText(options.title || "Painel do Gojo", 150),
    description: cleanText(
      options.description || "Selecione uma opção abaixo.",
      2000
    ),
    image: options.image || null,
    color: options.color || "default",
    format: messageFormat.normalizeFormat(options.format),
    pages: [
      {
        id: "inicio",
        title: "Página inicial",
        description: "Bem-vindo ao painel.",
        menus: [],
        buttons: []
      }
    ],
    currentPage: 0,
    channelId: null,
    messageId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function createPanel(guildId, options = {}) {
  const config = getPanelConfig(guildId);
  const panel = createDefaultPanel(options);

  if (config.items[panel.id]) {
    throw new Error("ID de painel já existente.");
  }

  validatePanel(panel);

  config.items[panel.id] = panel;

  await save();

  return panel;
}

async function updatePanel(guildId, panelId, changes = {}) {
  const config = getPanelConfig(guildId);
  const panel = config.items[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  const allowed = [
    "title",
    "description",
    "image",
    "color",
    "format",
    "pages"
  ];

  const updated = {
    ...panel
  };

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(changes, key)) {
      updated[key] = changes[key];
    }
  }

  updated.updatedAt = new Date().toISOString();

  validatePanel(updated);

  config.items[panelId] = updated;

  await save();

  if (updated.channelId && updated.messageId) {
    await refreshPanel(guildId, panelId);
  }

  return updated;
}

async function deletePanel(guildId, panelId) {
  const config = getPanelConfig(guildId);
  const panel = config.items[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  config.history.unshift({
    id: panel.id,
    title: panel.title,
    deletedAt: new Date().toISOString()
  });

  config.history = config.history.slice(0, 100);

  delete config.items[panelId];

  await save();

  return true;
}

function buildMenu(menu, panelId, pageId) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(
      `gojo_panel_select:${panelId}:${pageId}:${menu.id}`
    )
    .setPlaceholder(menu.placeholder.slice(0, 150))
    .setMinValues(1)
    .setMaxValues(1);

  select.addOptions(
    menu.options.map(option => {
      const item = {
        label: option.label.slice(0, 100),
        value: option.value.slice(0, 100)
      };

      if (option.description) {
        item.description = option.description.slice(0, 100);
      }

      if (option.emoji) {
        item.emoji = option.emoji;
      }

      return item;
    })
  );

  return new ActionRowBuilder().addComponents(select);
}

function buildButtons(page, panelId) {
  if (!Array.isArray(page.buttons) || !page.buttons.length) {
    return [];
  }

  return page.buttons.slice(0, 5).map(button => {
    const styles = {
      primary: ButtonStyle.Primary,
      secondary: ButtonStyle.Secondary,
      success: ButtonStyle.Success,
      danger: ButtonStyle.Danger
    };

    return new ButtonBuilder()
      .setCustomId(
        `gojo_panel_button:${panelId}:${page.id}:${button.id}`
      )
      .setLabel(String(button.label).slice(0, 80))
      .setStyle(styles[button.style] || ButtonStyle.Secondary)
      .setDisabled(Boolean(button.disabled));
  });
}

function buildPanelMessage(panel, pageIndex = 0) {
  const page = panel.pages[pageIndex];

  if (!page) {
    throw new Error("Página não encontrada.");
  }

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${page.title}\n` +
        `${page.description || panel.description || ""}`
      )
    );

  if (panel.image && validImage(panel.image)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(panel.image)
      )
    );
  }

  for (const menu of page.menus) {
    container.addActionRowComponents(
      buildMenu(menu, panel.id, page.id)
    );
  }

  const buttons = buildButtons(page, panel.id);

  if (buttons.length) {
    for (let i = 0; i < buttons.length; i += 5) {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          buttons.slice(i, i + 5)
        )
      );
    }
  }

  const navigation = [];

  if (pageIndex > 0) {
    navigation.push(
      new ButtonBuilder()
        .setCustomId(`gojo_panel_page:${panel.id}:${pageIndex - 1}`)
        .setEmoji("1580339789218189434")
        .setStyle(ButtonStyle.Secondary)
      );
  }

  if (pageIndex < panel.pages.length - 1) {
    navigation.push(
      new ButtonBuilder()
        .setCustomId(`gojo_panel_page:${panel.id}:${pageIndex + 1}`)
        .setEmoji("1580339787485679676")
        .setStyle(ButtonStyle.Secondary)
    );
  }

  if (navigation.length) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(navigation)
    );
  }

  return {
    flags: V2,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

async  function publishPanel(guild, panelId, channelId) {
  const config = getPanelConfig(guild.id);
  const panel = config.items[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  const channel = await guild.channels.fetch(channelId);

  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal inválido.");
  }

  const message = await channel.send(
    buildPanelMessage(panel, 0)
  );

  panel.channelId = channel.id;
  panel.messageId = message.id;
  panel.currentPage = 0;
  panel.updatedAt = new Date().toISOString();

  await save();

  return message;
}

async function refreshPanel(guildId, panelId) {
  const config = getPanelConfig(guildId);
  const panel = config.items[panelId];

  if (!panel || !panel.channelId || !panel.messageId) {
    return false;
  }

  const client = global.client;

  if (!client) {
    throw new Error("Cliente Discord ainda não foi iniciado.");
  }

  const channel = await client.channels
    .fetch(panel.channelId)
    .catch(() => null);

  if (!channel) {
    return false;
  }

  const message = await channel.messages
    .fetch(panel.messageId)
    .catch(() => null);

  if (!message) {
    return false;
  }

  await message.edit(
    buildPanelMessage(panel, panel.currentPage || 0)
  );

  return true;
}

async function changePage(interaction, panelId, pageIndex) {
  const config = getPanelConfig(interaction.guild.id);
  const panel = config.items[panelId];

  if (!panel) {
    return interaction.reply({
      content: `${EMOJIS.erro} Painel não encontrado.`,
      flags: EPHEMERAL
    });
  }

  if (!Number.isInteger(pageIndex) ||
      pageIndex < 0 ||
      pageIndex >= panel.pages.length) {
    return interaction.reply({
      content: "Página inválida.",
      flags: EPHEMERAL
    });
  }

  panel.currentPage = pageIndex;
  await save();

  await interaction.update(
    buildPanelMessage(panel, pageIndex)
  );
}

async function handleInteraction(interaction) {
  if (!interaction.guild || !interaction.customId) {
    return false;
  }

  const id = interaction.customId;

  try {
    if (interaction.isButton() &&
        id.startsWith("gojo_panel_page:")) {
      const [, panelId, page] = id.split(":");

      await changePage(
        interaction,
        panelId,
        Number(page)
      );

      return true;
    }

    if (interaction.isStringSelectMenu() &&
        id.startsWith("gojo_panel_select:")) {
      const [, panelId, pageId, menuId] = id.split(":");

      const config = getPanelConfig(interaction.guild.id);
      const panel = config.items[panelId];

      if (!panel) {
        await interaction.reply({
          content: "Esse painel não existe mais.",
          flags: EPHEMERAL
        });

        return true;
      }

      const page = panel.pages.find(item => item.id === pageId);
      const menu = page?.menus.find(item => item.id === menuId);
      const option = menu?.options.find(
        item => item.value === interaction.values[0]
      );

      if (!option) {
        await interaction.reply({
          content: "Opção não encontrada.",
          flags: EPHEMERAL
        });

        return true;
      }

      return {
        handled: true,
        panelId,
        pageId,
        menuId,
        value: option.value,
        option,
        user: interaction.user,
        interaction
      };
    }

    if (interaction.isButton() &&
        id.startsWith("gojo_panel_button:")) {
      const [, panelId, pageId, buttonId] = id.split(":");

      const config = getPanelConfig(interaction.guild.id);
      const panel = config.items[panelId];

      const page = panel?.pages.find(item => item.id === pageId);
      const button = page?.buttons?.find(
        item => item.id === buttonId
      );

      if (!button) {
        await interaction.reply({
          content: "Botão não encontrado.",
          flags: EPHEMERAL
        });

        return true;
      }

      return {
        handled: true,
        type: "button",
        panelId,
        pageId,
        buttonId,
        button,
        user: interaction.user,
        interaction
      };
    }

    return false;
  } catch (error) {
    console.error("[GOJO PANELS]", error);

    const response = {
      content: `${EMOJIS.erro} Não consegui executar essa ação.`,
      flags: EPHEMERAL
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }

    return true;
  }
}

async function loading(interaction, message = "Carregando...") {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${EMOJIS.load} ${message}`
      )
    );

  if (interaction.deferred || interaction.replied) {
    return interaction.followUp({
      flags: V2 | EPHEMERAL,
      components: [container]
    });
  }

  return interaction.reply({
    flags: V2 | EPHEMERAL,
    components: [container]
  });
}

async function confirmation(interaction, message) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${EMOJIS.certo} ${message}`
      )
    );

  if (interaction.deferred || interaction.replied) {
    return interaction.followUp({
      flags: V2 | EPHEMERAL,
      components: [container]
    });
  }

  return interaction.reply({
    flags: V2 | EPHEMERAL,
    components: [container]
  });
}

function canManagePanel(member, serverConfig) {
  if (!member) return false;

  if (member.id === member.guild.ownerId) {
    return true;
  }

  const manager = serverConfig.manager;

  if (!manager) return false;

  if (manager.userId === member.id) {
    return true;
  }

  if (manager.roleId &&
      member.roles.cache.has(manager.roleId)) {
    return true;
  }

  return false;
}

async function addPage(guildId, panelId, page) {
  const config = getPanelConfig(guildId);
  const panel = config.items[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  if (panel.pages.length >= MAX_PAGES) {
    throw new Error("Limite de páginas atingido.");
  }

  if (!page.id || panel.pages.some(p => p.id === page.id)) {
    throw new Error("ID de página inválido ou duplicado.");
  }

  panel.pages.push({
    id: page.id,
    title: cleanText(page.title, 150),
    description: cleanText(page.description, 2000),
    menus: page.menus || [],
    buttons: page.buttons || []
  });

  validatePanel(panel);

  await save();

  if (panel.messageId) {
    await refreshPanel(guildId, panelId);
  }

  return panel;
}

async function removePage(guildId, panelId, pageId) {
  const config = getPanelConfig(guildId);
  const panel = config.items[panelId];

  if (!panel) {
    throw new Error("Painel não encontrado.");
  }

  if (panel.pages.length <= 1) {
    throw new Error("O painel precisa manter pelo menos uma página.");
  }

  panel.pages = panel.pages.filter(page => page.id !== pageId);

  panel.currentPage = Math.min(
    panel.currentPage || 0,
    panel.pages.length - 1
  );

  await save();

  if (panel.messageId) {
    await refreshPanel(guildId, panelId);
  }

  return panel;
}

module.exports = {
  EMOJIS,
  getPanelConfig,
  createDefaultPanel,
  createPanel,
  updatePanel,
  deletePanel,
  addPage,
  removePage,
  publishPanel,
  refreshPanel,
  buildPanelMessage,
  handleInteraction,
  canManagePanel,
  loading,
  confirmation
};
