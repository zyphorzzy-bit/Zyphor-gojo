"use strict";

const { Events, AuditLogEvent, EmbedBuilder } = require("discord.js");

const aiResponseSlots = new Map();

const welcome = require("./welcome");
const security = require("./security");
const logs = require("./logs");
const automation = require("./automation");
const prefixes = require("./prefixes");
const moderation = require("./moderation");
const usernameSniper = require("./username_sniper");
const ai = require("./ai");
const voice = require("./voice");

function cleanSpokenReply(value) {
  let text = String(value || "").trim();
  const genericClosers = [
    /[,.;!?—-]?\s*(?:caso você precise de ajuda|caso queira ajuda|se você precisar de ajuda|se quiser ajuda)[^.!?]*[.!?]?\s*$/i,
    /[,.;!?—-]?\s*(?:estou (?:sempre )?à disposição|qualquer coisa (?:é|eh) só chamar|é só me chamar)[^.!?]*[.!?]?\s*$/i,
    /[,.;!?—-]?\s*(?:posso ajudar em (?:mais )?alguma coisa|quer ajuda com mais alguma coisa)[^.!?]*[.!?]?\s*$/i
  ];
  for (const pattern of genericClosers) text = text.replace(pattern, "").trim();
  return text;
}
const tickets = require("./tickets");
const instagram = require("./instagram");
const social = require("./social");
const economy = require("./economy");
const progression = require("./progression");
const communityRuntime = require("./community_runtime");

