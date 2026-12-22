"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  PermissionsBitField
} = require("discord.js");

const storage = require("./storage");
const permissions = require("./permissions");

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const drafts = new Map();

function canConfigure(interaction) {
  return Boolean(interaction.guild && permissions.canManageServer(interaction.guild, interaction.member));
}

function panel(interaction, note = "") {
  const guild = interaction.guild;
  const channels = guild.channels.cache
    .filter(channel => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type))
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .first(25);

  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      "## 📢 Central de avisos do Gojo\n" +
      "Escolha o canal, configure a menção e escreva o aviso. O Gojo publica a mensagem.\n\n" +
      (note ? note + "\n\n" : "") +
      "**Canal:** selecione abaixo.\n" +
      "**Público:** escolha @everyone, @here ou um cargo.\n" +
      "**Mensagem:** use o botão para preencher título e descrição."
    )
  );

  const channelMenu = new ChannelSelectMenuBuilder()
    .setCustomId("gojo_announcement_channel")
    .setPlaceholder("Escolha o canal de destino")
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);

  const audienceMenu = new (require("discord.js").StringSelectMenuBuilder)()
    .setCustomId("gojo_announcement_audience")
    .setPlaceholder("Quem deve ser avisado?")
    .addOptions(
      { label: "Sem menção", value: "none" },
      { label: "@everyone — todos", value: "everyone" },
      { label: "@here — online", value: "here" },
      { label: "Cargo específico", value: "role" }
    );

  const roleMenu = new RoleSelectMenuBuilder()
    .setCustomId("gojo_announcement_role")
    .setPlaceholder("Selecione o cargo (opcional)")
    .setMinValues(0)
    .setMaxValues(1);

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("gojo_announcement_write")
      .setLabel("Escrever aviso")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("gojo_announcement_publish")
      .setLabel("Publicar aviso")
      .setStyle(ButtonStyle.Success)
  );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(channelMenu),
    new ActionRowBuilder().addComponents(audienceMenu),
    new ActionRowBuilder().addComponents(roleMenu),
    buttons
  );

  return { flags: V2 | EPHEMERAL, components: [container], allowedMentions: { parse: [] } };
}

function getDraft(interaction) {
  const key = interaction.guildId + ":" + interaction.user.id;
  if (!drafts.has(key)) drafts.set(key, { channelId: null, audience: "none", roleId: null, title: "", description: "" });
  return drafts.get(key);
}

async function openConfig(interaction) {
  if (!canConfigure(interaction)) {
    await interaction.reply({ content: "Você não tem permissão para configurar avisos neste servidor.", flags: EPHEMERAL });
    return true;
  }
  getDraft(interaction);
  await interaction.reply(panel(interaction));
  return true;
}

function makeModal() {
  return new ModalBuilder()
    .setCustomId("gojo_announcement_modal")
    .setTitle("Escrever aviso")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("announcement_title").setLabel("Título do aviso").setStyle(TextInputStyle.Short).setMaxLength(250).setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("announcement_description").setLabel("Descrição / mensagem").setStyle(TextInputStyle.Paragraph).setMaxLength(3900).setRequired(true)
      )
    );
}

