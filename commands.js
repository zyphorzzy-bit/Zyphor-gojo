
"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  SlashCommandBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");

const config = require("./config");
const storage = require("./storage");
const licenses = require("./licenses");
const permissions = require("./permissions");
const moderation = require("./moderation");
const ai = require("./ai");
const prefixes = require("./prefixes");
const security = require("./security");
const tickets = require("./tickets");

const PREFIX = "z.";

const EMOJIS = {
  certo: "<:certo:1580339742539522199>",
  erro: "<:erro:1580339754694611015>",
  alerta: "<:alerta:1580339737770721412>",
  config: "<:config:1580339747845574887>",
  load: "<a:load:1580345338219471051>"
};

function v2(content, ephemeral = false) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(content)
    );

  return {
    flags: MessageFlags.IsComponentsV2 |
      (ephemeral ? MessageFlags.Ephemeral : 0),
    components: [container],
    allowedMentions: { parse: [] }
  };
}

function getPrefix(guildId, messageContent = "") {
  if (!guildId) {
    return messageContent.startsWith(PREFIX) ? PREFIX : null;
  }
  return prefixes.getPrefix(guildId, messageContent);
}

function isOwner(userId) {
  return String(userId) === String(config.OWNER_ID);
}

function canManage(guild, member) {
  if (!guild || !member) return false;
  return permissions.canManageServer(guild, member);
}

function helpMessage() {
  return v2(
    `## ${EMOJIS.config} ZYPhor Gojo — Ajuda\n` +
    `**Prefixo principal:** \`${PREFIX}\`\n\n` +
    `### Comandos disponíveis\n` +
    `\`z.ping\` — Verificar latência.\n` +
    `\`z.ajuda\` — Mostrar esta ajuda.\n` +
    `\`z.config\` — Configuração do servidor.\n` +
    `\`z.ia <mensagem>\` — Conversar com o Gojo.\n` +
    `\`z.warn @usuário motivo\` — Aplicar aviso.\n` +
    `\`z.timeout @usuário tempo motivo\` — Aplicar timeout.\n` +
    `\`z.unmute @usuário\` — Remover timeout.\n` +
    `\`z.kick @usuário motivo\` — Expulsar membro.\n` +
    `\`z.ban @usuário motivo\` — Banir membro.\n` +
    `\`z.purge quantidade\` — Limpar mensagens.\n\n` +
    `### Painel global\n\`z.painel\` — Owner Panel.`
  );
}

function configMenu() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJIS.config} Configuração do Gojo\n` +
        `Escolha uma categoria para configurar este servidor.`
      )
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_config_category")
    .setPlaceholder("Selecione uma categoria")
    .addOptions(
      { label: "Painéis", value: "panels", description: "Criar e gerenciar painéis" },
      { label: "Tickets", value: "tickets", description: "Configurar atendimento" },
      { label: "Verificação", value: "verification", description: "Configurar entrada" },
      { label: "Moderação", value: "moderation", description: "Ferramentas de moderação" },
      { label: "Segurança", value: "security", description: "Anti-spam, flood e links" },
      { label: "Boas-vindas", value: "welcome", description: "Mensagens de entrada e saída" },
      { label: "Sorteios", value: "giveaways", description: "Gerenciar sorteios" },
      { label: "Loja", value: "shop", description: "Produtos e pedidos" },
      { label: "Economia", value: "economy", description: "Moedas e sistemas econômicos" },
      { label: "IA", value: "ai", description: "Configurações da IA" }
    );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(menu)
  );

  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

// OWNER PANEL

function ownerPanel() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJIS.config} ZYPhor — Owner Panel\n` +
        `Gerenciamento global do Gojo.\n\n` +
        `**Planos e licenças**\n` +
        `Crie planos personalizados, escolha benefícios e conceda acessos.\n\n` +
        `**Benefícios disponíveis**\n` +
        `\`vip\`, \`tools\`, \`orbs\`, \`avatar\`, \`banner\`, \`name\`, \`bio\`.\n\n` +
        `Selecione uma ação abaixo.`
      )
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_owner_action")
    .setPlaceholder("Gerenciar planos e usuários")
    .addOptions(
      { label: "Criar plano", value: "create_plan", description: "Criar um plano e escolher seus benefícios" },
      { label: "Conceder plano", value: "grant_plan", description: "Liberar um plano para um ID do Discord" },
      { label: "Consultar planos", value: "list_plans", description: "Ver planos cadastrados" },
      { label: "Consultar usuário", value: "inspect_user", description: "Ver planos e permissões de um usuário" },
      { label: "Revogar plano", value: "revoke_plan", description: "Remover uma concessão de plano" },
      { label: "Histórico", value: "history", description: "Ver as últimas alterações" }
    );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(menu)
  );

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

