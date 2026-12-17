
const { EmbedBuilder } = require("discord.js");
const storage = require("./storage");
const { CONFIG } = require("./config");

async function sendDM(client, userId, content) {
  try {
    const user = await client.users.fetch(userId);

    await user.send({
      content: String(content).slice(0, 2000)
    });

    return { success: true };
  } catch (error) {
    return {
      success: false,
      reason: error.message
    };
  }
}

async function sendServerMessage(client, guildId, channelId, content) {
  try {
    const guild = await client.guilds.fetch(guildId);
    const channel = await guild.channels.fetch(channelId);

    if (!channel || !channel.isTextBased() || !channel.send) {
      return {
        success: false,
        reason: "Canal inválido ou incompatível."
      };
    }

    await channel.send({
      content: String(content).slice(0, 2000)
    });

    return { success: true };
  } catch (error) {
    return {
      success: false,
      reason: error.message
    };
  }
}

async function sendOrderNotification(client, guildId, content) {
  const server = storage.getServer(guildId);
  const shop = server.shop || {};

  const channelId = shop.notificationChannelId;

  if (!channelId) {
    return {
      success: false,
      reason: "Canal de notificações não configurado."
    };
  }

  return sendServerMessage(
    client,
    guildId,
    channelId,
    content
  );
}

async function sendEmbedDM(client, userId, options = {}) {
  try {
    const user = await client.users.fetch(userId);

    const embed = new EmbedBuilder()
      .setColor(options.color || 0x6b4eff)
      .setTitle(options.title || "ZYPhor Gojo")
      .setDescription(options.description || "Você recebeu uma notificação.")
      .setTimestamp();

    if (options.footer) {
      embed.setFooter({ text: options.footer });
    }

    if (options.image) {
      embed.setImage(options.image);
    }

    if (options.thumbnail) {
      embed.setThumbnail(options.thumbnail);
    }

    await user.send({ embeds: [embed] });

    return { success: true };
  } catch (error) {
    return {
      success: false,
      reason: error.message
    };
  }
}

async function notifyOwner(client, content) {
  return sendDM(
    client,
    CONFIG.ownerId,
    content
  );
}

module.exports = {
  sendDM,
  sendServerMessage,
  sendOrderNotification,
  sendEmbedDM,
  notifyOwner
};
