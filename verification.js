"use strict";

const crypto = require("crypto");

const {
  MessageFlags,
  PermissionFlagsBits,
  ContainerBuilder,
  TextDisplayBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");

const storage = require("./storage");
const messageFormat = require("./message_format");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const CODE_LIFETIME = 10 * 60 * 1000;

function getConfig(guildId) {
  const server = storage.getServer(guildId);

  server.verification ??= {};

  const config = server.verification;
  config.enabled ??= false;
  config.format ??= "v2";
  config.channelId ??= null;
  config.verifiedRoleId ??= null;
  config.logChannelId ??= null;
  config.title ??= "Verificação";
  config.description ??=
    "Para acessar o servidor, inicie sua verificação abaixo.";
  config.image ??= null;
  config.successMessage ??=
    "Sua verificação foi concluída com sucesso!";
  config.failureMessage ??=
    "Não foi possível concluir sua verificação.";
  config.pending ??= {};
  config.verified ??= {};

  return config;
}

async function save() {
  return storage.save();
}

function validImage(url) {
  return typeof url === "string" &&
    /^https:\/\/.+\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url);
}

function makePanel(config) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${config.title}\n${config.description}`
      )
    );

  if (config.image && validImage(config.image)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(config.image)
      )
    );
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("gojo_verify_start")
        .setLabel("Iniciar verificação")
        .setStyle(ButtonStyle.Primary)
    )
  );

  return {
    flags: V2,
    components: [container]
  };
}

async function publishPanel(guild, channelId) {
  const config = getConfig(guild.id);

  const channel = await guild.channels.fetch(channelId);

  if (!channel || !channel.isTextBased()) {
    throw new Error("Canal de verificação inválido.");
  }

  const message = await channel.send(makePanel(config));

  config.channelId = channel.id;
  config.messageId = message.id;

  await save();

  return message;
}

async function updateConfig(guildId, changes) {
  const config = getConfig(guildId);

  const allowed = [
    "enabled",
    "channelId",
    "verifiedRoleId",
    "logChannelId",
    "title",
    "description",
    "image",
    "successMessage",
    "failureMessage"
  ];

  for (const key of allowed) {
    if (!Object.prototype.hasOwnProperty.call(changes, key)) {
      continue;
    }

    const value = changes[key];

    if (typeof value === "string" && value.length > 2000) {
      throw new Error(`${key} excede o limite de caracteres.`);
    }

    if (key === "image" && value && !validImage(value)) {
      throw new Error("Imagem precisa ser uma URL HTTPS válida.");
    }

    config[key] = key === "format" ? messageFormat.normalizeFormat(value) : value;
  }

  await save();

  return config;
}

function generateCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

function createCodeHash(code, userId, guildId) {
  return crypto
    .createHash("sha256")
    .update(`${guildId}:${userId}:${code}`)
    .digest("hex");
}

async function sendLog(guild, config, message) {
  if (!config.logChannelId) return;

  const channel = await guild.channels
    .fetch(config.logChannelId)
    .catch(() => null);

  if (!channel || !channel.isTextBased()) return;

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## Registro de Verificação\n${message}`
      )
    );

  await channel.send({
    flags: V2,
    components: [container],
    allowedMentions: { parse: [] }
  }).catch(() => null);
}

function buildCodeModal() {
  const input = new TextInputBuilder()
    .setCustomId("verification_code")
    .setLabel("Código recebido por mensagem privada")
    .setPlaceholder("Digite os 6 números")
    .setMinLength(6)
    .setMaxLength(6)
    .setStyle(TextInputStyle.Short)
    .setRequired(true);

  return new ModalBuilder()
    .setCustomId("gojo_verify_submit")
    .setTitle("Confirmar verificação")
    .addComponents(
      new ActionRowBuilder().addComponents(input)
    );
}