function makeInput(customId, label, placeholder, required = true, style = TextInputStyle.Short) {
  return new TextInputBuilder()
    .setCustomId(customId)
    .setLabel(label)
    .setPlaceholder(placeholder)
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(style === TextInputStyle.Paragraph ? 1000 : 100);
}

function makeModal(customId, title, fields) {
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title);

  for (const field of fields) {
    modal.addComponents(
      new ActionRowBuilder().addComponents(field)
    );
  }

  return modal;
}

function parseFeatures(value) {
  return String(value || "")
    .split(",")
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
}

function parseBoolean(value, fallback) {
  const normalized = String(value || "").trim().toLowerCase();

  if (!normalized) return fallback;
  if (["sim", "s", "true", "1", "ativado", "on"].includes(normalized)) return true;
  if (["não", "nao", "n", "false", "0", "desativado", "off"].includes(normalized)) return false;

  throw new Error("Use sim ou não nos campos de ativação.");
}

function parseOptionalId(value, label) {
  const id = String(value || "").trim();

  if (!id || id === "-") return null;
  if (!/^\d{17,20}$/.test(id)) {
    throw new Error(`O campo ${label} precisa ser um ID válido do Discord ou ficar vazio.`);
  }

  return id;
}

// OWNER SELECT

async function handleOwnerSelect(interaction) {
  if (!interaction.isStringSelectMenu()) return false;
  if (interaction.customId !== "gojo_owner_action") return false;

  if (!isOwner(interaction.user.id)) {
    await interaction.reply(v2(`${EMOJIS.erro} Acesso negado.`, true));
    return true;
  }

  const action = interaction.values[0];

  if (action === "create_plan") {
    await interaction.showModal(
      makeModal("gojo_modal_create_plan", "Criar plano", [
        makeInput("plan_id", "ID do plano", "ex: gratuito, premium, vip"),
        makeInput("plan_name", "Nome do plano", "Nome exibido no painel"),
        makeInput("plan_features", "Benefícios separados por vírgula", "vip, tools, avatar, banner, name, bio"),
        makeInput("plan_description", "Descrição", "Descrição opcional", false, TextInputStyle.Paragraph)
      ])
    );
    return true;
  }

  if (action === "grant_plan") {
    await interaction.showModal(
      makeModal("gojo_modal_grant_plan", "Conceder plano", [
        makeInput("target_user", "ID do usuário", "ID numérico do Discord"),
        makeInput("target_plan", "ID do plano", "ID cadastrado do plano"),
        makeInput("grant_duration", "Duração", "Número de dias ou permanente"),
        makeInput("grant_features", "Benefícios personalizados (opcional)", "Deixe vazio para usar os benefícios do plano", false),
        makeInput("grant_note", "Observação (opcional)", "Motivo ou anotação", false)
      ])
    );
    return true;
  }

  if (action === "inspect_user") {
    await interaction.showModal(
      makeModal("gojo_modal_inspect_user", "Consultar usuário", [
        makeInput("inspect_user_id", "ID do usuário", "ID numérico do Discord")
      ])
    );
    return true;
  }

  if (action === "revoke_plan") {
    await interaction.showModal(
      makeModal("gojo_modal_revoke_plan", "Revogar plano", [
        makeInput("revoke_user_id", "ID do usuário", "ID numérico do Discord"),
        makeInput("revoke_grant_id", "ID da concessão", "ID exibido na consulta do usuário"),
        makeInput("revoke_reason", "Motivo", "Motivo da revogação", false)
      ])
    );
    return true;
  }

  if (action === "list_plans") {
    const plans = licenses.getPlans();

    const description = plans.length
      ? plans.map(plan =>
          `**${plan.name}** (\`${plan.id}\`)\n` +
          `Benefícios: ${plan.features.join(", ") || "nenhum"}\n` +
          `Status: ${plan.enabled ? "Ativo" : "Desativado"}`
        ).join("\n\n")
      : "Nenhum plano cadastrado ainda.";

    await interaction.reply(v2(`## Planos cadastrados\n${description}`, true));
    return true;
  }

  if (action === "history") {
    const history = licenses.getLicenseHistory(15);

    const description = history.length
      ? history.map(item =>
          `• **${item.action}** — <t:${Math.floor(item.timestamp / 1000)}:R>\n` +
          `ID: \`${item.planId || item.licenseId || item.grantId || "—"}\``
        ).join("\n")
      : "Ainda não existem alterações registradas.";

    await interaction.reply(v2(`## Histórico do Owner Panel\n${description}`, true));
    return true;
  }

  return true;
}

