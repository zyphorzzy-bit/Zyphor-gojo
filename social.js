"use strict";

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");

const ACTIONS = {
  abracar: { label: "abraçou", endpoint: "hug", button: "Retribuir abraço", aliases: ["abraçar", "abraca", "abraço", "abraco", "hug", "hugs"] },
  carinho: { label: "fez carinho em", endpoint: "pat", button: "Retribuir carinho", aliases: ["carinho", "fazer carinho", "pat", "cafune", "cafuné"] },
  highfive: { label: "bateu aqui com", endpoint: "highfive", button: "Retribuir high-five", aliases: ["highfive", "high-five", "bate aqui", "toca aqui"] },
  acenar: { label: "acenou para", endpoint: "wave", button: "Acenar de volta", aliases: ["acenar", "acenou", "oi", "wave"] },
  dancar: { label: "dançou com", endpoint: "dance", button: "Dançar também", aliases: ["dançar", "dancar", "dance", "dança", "danca"] },
  sorrir: { label: "sorriu para", endpoint: "smile", button: "Sorrir de volta", aliases: ["sorrir", "sorriu", "smile"] }
};

const ALIAS_ENTRIES = Object.entries(ACTIONS).flatMap(([key, action]) =>
  action.aliases.map(alias => [alias, key])
).sort((a, b) => b[0].length - a[0].length);

function detectAction(content) {
  const text = String(content || "").toLowerCase();
  for (const [alias, key] of ALIAS_ENTRIES) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\ /g, "\\s+");
    const pattern = new RegExp("(?:^|\\b)" + escaped + "(?:\\b|$)", "i");
    if (pattern.test(text)) return key;
  }
  return null;
}

async function getGif(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch("https://api.waifu.pics/sfw/" + endpoint, { signal: controller.signal });
    if (!response.ok) throw new Error("GIF API HTTP " + response.status);
    const data = await response.json();
    if (typeof data.url !== "string" || !/^https:\/\//i.test(data.url)) throw new Error("GIF inválido");
    return data.url;
  } finally {
    clearTimeout(timer);
  }
}

function buildRow(actionKey, initiatorId, targetId, disabled = false) {
  const action = ACTIONS[actionKey];
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("gojo_social:" + actionKey + ":" + initiatorId + ":" + targetId)
      .setLabel(action.button)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

async function sendAction(message, actionKey, initiator, target, reciprocated = false) {
  const action = ACTIONS[actionKey];
  let gif = null;
  try { gif = await getGif(action.endpoint); }
  catch (error) { console.warn("[GOJO SOCIAL] GIF indisponível:", error.message); }

  const description = reciprocated
    ? "**" + target.username + "** retribuiu a ação de **" + initiator.username + "**!"
    : "**" + initiator.username + "** " + action.label + " **" + target.username + "**!";

  const embed = new EmbedBuilder()
    .setColor(0x22d3ee)
    .setDescription(description)
    .setFooter({ text: "ZYPhor • Gojo" });
  if (gif) embed.setImage(gif);

  return message.channel.send({
    embeds: [embed],
    components: reciprocated ? [] : [buildRow(actionKey, initiator.id, target.id)],
    allowedMentions: { parse: [] }
  });
}

async function handleMessage(message) {
  if (!message?.guild || message.author?.bot || !message.content) return false;
  const targets = [...message.mentions.users.values()].filter(user => user.id !== message.author.id && !user.bot);
  if (!targets.length) return false;

  const actionKey = detectAction(message.content);
  if (!actionKey) return false;

  const target = targets[0];
  await sendAction(message, actionKey, message.author, target, false);
  return true;
}

async function handleInteraction(interaction) {
  if (!interaction.isButton() || !interaction.customId.startsWith("gojo_social:")) return false;
  const [, actionKey, initiatorId, targetId] = interaction.customId.split(":");
  if (!ACTIONS[actionKey] || !initiatorId || !targetId) {
    await interaction.reply({ content: "Essa interação não é válida.", ephemeral: true });
    return true;
  }
  if (interaction.user.id !== targetId) {
    await interaction.reply({ content: "Só a pessoa que recebeu a interação pode retribuir.", ephemeral: true });
    return true;
  }
  if (interaction.user.id === initiatorId) {
    await interaction.reply({ content: "Você não pode retribuir a própria interação.", ephemeral: true });
    return true;
  }

  await interaction.update({ components: [buildRow(actionKey, initiatorId, targetId, true)] });
  const initiator = await interaction.client.users.fetch(initiatorId).catch(() => null);
  if (!initiator) {
    await interaction.followUp({ content: "Não consegui localizar quem iniciou a interação.", ephemeral: true });
    return true;
  }
  const action = ACTIONS[actionKey];
  let gif = null;
  try { gif = await getGif(action.endpoint); }
  catch (error) { console.warn("[GOJO SOCIAL] GIF indisponível:", error.message); }
  const embed = new EmbedBuilder()
    .setColor(0x22d3ee)
    .setDescription("**" + interaction.user.username + "** retribuiu a ação de **" + initiator.username + "**!")
    .setFooter({ text: "ZYPhor • Gojo" });
  if (gif) embed.setImage(gif);
  await interaction.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  return true;
}

module.exports = { handleMessage, handleInteraction };
