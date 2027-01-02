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
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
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
  config.mode ??= "code";
  config.format ??= "v2";
  config.format = messageFormat.normalizeFormat(config.format);
  config.channelId ??= null;
  config.verifiedRoleId ??= null;
  config.logChannelId ??= null;
  config.pendingLogChannelId ??= null;
  config.acceptedLogChannelId ??= null;
  config.rejectedLogChannelId ??= null;
  config.reviewRoleIds ??= [];
  config.rejectAction ??= "none";
  config.rejectReason ??= "Verificação recusada pela equipe.";
  config.buttonLabel ??= "Iniciar verificação";
  config.buttonEmoji ??= null;
  config.buttonStyle ??= "primary";
  config.title ??= "Verificação";
  config.description ??=
    "Para acessar o servidor, inicie sua verificação abaixo.";
  config.image ??= null;
  config.successMessage ??=
    "Sua verificação foi concluída com sucesso!";
  config.failureMessage ??=
    "Não foi possível concluir sua verificação.";
  config.pending ??= {};
  config.submissions ??= {};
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
  const button = new ButtonBuilder()
    .setCustomId("gojo_verify_start")
    .setLabel(String(config.buttonLabel || "Iniciar verificação").slice(0, 80))
    .setStyle(({primary:ButtonStyle.Primary,secondary:ButtonStyle.Secondary,success:ButtonStyle.Success,danger:ButtonStyle.Danger})[config.buttonStyle] || ButtonStyle.Primary);
  if (config.buttonEmoji) button.setEmoji(config.buttonEmoji);
  return messageFormat.buildMessage({
    format: config.format,
    title: config.title,
    description: config.description,
    image: config.image && validImage(config.image) ? config.image : null,
    components: [new ActionRowBuilder().addComponents(button)],
    allowedMentions: { parse: [] }
  });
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
    "mode",
    "format",
    "channelId",
    "verifiedRoleId",
    "logChannelId",
    "pendingLogChannelId",
    "acceptedLogChannelId",
    "rejectedLogChannelId",
    "reviewRoleIds",
    "rejectAction",
    "rejectReason",
    "buttonLabel",
    "buttonEmoji",
    "buttonStyle",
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

    if (key === "mode" && !["code", "approval"].includes(value)) throw new Error("Escolha código por DM ou aprovação da equipe.");

    if (key === "reviewRoleIds" && (!Array.isArray(value) || value.length > 20 || value.some(id => !/^\d{17,20}$/.test(String(id))))) throw new Error("Configure até 20 cargos de revisão válidos.");
    if (key === "rejectAction" && !["none","kick","ban"].includes(value)) throw new Error("Ação de recusa inválida.");
    if (key === "buttonStyle" && !["primary","secondary","success","danger"].includes(value)) throw new Error("Cor do botão inválida.");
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