// OWNER MODALS

async function handleOwnerModal(interaction) {
  if (!interaction.isModalSubmit()) return false;

  const id = interaction.customId;
  if (!id.startsWith("gojo_modal_")) return false;

  if (!isOwner(interaction.user.id)) {
    await interaction.reply(v2(`${EMOJIS.erro} Acesso negado.`, true));
    return true;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    if (id === "gojo_modal_create_plan") {
      const plan = await licenses.createPlan({
        id: interaction.fields.getTextInputValue("plan_id"),
        name: interaction.fields.getTextInputValue("plan_name"),
        features: parseFeatures(interaction.fields.getTextInputValue("plan_features")),
        description: interaction.fields.getTextInputValue("plan_description"),
        createdBy: interaction.user.id
      });

      await interaction.editReply(v2(
        `${EMOJIS.certo} Plano criado!\n\n` +
        `**Nome:** ${plan.name}\n` +
        `**ID:** \`${plan.id}\`\n` +
        `**Benefícios:** ${plan.features.join(", ") || "Nenhum"}`,
        true
      ));
      return true;
    }

    if (id === "gojo_modal_grant_plan") {
      const userId = interaction.fields.getTextInputValue("target_user").trim();
      const planId = interaction.fields.getTextInputValue("target_plan").trim();
      const durationInput = interaction.fields.getTextInputValue("grant_duration").trim().toLowerCase();
      const featuresInput = interaction.fields.getTextInputValue("grant_features").trim();
      const note = interaction.fields.getTextInputValue("grant_note");

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("O ID do usuário não parece ser um ID válido do Discord.");
      }

      const options = { createdBy: interaction.user.id, note };

      if (durationInput === "permanente" || durationInput === "permanent") {
        options.permanent = true;
      } else {
        options.days = Number(durationInput);
        if (!Number.isFinite(options.days) || options.days <= 0) {
          throw new Error("Informe uma duração válida em dias ou use permanente.");
        }
      }

      if (featuresInput) options.features = parseFeatures(featuresInput);

      const grant = await licenses.grantPlan(userId, planId, options);

      await interaction.editReply(v2(
        `${EMOJIS.certo} Plano concedido!\n\n` +
        `**Usuário:** \`${userId}\`\n` +
        `**Plano:** ${grant.planName}\n` +
        `**Concessão:** \`${grant.id}\`\n` +
        `**Benefícios:** ${grant.features.join(", ") || "Nenhum"}\n` +
        `**Duração:** ${grant.permanent ? "Permanente" : `${grant.durationDays} dias`}`,
        true
      ));
      return true;
    }

    if (id === "gojo_modal_inspect_user") {
      const userId = interaction.fields.getTextInputValue("inspect_user_id").trim();

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("O ID informado não parece ser um ID válido do Discord.");
      }

      const plans = licenses.getUserPlans(userId);
      const entitlements = licenses.getUserEntitlements(userId);

      const planText = plans.length
        ? plans.map(plan =>
            `**${plan.planName}**\n` +
            `ID: \`${plan.id}\`\n` +
            `Status: ${plan.status}\n` +
            `Benefícios: ${plan.features.join(", ") || "Nenhum"}\n` +
            `Expira: ${plan.permanent ? "Nunca" : plan.expiresAt ? `<t:${Math.floor(plan.expiresAt / 1000)}:F>` : "Sem data"}`
          ).join("\n\n")
        : "Nenhum plano concedido diretamente.";

      await interaction.editReply(v2(
        `## Consulta de usuário\n` +
        `**ID:** \`${userId}\`\n` +
        `**Benefícios ativos:** ${entitlements.features.join(", ") || "Nenhum"}\n\n` +
        `### Planos concedidos\n${planText}`,
        true
      ));
      return true;
    }

    if (id === "gojo_modal_revoke_plan") {
      const userId = interaction.fields.getTextInputValue("revoke_user_id").trim();
      const grantId = interaction.fields.getTextInputValue("revoke_grant_id").trim();
      const reason = interaction.fields.getTextInputValue("revoke_reason") || "Revogado pelo Owner Panel";

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("O ID do usuário não parece ser um ID válido do Discord.");
      }

      await licenses.revokeUserPlan(userId, grantId, reason);

      await interaction.editReply(v2(
        `${EMOJIS.certo} Concessão revogada.\n` +
        `**Usuário:** \`${userId}\`\n` +
        `**Concessão:** \`${grantId}\``,
        true
      ));
      return true;
    }

    return true;
  } catch (error) {
    await interaction.editReply(v2(
      `${EMOJIS.erro} ${String(error.message || "Erro ao executar ação.").slice(0, 1500)}`,
      true
    ));
    return true;
  }
}

