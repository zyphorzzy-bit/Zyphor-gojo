"use strict";

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const storage = require("./storage");
const economy = require("./economy");

const ACTIONS = {
  abracar: { label: "abraçou", endpoint: "hug", search: "anime cartoon hug reaction", button: "Retribuir abraço", aliases: ["abraçar", "abracar", "abraço", "abraco", "abraçou", "abracou", "hug", "hugs"] },
  carinho: { label: "fez carinho em", endpoint: "pat", search: "anime cartoon pat head reaction", button: "Retribuir carinho", aliases: ["carinho", "fazer carinho", "fez carinho", "cafune", "cafuné", "pat"] },
  beijo: { label: "deu um beijinho na bochecha de", endpoint: "kiss", search: "anime cartoon cheek kiss reaction", button: "Retribuir beijinho", aliases: ["beijinho", "beijar", "beijou", "beijo", "kiss"] },
  tapa: { label: "deu um tapa de brincadeira em", endpoint: "slap", search: "cartoon anime playful slap reaction", button: "Retribuir tapa", aliases: ["tapa", "dar um tapa", "deu um tapa", "slap", "tapao", "tapão"] },
  highfive: { label: "bateu aqui com", endpoint: "highfive", search: "anime cartoon high five reaction", button: "Retribuir high-five", aliases: ["highfive", "high-five", "bate aqui", "toca aqui", "soquinho", "cumprimentar"] },
  acenar: { label: "acenou para", endpoint: "wave", search: "anime cartoon waving hello reaction", button: "Acenar de volta", aliases: ["acenar", "acenou", "dar tchau", "deu tchau", "wave"] },
  dancar: { label: "dançou com", endpoint: "dance", search: "anime cartoon dance reaction", button: "Dançar também", aliases: ["dançar", "dancar", "dançou", "dancou", "dance", "dança", "danca"] },
  sorrir: { label: "sorriu para", endpoint: "smile", search: "anime cartoon smile reaction", button: "Sorrir de volta", aliases: ["sorrir", "sorriu", "sorriso", "smile"] },
  assustar: { label: "deu um susto em", endpoint: "poke", search: "cartoon anime surprised scared reaction", button: "Assustar de volta", aliases: ["assustar", "assustou", "dar um susto", "deu um susto", "susto", "boo"] },
  morder: { label: "mordeu de brincadeira", endpoint: "bite", search: "anime cartoon playful bite reaction", button: "Morder de volta", aliases: ["morder", "mordeu", "mordida", "bite"] },
  nocautear: { label: "derrotou em uma cena de desenho", endpoint: "bonk", search: "cartoon anime bonk knockout funny reaction", button: "Retribuir o bonk", aliases: ["nocautear", "nocauteou", "derrotar", "derrotou", "kill", "killed", "matar", "matou", "bonk"] },
  jogar: { label: "jogou para longe em estilo cartunesco", endpoint: "yeet", search: "cartoon anime yeet flying funny reaction", button: "Jogar de volta", aliases: ["jogar longe", "jogou longe", "arremessar", "arremessou", "yeet", "explodir", "explodiu"] },
  piscar: { label: "piscou para", endpoint: "wink", search: "anime cartoon wink reaction", button: "Piscar de volta", aliases: ["piscar", "piscou", "wink"] },
  chorar: { label: "chorou com", endpoint: "cry", search: "anime cartoon crying reaction", button: "Consolar de volta", aliases: ["chorar", "chorou", "cry"] },
  cutucar: { label: "cutucou", endpoint: "poke", search: "anime cartoon poke reaction", button: "Cutucar de volta", aliases: ["cutucar", "cutucou", "poke"] }
};

const ALIAS_ENTRIES = Object.entries(ACTIONS).flatMap(([key, action]) =>
  action.aliases.map(alias => [normalize(alias), key])
).sort((a, b) => b[0].length - a[0].length);

