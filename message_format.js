"use strict";

const {
  MessageFlags,
  EmbedBuilder,
  ContainerBuilder,
  TextDisplayBuilder
} = require("discord.js");

function isSafeImageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443");
  } catch {
    return false;
  }
}

function normalizeFormat(value) {
  const format = String(value || "v2").toLowerCase();
  return ["normal", "embed", "v2"].includes(format) ? format : "v2";
}

function buildMessage(options = {}) {
  const format = normalizeFormat(options.format);
  const rows = Array.isArray(options.components) ? options.components : [];
  const allowedMentions = options.allowedMentions || { parse: [] };

  if (format === "normal") {
    const content = [
      options.author ? "**" + String(options.author).slice(0, 256) + "**" : "",
      options.title ? "**" + String(options.title).slice(0, 256) + "**" : "",
      options.description || "",
      options.footer || ""
    ].filter(Boolean).join("\n").slice(0, 2000);
    return {
      content: content || " ",
      components: rows,
      allowedMentions
    };
  }

  if (format === "embed") {
    const embed = new EmbedBuilder()
      .setColor(Number.isInteger(options.color) ? options.color : 0x22d3ee);

    if (options.title) embed.setTitle(String(options.title).slice(0, 256));
    if (options.description) embed.setDescription(String(options.description).slice(0, 4096));
    if (options.author) embed.setAuthor({ name: String(options.author).slice(0, 256) });
    if (isSafeImageUrl(options.image)) embed.setImage(options.image);
    if (isSafeImageUrl(options.thumbnail)) embed.setThumbnail(options.thumbnail);
    if (Array.isArray(options.fields) && options.fields.length) {
      embed.addFields(options.fields.slice(0, 25).map(field => ({
        name: String(field.name || "Informação").slice(0, 256),
        value: String(field.value || "—").slice(0, 1024),
        inline: Boolean(field.inline)
      })));
    }
    if (options.footer) embed.setFooter({ text: String(options.footer).slice(0, 2048) });

    return {
      embeds: [embed],
      components: rows,
      allowedMentions
    };
  }

  const container = new ContainerBuilder();
  const text = [
    options.title ? `## ${options.title}` : "",
    options.description || ""
  ].filter(Boolean).join("\n");

  if (options.author) container.addTextDisplayComponents(new TextDisplayBuilder().setContent("**" + String(options.author).slice(0, 256) + "**"));
  if (text) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  if (options.footer) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(String(options.footer).slice(0, 2048)));
  if (isSafeImageUrl(options.image)) {
    const { MediaGalleryBuilder, MediaGalleryItemBuilder } = require("discord.js");
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(options.image)
      )
    );
  }
  for (const row of rows) container.addActionRowComponents(row);

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [container],
    allowedMentions
  };
}

module.exports = { normalizeFormat, buildMessage, isSafeImageUrl };