// CONFIGURAÇÃO DE TICKETS E SEGURANÇA

async function showTicketConfig(interaction) {
  const cfg = tickets.getTicketConfig(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_tickets", "Configurar Tickets", [
      makeInput("ticket_enabled", "Sistema ativado? sim/não", cfg.enabled ? "sim" : "não"),
      makeInput("ticket_category", "ID da categoria dos tickets", cfg.categoryId || "ID da categoria"),
      makeInput("ticket_support_role", "ID do cargo de suporte", cfg.supportRoleId || "ID do cargo"),
      makeInput("ticket_log_channel", "ID do canal de logs", cfg.logChannelId || "ID do canal")
    ])
  );
}

async function showPunishmentConfig(interaction) {
  const settings = storage.getServer(interaction.guildId).punishmentDM || {};

  await interaction.showModal(
    makeModal("gojo_config_modal_moderation", "DMs de Moderação", [
      makeInput("punishment_dm_enabled", "Enviar DM nas punições? sim/não", settings.enabled === false ? "não" : "sim"),
      makeInput("punishment_support_url", "Link opcional para banimentos", settings.supportUrl || "https://...", false),
      makeInput("punishment_support_label", "Texto do botão", settings.supportLabel || "Suporte", false),
      makeInput("punishment_image_url", "URL HTTPS da imagem opcional", settings.imageUrl || "https://...", false)
    ])
  );
}

async function showSecurityConfig(interaction) {
  const cfg = security.getConfig(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_security", "Configurar Segurança", [
      makeInput("security_enabled", "Proteção geral ativada? sim/não", cfg.enabled ? "sim" : "não"),
      makeInput("security_spam", "Anti-spam ativado? sim/não", cfg.antiSpam.enabled ? "sim" : "não"),
      makeInput("security_flood", "Anti-flood ativado? sim/não", cfg.antiFlood.enabled ? "sim" : "não"),
      makeInput("security_links", "Bloquear links externos? sim/não", cfg.antiLinks.blockExternalLinks ? "sim" : "não"),
      makeInput("security_mentions", "Limite de menções por mensagem", String(cfg.antiMentions.maxMentions || 5))
    ])
  );
}

