"use strict";

const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ContainerBuilder,
  TextDisplayBuilder,
  MessageFlags
} = require("discord.js");
const storage = require("./storage");

const MAX_TEMPLATES = 25;
const MAX_QUESTIONS = 5;

function getConfig(guildId) {
  const server = storage.getServer(guildId);
  if (!server.reports || typeof server.reports !== "object") {
    server.reports = {
      enabled: false,
      channelId: null,
      panelChannelId: null,
      panelMessageId: null,
      templates: [],
      history: []
    };
  }
  const config = server.reports;
  if (!Array.isArray(config.templates)) config.templates = [];
  if (!Array.isArray(config.history)) config.history = [];
  return config;
}

function normalizeTemplate(input, existing = null) {
  const name = String(input.name || "").trim().slice(0, 80);
  if (!name) throw new Error("Dê um nome ao modelo de relatório.");
  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (questions.length < 1 || questions.length > MAX_QUESTIONS) {
    throw new Error("Cada modelo precisa ter de 1 a 5 perguntas (limite de formulários do Discord).");
  }
  const normalizedQuestions = questions.map((item, index) => {
    const label = String(item.label || "").trim().slice(0, 45);
    if (!label) throw new Error("A pergunta " + (index + 1) + " precisa de um título.");
    const style = item.style === "paragraph" ? "paragraph" : "short";
    return {
      id: String(item.id || "q" + (index + 1)).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "q" + (index + 1),
      label,
      description: String(item.description || "").trim().slice(0, 100),
      placeholder: String(item.placeholder || "").trim().slice(0, 100),
      style,
      required: item.required !== false
    };
  });
  return {
    id: String(input.id || existing?.id || require("crypto").randomUUID()),
    name,
    description: String(input.description || "").trim().slice(0, 300),
    emoji: String(input.emoji || "📋").slice(0, 32),
    submitRoleIds: Array.isArray(input.submitRoleIds) ? input.submitRoleIds.filter(x => /^\d{17,20}$/.test(String(x))).slice(0, 20) : [],
    questions: normalizedQuestions,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function saveConfig(guildId, updates) {
  const config = getConfig(guildId);
  if (updates.enabled !== undefined) config.enabled = Boolean(updates.enabled);
  if (updates.channelId !== undefined) config.channelId = updates.channelId || null;
  if (updates.panelChannelId !== undefined) config.panelChannelId = updates.panelChannelId || null;
  if (updates.templates !== undefined) {
    if (!Array.isArray(updates.templates) || updates.templates.length > MAX_TEMPLATES) {
      throw new Error("A central aceita até 25 modelos.");
    }
    const seen = new Set();
    config.templates = updates.templates.map(item => {
      const old = config.templates.find(template => template.id === item.id);
      const template = normalizeTemplate(item, old);
      if (seen.has(template.id)) throw new Error("Existem modelos duplicados.");
      seen.add(template.id);
      return template;
    });
  }
  await storage.save();
  return config;
}

async function publishPanel(guild, channelId) {
  const config = getConfig(guild.id);
  if (!config.enabled) throw new Error("Ative a Central de Relatórios antes de publicar.");
  if (!config.templates.length) throw new Error("Crie pelo menos um modelo antes de publicar.");
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.() || channel.isThread?.()) throw new Error("Selecione um canal de texto válido.");
  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_reports_select")
    .setPlaceholder("Selecione o relatório que deseja preencher")
    .addOptions(config.templates.slice(0, 25).map(template => ({
      label: template.name.slice(0, 100),
      description: (template.description || "Preencher relatório").slice(0, 100),
      value: template.id,
      emoji: template.emoji || "📋"
    })));
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      "## 📋 Central de Relatórios\n" +
      "Selecione abaixo o tipo de relatório que deseja registrar. " +
      "Preencha as informações solicitadas para enviar o registro à equipe."
    )
  ).addActionRowComponents(new ActionRowBuilder().addComponents(menu));
  const message = await channel.send({
    flags: MessageFlags.IsComponentsV2,
    components: [container],
    allowedMentions: { parse: [] }
  });
  config.panelChannelId = channel.id;
  config.panelMessageId = message.id;
  await storage.save();
  return message;
}