async function startVerification(interaction) {
  const guild = interaction.guild;
  const user = interaction.user;

  const config = getConfig(guild.id);

  if (!config.enabled) {
    return interaction.reply({
      content: "O sistema de verificação está desativado.",
      flags: EPHEMERAL
    });
  }

  if (!config.verifiedRoleId) {
    return interaction.reply({
      content: "A equipe ainda não configurou o cargo de verificado.",
      flags: EPHEMERAL
    });
  }

  if (config.verified[user.id]) {
    return interaction.reply({
      content: "Você já está verificado.",
      flags: EPHEMERAL
    });
  }

  const existing = config.pending[user.id];

  if (existing && existing.expiresAt > Date.now()) {
    return interaction.reply({
      content: "Você já possui um código ativo. Confira suas mensagens privadas.",
      flags: EPHEMERAL
    });
  }

  const code = generateCode();

  config.pending[user.id] = {
    hash: createCodeHash(code, user.id, guild.id),
    expiresAt: Date.now() + CODE_LIFETIME,
    attempts: 0
  };

  await save();

  try {
    await user.send(
      `Código de verificação do servidor **${guild.name}**:\n\n` +
      `**${code}**\n\n` +
      "Esse código expira em 10 minutos. Não compartilhe com ninguém."
    );
  } catch {
    delete config.pending[user.id];
    await save();

    return interaction.reply({
      content: "Não consegui enviar sua DM. Habilite mensagens privadas do servidor e tente novamente.",
      flags: EPHEMERAL
    });
  }

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "## Código enviado!\n" +
        "Enviei um código de 6 números para sua DM.\n\n" +
        "Quando receber, clique no botão abaixo para inserir o código."
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("gojo_verify_enter")
          .setLabel("Inserir código")
          .setStyle(ButtonStyle.Success)
      )
    );

  return interaction.reply({
    flags: V2 | EPHEMERAL,
    components: [container]
  });
}

async function submitCode(interaction) {
  const guild = interaction.guild;
  const user = interaction.user;
  const config = getConfig(guild.id);

  const pending = config.pending[user.id];

  if (!pending) {
    return interaction.reply({
      content: "Você não possui uma verificação pendente. Inicie novamente.",
      flags: EPHEMERAL
    });
  }

  if (pending.expiresAt <= Date.now()) {
    delete config.pending[user.id];
    await save();

    return interaction.reply({
      content: "Seu código expirou. Inicie uma nova verificação.",
      flags: EPHEMERAL
    });
  }

  const code = interaction.fields
    .getTextInputValue("verification_code")
    .trim();

  const expected = createCodeHash(code, user.id, guild.id);

  if (!/^\d{6}$/.test(code) || expected !== pending.hash) {
    pending.attempts++;

    if (pending.attempts >= 5) {
      delete config.pending[user.id];
    }

    await save();

    return interaction.reply({
      content: pending.attempts >= 5
        ? "Você atingiu o limite de tentativas. Inicie uma nova verificação."
        : "Código incorreto. Confira os números e tente novamente.",
      flags: EPHEMERAL
    });
  }

  const role = await guild.roles
    .fetch(config.verifiedRoleId)
    .catch(() => null);

  if (!role) {
    return interaction.reply({
      content: "O cargo configurado não existe mais. Avise a equipe.",
      flags: EPHEMERAL
    });
  }

  const botMember = guild.members.me;

  if (
    !botMember?.permissions.has(PermissionFlagsBits.ManageRoles) ||
    botMember.roles.highest.comparePositionTo(role) <= 0
  ) {
    return interaction.reply({
      content: "Não tenho permissão ou posição suficiente para entregar o cargo.",
      flags: EPHEMERAL
    });
  }

  const member = await guild.members
    .fetch(user.id)
    .catch(() => null);

  if (!member) {
    return interaction.reply({
      content: "Não encontrei sua conta no servidor.",
      flags: EPHEMERAL
    });
  }

  await member.roles.add(role, "Verificação concluída pelo Gojo");

  config.verified[user.id] = {
    verifiedAt: new Date().toISOString(),
    roleId: role.id
  };

  delete config.pending[user.id];

  await save();

  await sendLog(
    guild,
    config,
    `**Aprovado:** <@${user.id}>\n**Cargo:** <@&${role.id}>`
  );

  return interaction.reply({
    content: config.successMessage,
    flags: EPHEMERAL
  });
}

async function handleInteraction(interaction) {
  const id = interaction.customId;

  if (!id) return false;

  try {
    if (interaction.isButton()) {
      if (id === "gojo_verify_start") {
        await startVerification(interaction);
        return true;
      }

      if (id === "gojo_verify_enter") {
        await interaction.showModal(buildCodeModal());
        return true;
      }
    }

    if (
      interaction.isModalSubmit() &&
      id === "gojo_verify_submit"
    ) {
      await submitCode(interaction);
      return true;
    }

    return false;
  } catch (error) {
    console.error("[GOJO VERIFICATION]", error);

    const response = {
      content: "Ocorreu um erro durante a verificação. Tente novamente.",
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

async function cleanExpiredCodes(guildId) {
  const config = getConfig(guildId);
  const now = Date.now();
  let changed = false;

  for (const [userId, pending] of Object.entries(config.pending)) {
    if (pending.expiresAt <= now) {
      delete config.pending[userId];
      changed = true;
    }
  }

  if (changed) await save();
}

module.exports = {
  getConfig,
  updateConfig,
  publishPanel,
  makePanel,
  handleInteraction,
  cleanExpiredCodes
};