async function handleConfigModal(interaction) {
  if (!interaction.isModalSubmit()) return false;

  const id = interaction.customId;
  if (!id.startsWith("gojo_config_modal_")) return false;

  if (!interaction.guild || !canManage(interaction.guild, interaction.member)) {
    await interaction.reply(v2(`${EMOJIS.erro} Você não tem permissão para alterar esta configuração.`, true));
    return true;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    if (id === "gojo_config_modal_tickets") {
      const enabled = parseBoolean(
        interaction.fields.getTextInputValue("ticket_enabled"),
        false
      );

      const categoryId = parseOptionalId(
        interaction.fields.getTextInputValue("ticket_category"),
        "categoria"
      );

      const supportRoleId = parseOptionalId(
        interaction.fields.getTextInputValue("ticket_support_role"),
        "cargo de suporte"
      );

      const logChannelId = parseOptionalId(
        interaction.fields.getTextInputValue("ticket_log_channel"),
        "canal de logs"
      );

      await tickets.configureTickets(interaction.guildId, {
        enabled,
        categoryId,
        supportRoleId,
        logChannelId
      });

      await interaction.editReply(v2(
        `${EMOJIS.certo} Configuração de Tickets salva!\n\n` +
        `**Sistema:** ${enabled ? "Ativado" : "Desativado"}\n` +
        `**Categoria:** ${categoryId ? `<#${categoryId}>` : "Não definida"}\n` +
        `**Cargo de suporte:** ${supportRoleId ? `<@&${supportRoleId}>` : "Não definido"}\n` +
        `**Canal de logs:** ${logChannelId ? `<#${logChannelId}>` : "Não definido"}`,
        true
      ));
      return true;
    }

    if (id === "gojo_config_modal_moderation") {
      const enabled = parseBoolean(
        interaction.fields.getTextInputValue("punishment_dm_enabled"),
        true
      );

      const rawSupportUrl = interaction.fields.getTextInputValue("punishment_support_url").trim();
      const rawImageUrl = interaction.fields.getTextInputValue("punishment_image_url").trim();
      const supportLabel = interaction.fields.getTextInputValue("punishment_support_label").trim();

      let supportUrl = null;
      let imageUrl = null;

      if (rawSupportUrl && rawSupportUrl !== "-") {
        let parsed;
        try {
          parsed = new URL(rawSupportUrl);
        } catch {
          throw new Error("O link de suporte não é uma URL válida.");
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("O link de suporte precisa usar HTTPS.");
        }
        supportUrl = parsed.toString();
      }

      if (rawImageUrl && rawImageUrl !== "-") {
        let parsed;
        try {
          parsed = new URL(rawImageUrl);
        } catch {
          throw new Error("A imagem precisa ser uma URL válida.");
        }
        if (parsed.protocol !== "https:") {
          throw new Error("A imagem precisa usar HTTPS.");
        }
        imageUrl = parsed.toString();
      }

      const settings = storage.getServer(interaction.guildId);
      settings.punishmentDM = {
        enabled,
        supportUrl,
        supportEnabled: Boolean(supportUrl),
        supportLabel: (supportLabel || "Suporte").slice(0, 80),
        imageUrl
      };

      await storage.save();

      await interaction.editReply(v2(
        `${EMOJIS.certo} Configuração das DMs de moderação salva!\\n\\n` +
        `**Envio de DMs:** ${enabled ? "Ativado" : "Desativado"}\\n` +
        `**Botão de suporte:** ${supportUrl ? "Configurado (aparece em banimentos)" : "Sem botão"}\\n` +
        `**Imagem:** ${imageUrl ? "Configurada" : "Não configurada"}`,
        true
      ));
      return true;
    }

    if (id === "gojo_config_modal_security") {
      const enabled = parseBoolean(
        interaction.fields.getTextInputValue("security_enabled"),
        true
      );

      const antiSpamEnabled = parseBoolean(
        interaction.fields.getTextInputValue("security_spam"),
        true
      );

      const antiFloodEnabled = parseBoolean(
        interaction.fields.getTextInputValue("security_flood"),
        true
      );

      const blockExternalLinks = parseBoolean(
        interaction.fields.getTextInputValue("security_links"),
        false
      );

      const maxMentions = Number(
        interaction.fields.getTextInputValue("security_mentions")
      );

      if (!Number.isInteger(maxMentions) || maxMentions < 1 || maxMentions > 50) {
        throw new Error("O limite de menções precisa ser um número entre 1 e 50.");
      }

      await security.configure(interaction.guildId, {
        enabled,
        antiSpam: { enabled: antiSpamEnabled },
        antiFlood: { enabled: antiFloodEnabled },
        antiLinks: { blockExternalLinks },
        antiMentions: { enabled: true, maxMentions }
      });

      await interaction.editReply(v2(
        `${EMOJIS.certo} Configuração de Segurança salva!\n\n` +
        `**Proteção geral:** ${enabled ? "Ativada" : "Desativada"}\n` +
        `**Anti-spam:** ${antiSpamEnabled ? "Ativado" : "Desativado"}\n` +
        `**Anti-flood:** ${antiFloodEnabled ? "Ativado" : "Desativado"}\n` +
        `**Links externos:** ${blockExternalLinks ? "Bloqueados" : "Permitidos"}\n` +
        `**Limite de menções:** ${maxMentions}`,
        true
      ));
      return true;
    }

    return true;
  } catch (error) {
    await interaction.editReply(v2(
      `${EMOJIS.erro} ${String(error.message || "Erro ao salvar configuração.").slice(0, 1200)}`,
      true
    ));
    return true;
  }
}