function registerEvents(client) {
  client.on(Events.GuildMemberAdd, async member => {
    try {
      await communityRuntime.handleMemberJoin(member);
      await welcome.sendWelcome(member);
      await logs.publish(member.guild, "member_join", "Entrada: " + member.user.tag + " (" + member.id + ")", { userId: member.id }).catch(() => null);
    } catch (error) {
      console.error("[GOJO] Erro nas boas-vindas:", error);
    }
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    try {
      const oldRoles = oldMember.roles.cache.map(role => role.id);
      const newRoles = newMember.roles.cache.map(role => role.id);
      const addedRoles = newRoles.filter(id => !oldRoles.includes(id));
      const removedRoles = oldRoles.filter(id => !newRoles.includes(id));
      const nicknameChanged = oldMember.nickname !== newMember.nickname;
      const oldTimeout = oldMember.communicationDisabledUntilTimestamp || null;
      const newTimeout = newMember.communicationDisabledUntilTimestamp || null;
      if (oldTimeout !== newTimeout) {
        const type = newTimeout ? "moderation_timeout" : "moderation_untimeout";
        const alreadyLogged = logs.getHistory(newMember.guild.id, { type, limit: 100 })
          .some(entry => String(entry.details?.targetId) === String(newMember.id) && Date.now() - entry.timestamp < 15000);
        if (!alreadyLogged) await logs.record(newMember.guild.id, type, {
          targetId: newMember.id,
          duration: newTimeout ? new Date(newTimeout).toISOString() : "Removido"
        }).catch(error => console.error("[GOJO LOGS] Falha ao registrar timeout:", error));
      }
      if (addedRoles.length || removedRoles.length || nicknameChanged) {
        await logs.record(newMember.guild.id, "member_update", {
          userId: newMember.id,
          nicknameBefore: oldMember.nickname || "Sem apelido",
          nicknameAfter: newMember.nickname || "Sem apelido",
          rolesAdded: addedRoles.slice(0, 8).join(", ") || "Nenhum",
          rolesRemoved: removedRoles.slice(0, 8).join(", ") || "Nenhum"
        }).catch(() => null);
      }
      const config = moderation.getAntiBanConfig(newMember.guild.id);
      if (!config.enabled || !config.protectedRoleId) return;
      const hadProtected = oldMember.roles.cache.has(config.protectedRoleId);
      const hasProtected = newMember.roles.cache.has(config.protectedRoleId);
      if (hadProtected && !hasProtected) {
        const me = newMember.guild.members.me || await newMember.guild.members.fetchMe();
        const role = await newMember.guild.roles.fetch(config.protectedRoleId).catch(() => null);
        if (!role || !me.permissions.has("ManageRoles") || role.position >= me.roles.highest.position) {
          throw new Error("Gojo não possui hierarquia/permissão para restaurar o cargo protegido.");
        }
        await newMember.roles.add(role, "Proteção anti-ban: restauração automática do cargo protegido");
        await logs.publish(newMember.guild, "security_role_restored", "Cargo protegido restaurado para " + newMember.user.tag, { userId: newMember.id, roleId: role.id }).catch(() => null);
      }
    } catch (error) {
      console.error("[GOJO ANTI-BAN ROLE]", error);
    }
  });

  client.on(Events.GuildMemberRemove, async member => {
    try {
      await welcome.sendGoodbye(member);
      let kickEntry = null;
      try {
        const audit = await member.guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 6 });
        kickEntry = audit.entries.find(entry =>
          String(entry.target?.id || entry.targetId) === String(member.id) &&
          Date.now() - entry.createdTimestamp < 15000
        ) || null;
      } catch (auditError) {
        console.warn("[GOJO LOGS] Não foi possível consultar o autor da saída:", auditError.message);
      }
      if (kickEntry) {
        const alreadyLogged = logs.getHistory(member.guild.id, { type: "moderation_kick", limit: 100 })
          .some(entry => String(entry.details?.targetId) === String(member.id) && Date.now() - entry.timestamp < 15000);
        if (!alreadyLogged) await logs.publish(member.guild, "moderation_kick", "Expulsão detectada pelo registro de auditoria do Discord.", {
          targetId: member.id, moderatorId: kickEntry.executor?.id || null,
          reason: kickEntry.reason || "Motivo não informado"
        }).catch(error => console.error("[GOJO LOGS] Falha ao registrar expulsão:", error));
      } else {
        let wasBanned = logs.getHistory(member.guild.id, { type: "moderation_ban", limit: 100 })
          .some(entry => String(entry.details?.targetId) === String(member.id) && Date.now() - entry.timestamp < 15000);
        if (!wasBanned) {
          try {
            const audit = await member.guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 6 });
            wasBanned = audit.entries.some(entry =>
              String(entry.target?.id || entry.targetId) === String(member.id) &&
              Date.now() - entry.createdTimestamp < 15000
            );
          } catch (_) {}
        }
        if (!wasBanned) {
          await logs.publish(member.guild, "member_leave", "Saída: " + member.user.tag + " (" + member.id + ")", { userId: member.id })
            .catch(error => console.error("[GOJO LOGS] Falha ao registrar saída:", error));
        }
      }
    } catch (error) {
      console.error("[GOJO] Erro ao registrar saída:", error);
    }
  });

  client.on(Events.GuildBanAdd, async ban => {
    try {
      const alreadyLogged = logs.getHistory(ban.guild.id, { type: "moderation_ban", limit: 100 })
        .some(entry => String(entry.details?.targetId) === String(ban.user.id) && Date.now() - entry.timestamp < 15000);
      if (!alreadyLogged) await logs.publish(ban.guild, "moderation_ban", "Banimento detectado pelo Discord.", {
        targetId: ban.user.id, reason: ban.reason || "Motivo não informado"
      });
    } catch (error) { console.error("[GOJO LOGS] Falha ao registrar banimento:", error); }
  });

  client.on(Events.GuildBanRemove, async ban => {
    await logs.publish(ban.guild, "moderation_unban", "Banimento removido para " + ban.user.tag + ".", {
      targetId: ban.user.id
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar desbanimento:", error));
  });

  client.on(Events.MessageCreate, async message => {
    if (message.author.bot) return;

    // DMs também aceitam comandos por prefixo (incluindo z.ia).
    // A lógica de segurança, economia e módulos de servidor continua restrita a guilds.
    if (!message.guild) {
      const dmPrefix = prefixes.getPrefix(null, message.content || "");
      if (dmPrefix) client.emit("gojoPrefixMessage", message, dmPrefix);
      return;
    }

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
            mass_mentions: "antiMentions",
            blocked_word: "blockedWords"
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

      const instagramConfig = instagram.getDatabase(message.guild.id);
      if (instagramConfig.enabled && instagramConfig.submissionChannelId && message.channel.id === instagramConfig.submissionChannelId && message.attachments.size > 0) {
        const media = [...message.attachments.values()]
          .filter(item => /^(image|video)\//i.test(item.contentType || "") || /\.(png|jpe?g|gif|webp|mp4|mov|webm)(\?|$)/i.test(item.url))
          .slice(0, 4);
        if (media.length) {
          const caption = String(message.content || "").trim().slice(0, 1200);
          const savedPost = await instagram.createPost(message.guild.id, message.author.id, {
            caption,
            mediaUrl: media[0].url,
            mediaUrls: media.map(item => item.url)
          }).catch(error => {
            console.error("[GOJO INSTAGRAM POST]", error);
            return null;
          });
          if (savedPost && savedPost.status === "approved") {
          const feedChannel = instagramConfig.feedChannelId
            ? await message.guild.channels.fetch(instagramConfig.feedChannelId).catch(() => null)
            : null;
          if (feedChannel?.isTextBased()) {
            const mediaUrls = savedPost.mediaUrls || media.map(item => item.url);
            const authorName = message.member?.displayName || message.author.username;
            const avatarURL = message.author.displayAvatarURL({ extension: "png", size: 128 });
            const card = new EmbedBuilder()
              .setColor(0x8b5cf6)
              .setAuthor({ name: "INSTAGRAM  •  " + authorName, iconURL: avatarURL })
              .setDescription(caption || "*Publicação sem legenda.*")
              .setImage(mediaUrls[0])
              .addFields(
                { name: "REAÇÕES", value: "❤️  Curta a publicação usando as reações abaixo.", inline: true },
                { name: "MÍDIA", value: mediaUrls.length + (mediaUrls.length === 1 ? " arquivo" : " arquivos"), inline: true }
              )
              .setFooter({ text: message.guild.name + "  •  Gojo Instagram", iconURL: message.guild.iconURL({ extension: "png", size: 64 }) || undefined })
              .setTimestamp(new Date(savedPost.createdAt));
            const embeds = [card];
            for (const extraUrl of mediaUrls.slice(1, 4)) {
              embeds.push(new EmbedBuilder().setColor(0x8b5cf6).setImage(extraUrl));
            }
            const posted = await feedChannel.send({
              content: "┏  " + (instagramConfig.emojis?.instagram || "📸") + "  **NOVA PUBLICAÇÃO**\n┗  <@" + message.author.id + "> compartilhou uma publicação.",
              embeds,
              allowedMentions: { users: [message.author.id], parse: [] }
            }).catch(error => {
              console.error("[GOJO INSTAGRAM FEED]", error);
              return null;
            });
            if (posted) {
              const likeEmoji = instagramConfig.emojis?.like || "❤️";
              const heartEmoji = instagramConfig.emojis?.heart || "💗";
              await posted.react(likeEmoji).catch(() => null);
              if (heartEmoji !== likeEmoji) await posted.react(heartEmoji).catch(() => null);
            }
          }
          }
        }
      }

      const communityPrefix = prefixes.getPrefix(message.guild.id, message.content || "");
      if (await communityRuntime.handleMessage(message, communityPrefix)) return;

      if (await social.handleMessage(message)) return;

      // Prefix commands must run before AI so the AI channel cannot consume z. commands.
      const prefix = prefixes.getPrefix(message.guild.id, message.content || "");
      if (prefix) {
        client.emit("gojoPrefixMessage", message, prefix);
        return;
      }

      await progression.awardMessage(message.guild.id, message.author.id, message.content)
        .catch(error => console.error("[GOJO PROGRESSION] Recompensa de XP falhou:", error));

      const messageReward = await economy.rewardMessageActivity(
        message.guild.id,
        message.author.id,
        message.content
      ).catch(error => {
        console.error("[GOJO ECONOMY] Recompensa de chat falhou:", error);
        return null;
      });
      if (messageReward) {
        await logs.record(message.guild.id, "economy_message_reward", {
          userId: message.author.id,
          amount: messageReward.amount,
          balance: messageReward.balance,
          channelId: message.channel.id,
          reason: messageReward.reason
        }).catch(() => null);
      }

      const aiConfig = ai.getGuildConfig(message.guild.id);
      const ticketRecord = tickets.getTicketByChannel(message.guild.id, message.channel.id);
      const isAIChannel = aiConfig.enabled && aiConfig.channelId === message.channel.id;
      const isAITicket = aiConfig.enabled && aiConfig.ticketEnabled && Boolean(ticketRecord);
      const isAIMention = aiConfig.enabled && aiConfig.mentionEnabled !== false && Boolean(client.user && message.mentions.users.has(client.user.id));
      if (isAIChannel || isAITicket || isAIMention) {
        try {
          const cooldownKey = message.guild.id + ":" + message.channel.id;
          const intervalMs = Math.max(0, Math.min(60, Number(aiConfig.responseIntervalSeconds) || 0)) * 1000;
          const wantsStaff = /\b(staff|atendente|suporte humano|falar com (uma pessoa|algu[eé]m))\b/i.test(message.content || "");
          if (wantsStaff && aiConfig.staffChannelId) {
            const staffChannel = await message.guild.channels.fetch(aiConfig.staffChannelId).catch(() => null);
            if (staffChannel?.isTextBased()) {
              await staffChannel.send({
                content: "Pedido de atendimento humano de <@" + message.author.id + "> em <#" + message.channel.id + ">:\n" + String(message.content || "").slice(0, 1200),
                allowedMentions: { users: [message.author.id], parse: [] }
              });
              await message.channel.send({ content: "Encaminhei seu pedido para a equipe. Aguarde por aqui!", allowedMentions: { parse: [] } });
              return;
            }
          }
          const action = await ai.executeConfigurationRequest({ guild: message.guild, member: message.member, message: message.content });
          if (action?.handled) {
            await message.channel.send({ content: action.response, allowedMentions: { parse: [] } });
            return;
          }
          // Reserva horários em fila para não descartar mensagens quando o intervalo estiver ativo.
          const now = Date.now();
          const nextAllowedAt = aiResponseSlots.get(cooldownKey) || 0;
          const responseStartAt = Math.max(now, nextAllowedAt);
          aiResponseSlots.set(cooldownKey, responseStartAt + intervalMs);
          const waitMs = responseStartAt - now;
          if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
          await message.channel.sendTyping().catch(() => null);
          if (aiResponseSlots.size > 5000) {
            const cutoff = Date.now() - 10 * 60 * 1000;
            for (const [key, timestamp] of aiResponseSlots) if (timestamp < cutoff) aiResponseSlots.delete(key);
          }
          const answer = await ai.chat({
            userId: message.author.id,
            guildId: message.guild.id,
            channelId: message.channel.id,
            username: message.member?.displayName || message.author.username,
            message: String(message.content || "").replace(client.user ? new RegExp("<@!?" + client.user.id + ">", "g") : /$^/, "").trim() || message.content
          });
          if (aiConfig.voiceEnabled === true) {
            try {
              const spokenAnswer = cleanSpokenReply(answer) || answer;
              const audio = await voice.synthesize(spokenAnswer, aiConfig.voiceId);
              if (!audio) throw new Error("O provedor de voz não retornou áudio.");
              await message.reply({ files: [audio], allowedMentions: { parse: [], repliedUser: false } });
            } catch (voiceError) {
              // Nunca deixa o usuário sem resposta se o TTS falhar.
              console.error("[GOJO VOICEHUE] Falha ao gerar áudio:", voiceError);
              await message.reply({
                content: "Não consegui gerar o áudio desta vez, mas aqui está minha resposta:\n" + cleanSpokenReply(answer).slice(0, 1700),
                allowedMentions: { parse: [], repliedUser: false }
              });
            }
          } else {
            await message.reply({ content: answer.slice(0, 1900), allowedMentions: { parse: [], repliedUser: false } });
          }
        } catch (error) {
          console.error("[GOJO AI]", error);
          await message.reply({
            content: "Não consegui responder agora. Detalhe: " + String(error?.message || "erro desconhecido").slice(0, 240),
            allowedMentions: { parse: [], repliedUser: false }
          }).catch(() => null);
        }
        return;
      }

    } catch (error) {
      console.error(
        "[GOJO] Erro ao processar mensagem:",
        error
      );
    }
  });

  client.on(Events.MessageDelete, async message => {
    if (!message.guild) return;
    if (message.partial) await message.fetch().catch(() => null);
    if (message.author?.bot) return;
    const content = String(message.content || "").trim();
    const attachmentUrls = [...(message.attachments?.values?.() || [])].slice(0, 4).map(item => item.url);
    await logs.publish(message.guild, "message_delete", "Uma mensagem foi removida em <#" + message.channel.id + ">.", {
      channelId: message.channel.id,
      userId: message.author?.id || null,
      content: content ? content.slice(0, 900) : "Conteúdo não disponível (mensagem não estava em cache).",
      attachments: attachmentUrls.join("\\n") || "Nenhum"
    }).catch(() => null);
  });
  client.on(Events.MessageBulkDelete, async (messages, channel) => {
    if (!channel?.guild || !messages?.size) return;
    await logs.publish(channel.guild, "message_bulk_delete", messages.size + " mensagens foram apagadas em <#" + channel.id + ">.", {
      channelId: channel.id, deleted: messages.size
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar exclusão em massa:", error));
  });
  client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
    if (!newMessage.guild) return;
    if (newMessage.partial) await newMessage.fetch().catch(() => null);
    if (newMessage.author?.bot || oldMessage.content === newMessage.content) return;
    await logs.publish(newMessage.guild, "message_edit", "Uma mensagem foi editada em <#" + newMessage.channel.id + ">.", {
      channelId: newMessage.channel.id,
      userId: newMessage.author?.id || null,
      before: String(oldMessage.content || "Conteúdo anterior indisponível.").slice(0, 900),
      after: String(newMessage.content || "Conteúdo novo indisponível.").slice(0, 900)
    }).catch(() => null);
  });
  client.on(Events.ChannelUpdate, async (oldChannel, newChannel) => {
    if (!newChannel.guild) return;
    const changes = [];
    if (oldChannel.name !== newChannel.name) changes.push("Nome: " + oldChannel.name + " → " + newChannel.name);
    if (oldChannel.parentId !== newChannel.parentId) changes.push("Categoria do canal alterada");
    if (changes.length) await logs.publish(newChannel.guild, "channel_update", changes.join("\n"), { channelId: newChannel.id }).catch(() => null);
  });
  client.on(Events.GuildRoleUpdate, async (oldRole, newRole) => {
    const changes = [];
    if (oldRole.name !== newRole.name) changes.push("Nome: " + oldRole.name + " → " + newRole.name);
    if (oldRole.color !== newRole.color) changes.push("Cor do cargo alterada");
    if (oldRole.permissions.bitfield !== newRole.permissions.bitfield) changes.push("Permissões do cargo alteradas");
    if (oldRole.position !== newRole.position) changes.push("Posição do cargo alterada");
    if (changes.length) await logs.publish(newRole.guild, "role_update", changes.join("\n"), { roleId: newRole.id }).catch(() => null);
  });
  client.on(Events.ChannelCreate, async channel => { if (channel.guild) await logs.publish(channel.guild, "channel_create", "Canal criado: " + channel.name, { channelId: channel.id }).catch(() => null); });
  client.on(Events.ChannelDelete, async channel => { if (channel.guild) await logs.publish(channel.guild, "channel_delete", "Canal removido: " + channel.name, { channelId: channel.id }).catch(() => null); });
  client.on(Events.GuildRoleCreate, async role => { await logs.publish(role.guild, "role_create", "Cargo criado: " + role.name, { roleId: role.id }).catch(() => null); });
  client.on(Events.GuildRoleDelete, async role => { await logs.publish(role.guild, "role_delete", "Cargo removido: " + role.name, { roleId: role.id }).catch(() => null); });
  client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
    const member = newState.member || oldState.member;
    if (!member || member.user?.bot) return;
    const wasEligible = Boolean(oldState.channelId) && !oldState.selfMute && !oldState.selfDeaf && !oldState.serverMute && !oldState.serverDeaf;
    const isEligible = Boolean(newState.channelId) && !newState.selfMute && !newState.selfDeaf && !newState.serverMute && !newState.serverDeaf;
    const changedChannel = oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId;
    try {
      const account = economy.getAccount(member.guild.id, member.id);
      if ((wasEligible && (!isEligible || changedChannel)) && account.voiceActivityStartedAt) {
        const endedAt = Date.now();
        await progression.endCall(member.guild.id, member.id, endedAt).catch(error => console.error("[GOJO RANK CALLS]", error));
        const result = await economy.rewardVoiceSession(member.guild.id, member.id, account.voiceActivityStartedAt, endedAt);
        if (result) {
          await logs.record(member.guild.id, "economy_voice_reward", {
            userId: member.id, amount: result.amount, balance: result.balance
          }).catch(() => null);
        }
        account.voiceActivityStartedAt = null;
        await require("./storage").save();
      }
      if (isEligible && (!wasEligible || changedChannel)) {
        const startedAt = Date.now();
        account.voiceActivityStartedAt = startedAt;
        await progression.startCall(member.guild.id, member.id, startedAt).catch(error => console.error("[GOJO RANK CALLS]", error));
        await require("./storage").save();
      }
    } catch (error) {
      console.error("[GOJO ECONOMY] Recompensa de voz falhou:", error);
    }
    const action = !oldState.channelId && newState.channelId ? "entrou na voz" : oldState.channelId && !newState.channelId ? "saiu da voz" : oldState.channelId !== newState.channelId ? "mudou de canal de voz" : null;
    if (action) await logs.publish(member.guild, "voice_update", member.user.tag + " " + action, { userId: member.id, from: oldState.channelId, to: newState.channelId }).catch(() => null);
  });
  client.on(Events.GuildEmojisUpdate, async (oldEmojis, newEmojis) => {
    const guild = newEmojis?.first()?.guild || oldEmojis?.first()?.guild;
    if (!guild) return;
    const before = new Set(oldEmojis.map(item => item.id));
    const after = new Set(newEmojis.map(item => item.id));
    const added = [...after].filter(id => !before.has(id));
    const removed = [...before].filter(id => !after.has(id));
    if (added.length || removed.length) await logs.publish(guild, "emoji_update", "Coleção de emojis alterada.", {
      added: added.length, removed: removed.length
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar emojis:", error));
  });
  client.on(Events.GuildStickersUpdate, async (oldStickers, newStickers) => {
    const guild = newStickers?.first()?.guild || oldStickers?.first()?.guild;
    if (!guild) return;
    const before = new Set(oldStickers.map(item => item.id));
    const after = new Set(newStickers.map(item => item.id));
    const added = [...after].filter(id => !before.has(id));
    const removed = [...before].filter(id => !after.has(id));
    if (added.length || removed.length) await logs.publish(guild, "sticker_update", "Coleção de figurinhas alterada.", {
      added: added.length, removed: removed.length
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar figurinhas:", error));
  });
  client.on(Events.ThreadCreate, async thread => {
    if (!thread.guild || thread.parentId === logs.getConfig(thread.guild.id).forumChannelId) return;
    await logs.publish(thread.guild, "thread_create", "Tópico criado: " + thread.name, { channelId: thread.id }).catch(error => console.error("[GOJO LOGS] Falha ao registrar tópico:", error));
  });
  client.on(Events.ThreadDelete, async thread => {
    if (!thread.guild || thread.parentId === logs.getConfig(thread.guild.id).forumChannelId) return;
    await logs.publish(thread.guild, "thread_delete", "Tópico removido: " + thread.name, { channelId: thread.id }).catch(error => console.error("[GOJO LOGS] Falha ao registrar remoção de tópico:", error));
  });
  client.on(Events.ThreadUpdate, async (oldThread, newThread) => {
    if (newThread.guild && newThread.parentId !== logs.getConfig(newThread.guild.id).forumChannelId && (oldThread.name !== newThread.name || oldThread.archived !== newThread.archived || oldThread.locked !== newThread.locked)) {
      await logs.publish(newThread.guild, "thread_update", "Tópico atualizado: " + newThread.name, {
        channelId: newThread.id, before: oldThread.name, after: newThread.name,
        status: newThread.archived ? "Arquivado" : newThread.locked ? "Bloqueado" : "Ativo"
      }).catch(error => console.error("[GOJO LOGS] Falha ao registrar atualização de tópico:", error));
    }
  });
  client.on(Events.InviteCreate, async invite => {
    if (invite.guild) await logs.publish(invite.guild, "invite_create", "Convite criado para o servidor.", {
      userId: invite.inviter?.id || null, channelId: invite.channelId || null,
      content: invite.code, duration: invite.maxAge || 0
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar convite:", error));
  });
  client.on(Events.InviteDelete, async invite => {
    if (invite.guild) await logs.publish(invite.guild, "invite_delete", "Convite removido do servidor.", {
      channelId: invite.channelId || null, content: invite.code
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar remoção de convite:", error));
  });
  client.on(Events.WebhooksUpdate, async channel => {
    if (channel.guild) await logs.publish(channel.guild, "webhook_update", "Webhooks do canal <#" + channel.id + "> foram atualizados.", {
      channelId: channel.id
    }).catch(error => console.error("[GOJO LOGS] Falha ao registrar webhook:", error));
  });
  client.on(Events.GuildUpdate, async (oldGuild, newGuild) => {
    const changes = [];
    if (oldGuild.name !== newGuild.name) changes.push("Nome: " + oldGuild.name + " → " + newGuild.name);
    if (oldGuild.icon !== newGuild.icon) changes.push("Ícone do servidor alterado");
    if (oldGuild.banner !== newGuild.banner) changes.push("Banner do servidor alterado");
    if (changes.length) await logs.publish(newGuild, "guild_update", changes.join("\\n"), {}).catch(() => null);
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
    void communityRuntime.initialize(readyClient).catch(error => console.error("[GOJO COMMUNITY] Falha ao inicializar módulos:", error));
  });

  client.on(Events.Error, error => {
    console.error("[GOJO] Erro do Discord:", error);
  });
}

module.exports = { registerEvents };