function canSubmit(member, template) {
  if (!template.submitRoleIds?.length) return true;
  return member?.roles?.cache?.some(role => template.submitRoleIds.includes(role.id)) || false;
}

async function handleInteraction(interaction) {
  if (interaction.isStringSelectMenu() && interaction.customId === "gojo_reports_select") {
    const config = getConfig(interaction.guildId);
    const template = config.templates.find(item => item.id === interaction.values[0]);
    if (!template) {
      await interaction.reply({ content: "Esse modelo não está mais disponível. Avise a equipe.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const submittingMember = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!canSubmit(submittingMember, template)) {
      await interaction.reply({ content: "Você não possui o cargo necessário para preencher este relatório.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const modal = new ModalBuilder()
      .setCustomId("gojo_reports_submit:" + template.id)
      .setTitle(("Relatório: " + template.name).slice(0, 45));
    for (const question of template.questions) {
      const input = new TextInputBuilder()
        .setCustomId(question.id)
        .setStyle(question.style === "paragraph" ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(question.required)
        .setMaxLength(question.style === "paragraph" ? 1000 : 200);
      if (question.placeholder) input.setPlaceholder(question.placeholder);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
    }
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith("gojo_reports_submit:")) {
    const templateId = interaction.customId.slice("gojo_reports_submit:".length);
    const config = getConfig(interaction.guildId);
    const template = config.templates.find(item => item.id === templateId);
    const submittingMember = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!template || !canSubmit(submittingMember, template)) {
      await interaction.reply({ content: "Este modelo não está mais disponível para sua conta.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const answers = template.questions.map(question => ({
      question: question.label,
      answer: String(interaction.fields.getTextInputValue(question.id) || "").trim().slice(0, 1000)
    }));
    if (template.questions.some((question, index) => question.required && !answers[index].answer)) {
      await interaction.reply({ content: "Preencha todas as perguntas obrigatórias.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const record = {
      id: require("crypto").randomUUID(),
      templateId: template.id,
      templateName: template.name,
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      submittedAt: new Date().toISOString(),
      answers
    };
    const target = config.channelId ? await interaction.guild.channels.fetch(config.channelId).catch(() => null) : null;
    if (!target?.isTextBased?.() || target.isThread?.()) {
      await interaction.reply({
        content: "O canal de recebimento dos relatórios não está configurado ou não é válido. Avise a equipe para corrigir a configuração antes de enviar novamente.",
        flags: MessageFlags.Ephemeral
      });
      return true;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const body = [
        "## 📋 " + template.name,
        "**Enviado por:** <@" + interaction.user.id + ">",
        "**Data:** <t:" + Math.floor(Date.now() / 1000) + ":F>",
        ...answers.map(item => "**" + item.question + "**\n" + (item.answer || "Não informado"))
      ].join("\n\n").slice(0, 5800);
      const report = new ContainerBuilder();
      for (let offset = 0; offset < body.length; offset += 3800) {
        report.addTextDisplayComponents(new TextDisplayBuilder().setContent(body.slice(offset, offset + 3800)));
      }
      await target.send({
        flags: MessageFlags.IsComponentsV2,
        components: [report],
        allowedMentions: { parse: [], users: [interaction.user.id] }
      });
    } catch (deliveryError) {
      console.error("[GOJO REPORTS] Falha ao enviar relatório:", deliveryError);
      await interaction.editReply({
        content: "Não consegui enviar o relatório ao canal configurado. Ele não foi marcado como enviado; tente novamente mais tarde ou avise a equipe."
      });
      return true;
    }
    record.deliveryStatus = "sent";
    record.deliveredTo = target.id;
    config.history.unshift(record);
    config.history = config.history.slice(0, 500);
    await storage.save();
    await interaction.editReply({
      content: "Relatório enviado e registrado com sucesso."
    });
    return true;
  }
  return false;
}

module.exports = { getConfig, saveConfig, publishPanel, handleInteraction };