// ENVIO E COMANDOS

async function send(message, payload) {
  if (!message?.channel || !message.channel.send) return null;

  return message.channel.send({
    ...payload,
    allowedMentions: {
      parse: [],
      repliedUser: false
    }
  });
}

async function handlePing(message) {
  const latency = Date.now() - message.createdTimestamp;
  const apiLatency = Math.round(message.client.ws.ping);

  return send(message, v2(
    `## ${EMOJIS.certo} Gojo está online\n` +
    `**Latência:** ${latency}ms\n` +
    `**API Discord:** ${apiLatency}ms`
  ));
}

async function handleAI(message, prompt) {
  if (!prompt) {
    return send(message, v2(`${EMOJIS.alerta} Escreva uma mensagem para conversar com o Gojo.`));
  }

  if (!process.env.GROQ_API_KEY) {
    return send(message, v2(`${EMOJIS.erro} A chave da IA não está configurada na hospedagem.`));
  }

  const server = message.guild
    ? storage.getServer(message.guild.id)
    : null;

  try {
    const result = await ai.chat({
      userId: message.author.id,
      guildId: message.guild?.id || null,
      message: prompt,
      channelId: message.channel.id,
      server
    });

    const answer = typeof result === "string"
      ? result
      : result?.text || "Não consegui responder agora.";

    return send(message, v2(`## Gojo\n${answer.slice(0, 3500)}`));
  } catch (error) {
    console.error("[GOJO] Erro na IA:", error);
    return send(message, v2(`${EMOJIS.erro} Não consegui responder agora. Tente novamente.`));
  }
}

async function handleModeration(message, command, args) {
  if (!message.guild || !message.member) return;

  if (!canManage(message.guild, message.member)) {
    return send(message, v2(`${EMOJIS.erro} Você não tem permissão para gerenciar este servidor.`));
  }

  const target = message.mentions.members.first();

  if (!target && command !== "purge") {
    return send(message, v2(`${EMOJIS.alerta} Mencione um membro válido.`));
  }

  try {
    if (command === "purge") {
      const amount = Number(args[0]);

      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        throw new Error("Informe uma quantidade entre 1 e 100.");
      }

      const deleted = await moderation.purge(message.channel, amount, message.author);
      return send(message, v2(`${EMOJIS.certo} ${deleted} mensagens removidas.`));
    }

    let reason = "Sem motivo informado.";

    if (command === "timeout") {
      const duration = args[1];
      reason = args.slice(2).join(" ") || reason;
      await moderation.timeout(message.guild, target, duration, message.author, reason);
    } else {
      reason = args.slice(1).join(" ") || reason;

      if (command === "warn") {
        await moderation.warn(message.guild, target, message.author, reason);
      } else if (command === "kick") {
        await moderation.kick(message.guild, target, message.author, reason);
      } else if (command === "ban") {
        await moderation.ban(message.guild, target, message.author, reason);
      } else if (command === "unmute") {
        await moderation.untimeout(message.guild, target, message.author, reason);
      } else {
        return false;
      }
    }

    return send(message, v2(`${EMOJIS.certo} Ação de moderação executada.`));
  } catch (error) {
    return send(message, v2(`${EMOJIS.erro} ${String(error.message || "Erro na moderação.").slice(0, 500)}`));
  }
}