function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function detectAction(content) {
  const text = normalize(content);
  for (const [alias, key] of ALIAS_ENTRIES) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const pattern = new RegExp("(?:^|[^a-z0-9])" + escaped + "(?=$|[^a-z0-9])", "i");
    if (pattern.test(text)) return key;
  }
  return null;
}

async function getGif(action, actionKey) {
  const categories = storage.getData().global.gifCategories || [];
  const categoryKey = ({ abracar: "abraco", highfive: "highfive", acenar: "acenar", dancar: "danca", sorrir: "sorrir", assustar: "assustar", morder: "morder", nocautear: "nocautear", jogar: "jogar", piscar: "piscar", chorar: "chorar", cutucar: "cutucar", beijo: "beijo" })[actionKey] || actionKey;
  const category = categories.find(item => item.key === categoryKey || item.key === action.endpoint);
  const customItems = Array.isArray(category?.items) ? category.items.filter(item => typeof item.url === "string" && /^https:\/\//i.test(item.url)) : [];
  if (customItems.length) {
    return customItems[Math.floor(Math.random() * customItems.length)].url;
  }
  const providers = [
    {
      name: "waifu.pics",
      url: "https://api.waifu.pics/sfw/" + encodeURIComponent(action.endpoint),
      read: data => data.url
    },
    {
      name: "nekos.best",
      url: "https://nekos.best/api/v2/" + encodeURIComponent(action.endpoint),
      read: data => data.results?.[0]?.url
    }
  ];

  for (const provider of providers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch(provider.url, {
        signal: controller.signal,
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      const url = provider.read(data);
      if (typeof url !== "string" || !/^https:\/\//i.test(url)) {
        throw new Error("GIF/imagem inválido");
      }
      return url;
    } catch (error) {
      console.warn("[GOJO SOCIAL] " + provider.name + " indisponível:", error.message);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error("Nenhuma fonte gratuita de GIF respondeu.");
}

function buildRow(actionKey, initiatorId, targetId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("gojo_social:" + actionKey + ":" + initiatorId + ":" + targetId)
      .setLabel(ACTIONS[actionKey].button)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

async function sendAction(message, actionKey, initiator, target, reciprocated = false) {
  const action = ACTIONS[actionKey];
  let gif = null;
  try { gif = await getGif(action, actionKey); }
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

  await sendAction(message, actionKey, message.author, targets[0], false);
  await economy.rewardSocialAction(message.guild.id, message.author.id, actionKey).catch(error => console.error("[GOJO ECONOMY] Recompensa social falhou:", error));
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
    await interaction.reply({ content: "Só a pessoa mencionada pode retribuir.", ephemeral: true });
    return true;
  }
  if (interaction.user.id === initiatorId) {
    await interaction.reply({ content: "Você não pode retribuir a própria interação.", ephemeral: true });
    return true;
  }

  const initiator = await interaction.client.users.fetch(initiatorId).catch(() => null);
  if (!initiator) {
    await interaction.reply({ content: "Não consegui localizar quem iniciou a interação.", ephemeral: true });
    return true;
  }

  await interaction.update({ components: [buildRow(actionKey, initiatorId, targetId, true)] });
  const action = ACTIONS[actionKey];
  let gif = null;
  try { gif = await getGif(action); }
  catch (error) { console.warn("[GOJO SOCIAL] GIF indisponível:", error.message); }
  const embed = new EmbedBuilder()
    .setColor(0x22d3ee)
    .setDescription("**" + interaction.user.username + "** retribuiu a interação de **" + initiator.username + "**!")
    .setFooter({ text: "ZYPhor • Gojo" });
  if (gif) embed.setImage(gif);
  await interaction.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  await economy.rewardSocialAction(interaction.guildId, interaction.user.id, actionKey).catch(error => console.error("[GOJO ECONOMY] Recompensa social falhou:", error));
  return true;
}

module.exports = { handleMessage, handleInteraction, detectAction };