async function handleInteraction(interaction) {
  const id = interaction.customId;
  if (!id || !id.startsWith("gojo_announcement_")) return false;

  if (!canConfigure(interaction)) {
    const response = { content: "Você não tem permissão para configurar ou publicar avisos.", flags: EPHEMERAL };
    if (interaction.deferred || interaction.replied) await interaction.followUp(response);
    else await interaction.reply(response);
    return true;
  }

  const draft = getDraft(interaction);

  try {
    if (interaction.isChannelSelectMenu() && id === "gojo_announcement_channel") {
      const channel = await interaction.guild.channels.fetch(interaction.values[0]).catch(() => null);
      if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        await interaction.reply({ content: "Selecione um canal de texto ou de anúncios válido.", flags: EPHEMERAL });
        return true;
      }
      draft.channelId = channel.id;
      await interaction.update(panel(interaction, "Canal selecionado: <#" + channel.id + ">."));
      return true;
    }

    if (interaction.isStringSelectMenu() && id === "gojo_announcement_audience") {
      draft.audience = interaction.values[0];
      if (draft.audience !== "role") draft.roleId = null;
      await interaction.update(panel(interaction, "Tipo de menção: **" + draft.audience + "**."));
      return true;
    }

    if (interaction.isRoleSelectMenu() && id === "gojo_announcement_role") {
      draft.roleId = interaction.values[0] || null;
      await interaction.update(panel(interaction, draft.roleId ? "Cargo selecionado: <@&" + draft.roleId + ">." : "Nenhum cargo selecionado."));
      return true;
    }

    if (interaction.isButton() && id === "gojo_announcement_write") {
      await interaction.showModal(makeModal());
      return true;
    }

    if (interaction.isModalSubmit() && id === "gojo_announcement_modal") {
      draft.title = interaction.fields.getTextInputValue("announcement_title").trim();
      draft.description = interaction.fields.getTextInputValue("announcement_description").trim();
      if (!draft.title || !draft.description) throw new Error("Preencha o título e a descrição.");
      await interaction.reply({
        content: "Aviso preparado. Canal: " + (draft.channelId ? "<#" + draft.channelId + ">" : "não selecionado") +
          "\nPúblico: " + (draft.audience === "everyone" ? "@everyone" : draft.audience === "here" ? "@here" : draft.audience === "role" ? (draft.roleId ? "<@&" + draft.roleId + ">" : "cargo não selecionado") : "sem menção") +
          "\n**" + draft.title + "**\n" + draft.description.slice(0, 1200) +
          "\n\nClique em **Publicar aviso** no painel para enviar.",
        flags: EPHEMERAL,
        allowedMentions: { parse: [] }
      });
      return true;
    }

    if (interaction.isButton() && id === "gojo_announcement_publish") {
      if (!draft.channelId) throw new Error("Escolha o canal de destino primeiro.");
      if (!draft.title || !draft.description) throw new Error("Clique em Escrever aviso e preencha o título e a descrição.");
      if (draft.audience === "role" && !draft.roleId) throw new Error("Selecione o cargo que será mencionado.");

      const channel = await interaction.guild.channels.fetch(draft.channelId).catch(() => null);
      if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        throw new Error("O canal escolhido não existe mais ou não aceita mensagens.");
      }
      const me = interaction.guild.members.me || await interaction.guild.members.fetchMe();
      const perms = channel.permissionsFor(me);
      if (!perms?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
        throw new Error("O Gojo precisa das permissões Ver canal, Enviar mensagens e Inserir links nesse canal.");
      }
      if (draft.audience === "everyone" || draft.audience === "here") {
        if (!perms.has(PermissionsBitField.Flags.MentionEveryone)) {
          throw new Error("O Gojo precisa da permissão Mencionar @everyone e @here.");
        }
      }

      let role = null;
      if (draft.audience === "role") {
        role = await interaction.guild.roles.fetch(draft.roleId).catch(() => null);
        if (!role) throw new Error("O cargo selecionado não existe mais.");
        if (!role.mentionable && !perms.has(PermissionsBitField.Flags.MentionEveryone)) {
          throw new Error("O cargo não permite menções e o Gojo não tem a permissão Mencionar @everyone e cargos.");
        }
      }

      const content = draft.audience === "everyone" ? "@everyone" : draft.audience === "here" ? "@here" : draft.audience === "role" ? "<@&" + role.id + ">" : "";
      const allowedMentions = draft.audience === "everyone" || draft.audience === "here" ? { parse: ["everyone"] } :
        draft.audience === "role" ? { parse: [], roles: [role.id] } : { parse: [] };
      const embed = new EmbedBuilder()
        .setColor(0x22c7d8)
        .setTitle(draft.title.slice(0, 256))
        .setDescription(draft.description.slice(0, 4096))
        .setFooter({ text: "ZYPhor • Aviso publicado pelo Gojo" })
        .setTimestamp();
      const sent = await channel.send({ content, embeds: [embed], allowedMentions });
      if (channel.type === ChannelType.GuildAnnouncement && typeof sent.crosspost === "function") {
        await sent.crosspost().catch(error => console.warn("[ANNOUNCEMENTS] Crosspost não realizado:", error.message));
      }
      drafts.delete(interaction.guildId + ":" + interaction.user.id);
      await interaction.reply({ content: "Aviso publicado com sucesso em <#" + channel.id + ">.", flags: EPHEMERAL });
      return true;
    }
  } catch (error) {
    const response = { content: "Não foi possível concluir: " + String(error.message || error).slice(0, 1500), flags: EPHEMERAL };
    if (interaction.deferred || interaction.replied) await interaction.followUp(response).catch(() => null);
    else await interaction.reply(response).catch(() => null);
    return true;
  }
  return false;
}

module.exports = { openConfig, handleInteraction };