async function handlePrefixMessage(message) {
  if (!message || message.author?.bot) return false;

  const prefix = getPrefix(message.guild?.id, message.content || "");
  if (!prefix) return false;

  const input = message.content.slice(prefix.length).trim();
  if (!input) return false;

  const parts = input.split(/\s+/);
  const command = parts.shift().toLowerCase();
  const args = parts;

  if (command === "ping") {
    await handlePing(message);
    return true;
  }

  if (command === "ajuda" || command === "help") {
    await send(message, helpMessage());
    return true;
  }

  if (command === "config") {
    if (!message.guild || !canManage(message.guild, message.member)) {
      await send(message, v2(`${EMOJIS.erro} Apenas a posse ou o proprietário do servidor pode abrir a configuração.`));
      return true;
    }

    await send(message, configMenu());
    return true;
  }

  if (command === "painel") {
    if (!isOwner(message.author.id)) {
      await send(message, v2(`${EMOJIS.erro} Você não tem autorização para acessar o Owner Panel.`));
      return true;
    }

    await send(message, ownerPanel());
    return true;
  }

  if (command === "ia") {
    await handleAI(message, args.join(" "));
    return true;
  }

  const moderationCommands = ["warn", "kick", "ban", "timeout", "unmute", "purge"];

  if (moderationCommands.includes(command)) {
    await handleModeration(message, command, args);
    return true;
  }

  return false;
}

const slashCommands = [
  new SlashCommandBuilder()
    .setName("config")
    .setDescription("Abrir a configuração do Gojo neste servidor")
    .setDMPermission(false)
].map(command => command.toJSON());

async function handleSlashInteraction(interaction) {
  if (!interaction.isChatInputCommand()) return false;
  if (interaction.commandName !== "config") return false;

  if (!interaction.guild || !interaction.member) {
    await interaction.reply({
      content: "Este comando só funciona dentro de um servidor.",
      flags: MessageFlags.Ephemeral
    });
    return true;
  }

  if (!canManage(interaction.guild, interaction.member)) {
    await interaction.reply({
      content: `${EMOJIS.erro} Você não tem permissão para configurar este servidor.`,
      flags: MessageFlags.Ephemeral
    });
    return true;
  }

  await interaction.reply(configMenu());
  return true;
}

async function handleConfigInteraction(interaction) {
  if (await handleOwnerModal(interaction)) return true;
  if (await handleOwnerSelect(interaction)) return true;
  if (await handleConfigModal(interaction)) return true;

  if (!interaction.isStringSelectMenu()) return false;
  if (interaction.customId !== "gojo_config_category") return false;

  if (!interaction.guild || !canManage(interaction.guild, interaction.member)) {
    await interaction.reply(v2(`${EMOJIS.erro} Você não tem permissão para configurar este servidor.`, true));
    return true;
  }

  const category = interaction.values[0];

  if (category === "tickets") {
    await showTicketConfig(interaction);
    return true;
  }

  if (category === "security") {
    await showSecurityConfig(interaction);
    return true;
  }

  if (category === "moderation") {
    await showPunishmentConfig(interaction);
    return true;
  }

  const descriptions = {
    panels: "Gerencie os painéis publicados no servidor.",
    verification: "Configure canal, cargo e sistema de verificação.",
    moderation: "Gerencie as opções de moderação.",
    welcome: "Configure mensagens de boas-vindas e despedida.",
    giveaways: "Gerencie sorteios e participantes.",
    shop: "Configure produtos, carrinho e pedidos.",
    economy: "Gerencie moedas, loja e economia.",
    ai: "Configure os recursos de IA do Gojo."
  };

  await interaction.reply(v2(
    `## ${EMOJIS.config} ${category.toUpperCase()}\n` +
    `${descriptions[category] || "Categoria não encontrada."}\n\n` +
    `Esta categoria ainda precisa ser conectada ao módulo funcional.`,
    true
  ));

  return true;
}

module.exports = {
  PREFIX,
  slashCommands,
  handlePrefixMessage,
  handleSlashInteraction,
  handleConfigInteraction,
  helpMessage,
  configMenu,
  ownerPanel
};
