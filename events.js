"use strict";

const { Events } = require("discord.js");

const welcome = require("./welcome");
const security = require("./security");
const logs = require("./logs");
const automation = require("./automation");
const prefixes = require("./prefixes");
const moderation = require("./moderation");
const usernameSniper = require("./username_sniper");

function registerEvents(client) {
  client.on(Events.GuildMemberAdd, async member => {
    try {
      await welcome.sendWelcome(member);
      await logs.publish(member.guild, "member_join", "Entrada: " + member.user.tag + " (" + member.id + ")", { userId: member.id }).catch(() => null);
    } catch (error) {
      console.error("[GOJO] Erro nas boas-vindas:", error);
    }
  });

  client.on(Events.GuildMemberRemove, async member => {
    try {
      await welcome.sendGoodbye(member);
      await logs.publish(member.guild, "member_leave", "Saída: " + member.user.tag + " (" + member.id + ")", { userId: member.id }).catch(() => null);
    } catch (error) {
      console.error("[GOJO] Erro na despedida:", error);
    }
  });

  client.on(Events.MessageCreate, async message => {
    if (!message.guild || message.author.bot) return;

    try {
      const detections = security.analyzeMessage(message);

      if (detections.length > 0) {
        for (const detection of detections) {
          const incident = await security.addIncident(
            message.guild.id,
            {
              type: detection.type,
              userId: message.author.id,
              channelId: message.channel.id,
              action: detection.action,
              details: `Detecção automática: ${detection.type}`
            }
          );

          await logs.record(
            message.guild.id,
            "security_detection",
            {
              incidentId: incident?.id || null,
              userId: message.author.id,
              channelId: message.channel.id,
              detection: detection.type,
              action: detection.action
            }
          ).catch(error => {
            console.error("[GOJO] Erro ao registrar detecção:", error);
          });

          const reason = `Proteção automática: ${detection.type}`;
          const config = security.getConfig(message.guild.id);
          const sectionKey = ({
            spam: "antiSpam",
            flood: "antiFlood",
            invite: "antiLinks",
            external_link: "antiLinks",
            everyone_mention: "antiMentions",
            mass_mentions: "antiMentions"
          })[detection.type];
          const section = sectionKey ? config[sectionKey] : null;
          const deleteMessages = detection.action === "delete" || section?.deleteMessages === true;
          const punishment = detection.action === "delete" ? "log" : detection.action;

          if (deleteMessages) {
            try {
              await message.delete();
            } catch (error) {
              console.error("[GOJO] Falha ao apagar mensagem detectada:", error);
              await logs.record(message.guild.id, "security_delete_failed", {
                userId: message.author.id,
                channelId: message.channel.id,
                detection: detection.type,
                error: String(error.message || "Erro desconhecido").slice(0, 300)
              }).catch(() => null);
            }
          }

          try {
            if (punishment === "warn") {
              if (!message.member || !message.guild.members.me) throw new Error("Membro ou Gojo não encontrado para aplicar aviso.");
              await moderation.warn(message.guild, message.member, message.guild.members.me, reason);
            } else if (punishment === "timeout" || punishment === "mute") {
              if (!message.member) throw new Error("Membro não encontrado para aplicar timeout.");
              await moderation.punish(message.member, "timeout", reason, 5 * 60 * 1000);
            } else if (punishment === "kick" || punishment === "ban") {
              if (!message.member) throw new Error("Membro não encontrado para aplicar punição.");
              await moderation.punish(message.member, punishment, reason);
            } else if (punishment !== "log") {
              throw new Error("Ação automática desconhecida: " + punishment);
            }

            await logs.record(message.guild.id, "security_action_applied", {
              userId: message.author.id,
              channelId: message.channel.id,
              detection: detection.type,
              deleteMessages,
              punishment
            }).catch(() => null);
          } catch (error) {
            console.error("[GOJO] Falha na ação automática:", error);
            await logs.record(message.guild.id, "security_action_failed", {
              userId: message.author.id,
              detection: detection.type,
              channelId: message.channel.id,
              deleteMessages,
              action: punishment,
              error: String(error.message || "Erro desconhecido").slice(0, 300)
            }).catch(logError => console.error("[GOJO] Erro ao registrar falha:", logError));
          }
          break;
        }

        return;
      }

      const prefix = prefixes.getPrefix(
        message.guild.id,
        message.content || ""
      );

      if (prefix) {
        client.emit("gojoPrefixMessage", message, prefix);
      }
    } catch (error) {
      console.error(
        "[GOJO] Erro ao processar mensagem:",
        error
      );
    }
  });

  client.on(Events.MessageDelete, async message => {
    if (!message.guild || message.author?.bot) return;
    await logs.publish(message.guild, "message_delete", "Mensagem apagada em #" + message.channel.id + " por " + (message.author?.tag || "usuário desconhecido"), { channelId: message.channel.id, userId: message.author?.id || null }).catch(() => null);
  });
  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (!newMessage.guild || newMessage.author?.bot || oldMessage.content === newMessage.content) return;
    await logs.publish(newMessage.guild, "message_edit", "Mensagem editada em #" + newMessage.channel.id + " por " + newMessage.author?.tag + "\nAntes: " + String(oldMessage.content || "indisponível").slice(0, 600) + "\nDepois: " + String(newMessage.content || "indisponível").slice(0, 600), { channelId: newMessage.channel.id, userId: newMessage.author?.id }).catch(() => null);
  });
  client.on(Events.ChannelCreate, async channel => { if (channel.guild) await logs.publish(channel.guild, "channel_create", "Canal criado: " + channel.name, { channelId: channel.id }).catch(() => null); });
  client.on(Events.ChannelDelete, async channel => { if (channel.guild) await logs.publish(channel.guild, "channel_delete", "Canal removido: " + channel.name, { channelId: channel.id }).catch(() => null); });
  client.on(Events.GuildRoleCreate, async role => { await logs.publish(role.guild, "role_create", "Cargo criado: " + role.name, { roleId: role.id }).catch(() => null); });
  client.on(Events.GuildRoleDelete, async role => { await logs.publish(role.guild, "role_delete", "Cargo removido: " + role.name, { roleId: role.id }).catch(() => null); });
  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const member = newState.member || oldState.member;
    if (!member) return;
    const action = !oldState.channelId && newState.channelId ? "entrou na voz" : oldState.channelId && !newState.channelId ? "saiu da voz" : oldState.channelId !== newState.channelId ? "mudou de canal de voz" : null;
    if (action) await logs.publish(member.guild, "voice_update", member.user.tag + " " + action, { userId: member.id, from: oldState.channelId, to: newState.channelId }).catch(() => null);
  });
  client.on(Events.UserUpdate, async (oldUser, newUser) => { await usernameSniper.handleUserUpdate(oldUser, newUser, client); });
  client.on(Events.InteractionCreate, async interaction => {
    client.emit("gojoInteraction", interaction);
  });

  client.on(Events.GuildCreate, guild => {
    console.log(
      `[GOJO] Entrou: ${guild.name} (${guild.id})`
    );
  });

  client.on(Events.GuildDelete, guild => {
    console.log(
      `[GOJO] Saiu: ${guild.name} (${guild.id})`
    );
  });

  client.once(Events.ClientReady, readyClient => {
    console.log(
      `[GOJO] Eventos ativos: ${readyClient.user.tag}`
    );

    automation.startAutomation();
  });

  client.on(Events.Error, error => {
    console.error("[GOJO] Erro do Discord:", error);
  });
}

module.exports = { registerEvents };