async function sendLogTo(guild, channelId, title, message, components = []) {
  if (!channelId) return null;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;
  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}\n${message}`));
  if (components.length) container.addActionRowComponents(...components);
  return channel.send({flags:V2,components:[container],allowedMentions:{parse:[]}});
}

async function sendLog(guild, config, message) {
  return sendLogTo(guild, config.acceptedLogChannelId || config.logChannelId, "Verificação aceita", message);
}

function reviewerAllowed(member, config) {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return (config.reviewRoleIds || []).some(roleId => member.roles.cache.has(roleId));
}

function reviewButtons(userId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gojo_verify_accept:${userId}`).setLabel("Aceitar").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`gojo_verify_reject:${userId}`).setLabel("Recusar").setStyle(ButtonStyle.Danger)
  );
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
  if (!config.enabled) return interaction.reply({content:"O sistema de verificação está desativado.",flags:EPHEMERAL});
  if (!config.verifiedRoleId) return interaction.reply({content:"A equipe ainda não configurou o cargo de verificado.",flags:EPHEMERAL});
  if (config.verified[user.id]) return interaction.reply({content:"Você já está verificado.",flags:EPHEMERAL});
  if (config.submissions[user.id]?.status === "pending") return interaction.reply({content:"Sua solicitação já está aguardando análise da equipe.",flags:EPHEMERAL});

  if (config.mode === "approval") {
    config.pending[user.id] = { codeConfirmed: true, expiresAt: Date.now() + CODE_LIFETIME, attempts: 0 };
    await save();
    return showMemberChoice(interaction);
  }

  const code = generateCode();
  config.pending[user.id] = {hash:createCodeHash(code,user.id,guild.id),displayCode:code,expiresAt:Date.now()+CODE_LIFETIME,attempts:0};
  await save();

  const dm = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `## Verificação — ${guild.name}\nSeu código de verificação é:\n\n# ${code}\n\nEle expira em 10 minutos. Não compartilhe com ninguém.`
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gojo_verify_copy:${guild.id}`).setLabel("Mostrar código para copiar").setStyle(ButtonStyle.Secondary)
    ));
  try {
    await user.send({flags:V2,components:[dm],allowedMentions:{parse:[]}});
  } catch {
    delete config.pending[user.id];
    await save();
    return interaction.reply({content:"Não consegui enviar sua DM. Habilite mensagens privadas do servidor e tente novamente.",flags:EPHEMERAL});
  }

  const response = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Código enviado!\nConfira sua DM e depois clique abaixo para informar o código."));
  response.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("gojo_verify_enter").setLabel("Inserir código").setStyle(ButtonStyle.Success)
  ));
  return interaction.reply({flags:V2|EPHEMERAL,components:[response]});
}

async function showDescriptionModal(interaction) {
  const modal=new ModalBuilder().setCustomId("gojo_verify_application").setTitle("Informações adicionais")
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId("verification_description").setLabel("Descrição (opcional)").setPlaceholder("Conte algo que a equipe deveria saber").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500)
    ));
  return interaction.showModal(modal);
}

async function showMemberChoice(interaction) {
  const config=getConfig(interaction.guildId);
  const pending=config.pending[interaction.user.id];
  if(!pending || pending.expiresAt<=Date.now()) return interaction.reply({content:"Seu código expirou. Inicie novamente.",flags:EPHEMERAL});
  const menu=new UserSelectMenuBuilder()
    .setCustomId("gojo_verify_member")
    .setPlaceholder("Selecione alguém que você conhece")
    .setMinValues(1)
    .setMaxValues(1);
  const container=new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Conhece alguém neste servidor?\\nUse o seletor para escolher uma pessoa. Se não conhecer ninguém, escolha a opção abaixo."))
    .addActionRowComponents(new ActionRowBuilder().addComponents(menu))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("gojo_verify_none").setLabel("Não conheço ninguém").setStyle(ButtonStyle.Secondary)
    ));
  return interaction.reply({flags:V2|EPHEMERAL,components:[container]});
}

async function submitCode(interaction) {
  const config=getConfig(interaction.guildId);
  const pending=config.pending[interaction.user.id];
  if(!pending) return interaction.reply({content:"Você não possui uma verificação ativa. Inicie novamente.",flags:EPHEMERAL});
  if(pending.expiresAt<=Date.now()){delete config.pending[interaction.user.id];await save();return interaction.reply({content:"Seu código expirou. Inicie novamente.",flags:EPHEMERAL});}
  const code=interaction.fields.getTextInputValue("verification_code").trim();
  if(!/^\d{6}$/.test(code)||createCodeHash(code,interaction.user.id,interaction.guildId)!==pending.hash){
    pending.attempts++;
    if(pending.attempts>=5) delete config.pending[interaction.user.id];
    await save();
    return interaction.reply({content:pending.attempts>=5?"Limite de tentativas atingido. Inicie novamente.":"Código incorreto. Confira os números.",flags:EPHEMERAL});
  }
  const target = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  const role = await interaction.guild.roles.fetch(config.verifiedRoleId).catch(() => null);
  const me = interaction.guild.members.me || await interaction.guild.members.fetchMe();
  if (!target || !role || !me.permissions.has(PermissionFlagsBits.ManageRoles) || me.roles.highest.comparePositionTo(role) <= 0) {
    return interaction.reply({content:"Não consegui entregar o cargo de verificado. Avise a equipe para conferir as permissões e a hierarquia do Gojo.",flags:EPHEMERAL});
  }
  await target.roles.add(role, "Verificação automática por código do Gojo");
  const verifiedAt = new Date().toISOString();
  config.verified[interaction.user.id] = { verifiedAt, roleId: role.id, method: "code" };
  delete config.pending[interaction.user.id];
  await save();
  await sendLogTo(interaction.guild, config.acceptedLogChannelId || config.logChannelId, "Verificação concluída", "**Usuário:** <@" + interaction.user.id + ">\\n**Método:** Código por DM\\n**Cargo:** <@&" + role.id + ">");
  await interaction.user.send({content:"Sua verificação em **" + interaction.guild.name + "** foi concluída! Você já recebeu o cargo de acesso."}).catch(() => null);
  return interaction.reply({content:config.successMessage || "Código confirmado! Você foi verificado e recebeu o cargo.",flags:EPHEMERAL});
}

async function submitApplication(interaction) {
  const config=getConfig(interaction.guildId);
  const pending=config.pending[interaction.user.id];
  if(!pending || !pending.codeConfirmed || pending.expiresAt<=Date.now()) return interaction.reply({content:"Sua etapa de código expirou. Inicie novamente.",flags:EPHEMERAL});
  const knownUserId=pending.knownUserId||"none";
  const description=interaction.fields.getTextInputValue("verification_description")||"";
  const submission={userId:interaction.user.id,knownUserId,description:description.trim(),createdAt:new Date().toISOString(),status:"pending"};
  config.submissions[interaction.user.id]=submission;
  delete config.pending[interaction.user.id];
  await save();

  const knownText=knownUserId==="none"?"Não conhece ninguém":`Conhece: <@${knownUserId}>`;
  const log=await sendLogTo(interaction.guild,config.pendingLogChannelId||config.logChannelId,"Nova solicitação de verificação",
    `**Usuário:** <@${interaction.user.id}>\n**${knownText}**\n**Descrição:** ${description.trim()||"Não informada"}\n**Status:** Pendente`,
    [reviewButtons(interaction.user.id)]
  ).catch(()=>null);
  if(!log){delete config.submissions[interaction.user.id];await save();return interaction.reply({content:"Não consegui publicar sua solicitação na fila da equipe. Avise um administrador do servidor.",flags:EPHEMERAL});}
  submission.messageId=log.id;submission.channelId=log.channelId;await save();
  try { await interaction.user.send({content:"Sua solicitação foi enviada e está aguardando a análise da equipe."}); } catch {}
  return interaction.reply({content:"Solicitação enviada! Aguarde a análise da equipe.",flags:EPHEMERAL});
}

async function reviewSubmission(interaction, accepted) {
  const userId=interaction.customId.split(":")[1];
  const config=getConfig(interaction.guildId);
  const reviewer=await interaction.guild.members.fetch(interaction.user.id).catch(()=>null);
  if(!reviewerAllowed(reviewer,config)) return interaction.reply({content:"Você não tem o cargo/permissão necessário para analisar verificações.",flags:EPHEMERAL});
  const submission=config.submissions[userId];
  if(!submission || submission.status!=="pending") return interaction.reply({content:"Essa solicitação já foi analisada ou não existe.",flags:EPHEMERAL});
  const target=await interaction.guild.members.fetch(userId).catch(()=>null);
  if(accepted){
    if(!target) return interaction.reply({content:"O usuário não está mais no servidor.",flags:EPHEMERAL});
    const role=await interaction.guild.roles.fetch(config.verifiedRoleId).catch(()=>null);
    const me=interaction.guild.members.me;
    if(!role||!me?.permissions.has(PermissionFlagsBits.ManageRoles)||me.roles.highest.comparePositionTo(role)<=0) return interaction.reply({content:"Não tenho permissão ou hierarquia para entregar o cargo configurado.",flags:EPHEMERAL});
    await target.roles.add(role,"Verificação aprovada pela equipe do Gojo");
    submission.status="accepted";submission.reviewedBy=interaction.user.id;submission.reviewedAt=new Date().toISOString();
    config.verified[userId]={verifiedAt:submission.reviewedAt,roleId:role.id};
    await save();
    await sendLogTo(interaction.guild,config.acceptedLogChannelId||config.logChannelId,"Verificação aceita",`**Usuário:** <@${userId}>\n**Aprovada por:** <@${interaction.user.id}>\n**Cargo entregue:** <@&${role.id}>`);
    if(target) await target.send({content:`Sua verificação no servidor **${interaction.guild.name}** foi aceita!`}).catch(()=>null);
  } else {
    submission.status="rejected";submission.reviewedBy=interaction.user.id;submission.reviewedAt=new Date().toISOString();
    submission.rejectReason=config.rejectReason||"Verificação recusada pela equipe.";
    await save();
    if(target && config.rejectAction==="kick"){
      if(interaction.guild.members.me?.permissions.has(PermissionFlagsBits.KickMembers)) await target.kick(submission.rejectReason).catch(()=>null);
    } else if(target && config.rejectAction==="ban"){
      if(interaction.guild.members.me?.permissions.has(PermissionFlagsBits.BanMembers)) await target.ban({reason:submission.rejectReason}).catch(()=>null);
    }
    await sendLogTo(interaction.guild,config.rejectedLogChannelId,"Verificação recusada",`**Usuário:** <@${userId}>\n**Recusada por:** <@${interaction.user.id}>\n**Ação:** ${config.rejectAction}\n**Motivo:** ${submission.rejectReason}`);
    if(target) await target.send({content:`Sua verificação no servidor **${interaction.guild.name}** foi recusada. Motivo: ${submission.rejectReason}`}).catch(()=>null);
  }
  const doneBox=new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(accepted?"## Solicitação aceita\nA equipe aprovou a verificação.":"## Solicitação recusada\nA equipe recusou a verificação."));
  await interaction.update({components:[doneBox]}).catch(async()=>interaction.reply({content:"Decisão registrada.",flags:EPHEMERAL}));
}

async function handleInteraction(interaction) {
  const id=interaction.customId;
  if(!id) return false;
  try {
    if(interaction.isButton()){
      if(id==="gojo_verify_start"){await startVerification(interaction);return true;}
      if(id==="gojo_verify_enter"){await interaction.showModal(buildCodeModal());return true;}
      if(id.startsWith("gojo_verify_copy:")){
        const guildId=id.split(":")[1],pending=getConfig(guildId).pending[interaction.user.id];
        if(!pending||pending.expiresAt<=Date.now()) await interaction.reply({content:"Código expirado. Inicie uma nova verificação no servidor."});
        else {
          const box=new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(`## Código para copiar\n\n# ${pending.displayCode}\n\nToque e segure o código para copiá-lo.`));
          await interaction.reply({flags:V2,components:[box]});
        }
        return true;
      }
      if(id.startsWith("gojo_verify_accept:")){await reviewSubmission(interaction,true);return true;}
      if(id.startsWith("gojo_verify_reject:")){await reviewSubmission(interaction,false);return true;}
    }
    if((interaction.isUserSelectMenu()&&id==="gojo_verify_member")||(interaction.isButton()&&id==="gojo_verify_none")){
      const config=getConfig(interaction.guildId);
      const pending=config.pending[interaction.user.id];
      if(!pending||!pending.codeConfirmed) {await interaction.reply({content:"Etapa expirada. Inicie novamente.",flags:EPHEMERAL});return true;}
      pending.knownUserId=id==="gojo_verify_none"?"none":interaction.values[0];
      await save();
      await showDescriptionModal(interaction);return true;
    }
    if(interaction.isModalSubmit()&&id==="gojo_verify_submit"){await submitCode(interaction);return true;}
    if(interaction.isModalSubmit()&&id==="gojo_verify_application"){await submitApplication(interaction);return true;}
    return false;
  } catch(error) {
    console.error("[GOJO VERIFICATION]",error);
    const response={content:"Ocorreu um erro durante a verificação. Tente novamente.",flags:EPHEMERAL};
    if(interaction.deferred||interaction.replied) await interaction.followUp(response).catch(()=>null);
    else await interaction.reply(response).catch(()=>null);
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
