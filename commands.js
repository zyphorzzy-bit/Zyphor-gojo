"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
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
const panels = require("./panels");
const verification = require("./verification");
const welcome = require("./welcome");
const giveaways = require("./giveaways");
const shop = require("./shop");
const economy = require("./economy");
const progression = require("./progression");
const cards = require("./cards");
const music = require("./music");
const community = require("./community");
const messageFormat = require("./message_format");
const announcements = require("./announcements");

const PREFIX = "z.";
const pendingBans = new Map();
const EMOJIS = require("./emojis");

const UI = {
  online: EMOJIS.bolinha,
  alerta: EMOJIS.alerta_novo,
  load: EMOJIS.raio_novo
};

function v2(content, ephemeral = false) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        String(content).slice(0, 3900)
      )
    );

  return {
    flags:
      MessageFlags.IsComponentsV2 |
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

function makeInput(
  customId,
  label,
  placeholder,
  required = true,
  style = TextInputStyle.Short,
  maxLength = 100,
  initialValue = ""
) {
  const input = new TextInputBuilder()
    .setCustomId(customId)
    .setLabel(label)
    .setPlaceholder(String(placeholder || "").slice(0, 100))
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(maxLength);

  if (initialValue !== undefined && initialValue !== null && String(initialValue).length) {
    input.setValue(String(initialValue).slice(0, maxLength));
  }

  return input;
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

function parseBoolean(value, fallback = false) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();

  if (!normalized) return fallback;

  if (
    ["sim", "s", "true", "1", "ativado", "on"].includes(normalized)
  ) {
    return true;
  }

  if (
    ["não", "nao", "n", "false", "0", "desativado", "off"].includes(normalized)
  ) {
    return false;
  }

  throw new Error("Use sim ou não nos campos de ativação.");
}

function parseOptionalId(value, label) {
  const id = String(value || "").trim();

  if (!id || id === "-") return null;

  if (!/^\d{17,20}$/.test(id)) {
    throw new Error(
      `O campo ${label} precisa conter um ID válido do Discord.`
    );
  }

  return id;
}

function parseInteger(value, label, min, max) {
  const number = Number(String(value || "").trim());

  if (
    !Number.isSafeInteger(number) ||
    number < min ||
    number > max
  ) {
    throw new Error(
      `${label} precisa ser um número entre ${min} e ${max}.`
    );
  }

  return number;
}

function parseFeatures(value) {
  return String(value || "")
    .split(",")
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
}

function getField(interaction, id) {
  return interaction.fields.getTextInputValue(id).trim();
}

function parseBlockedWords(rawWords) {
  return [...new Set(
    String(rawWords || "")
      .split(/[\n,;]+/)
      .map(word => word.normalize("NFKC").trim())
      .filter(Boolean)
  )];
}

async function send(message, payload) {
  if (!message?.channel?.send) return null;

  return message.channel.send({
    ...payload,
    allowedMentions: {
      parse: [],
      repliedUser: false
    }
  });
}

async function replyV2(interaction, content, ephemeral = true) {
  const payload = v2(content, ephemeral);

  if (interaction.deferred || interaction.replied) {
    return interaction.followUp(payload);
  }

  return interaction.reply(payload);
}

// AJUDA

function helpMessage() {
  return v2(
    `## ${UI.online} Gojo — Central de ajuda\n` +
    `**Prefixo:** \`${PREFIX}\`\n\n` +
    `### Configuração\n` +
    `\`/config\` — Abrir a configuração do servidor.\n` +
    `\`z.config\` — Abrir a configuração pelo prefixo.\n\n` +
    `### Comandos gerais\n` +
    `\`z.ping\` — Verificar a latência.\n` +
    `\`z.ajuda\` — Mostrar esta ajuda.\n` +
    `\`z.ia <mensagem>\` — Conversar com o Gojo.\n\n` +
    `### Moderação\n` +
    `\`z.warn @usuário motivo\` — Aplicar aviso.\n` +
    `\`z.timeout @usuário 10m motivo\` — Aplicar timeout.\n` +
    `\`z.unmute @usuário motivo\` — Remover timeout.\n` +
    `\`z.kick @usuário motivo\` — Expulsar membro.\n` +
    `\`z.ban @usuário ou ID motivo\` — Solicitar banimento com confirmação.\n` +
    `\`z.purge quantidade\` — Limpar mensagens.\n` +
    `\`z.warns @usuário\` — Consultar avisos.\n` +
    `\`z.clearwarns @usuário\` — Limpar avisos.\n` +
    `\`z.userinfo @usuário\` — Consultar um membro.\n` +
    `\`z.serverinfo\` — Informações do servidor.\n` +
    `\`z.avatar @usuário\` — Ver o avatar.\n\n` +
    `### Música\n` +
    `\`z.play <nome ou link>\` — Tocar ou adicionar música à fila.\n` +
    `\`z.music play <nome ou link>\` — Mesmo comando de reprodução.\n` +
    `\`z.pause\` / \`z.resume\` — Pausar ou continuar.\n` +
    `\`z.skip\` / \`z.stop\` — Pular ou parar.\n` +
    `\`z.queue\` — Ver a fila.\n` +
    `\`z.volume <0-100>\` — Ajustar volume.\n` +
    `\`z.shuffle\` / \`z.leave\` — Embaralhar ou desconectar.\n\n` +
    `### Economia ZCoins\n` +
    `\`z.saldo [@usuário]\` — Consultar carteira.\n` +
    `\`z.daily\` — Resgatar recompensa diária.\n` +
    `\`z.trabalhar\` — Fazer um trabalho e receber ZCoins (uma vez a cada 24 horas).\n` +
    `\`z.pagar @usuário quantidade\` — Transferir ZCoins.\n` +
    `\`z.ranking\` — Ver o top 10 de saldos.\n` +
    `\`z.extrato\` — Ver suas movimentações.\n` +
    `\`z.coins add/remove @usuário quantidade motivo\` — Administrar saldos.\n\n` +
    `### Cartas\n` +
    `\`/pacotes\` — Ver os boosters disponíveis.\n` +
    `\`/abrir pacote:<básico|avançado>\` — Abrir um booster e revelar quatro cartas.\n` +
    `\`/cartas [usuário]\` — Ver sua coleção ou a de outro membro.\n\n` +
    `### Níveis e conquistas\n` +
    `\`z.perfil [@usuário]\` — Ver nível, XP e conquistas.\n` +
    `\`z.topnivel\` — Ranking de níveis.\n` +
    `\`z.conquistas\` — Ver todas as conquistas.\n\n` +
    `### Interações e diversão\n` +
    `\`z.abraco @usuário\`, \`z.soco @usuário\`, \`z.carinho @usuário\`, \`z.danca @usuário\`, \`z.comemorar @usuário\`, \`z.chorar @usuário\`, \`z.rir @usuário\` — Interações configuráveis.\n` +
    `### Painel global\n` +
    `\`z.painel\` — Abrir o Owner Panel.`
  );
}

// MENU DE CONFIGURAÇÃO

function configMenu() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## Configuração do Gojo\n` +
        `Selecione uma categoria para configurar este servidor.`
      )
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_config_category")
    .setPlaceholder("Selecione uma categoria")
    .addOptions(
      {
        label: "Painéis",
        value: "panels",
        description: "Criar e publicar painéis"
      },
      {
        label: "Tickets",
        value: "tickets",
        description: "Configurar atendimento"
      },
      {
        label: "Verificação",
        value: "verification",
        description: "Configurar entrada de membros"
      },
      {
        label: "Moderação",
        value: "moderation",
        description: "Consultar comandos de moderação"
      },
      {
        label: "Segurança",
        value: "security",
        description: "Anti-spam, flood e links"
      },
      {
        label: "Filtro de palavras",
        value: "blocked_words",
        description: "Cadastrar palavras bloqueadas"
      },
      {
        label: "Boas-vindas",
        value: "welcome",
        description: "Mensagens de entrada e saída"
      },
      {
        label: "Sorteios",
        value: "giveaways",
        description: "Publicar sorteios"
      },
      {
        label: "Loja",
        value: "shop",
        description: "Configurar a loja"
      },
      {
        label: "Economia",
        value: "economy",
        description: "Configurar moedas e recompensas"
      },
      {
        label: "Avisos",
        value: "announcements",
        description: "Criar e publicar avisos pelo Gojo"
      },
      {
        label: "IA",
        value: "ai",
        description: "Consultar o estado da IA"
      }
    );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(menu)
  );

  const formatMenu = new StringSelectMenuBuilder()
    .setCustomId("gojo_config_format")
    .setPlaceholder("Formato das mensagens por módulo")
    .addOptions(
      { label: "Tickets — Mensagem normal", value: "tickets:normal" },
      { label: "Tickets — Embed", value: "tickets:embed" },
      { label: "Tickets — Components V2", value: "tickets:v2" },
      { label: "Verificação — Mensagem normal", value: "verification:normal" },
      { label: "Verificação — Embed", value: "verification:embed" },
      { label: "Verificação — Components V2", value: "verification:v2" },
      { label: "Boas-vindas — Mensagem normal", value: "welcome:normal" },
      { label: "Boas-vindas — Embed", value: "welcome:embed" },
      { label: "Boas-vindas — Components V2", value: "welcome:v2" },
      { label: "Despedida — Mensagem normal", value: "goodbye:normal" },
      { label: "Despedida — Embed", value: "goodbye:embed" },
      { label: "Despedida — Components V2", value: "goodbye:v2" },
      { label: "Sorteios — Mensagem normal", value: "giveaways:normal" },
      { label: "Sorteios — Embed", value: "giveaways:embed" },
      { label: "Sorteios — Components V2", value: "giveaways:v2" },
      { label: "Painéis — Mensagem normal", value: "panels:normal" },
      { label: "Painéis — Embed", value: "panels:embed" },
      { label: "Painéis — Components V2", value: "panels:v2" },
      { label: "Loja — Mensagem normal", value: "shop:normal" },
      { label: "Loja — Embed", value: "shop:embed" },
      { label: "Loja — Components V2", value: "shop:v2" }
    );
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent("\n**Formato de cada módulo**\nEscolha abaixo sem alterar os outros módulos.")
  );
  container.addActionRowComponents(new ActionRowBuilder().addComponents(formatMenu));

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
        `## ZYPhor — Owner Panel\n` +
        `Gerenciamento global do Gojo.\n\n` +
        `**Planos e licenças**\n` +
        `Crie planos, escolha benefícios e conceda acessos.\n\n` +
        `**Benefícios disponíveis**\n` +
        `\`vip\`, \`tools\`, \`orbs\`, \`avatar\`, \`banner\`, \`name\`, \`bio\`.\n\n` +
        `Selecione uma ação abaixo.`
      )
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_owner_action")
    .setPlaceholder("Gerenciar planos e usuários")
    .addOptions(
      {
        label: "Criar plano",
        value: "create_plan",
        description: "Criar um plano e escolher benefícios"
      },
      {
        label: "Conceder plano",
        value: "grant_plan",
        description: "Liberar um plano para um usuário"
      },
      {
        label: "Consultar planos",
        value: "list_plans",
        description: "Ver os planos cadastrados"
      },
      {
        label: "Consultar usuário",
        value: "inspect_user",
        description: "Ver planos e permissões"
      },
      {
        label: "Revogar plano",
        value: "revoke_plan",
        description: "Remover uma concessão"
      },
      {
        label: "Histórico",
        value: "history",
        description: "Ver as últimas alterações"
      }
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

async function handleOwnerSelect(interaction) {
  if (!interaction.isStringSelectMenu()) return false;
  if (interaction.customId !== "gojo_owner_action") return false;

  if (!isOwner(interaction.user.id)) {
    await replyV2(interaction, `${UI.alerta} Acesso negado.`);
    return true;
  }

  const action = interaction.values[0];

  if (action === "create_plan") {
    await interaction.showModal(
      makeModal("gojo_modal_create_plan", "Criar plano", [
        makeInput("plan_id", "ID do plano", "ex: premium"),
        makeInput("plan_name", "Nome do plano", "Nome exibido"),
        makeInput(
          "plan_features",
          "Benefícios separados por vírgula",
          "vip, tools, avatar, banner, name, bio"
        ),
        makeInput(
          "plan_description",
          "Descrição",
          "Descrição do plano",
          false,
          TextInputStyle.Paragraph,
          1000
        )
      ])
    );

    return true;
  }

  if (action === "grant_plan") {
    await interaction.showModal(
      makeModal("gojo_modal_grant_plan", "Conceder plano", [
        makeInput("target_user", "ID do usuário", "ID numérico do Discord"),
        makeInput("target_plan", "ID do plano", "ID cadastrado"),
        makeInput("grant_duration", "Duração", "Número de dias ou permanente"),
        makeInput(
          "grant_features",
          "Benefícios personalizados",
          "Deixe vazio para usar os benefícios do plano",
          false
        ),
        makeInput("grant_note", "Observação", "Motivo ou anotação", false)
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
        makeInput("revoke_grant_id", "ID da concessão", "ID da concessão"),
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
          `Benefícios: ${plan.features.join(", ") || "Nenhum"}\n` +
          `Status: ${plan.enabled ? "Ativo" : "Desativado"}`
        ).join("\n\n")
      : "Nenhum plano cadastrado.";

    await replyV2(
      interaction,
      `## Planos cadastrados\n${description}`
    );

    return true;
  }

  if (action === "history") {
    const history = licenses.getLicenseHistory(15);

    const description = history.length
      ? history.map(item =>
          `• **${item.action}**\n` +
          `ID: \`${item.planId || item.licenseId || item.grantId || "—"}\``
        ).join("\n")
      : "Ainda não existem alterações registradas.";

    await replyV2(
      interaction,
      `## Histórico do Owner Panel\n${description}`
    );

    return true;
  }

  return true;
}

async function handleOwnerModal(interaction) {
  if (!interaction.isModalSubmit()) return false;

  const id = interaction.customId;

  if (!id.startsWith("gojo_modal_")) return false;

  if (!isOwner(interaction.user.id)) {
    await replyV2(interaction, `${UI.alerta} Acesso negado.`);
    return true;
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral
  });

  try {
    if (id === "gojo_modal_create_plan") {
      const plan = await licenses.createPlan({
        id: getField(interaction, "plan_id"),
        name: getField(interaction, "plan_name"),
        features: parseFeatures(
          getField(interaction, "plan_features")
        ),
        description: getField(interaction, "plan_description"),
        createdBy: interaction.user.id
      });

      await interaction.editReply(
        v2(
          `${UI.online} Plano criado!\n\n` +
          `**Nome:** ${plan.name}\n` +
          `**ID:** \`${plan.id}\`\n` +
          `**Benefícios:** ${plan.features.join(", ") || "Nenhum"}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_modal_grant_plan") {
      const userId = getField(interaction, "target_user");
      const planId = getField(interaction, "target_plan");
      const duration = getField(interaction, "grant_duration").toLowerCase();
      const features = getField(interaction, "grant_features");
      const note = getField(interaction, "grant_note");

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("ID de usuário inválido.");
      }

      const options = {
        createdBy: interaction.user.id,
        note
      };

      if (
        duration === "permanente" ||
        duration === "permanent"
      ) {
        options.permanent = true;
      } else {
        options.days = Number(duration);

        if (!Number.isFinite(options.days) || options.days <= 0) {
          throw new Error(
            "Informe a duração em dias ou use permanente."
          );
        }
      }

      if (features) {
        options.features = parseFeatures(features);
      }

      const grant = await licenses.grantPlan(
        userId,
        planId,
        options
      );

      await interaction.editReply(
        v2(
          `${UI.online} Plano concedido!\n\n` +
          `**Usuário:** \`${userId}\`\n` +
          `**Plano:** ${grant.planName}\n` +
          `**Concessão:** \`${grant.id}\`\n` +
          `**Benefícios:** ${grant.features.join(", ") || "Nenhum"}\n` +
          `**Duração:** ${grant.permanent ? "Permanente" : `${grant.durationDays} dias`}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_modal_inspect_user") {
      const userId = getField(interaction, "inspect_user_id");

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("ID de usuário inválido.");
      }

      const plans = licenses.getUserPlans(userId);
      const entitlements = licenses.getUserEntitlements(userId);

      const planText = plans.length
        ? plans.map(plan =>
            `**${plan.planName}**\n` +
            `ID: \`${plan.id}\`\n` +
            `Status: ${plan.status}\n` +
            `Benefícios: ${plan.features.join(", ") || "Nenhum"}`
          ).join("\n\n")
        : "Nenhum plano concedido diretamente.";

      await interaction.editReply(
        v2(
          `## Consulta de usuário\n` +
          `**ID:** \`${userId}\`\n` +
          `**Benefícios ativos:** ${entitlements.features.join(", ") || "Nenhum"}\n\n` +
          `### Planos concedidos\n${planText}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_modal_revoke_plan") {
      const userId = getField(interaction, "revoke_user_id");
      const grantId = getField(interaction, "revoke_grant_id");
      const reason =
        getField(interaction, "revoke_reason") ||
        "Revogado pelo Owner Panel";

      if (!/^\d{17,20}$/.test(userId)) {
        throw new Error("ID de usuário inválido.");
      }

      await licenses.revokeUserPlan(
        userId,
        grantId,
        reason
      );

      await interaction.editReply(
        v2(
          `${UI.online} Concessão revogada.\n` +
          `**Usuário:** \`${userId}\`\n` +
          `**Concessão:** \`${grantId}\``,
          true
        )
      );

      return true;
    }

    return true;
  } catch (error) {
    await interaction.editReply(
      v2(
        `${UI.alerta} ${
          String(error.message || "Erro ao executar ação.").slice(0, 1200)
        }`,
        true
      )
    );

    return true;
  }
}

// FORMULÁRIOS DE CONFIGURAÇÃO

async function showPanelsConfig(interaction) {
  await interaction.showModal(
    makeModal("gojo_config_modal_panels", "Criar e publicar painel", [
      makeInput("panel_channel", "ID do canal", "ID do canal onde será publicado"),
      makeInput("panel_title", "Título do painel", "Título do painel"),
      makeInput(
        "panel_description",
        "Descrição",
        "Texto exibido no painel",
        true,
        TextInputStyle.Paragraph,
        1000
      ),
      makeInput("panel_image", "URL da imagem", "URL HTTPS ou deixe vazio", false)
    ])
  );
}

async function showTicketConfig(interaction) {
  const cfg = tickets.getTicketConfig(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_tickets", "Configurar Tickets", [
      makeInput("ticket_enabled", "Sistema ativado? sim/não", cfg.enabled ? "sim" : "não"),
      makeInput("ticket_category", "ID da categoria", cfg.categoryId || "ID da categoria"),
      makeInput("ticket_support_role", "ID do cargo de suporte", cfg.supportRoleId || "ID do cargo"),
      makeInput("ticket_log_channel", "ID do canal de logs", cfg.logChannelId || "ID do canal")
    ])
  );
}

async function showVerificationConfig(interaction) {
  const cfg = verification.getConfig(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_verification", "Configurar Verificação", [
      makeInput("verification_channel", "ID do canal", cfg.channelId || "ID do canal de verificação"),
      makeInput("verification_role", "ID do cargo verificado", cfg.verifiedRoleId || "ID do cargo"),
      makeInput("verification_logs", "ID do canal de logs", cfg.logChannelId || "ID do canal"),
      makeInput("verification_title", "Título do painel", cfg.title || "Verificação"),
      makeInput(
        "verification_description",
        "Descrição do painel",
        cfg.description || "Inicie sua verificação.",
        true,
        TextInputStyle.Paragraph,
        1000
      )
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
      makeInput("security_mentions", "Limite de menções", String(cfg.antiMentions.maxMentions || 5))
    ])
  );
}

async function showBlockedWordsConfig(interaction) {
  const cfg = security.getConfig(interaction.guildId).blockedWords;
  await interaction.showModal(
    makeModal("gojo_config_modal_blocked_words", "Filtro de palavras", [
      makeInput("blocked_words_enabled", "Filtro ativado? sim/não", "sim ou não", true, TextInputStyle.Short, 100, cfg.enabled ? "sim" : "não"),
      makeInput("blocked_words_list", "Palavras separadas por vírgula", "Ex: palavra1, palavra2 (opcional)", false, TextInputStyle.Paragraph, 4000, (cfg.words || []).join(", ")),
      makeInput("blocked_words_action", "Ação: delete, warn, timeout, kick, ban ou log", "Padrão: warn", true, TextInputStyle.Short, 100, cfg.action || "warn")
    ])
  );
}
async function showWelcomeConfig(interaction) {
  const cfg = welcome.getWelcomeConfig(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_welcome", "Configurar Boas-vindas", [
      makeInput("welcome_channel", "ID do canal de entrada", cfg.channelId || "ID do canal"),
      makeInput("welcome_message", "Mensagem de entrada", cfg.message || "Seja bem-vindo(a)!"),
      makeInput("welcome_image", "URL da imagem de entrada", cfg.image || "URL HTTPS ou vazio", false),
      makeInput("goodbye_channel", "ID do canal de saída", cfg.goodbyeChannelId || "ID do canal"),
      makeInput("goodbye_message", "Mensagem de saída", cfg.goodbyeMessage || "Até mais!", false)
    ])
  );
}

async function showGiveawayConfig(interaction) {
  await interaction.showModal(
    makeModal("gojo_config_modal_giveaways", "Criar Sorteio", [
      makeInput("giveaway_channel", "ID do canal", "ID do canal do sorteio"),
      makeInput("giveaway_title", "Título", "Nome do sorteio"),
      makeInput("giveaway_prize", "Prêmio", "Descreva o prêmio"),
      makeInput("giveaway_duration", "Duração em minutos", "Exemplo: 60"),
      makeInput("giveaway_winners", "Quantidade de ganhadores", "Exemplo: 1")
    ])
  );
}

async function showShopConfig(interaction) {
  const cfg = shop.getShop(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_shop", "Configurar Loja", [
      makeInput("shop_enabled", "Loja ativada? sim/não", cfg.enabled ? "sim" : "não"),
      makeInput("shop_channel", "ID do canal da loja", cfg.channelId || "ID do canal"),
      makeInput("shop_orders", "ID do canal de pedidos", cfg.ordersChannelId || "ID do canal"),
      makeInput("shop_support", "ID do cargo de suporte", cfg.supportRoleId || "ID do cargo")
    ])
  );
}

async function showEconomyConfig(interaction) {
  const cfg = economy.getEconomyStatus(interaction.guildId);

  await interaction.showModal(
    makeModal("gojo_config_modal_economy", "Configurar Economia", [
      makeInput("economy_enabled", "Economia ativada? sim/não", cfg.enabled ? "sim" : "não"),
      makeInput("economy_currency", "Nome da moeda", cfg.currencyName || "ZCoins"),
      makeInput("economy_daily", "Recompensa diária", String(cfg.dailyAmount)),
      makeInput("economy_start", "Saldo inicial", String(cfg.startingBalance)),
      makeInput("economy_transfer", "Transferências ativadas? sim/não", cfg.transferEnabled ? "sim" : "não")
    ])
  );
}

// SALVAR CONFIGURAÇÕES

async function handleConfigModal(interaction) {
  if (!interaction.isModalSubmit()) return false;

  const id = interaction.customId;

  const known = [
    "gojo_config_modal_panels",
    "gojo_config_modal_tickets",
    "gojo_config_modal_verification",
    "gojo_config_modal_security",
    "gojo_config_modal_blocked_words",
    "gojo_config_modal_welcome",
    "gojo_config_modal_giveaways",
    "gojo_config_modal_shop",
    "gojo_config_modal_economy"
  ];

  if (!known.includes(id)) return false;

  if (
    !interaction.guild ||
    !canManage(interaction.guild, interaction.member)
  ) {
    await replyV2(
      interaction,
      `${UI.alerta} Você não tem permissão para alterar esta configuração.`
    );

    return true;
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral
  });

  try {
    if (id === "gojo_config_modal_panels") {
      const channelId = parseOptionalId(
        getField(interaction, "panel_channel"),
        "canal"
      );

      if (!channelId) {
        throw new Error("Informe o canal onde o painel será publicado.");
      }

      const panel = await panels.createPanel(
        interaction.guildId,
        {
          title: getField(interaction, "panel_title"),
          description: getField(interaction, "panel_description"),
          image: getField(interaction, "panel_image") || null
        }
      );

      await panels.publishPanel(
        interaction.guild,
        panel.id,
        channelId
      );

      await interaction.editReply(
        v2(
          `${UI.online} Painel criado e publicado!\n\n` +
          `**Título:** ${panel.title}\n` +
          `**ID:** \`${panel.id}\`\n` +
          `**Canal:** <#${channelId}>`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_tickets") {
      const enabled = parseBoolean(
        getField(interaction, "ticket_enabled"),
        false
      );

      const categoryId = parseOptionalId(
        getField(interaction, "ticket_category"),
        "categoria"
      );

      const supportRoleId = parseOptionalId(
        getField(interaction, "ticket_support_role"),
        "cargo de suporte"
      );

      const logChannelId = parseOptionalId(
        getField(interaction, "ticket_log_channel"),
        "canal de logs"
      );

      await tickets.configureTickets(interaction.guildId, {
        enabled,
        categoryId,
        supportRoleId,
        logChannelId
      });

      await interaction.editReply(
        v2(
          `${UI.online} Configuração de Tickets salva!\n\n` +
          `**Sistema:** ${enabled ? "Ativado" : "Desativado"}\n` +
          `**Categoria:** ${categoryId ? `<#${categoryId}>` : "Não definida"}\n` +
          `**Cargo:** ${supportRoleId ? `<@&${supportRoleId}>` : "Não definido"}\n` +
          `**Logs:** ${logChannelId ? `<#${logChannelId}>` : "Não definido"}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_verification") {
      const channelId = parseOptionalId(
        getField(interaction, "verification_channel"),
        "canal de verificação"
      );

      const verifiedRoleId = parseOptionalId(
        getField(interaction, "verification_role"),
        "cargo verificado"
      );

      const logChannelId = parseOptionalId(
        getField(interaction, "verification_logs"),
        "canal de logs"
      );

      const title = getField(interaction, "verification_title");
      const description = getField(interaction, "verification_description");

      await verification.updateConfig(interaction.guildId, {
        enabled: Boolean(channelId),
        channelId,
        verifiedRoleId,
        logChannelId,
        title,
        description
      });

      if (channelId) {
        await verification.publishPanel(
          interaction.guild,
          channelId
        );
      }

      await interaction.editReply(
        v2(
          `${UI.online} Configuração de Verificação salva!\n\n` +
          `**Sistema:** ${channelId ? "Ativado" : "Desativado"}\n` +
          `**Canal:** ${channelId ? `<#${channelId}>` : "Não definido"}\n` +
          `**Cargo:** ${verifiedRoleId ? `<@&${verifiedRoleId}>` : "Não definido"}\n` +
          `**Logs:** ${logChannelId ? `<#${logChannelId}>` : "Não definido"}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_blocked_words") {
      const enabled = parseBoolean(getField(interaction, "blocked_words_enabled"), false);
      const rawWords = interaction.fields.getTextInputValue("blocked_words_list") || "";
      const words = parseBlockedWords(rawWords);
      if (words.length > 200) throw new Error("Você pode cadastrar no máximo 200 palavras.");
      if (words.some(word => word.length < 2 || word.length > 80)) throw new Error("Cada termo precisa ter entre 2 e 80 caracteres.");
      const action = getField(interaction, "blocked_words_action").toLowerCase();
      if (!["delete", "warn", "timeout", "kick", "ban", "log"].includes(action)) throw new Error("Ação inválida. Use delete, warn, timeout, kick, ban ou log.");
      await security.configure(interaction.guildId, { blockedWords: { enabled, words, action } });
      await interaction.editReply(v2("Filtro de palavras salvo!\n**Status:** " + (enabled ? "Ativado" : "Desativado") + "\n**Termos cadastrados:** " + words.length + "\n**Ação:** " + action, true));
      return true;
    }
    if (id === "gojo_config_modal_security") {
      const enabled = parseBoolean(
        getField(interaction, "security_enabled"),
        true
      );

      const antiSpamEnabled = parseBoolean(
        getField(interaction, "security_spam"),
        true
      );

      const antiFloodEnabled = parseBoolean(
        getField(interaction, "security_flood"),
        true
      );

      const blockExternalLinks = parseBoolean(
        getField(interaction, "security_links"),
        false
      );

      const maxMentions = parseInteger(
        getField(interaction, "security_mentions"),
        "Limite de menções",
        2,
        50
      );

      await security.configure(interaction.guildId, {
        enabled,
        antiSpam: { enabled: antiSpamEnabled },
        antiFlood: { enabled: antiFloodEnabled },
        antiLinks: { blockExternalLinks },
        antiMentions: {
          enabled: true,
          maxMentions
        }
      });

      await interaction.editReply(
        v2(
          `${UI.online} Configuração de Segurança salva!\n\n` +
          `**Proteção geral:** ${enabled ? "Ativada" : "Desativada"}\n` +
          `**Anti-spam:** ${antiSpamEnabled ? "Ativado" : "Desativado"}\n` +
          `**Anti-flood:** ${antiFloodEnabled ? "Ativado" : "Desativado"}\n` +
          `**Links externos:** ${blockExternalLinks ? "Bloqueados" : "Permitidos"}\n` +
          `**Limite de menções:** ${maxMentions}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_welcome") {
      const channelId = parseOptionalId(
        getField(interaction, "welcome_channel"),
        "canal de entrada"
      );

      const goodbyeChannelId = parseOptionalId(
        getField(interaction, "goodbye_channel"),
        "canal de saída"
      );

      const message = getField(interaction, "welcome_message");
      const image = getField(interaction, "welcome_image") || null;
      const goodbyeMessage = getField(interaction, "goodbye_message");

      await welcome.updateWelcomeConfig(interaction.guildId, {
        enabled: Boolean(channelId),
        channelId,
        message,
        image,
        goodbyeEnabled: Boolean(goodbyeChannelId),
        goodbyeChannelId,
        goodbyeMessage
      });

      await interaction.editReply(
        v2(
          `${UI.online} Boas-vindas configuradas!\n\n` +
          `**Entrada:** ${channelId ? `<#${channelId}>` : "Desativada"}\n` +
          `**Saída:** ${goodbyeChannelId ? `<#${goodbyeChannelId}>` : "Desativada"}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_giveaways") {
      const channelId = parseOptionalId(
        getField(interaction, "giveaway_channel"),
        "canal do sorteio"
      );

      if (!channelId) {
        throw new Error("Informe o canal do sorteio.");
      }

      const title = getField(interaction, "giveaway_title");
      const prize = getField(interaction, "giveaway_prize");

      const durationMinutes = parseInteger(
        getField(interaction, "giveaway_duration"),
        "Duração",
        1,
        43200
      );

      const winnerCount = parseInteger(
        getField(interaction, "giveaway_winners"),
        "Quantidade de ganhadores",
        1,
        20
      );

      const giveaway = await giveaways.publishGiveaway(
        interaction.guild,
        channelId,
        {
          title,
          prize,
          description: "",
          duration: durationMinutes * 60 * 1000,
          winnerCount,
          hostId: interaction.user.id
        }
      );

      await interaction.editReply(
        v2(
          `${UI.online} Sorteio publicado!\n\n` +
          `**Título:** ${title}\n` +
          `**Prêmio:** ${prize}\n` +
          `**Canal:** <#${channelId}>\n` +
          `**Ganhadores:** ${winnerCount}\n` +
          `**Duração:** ${durationMinutes} minutos`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_shop") {
      const enabled = parseBoolean(
        getField(interaction, "shop_enabled"),
        false
      );

      const channelId = parseOptionalId(
        getField(interaction, "shop_channel"),
        "canal da loja"
      );

      const ordersChannelId = parseOptionalId(
        getField(interaction, "shop_orders"),
        "canal de pedidos"
      );

      const supportRoleId = parseOptionalId(
        getField(interaction, "shop_support"),
        "cargo de suporte"
      );

      await shop.configureShop(interaction.guildId, {
        channelId,
        ordersChannelId,
        supportRoleId
      });

      await shop.setShopEnabled(
        interaction.guildId,
        enabled
      );

      if (enabled && channelId) {
        await shop.publishShop(
          interaction.guild,
          channelId
        );
      }

      await interaction.editReply(
        v2(
          `${UI.online} Configuração da Loja salva!\n\n` +
          `**Loja:** ${enabled ? "Ativada" : "Desativada"}\n` +
          `**Canal:** ${channelId ? `<#${channelId}>` : "Não definido"}\n` +
          `**Pedidos:** ${ordersChannelId ? `<#${ordersChannelId}>` : "Não definido"}\n` +
          `**Suporte:** ${supportRoleId ? `<@&${supportRoleId}>` : "Não definido"}`,
          true
        )
      );

      return true;
    }

    if (id === "gojo_config_modal_economy") {
      const enabled = parseBoolean(
        getField(interaction, "economy_enabled"),
        true
      );

      const transferEnabled = parseBoolean(
        getField(interaction, "economy_transfer"),
        true
      );

      const currencyName = getField(interaction, "economy_currency");

      const dailyAmount = parseInteger(
        getField(interaction, "economy_daily"),
        "Recompensa diária",
        0,
        Number.MAX_SAFE_INTEGER
      );

      const startingBalance = parseInteger(
        getField(interaction, "economy_start"),
        "Saldo inicial",
        0,
        Number.MAX_SAFE_INTEGER
      );

      await economy.configureEconomy(interaction.guildId, {
        enabled,
        transferEnabled,
        currencyName,
        dailyAmount,
        startingBalance
      });

      await interaction.editReply(
        v2(
          `${UI.online} Configuração da Economia salva!\n\n` +
          `**Sistema:** ${enabled ? "Ativado" : "Desativado"}\n` +
          `**Moeda:** ${currencyName}\n` +
          `**Recompensa diária:** ${dailyAmount}\n` +
          `**Saldo inicial:** ${startingBalance}\n` +
          `**Transferências:** ${transferEnabled ? "Ativadas" : "Desativadas"}`,
          true
        )
      );

      return true;
    }

    return true;
  } catch (error) {
    console.error("[GOJO CONFIG]", error);

    await interaction.editReply(
      v2(
        `${UI.alerta} ${
          String(error.message || "Não foi possível salvar a configuração.")
            .slice(0, 1200)
        }`,
        true
      )
    );

    return true;
  }
}

async function handleUtilityCommand(message, command) {
  const target = message.mentions.members.first() || message.member;
  const user = message.mentions.users.first() || message.author;
  const avatar = user.displayAvatarURL({ extension: "png", size: 2048, forceStatic: false });

  if (command === "serverinfo") {
    if (!message.guild) return send(message, v2("Este comando só funciona em servidores."));
    const guild = message.guild;
    const owner = await guild.fetchOwner().catch(() => null);
    const icon = guild.iconURL({ extension: "png", size: 1024, forceStatic: false });
    return send(message, messageFormat.buildMessage({
      title: guild.name,
      description:
        `**ID:** ${guild.id}\n` +
        `**Dono:** ${owner?.user?.tag || "Não disponível"}\n` +
        `**Membros:** ${guild.memberCount}\n` +
        `**Canais:** ${guild.channels.cache.size}\n` +
        `**Criado:** <t:${Math.floor(guild.createdTimestamp / 1000)}:F>`,
      thumbnail: icon || undefined,
      color: 0x22d3ee
    }));
  }

  if (command === "userinfo") {
    const joined = target?.joinedTimestamp ? Math.floor(target.joinedTimestamp / 1000) : null;
    const roles = target ? target.roles.cache.filter(role => role.id !== message.guild?.id).size : 0;
    return send(message, messageFormat.buildMessage({
      title: `Perfil de ${user.globalName || user.username}`,
      description:
        `**Usuário:** ${user}\n` +
        `**ID:** ${user.id}\n` +
        `**Conta criada:** <t:${Math.floor(user.createdTimestamp / 1000)}:F>\n` +
        (joined ? `**Entrou no servidor:** <t:${joined}:R>\n` : "") +
        (message.guild ? `**Cargos:** ${roles}\n` : "") +
        `**Bot:** ${user.bot ? "Sim" : "Não"}`,
      thumbnail: avatar,
      color: 0x22d3ee
    }));
  }

  if (command === "avatar") {
    return send(message, messageFormat.buildMessage({
      title: `Avatar de ${user.globalName || user.username}`,
      description: `[Abrir imagem original](${avatar})`,
      image: avatar,
      color: 0x22d3ee
    }));
  }

  if (command === "warns") {
    if (!message.guild || !canManage(message.guild, message.member)) return send(message, v2(`${UI.alerta} Você não tem permissão para consultar avisos.`));
    const warnings = moderation.getWarnings(message.guild.id, user.id);
    const body = warnings.length ? warnings.slice(-15).reverse().map((item, index) => `**${index + 1}.** ${item.reason} — <t:${Math.floor(item.createdAt / 1000)}:R>`).join("\n") : "Este membro não possui avisos registrados.";
    return send(message, v2(`## Avisos — ${user.tag}\n${body}`));
  }
  if (command === "clearwarns") {
    if (!message.guild || !canManage(message.guild, message.member)) return send(message, v2(`${UI.alerta} Você não tem permissão para limpar avisos.`));
    const cleared = await moderation.clearWarnings(message.guild.id, user.id);
    return send(message, v2(cleared ? `${UI.online} Avisos de ${user.tag} removidos.` : `${UI.alerta} Este membro não possui avisos registrados.`));
  }
  return false;
}

async function handleProgressionCommand(message,command){
if(!message.guild){await send(message,v2("Níveis e conquistas funcionam dentro de servidores."));return true;}
try{
if(["perfil","nivel","nível"].includes(command)){const target=message.mentions.users.first()||message.author,p=progression.getProfile(message.guild.id,target.id),names=p.achievementDetails.map(a=>a.name);await send(message,v2(`## Perfil de ${target.username}\n**Nível:** ${p.level}\n**XP:** ${p.xp.toLocaleString("pt-BR")} / ${p.nextLevelXp.toLocaleString("pt-BR")}\n**XP total:** ${p.totalXp.toLocaleString("pt-BR")}\n**Conquistas:** ${p.achievements.length}/${progression.getAchievements().length}\n**Desbloqueadas:** ${names.length?names.join(", "):"Nenhuma conquista desbloqueada ainda."}`));return true;}
if(command==="topnivel"){const r=progression.getLeaderboard(message.guild.id,10),rows=r.length?r.map((x,i)=>`**${i+1}.** <@${x.userId}> — nível ${x.level} · ${x.totalXp.toLocaleString("pt-BR")} XP`).join("\n"):"Ainda não há participantes no ranking.";await send(message,v2(`## Ranking de níveis\n${rows}`));return true;}
if(command==="conquistas"){const all=progression.getAchievements(),p=progression.getProfile(message.guild.id,message.author.id),rows=all.map(a=>`${p.achievements.includes(a.id)?"✓":"○"} **${a.name}** — ${a.description}`).join("\n");await send(message,v2(`## Conquistas\n${rows}`));return true;}
}catch(error){await send(message,v2(`${UI.alerta} ${String(error.message||"Não foi possível consultar seu progresso.").slice(0,700)}`));return true;}return false;}

async function handleCardsCommand(message, command, args) {
 if (!message.guild) { await send(message, v2("As cartas funcionam dentro de servidores.")); return true; }
 const rarityStyle = {
  "Comum": { icon: "◇", label: "COMUM" },
  "Rara": { icon: "✦", label: "RARA" },
  "Épica": { icon: "✧", label: "ÉPICA" },
  "Lendária": { icon: "♛", label: "LENDÁRIA" },
  "Mítica": { icon: "✺", label: "MÍTICA" }
 };
 const cardLine = card => {
  const style = rarityStyle[card.rarity] || rarityStyle.Comum;
  return "╭━━━━━━━━━━━━━━━━━━━━╮\n" +
   "  " + style.icon + " **" + style.label + "**  ·  **PODER " + card.power + "**\n" +
   "  **" + card.name + "**\n" +
   "  *" + card.series + "*\n" +
   "  " + style.icon + " Carta adicionada à coleção\n" +
   "╰━━━━━━━━━━━━━━━━━━━━╯";
 };
 try {
  if (command === "pacotes") {
   const rows = cards.getPacks().map(p =>
    (p.id === "basico" ? "▰" : "◆") + " **" + p.name + "**\n" +
    "  " + p.price.toLocaleString("pt-BR") + " ZCoins  ·  4 cartas garantidas"
   ).join("\n\n");
   await send(message, v2("## ✦ ZYPhor Card Vault\n**Escolha seu pacote e revele sua coleção.**\n\n" + rows +
    "\n\n`z.abrirpacote básico`\n`z.abrirpacote avançado`\n\n*Cada pacote mostra exatamente as quatro cartas listadas na abertura.*"));
   return true;
  }
  if (command === "cartas") {
   const target = message.mentions.users.first() || message.author;
   const collection = cards.getCollection(message.guild.id, target.id);
   const stats = cards.getCollectionStats(message.guild.id, target.id);
   const rows = collection.length
    ? collection.map(card => cardLine(card) + "\n**Quantidade:** x" + card.quantity).join("\n\n")
    : "╭━━━━━━━━━━━━━━━━━━━━╮\n  Sua vitrine ainda está vazia.\n  Abra seu primeiro pacote em `z.pacotes`.\n╰━━━━━━━━━━━━━━━━━━━━╯";
   await send(message, v2("## ✦ Coleção de " + target.username +
    "\n**" + stats.unique + "/" + stats.catalogSize + "** cartas únicas  ·  **" + stats.total + "** no total" +
    "\n**Pacotes abertos:** " + stats.packsOpened + "\n\n" + rows));
   return true;
  }
  if (command === "abrirpacote") {
   const packId = (args[0] || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
   const result = await cards.openPack(message.guild.id, message.author.id, packId);
   const revealMessage = await send(message, v2(
    "## ✦ ZYPhor Card Vault\n" +
    "╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮\n       **PACOTE LACRADO**\n       " + result.pack.toUpperCase() + "\n       ◈ ◈ ◈ ◈\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n" +
    "O lacre está se rompendo...\n\n**Custo:** " + result.price.toLocaleString("pt-BR") + " ZCoins\n**Reveladas:** 0/4"
   ));
   for (let index = 0; index < result.cards.length; index++) {
    await new Promise(resolve => setTimeout(resolve, 850));
    const revealed = result.cards.slice(0, index + 1);
    const hidden = result.cards.length - revealed.length;
    const content = "## ✦ Abertura de " + result.pack +
     "\n**" + (index + 1) + "/4 cartas reveladas**\n\n" +
     revealed.map(cardLine).join("\n\n") +
     (hidden ? "\n\n" + Array.from({ length: hidden }, () => "╭━━━━━━━━━━━━━━━━━━━━╮\n       ░  CARTA OCULTA  ░\n╰━━━━━━━━━━━━━━━━━━━━╯").join("\n") : "");
    await revealMessage.edit(v2(content));
   }
   await new Promise(resolve => setTimeout(resolve, 500));
   await revealMessage.edit(v2(
    "## ✦ PACOTE CONCLUÍDO\n**" + result.pack + "**  ·  **4/4 cartas reveladas**\n\n" +
    result.cards.map(cardLine).join("\n\n") +
    "\n\n" + UI.online + " **Coleção atualizada!** Use `z.cartas` para ver sua vitrine."
   ));
   return true;
  }
 } catch (error) {
  await send(message, v2(UI.alerta + " " + String(error.message || "Não foi possível acessar as cartas.").slice(0, 800)));
  return true;
 }
 return false;
}

// COMANDOS DE PREFIXO

async function handleCommunityCommand(message, command) {
  if (!message.guild) { await send(message, v2("Os recursos da comunidade funcionam dentro de servidores.")); return true; }
  try {
    if (command === "comunidade") {
      const stats = community.getCommunityStats(message.guild.id);
      await send(message, v2(`## Comunidade ZYPhor\n**Membros registrados:** ${stats.members}\n**Anúncios ativos:** ${stats.activeListings}\n**Trocas abertas:** ${stats.openTrades}\n**Torneios abertos:** ${stats.openTournaments}\n**Eventos abertos:** ${stats.openEvents}`));
      return true;
    }
    if (command === "reputacao" || command === "rep") {
      const target = message.mentions.users.first();
      if (target) {
        if (target.bot) throw new Error("Bots não podem receber reputação.");
        const result = await community.giveReputation(message.guild.id, message.author.id, target.id);
        await send(message, v2(`## Reputação enviada\nVocê deu +1 ponto para ${target}.\n**Nova reputação:** ${result.reputation} ponto(s).\n**Limite:** uma vez a cada 24 horas por pessoa que envia.`));
      } else {
        const member = community.getMember(message.author.id);
        await send(message, v2(`## Sua reputação\n**Pontos:** ${member.reputation}\n**Trocas concluídas:** ${member.completedTrades}\n**Conquistas:** ${member.achievements.length}\n\nUse \`z.rep @usuário\` para dar +1 reputação (uma vez por dia).`));
      }
      return true;
    }
    if (command === "rankingrep") {
      const ranking = community.getCommunityRanking(10);
      const rows = ranking.length ? ranking.map((entry, index) => `**${index + 1}.** <@${entry.userId}> — ${entry.reputation} pontos`).join("\n") : "Ainda não há reputações registradas.";
      await send(message, v2(`## Ranking de reputação\n${rows}`));
      return true;
    }
    if (command === "vitrine") {
      const target = message.mentions.users.first() || message.author;
      const showcase = community.getShowcase(target.id);
      const rows = showcase.items.length ? showcase.items.map((item, index) => `${index + 1}. ${String(item).slice(0, 150)}`).join("\n") : "Esta vitrine ainda está vazia.";
      await send(message, v2(`## Vitrine de ${target.username}\n${rows}`));
      return true;
    }
  } catch (error) {
    await send(message, v2(`${UI.alerta} ${String(error.message || "Erro na comunidade.").slice(0, 700)}`));
    return true;
  }
  return false;
}

async function handlePing(message) {
  const latency = Date.now() - message.createdTimestamp;
  const apiLatency = Math.round(message.client.ws.ping);

  return send(
    message,
    v2(
      `## ${UI.online} Gojo está online\n` +
      `**Latência:** ${latency}ms\n` +
      `**API Discord:** ${apiLatency}ms`
    )
  );
}

async function handleAI(message, prompt) {
  if (!prompt) {
    return send(
      message,
      v2(`${UI.alerta} Escreva uma mensagem para conversar com o Gojo.`)
    );
  }

  if (!process.env.GROQ_API_KEY) {
    return send(
      message,
      v2(`${UI.alerta} A chave da IA não está configurada na hospedagem.`)
    );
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
      username: message.member?.displayName || message.author.username,
      server
    });

    const answer = typeof result === "string"
      ? result
      : result?.text || "Não consegui responder agora.";

    return send(
      message,
      v2(`## Gojo\n${String(answer).slice(0, 3500)}`)
    );
  } catch (error) {
    console.error("[GOJO IA]", error);

    return send(
      message,
      v2(`${UI.alerta} A IA não conseguiu responder: ${String(error?.message || "erro desconhecido").slice(0, 260)}`)
    );
  }
}

async function handleModeration(message, command, args) {
  if (!message.guild || !message.member) return;

  if (!canManage(message.guild, message.member)) {
    return send(
      message,
      v2(`${UI.alerta} Você não tem permissão para gerenciar este servidor.`)
    );
  }

  const mentionedTarget = message.mentions.members.first();
  const rawTarget = args[0] || "";
  const targetId = rawTarget.replace(/[<@!>]/g, "");
  const validTargetId = /^\d{17,20}$/.test(targetId) ? targetId : null;
  const target = mentionedTarget || (validTargetId ? await message.guild.members.fetch(validTargetId).catch(() => null) : null);

  if (!target && command !== "purge" && !(command === "ban" && validTargetId)) {
    return send(message, v2(`${UI.alerta} Informe uma menção ou um ID válido do Discord.`));
  }

  try {
    if (command === "purge") {
      const amount = parseInteger(
        args[0],
        "Quantidade",
        1,
        100
      );

      const deleted = await moderation.purge(
        message.channel,
        amount,
        message.author
      );

      return send(
        message,
        v2(`${UI.online} ${deleted} mensagens removidas.`)
      );
    }

    let reason = "Sem motivo informado.";

    if (command === "timeout") {
      const duration = args[1];

      if (!duration) {
        throw new Error("Informe a duração, como 10m, 2h ou 1d.");
      }

      reason = args.slice(2).join(" ") || reason;

      await moderation.timeout(
        message.guild,
        target,
        duration,
        message.author,
        reason
      );
    } else {
      reason = args.slice(1).join(" ") || reason;

      if (command === "warn") {
        await moderation.warn(
          message.guild,
          target,
          message.author,
          reason
        );
      } else if (command === "kick") {
        await moderation.kick(
          message.guild,
          target,
          message.author,
          reason
        );
      } else if (command === "ban") {
        const banTargetId = target?.id || validTargetId;
        if (!banTargetId) throw new Error("Informe uma menção ou ID válido.");
        if (banTargetId === message.author.id) throw new Error("Você não pode banir a si mesmo.");
        if (banTargetId === message.guild.ownerId) throw new Error("Não é possível banir o dono do servidor.");
        const memberToBan = target || await message.guild.members.fetch(banTargetId).catch(() => null);
        if (memberToBan) {
          const moderatorMember = await message.guild.members.fetch(message.author.id);
          if (moderatorMember.id !== message.guild.ownerId && moderatorMember.roles.highest.position <= memberToBan.roles.highest.position) throw new Error("Seu cargo precisa estar acima do cargo do membro.");
        }
        const confirmationId = `gojo_ban:${message.guild.id}:${banTargetId}:${message.author.id}:${Date.now()}`;
        const timer = setTimeout(() => {
          const pending = pendingBans.get(confirmationId);
          pending?.message?.edit({ content: "⏱️ Confirmação de banimento expirada. Nenhuma ação foi executada.", components: [], allowedMentions: { parse: [] } }).catch(() => null);
          pendingBans.delete(confirmationId);
        }, 5 * 60 * 1000);
        timer.unref?.();
        pendingBans.set(confirmationId, { guildId: message.guild.id, targetId: banTargetId, moderatorId: message.author.id, reason, expiresAt: Date.now() + 5 * 60 * 1000, timer });
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(confirmationId + ":confirm").setLabel("Confirmar banimento").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(confirmationId + ":cancel").setLabel("Cancelar").setStyle(ButtonStyle.Secondary)
        );
        const confirmationMessage = await send(message, { content: `⚠️ **Confirmar banimento**\nUsuário: <@${banTargetId}> (${banTargetId})\nMotivo: ${reason}\nEsta confirmação expira em 5 minutos.`, components: [row], allowedMentions: { parse: [] } });
        const pendingConfirmation = pendingBans.get(confirmationId);
        if (pendingConfirmation) pendingConfirmation.message = confirmationMessage;
        return confirmationMessage;
      } else if (command === "unmute") {
        await moderation.untimeout(
          message.guild,
          target,
          message.author,
          reason
        );
      } else {
        return false;
      }
    }

    return send(
      message,
      v2(`${UI.online} Ação de moderação executada.`)
    );
  } catch (error) {
    return send(
      message,
      v2(
        `${UI.alerta} ${
          String(error.message || "Erro na moderação.").slice(0, 600)
        }`
      )
    );
  }
}

async function handleEconomyCommand(message, command, args) {
  if (!message.guild) {
    await send(message, v2("A economia ZCoins só funciona dentro de servidores."));
    return true;
  }

  const guildId = message.guild.id;
  const userId = message.author.id;
  const status = economy.getEconomyStatus(guildId);

  if (!status.enabled) {
    await send(message, v2(`${UI.alerta} A economia está desativada neste servidor.`));
    return true;
  }

  const mention = message.mentions.users.first();
  const amountArg = args.find(value => /^\d+$/.test(value));
  const amount = Number(amountArg);

  try {
    if (command === "saldo" || command === "carteira" || command === "zcoins") {
      const target = mention || message.author;
      const balance = economy.getBalance(guildId, target.id);
      await send(message, v2(
        `## ${UI.online} Carteira de ${target.username}\n` +
        `**Saldo:** ${balance.toLocaleString("pt-BR")} ${status.currencyName}\n` +
        `**Transferências:** ${status.transferEnabled ? "Ativadas" : "Desativadas"}`
      ));
      return true;
    }

    if (command === "daily") {
      const result = await economy.claimDaily(guildId, userId);
      if (!result.claimed) {
        const next = Math.floor((Date.now() + result.remainingMs) / 1000);
        await send(message, v2(`${UI.alerta} Você já resgatou sua recompensa diária. Volte <t:${next}:R>.\n**Saldo:** ${result.balance.toLocaleString("pt-BR")} ${status.currencyName}`));
        return true;
      }
      await send(message, v2(`${UI.online} Recompensa diária resgatada!\n**+ ${result.amount.toLocaleString("pt-BR")} ${status.currencyName}**\n**Novo saldo:** ${result.balance.toLocaleString("pt-BR")}`));
      return true;
    }

    if (command === "trabalhar" || command === "work") {
      const result = await economy.work(guildId, userId);
      if (!result.worked) {
        const next = Math.floor((Date.now() + result.remainingMs) / 1000);
        await send(message, v2(`${UI.alerta} Você já trabalhou recentemente. Volte <t:${next}:R>.\n**Saldo:** ${result.balance.toLocaleString("pt-BR")} ${status.currencyName}`));
        return true;
      }
      await send(message, v2(`${UI.online} Trabalho concluído!\n**Pagamento:** +${result.amount.toLocaleString("pt-BR")} ${status.currencyName}\n**Novo saldo:** ${result.balance.toLocaleString("pt-BR")} ${status.currencyName}\nVocê poderá trabalhar novamente em 2 horas.`));
      return true;
    }
    if (command === "pagar" || command === "transferir") {
      if (!mention || !amountArg) {
        await send(message, v2("Use: `z.pagar @usuário quantidade`."));
        return true;
      }
      if (mention.bot) throw new Error("Não é possível transferir moedas para bots.");
      const result = await economy.transfer(guildId, userId, mention.id, amount);
      await send(message, v2(`${UI.online} Transferência realizada!\n**Destinatário:** ${mention}\n**Valor:** ${amount.toLocaleString("pt-BR")} ${status.currencyName}\n**Seu saldo:** ${result.senderBalance.toLocaleString("pt-BR")}`));
      return true;
    }

    if (command === "ranking" || command === "topzcoins") {
      const top = economy.getLeaderboard(guildId, 10);
      const rows = top.length
        ? top.map((entry, index) => `**${index + 1}.** <@${entry.userId}> — ${entry.balance.toLocaleString("pt-BR")} ${status.currencyName}`).join("\n")
        : "Ainda não existem carteiras no ranking.";
      await send(message, v2(`## ${UI.online} Ranking de ZCoins\n${rows}`));
      return true;
    }

    if (command === "extrato") {
      const entries = economy.getTransactions(guildId, userId, 10);
      const rows = entries.length
        ? entries.map(item => {
            const sign = item.type === "debit" || (item.type === "transfer" && item.senderId === userId) ? "−" : "+";
            const date = Math.floor(new Date(item.createdAt).getTime() / 1000);
            return `**${sign}${item.amount.toLocaleString("pt-BR")}** — ${item.reason || item.type} · <t:${date}:R>`;
          }).join("\n")
        : "Nenhuma movimentação registrada.";
      await send(message, v2(`## Extrato de ZCoins\n${rows}`));
      return true;
    }

    if (command === "coins") {
      if (!canManage(message.guild, message.member)) {
        await send(message, v2(`${UI.alerta} Apenas a equipe autorizada pode administrar ZCoins.`));
        return true;
      }
      const operation = (args[0] || "").toLowerCase();
      if (!mention || !amountArg || !["add", "adicionar", "remove", "remover"].includes(operation)) {
        await send(message, v2("Use: `z.coins add @usuário quantidade motivo` ou `z.coins remove @usuário quantidade motivo`."));
        return true;
      }
      if (mention.bot) throw new Error("Não é possível alterar a carteira de bots.");
      const reason = args.slice(2).filter(value => value !== amountArg).join(" ") || "Ajuste pela equipe";
      const result = ["add", "adicionar"].includes(operation)
        ? await economy.addCoins(guildId, mention.id, amount, reason)
        : await economy.removeCoins(guildId, mention.id, amount, reason);
      await send(message, v2(`${UI.online} Carteira atualizada.\n**Membro:** ${mention}\n**Saldo atual:** ${result.balance.toLocaleString("pt-BR")} ${status.currencyName}\n**Motivo:** ${reason}`));
      return true;
    }
  } catch (error) {
    await send(message, v2(`${UI.alerta} ${String(error.message || "Não foi possível concluir a operação.").slice(0, 900)}`));
    return true;
  }

  return false;
}

async function handleMusicCommand(message, command, args) {
  if (!message.guild || !message.member) {
    await send(message, v2("A música só funciona dentro de um servidor."));
    return true;
  }

  const voiceChannel = message.member.voice?.channel;
  const info = music.getQueueInfo(message.guild.id);
  const sub = command === "music" ? String(args.shift() || "help").toLowerCase() : command;
  const query = args.join(" ").trim();
  if (!["play", "p", "tocar"].includes(sub) && info) {
    if (!voiceChannel || voiceChannel.id !== info.voiceChannelId) {
      await send(message, v2("Entre no mesmo canal de voz que o Gojo para controlar a reprodução."));
      return true;
    }
  }

  try {
    if (["play", "p", "tocar"].includes(sub)) {
      if (!voiceChannel) throw new Error("Entre em um canal de voz primeiro.");
      const me = message.guild.members.me || await message.guild.members.fetchMe();
      const perms = voiceChannel.permissionsFor(me);
      if (!perms?.has(["Connect", "Speak"])) throw new Error("Preciso das permissões Conectar e Falar nesse canal.");
      if (!query) throw new Error("Use: `z.play nome da música` ou envie um link compatível.");
      const result = await music.addToQueue({
        guildId: message.guild.id,
        voiceChannel,
        textChannel: message.channel,
        query,
        requester: message.author.id
      });
      const queued = result.position > 1 || result.queue.current?.url !== result.song.url;
      await send(message, v2(
        (queued ? "## Música adicionada à fila" : "## Tocando agora") +
        "\n**" + result.song.title + "**" +
        (result.song.duration ? "\n**Duração:** " + result.song.duration : "") +
        "\n**Pedido por:** <@" + message.author.id + ">" +
        (queued ? "\n**Posição:** " + result.position : "")
      ));
      return true;
    }

    if (["pause", "pausar"].includes(sub)) {
      music.pause(message.guild.id);
      await send(message, v2("⏸️ Reprodução pausada."));
      return true;
    }
    if (["resume", "continuar"].includes(sub)) {
      music.resume(message.guild.id);
      await send(message, v2("▶️ Reprodução continuada."));
      return true;
    }
    if (["skip", "pular"].includes(sub)) {
      await music.skip(message.guild.id);
      await send(message, v2("⏭️ Música pulada."));
      return true;
    }
    if (["stop", "parar"].includes(sub)) {
      music.stop(message.guild.id);
      await send(message, v2("⏹️ Reprodução parada e fila limpa."));
      return true;
    }
    if (["leave", "sair"].includes(sub)) {
      music.leave(message.guild.id);
      await send(message, v2("Saí do canal de voz."));
      return true;
    }
    if (["queue", "fila"].includes(sub)) {
      if (!info) throw new Error("Não existe uma fila ativa.");
      const upcoming = info.songs.slice(0, 15).map((song, i) => (i + 1) + ". **" + song.title + "**").join("\n");
      await send(message, v2(
        "## Fila de músicas\n**Tocando:** " + (info.current?.title || "Nada") +
        "\n**Volume:** " + info.volume + "%" +
        "\n\n**Próximas:**\n" + (upcoming || "Fila vazia.")
      ));
      return true;
    }
    if (["volume", "vol"].includes(sub)) {
      const value = Number(args[0]);
      const volume = music.setVolume(message.guild.id, value);
      await send(message, v2("🔊 Volume ajustado para **" + volume + "%**."));
      return true;
    }
    if (["shuffle", "embaralhar"].includes(sub)) {
      music.shuffleQueue(message.guild.id);
      await send(message, v2("🔀 Fila embaralhada."));
      return true;
    }
    await send(message, v2(
      "## Comandos de música\n" +
      "`z.play nome ou link` — Tocar música\n" +
      "`z.pause` · `z.resume` · `z.skip` · `z.stop`\n" +
      "`z.queue` · `z.volume 50` · `z.shuffle` · `z.leave`"
    ));
    return true;
  } catch (error) {
    await send(message, v2(UI.alerta + " " + String(error.message || "Falha na música.").slice(0, 900)));
    return true;
  }
}

async function publishClearPanel(message, args = []) {
  if (!message.guild || !canManage(message.guild, message.member)) {
    await send(message, v2(`${UI.alerta} Apenas a posse ou a equipe autorizada pode publicar o painel de CL.`));
    return true;
  }
  const target = message.mentions.channels.first() || message.channel;
  if (!target?.isTextBased?.() || !target.send) {
    await send(message, v2(`${UI.alerta} Escolha um canal de texto válido.`));
    return true;
  }
  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_clear_own_messages")
    .setPlaceholder("Escolha quantas mensagens suas deseja apagar")
    .addOptions(
      { label: "10 mensagens", value: "10", description: "Apagar até 10 mensagens suas" },
      { label: "25 mensagens", value: "25", description: "Apagar até 25 mensagens suas" },
      { label: "50 mensagens", value: "50", description: "Apagar até 50 mensagens suas" },
      { label: "75 mensagens", value: "75", description: "Apagar até 75 mensagens suas" },
      { label: "100 mensagens", value: "100", description: "Apagar até 100 mensagens suas" }
    );
  const panel = v2(
    "## 🧹 Central de Limpeza — CL\n" +
    "Selecione abaixo a quantidade de **mensagens enviadas por você** que deseja apagar neste canal.\n\n" +
    "O Gojo só tentará remover mensagens suas. Mensagens antigas (com mais de 14 dias) não podem ser apagadas em massa pela API do Discord.\n" +
    "O resultado será enviado por DM."
  );
  panel.components.push(new ActionRowBuilder().addComponents(menu));
  await target.send(panel);
  await send(message, v2(`${UI.online} Painel de CL publicado em ${target}.`));
  return true;
}

async function handleClearOwnMessages(interaction) {
  if (!interaction.isStringSelectMenu() || interaction.customId !== "gojo_clear_own_messages") return false;
  if (!interaction.guild || !interaction.channel || !interaction.channel.messages) {
    await interaction.reply({ ...v2("Este painel só funciona dentro de um servidor.", true) });
    return true;
  }
  const amount = Number(interaction.values[0]);
  if (![10, 25, 50, 75, 100].includes(amount)) {
    await interaction.reply(v2("Quantidade inválida.", true));
    return true;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let deleted = 0;
  let failed = false;
  let failureReason = "";
  try {
    const me = interaction.guild.members.me || await interaction.guild.members.fetchMe();
    if (!me.permissionsIn(interaction.channel).has("ManageMessages")) {
      throw new Error("O Gojo não tem a permissão Gerenciar mensagens neste canal.");
    }
    const fetched = await interaction.channel.messages.fetch({ limit: 100 });
    const own = fetched.filter(msg => msg.author?.id === interaction.user.id && !msg.pinned).first(amount);
    if (!own.length) {
      failureReason = "Não encontrei mensagens suas recentes para apagar neste canal.";
    } else {
      const eligible = own.filter(msg => Date.now() - msg.createdTimestamp < 14 * 24 * 60 * 60 * 1000);
      const tooOld = own.length - eligible.length;
      if (eligible.length) {
        const result = await interaction.channel.bulkDelete(eligible, true);
        deleted = result.size;
      }
      if (tooOld) failureReason = `${tooOld} mensagem(ns) eram antigas demais para a limpeza em massa.`;
      if (deleted < eligible.length) failureReason = (failureReason ? failureReason + " " : "") + "Nem todas as mensagens elegíveis puderam ser removidas.";
    }
  } catch (error) {
    failed = true;
    failureReason = String(error?.message || "Erro ao limpar mensagens.").slice(0, 500);
  }
  const status = failed ? "Falha na limpeza" : deleted > 0 && failureReason ? "Limpeza parcial" : deleted > 0 ? "Limpeza concluída" : "Nenhuma mensagem removida";
  const report = `## Resultado da limpeza — Gojo\n**Servidor:** ${interaction.guild.name}\n**Canal:** #${interaction.channel.name}\n**Solicitado:** ${amount}\n**Apagadas:** ${deleted}\n**Status:** ${status}${failureReason ? `\n**Detalhes:** ${failureReason}` : ""}`;
  let dmSent = true;
  try {
    await interaction.user.send({ content: report, allowedMentions: { parse: [] } });
  } catch {
    dmSent = false;
  }
  await interaction.editReply({
    ...v2(`${deleted > 0 ? UI.online : UI.alerta} ${status}. ${deleted} mensagem(ns) removida(s).${failureReason ? `\n${failureReason}` : ""}\nDM: ${dmSent ? "relatório enviado" : "não foi possível enviar; confira suas configurações de privacidade"}`)
  });
  return true;
}

const DEFAULT_INTERACTION_CATEGORIES = ["abraco", "soco", "carinho", "danca", "comemorar", "chorar", "rir"];

function getInteractionCategories() {
  const global = storage.getData().global;
  if (!Array.isArray(global.gifCategories)) global.gifCategories = [];
  const categories = global.gifCategories;
  let changed = false;
  for (const key of DEFAULT_INTERACTION_CATEGORIES) {
    if (!categories.some(category => String(category?.key || "").toLowerCase() === key)) {
      categories.push({ key, name: key.charAt(0).toUpperCase() + key.slice(1), items: [] });
      changed = true;
    }
  }
  if (global.settings?.interactionCategories) {
    delete global.settings.interactionCategories;
    changed = true;
  }
  if (changed) storage.save().catch(error => console.error("[GOJO] Falha ao inicializar categorias de GIF:", error));
  return categories;
}

async function handleDynamicInteraction(message, command) {
  const categories = getInteractionCategories();
  const category = categories.find(item => String(item?.key || "").toLowerCase() === command);
  if (!category) return false;
  const target = message.mentions.users.first();
  if (!target) {
    await send(message, v2("Mencione alguém para usar esta interação. Exemplo: z." + command + " @usuário."));
    return true;
  }
  if (target.id === message.author.id) {
    await send(message, v2("Essa interação precisa ser direcionada a outra pessoa."));
    return true;
  }
  if (target.bot) {
    await send(message, v2("Escolha uma pessoa, não um bot."));
    return true;
  }
  const items = Array.isArray(category.items) ? category.items.filter(item => {
    try {
      const url = new URL(String(item?.url || ""));
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }) : [];
  const chosen = items.length ? items[Math.floor(Math.random() * items.length)] : null;
  const title = String(category.name || command).slice(0, 80);
  const payload = {
    content: "## " + UI.online + " " + title + "\n" + message.author + " fez " + title.toLowerCase() + " com " + target + "!",
    allowedMentions: { users: [target.id], parse: [] }
  };
  if (chosen?.url) {
    payload.embeds = [{
      color: 0x22D3EE,
      image: { url: chosen.url },
      footer: { text: String(chosen.label || title).slice(0, 200) }
    }];
  } else {
    payload.content += "\nEsta categoria ainda não tem GIF cadastrado no Dashboard.";
  }
  await message.channel.send(payload);
  return true;
}

async function handlePrefixMessage(message) {
  if (!message || message.author?.bot) return false;

  const prefix = getPrefix(
    message.guild?.id,
    message.content || ""
  );

  if (!prefix) return false;

  const input = message.content
    .slice(prefix.length)
    .trim();

  if (!input) return false;

  const parts = input.split(/\s+/);
  const command = parts.shift().toLowerCase();
  const args = parts;

  if (["music", "play", "p", "tocar", "pause", "pausar", "resume", "continuar", "skip", "pular", "stop", "parar", "queue", "fila", "volume", "vol", "shuffle", "embaralhar", "leave", "sair"].includes(command)) {
    await handleMusicCommand(message, command, args);
    return true;
  }

  if (await handleDynamicInteraction(message, command)) return true;

  if (command === "ping") {
    await handlePing(message);
    return true;
  }

  if (command === "ajuda" || command === "help") {
    await send(message, helpMessage());
    return true;
  }

  if (command === "config") {
    if (
      !message.guild ||
      !canManage(message.guild, message.member)
    ) {
      await send(
        message,
        v2(`${UI.alerta} Apenas a posse ou o proprietário pode abrir a configuração.`)
      );

      return true;
    }

    await send(message, configMenu());
    return true;
  }

  if (command === "clpanel" || command === "painelcl") {
    await publishClearPanel(message, args);
    return true;
  }

  if (command === "painel") {
    if (!isOwner(message.author.id)) {
      await send(
        message,
        v2(`${UI.alerta} Você não tem autorização para acessar o Owner Panel.`)
      );

      return true;
    }

    await send(message, ownerPanel());
    return true;
  }

  if (command === "ia") {
    await handleAI(message, args.join(" "));
    return true;
  }

  if (["comunidade", "reputacao", "rep", "rankingrep", "vitrine"].includes(command)) {
    await handleCommunityCommand(message, command);
    return true;
  }

  if (["adcemoji", "adicionar-emojis", "rememoji", "remover-emoji", "emojis"].includes(command)) {
    if (!isOwner(message.author.id)) {
      await send(message, v2(`${UI.alerta} Apenas o proprietário global pode alterar a coleção de emojis do Gojo.`));
      return true;
    }
    const settings = storage.getGlobal().settings;
    settings.customEmojis ??= {};
    if (command === "emojis") {
      const entries = Object.entries(settings.customEmojis);
      const list = entries.length ? entries.map(([name, emoji]) => `• **${name}** — ${emoji}`).join("\\n") : "Nenhum emoji personalizado cadastrado.";
      await send(message, v2(`## ${EMOJIS.addemojis} Emojis personalizados do Gojo\\n${list}`));
      return true;
    }
    const name = String(args[0] || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
    if (!name) {
      await send(message, v2("Use: `z.adcemoji nome <:emoji:id>` ou `z.rememoji nome`."));
      return true;
    }
    if (command === "rememoji" || command === "remover-emoji") {
      if (!settings.customEmojis[name]) {
        await send(message, v2(`${UI.alerta} Não encontrei o emoji **${name}**.`));
        return true;
      }
      delete settings.customEmojis[name];
      await storage.save();
      await send(message, v2(`${EMOJIS.certo} Emoji **${name}** removido da coleção global.`));
      return true;
    }
    const emoji = args[1];
    const match = String(emoji || "").match(/^<a?:[A-Za-z0-9_]{2,32}:(\d{17,20})>$/);
    if (!match) {
      await send(message, v2("Envie um emoji personalizado válido. Exemplo: `z.adcemoji moedas <:moedas:123456789012345678>`."));
      return true;
    }
    settings.customEmojis[name] = emoji;
    await storage.save();
    await send(message, v2(EMOJIS.certo + " Emoji **" + name + "** cadastrado: " + emoji + "\nRegistro salvo permanentemente em data.json."));
    return true;
  }

  if (["cartas", "pacotes", "abrirpacote"].includes(command)) { await handleCardsCommand(message, command, args); return true; }

  if (["perfil", "nivel", "nível", "topnivel", "conquistas"].includes(command)) { await handleProgressionCommand(message, command); return true; }

  if (["saldo", "carteira", "zcoins", "daily", "trabalhar", "work", "pagar", "transferir", "ranking", "topzcoins", "extrato", "coins"].includes(command)) {
    await handleEconomyCommand(message, command, args);
    return true;
  }

  if (["userinfo", "serverinfo", "avatar", "warns", "clearwarns"].includes(command)) {
    await handleUtilityCommand(message, command);
    return true;
  }

  const moderationCommands = [
    "warn",
    "kick",
    "ban",
    "timeout",
    "unmute",
    "purge"
  ];

  if (moderationCommands.includes(command)) {
    await handleModeration(message, command, args);
    return true;
  }

  return false;
}

// SLASH COMMANDS

const slashCommands = [
  new SlashCommandBuilder()
    .setName("emoji")
    .setDescription("Gerenciar a coleção global de emojis do Gojo")
    .addSubcommand(sub => sub.setName("adicionar").setDescription("Cadastrar um emoji personalizado")
      .addStringOption(option => option.setName("nome").setDescription("Nome curto para o emoji").setRequired(true))
      .addStringOption(option => option.setName("emoji").setDescription("Emoji personalizado do Discord").setRequired(true)))
    .addSubcommand(sub => sub.setName("remover").setDescription("Remover um emoji cadastrado")
      .addStringOption(option => option.setName("nome").setDescription("Nome cadastrado").setRequired(true)))
    .addSubcommand(sub => sub.setName("listar").setDescription("Listar emojis cadastrados"))
    .setDMPermission(false),

  new SlashCommandBuilder()
    .setName("config")
    .setDescription("Abrir a configuração do Gojo neste servidor")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Verificar a latência do Gojo"),
  new SlashCommandBuilder()
    .setName("ajuda")
    .setDescription("Mostrar os comandos e recursos do Gojo"),
  new SlashCommandBuilder()
    .setName("feedback")
    .setDescription("Enviar uma avaliação ou sugestão sobre o Gojo")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Consultar informações de um usuário")
    .addUserOption(option => option.setName("usuario").setDescription("Usuário para consultar").setRequired(false)),
  new SlashCommandBuilder()
    .setName("avatar")
    .setDescription("Ver o avatar de um usuário")
    .addUserOption(option => option.setName("usuario").setDescription("Usuário").setRequired(false)),
  new SlashCommandBuilder()
    .setName("serverinfo")
    .setDescription("Consultar informações deste servidor")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("pacotes")
    .setDescription("Ver os pacotes de cartas disponíveis")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("cartas")
    .setDescription("Ver sua coleção ou a coleção de outro membro")
    .addUserOption(option => option.setName("usuario").setDescription("Membro cuja coleção deseja ver").setRequired(false))
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("abrir")
    .setDescription("Abrir um pacote e revelar quatro cartas")
    .addStringOption(option => option.setName("pacote").setDescription("Escolha o pacote").setRequired(true)
      .addChoices(
        { name: "Básico · 300 ZCoins", value: "basico" },
        { name: "Avançado · 750 ZCoins", value: "avancado" }
      ))
    .setDMPermission(false)
].map(command => command.toJSON());

async function handleSlashInteraction(interaction) {
  if (!interaction.isChatInputCommand()) return false;

  if (interaction.commandName === "emoji") {
    if (!isOwner(interaction.user.id)) {
      await replyV2(interaction, `${UI.alerta} Apenas o proprietário global pode alterar a coleção de emojis do Gojo.`);
      return true;
    }
    const settings = storage.getGlobal().settings;
    settings.customEmojis ??= {};
    const action = interaction.options.getSubcommand();
    if (action === "listar") {
      const entries = Object.entries(settings.customEmojis);
      const list = entries.length ? entries.map(([name, emoji]) => `• **${name}** — ${emoji}`).join("\\n") : "Nenhum emoji personalizado cadastrado.";
      await replyV2(interaction, `## ${EMOJIS.addemojis} Emojis personalizados do Gojo\\n${list}`);
      return true;
    }
    const name = interaction.options.getString("nome", true).toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
    if (action === "remover") {
      if (!settings.customEmojis[name]) {
        await replyV2(interaction, `${UI.alerta} Não encontrei o emoji **${name}**.`);
        return true;
      }
      delete settings.customEmojis[name];
      await storage.save();
      await replyV2(interaction, `${EMOJIS.certo} Emoji **${name}** removido da coleção global.`);
      return true;
    }
    const emoji = interaction.options.getString("emoji", true);
    if (!/^<a?:[A-Za-z0-9_]{2,32}:\d{17,20}>$/.test(emoji)) {
      await replyV2(interaction, "Envie um emoji personalizado válido do Discord, no formato <:nome:id>.");
      return true;
    }
    settings.customEmojis[name] = emoji;
    await storage.save();
    await replyV2(interaction, EMOJIS.certo + " Emoji **" + name + "** cadastrado: " + emoji + "\nRegistro salvo em data.json.");
    return true;
  }

  if (["abrir", "cartas", "pacotes"].includes(interaction.commandName)) {
    if (!interaction.guild) {
      await replyV2(interaction, "Os comandos de cartas só funcionam dentro de um servidor.");
      return true;
    }

    try {
      if (interaction.commandName === "pacotes") {
        const packs = cards.getPacks();
        const text = packs.map(pack =>
          (pack.id === "basico" ? "▰" : "◆") + " **" + pack.name + "**\n" +
          "Preço: **" + pack.price.toLocaleString("pt-BR") + " ZCoins** · 4 cartas"
        ).join("\n\n");
        await replyV2(interaction,
          "## ✦ ZYPhor Card Vault\nEscolha seu booster. Cada pacote revela quatro cartas.\n\n" +
          text + "\n\nUse **/abrir** e selecione o pacote para começar.");
        return true;
      }

      if (interaction.commandName === "cartas") {
        const target = interaction.options.getUser("usuario") || interaction.user;
        const collection = cards.getCollection(interaction.guildId, target.id);
        const stats = cards.getCollectionStats(interaction.guildId, target.id);
        const rarity = { "Comum": "◇", "Rara": "✦", "Épica": "✧", "Lendária": "♛", "Mítica": "✺" };
        const rows = collection.length ? collection.map(card =>
          "╭━━━━━━━━━━━━━━━━━━━━╮\n" +
          (rarity[card.rarity] || "◇") + " **" + card.rarity.toUpperCase() + "** · **PODER " + card.power + "**\n" +
          "**" + card.name + "**\n*" + card.series + "*\n**Quantidade:** x" + card.quantity +
          "\n╰━━━━━━━━━━━━━━━━━━━━╯"
        ).join("\n\n") : "A vitrine ainda está vazia. Use **/pacotes** para escolher seu primeiro booster.";
        await replyV2(interaction,
          "## ✦ Coleção de " + target.username + "\n**" + stats.unique + "/" + stats.catalogSize +
          "** cartas únicas · **" + stats.total + "** no total\nPacotes abertos: **" + stats.packsOpened + "**\n\n" + rows,
          false);
        return true;
      }

      await interaction.deferReply();
      const packId = interaction.options.getString("pacote", true);
      const result = await cards.openPack(interaction.guildId, interaction.user.id, packId);
      const rarity = { "Comum": "◇", "Rara": "✦", "Épica": "✧", "Lendária": "♛", "Mítica": "✺" };
      const cardLine = card =>
        "╭━━━━━━━━━━━━━━━━━━━━━━━━╮\n" +
        (rarity[card.rarity] || "◇") + " **" + card.rarity.toUpperCase() + "** · **PODER " + card.power + "**\n" +
        "**" + card.name + "**\n*" + card.series + "*\n" +
        "╰━━━━━━━━━━━━━━━━━━━━━━━━╯";
      await interaction.editReply(v2(
        "## ✦ ZYPhor Card Vault\n" +
        "╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮\n**BOOSTER LACRADO**\n**" + result.pack.toUpperCase() +
        "**\n◈ ◈ ◈ ◈\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n" +
        "O lacre está se rompendo...\n**Reveladas:** 0/4"
      ));
      for (let index = 0; index < result.cards.length; index++) {
        await new Promise(resolve => setTimeout(resolve, 900));
        const revealed = result.cards.slice(0, index + 1);
        const hidden = result.cards.length - revealed.length;
        await interaction.editReply(v2(
          "## ✦ Abertura de " + result.pack + "\n**" + (index + 1) + "/4 cartas reveladas**\n\n" +
          revealed.map(cardLine).join("\n\n") +
          (hidden ? "\n\n" + Array.from({ length: hidden }, () =>
            "╭━━━━━━━━━━━━━━━━━━━━━━━━╮\n░░░░ **CARTA OCULTA** ░░░░\n╰━━━━━━━━━━━━━━━━━━━━━━━━╯"
          ).join("\n") : "")
        ));
      }
      await interaction.editReply(v2(
        "## ✦ PACOTE CONCLUÍDO\n**" + result.pack + "** · **4/4 cartas reveladas**\n\n" +
        result.cards.map(cardLine).join("\n\n") +
        "\n\n**Coleção atualizada!** Use **/cartas** para abrir sua vitrine."
      ));
      return true;
    } catch (error) {
      const message = String(error?.message || "Não foi possível acessar as cartas.").slice(0, 700);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(v2(UI.alerta + " " + message)).catch(() => null);
      } else {
        await replyV2(interaction, UI.alerta + " " + message);
      }
      return true;
    }
  }

  if (interaction.commandName === "ping") {
    const latency = Math.max(0, Date.now() - interaction.createdTimestamp);
    const apiLatency = Math.round(interaction.client.ws.ping);
    await replyV2(
      interaction,
      `## ${UI.online} Gojo está online\n**Latência:** ${latency}ms\n**API Discord:** ${apiLatency}ms`
    );
    return true;
  }

  if (interaction.commandName === "feedback") {
    if (!interaction.guild) { await replyV2(interaction, "O feedback só pode ser enviado dentro de um servidor."); return true; }
    await interaction.showModal(makeModal("gojo_feedback_submit", "Enviar feedback", [
      makeInput("feedback_rating", "Avaliação (1 a 5)", "Ex: 5"),
      makeInput("feedback_subject", "Assunto", "Sugestão, bug, elogio..."),
      makeInput("feedback_text", "Seu feedback", "Conte o que podemos melhorar", true, TextInputStyle.Paragraph, 1000)
    ]));
    return true;
  }

  if (interaction.commandName === "ajuda") {
    await interaction.reply(helpMessage());
    return true;
  }

  if (interaction.commandName === "avatar" || interaction.commandName === "userinfo") {
    const user = interaction.options.getUser("usuario") || interaction.user;
    const member = interaction.guild ? await interaction.guild.members.fetch(user.id).catch(() => null) : null;
    const avatar = user.displayAvatarURL({ extension: "png", size: 2048, forceStatic: false });

    if (interaction.commandName === "avatar") {
      await interaction.reply(messageFormat.buildMessage({
        title: `Avatar de ${user.globalName || user.username}`,
        description: `[Abrir imagem original](${avatar})`,
        image: avatar,
        color: 0x22d3ee
      }));
    } else {
      const joined = member?.joinedTimestamp ? `\n**Entrou no servidor:** <t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : "";
      const roles = member ? member.roles.cache.filter(role => role.id !== interaction.guild.id).size : 0;
      await interaction.reply(messageFormat.buildMessage({
        title: `Perfil de ${user.globalName || user.username}`,
        description:
          `**Usuário:** ${user}\n**ID:** ${user.id}\n**Conta criada:** <t:${Math.floor(user.createdTimestamp / 1000)}:F>` +
          joined + (interaction.guild ? `\n**Cargos:** ${roles}` : "") +
          `\n**Bot:** ${user.bot ? "Sim" : "Não"}`,
        thumbnail: avatar,
        color: 0x22d3ee
      }));
    }
    return true;
  }

  if (interaction.commandName === "serverinfo") {
    if (!interaction.guild) {
      await replyV2(interaction, "Este comando só funciona em servidores.");
      return true;
    }
    const guild = interaction.guild;
    const owner = await guild.fetchOwner().catch(() => null);
    await interaction.reply(messageFormat.buildMessage({
      title: guild.name,
      description:
        `**ID:** ${guild.id}\n**Dono:** ${owner?.user?.tag || "Não disponível"}\n**Membros:** ${guild.memberCount}\n**Canais:** ${guild.channels.cache.size}\n**Criado:** <t:${Math.floor(guild.createdTimestamp / 1000)}:F>`,
      thumbnail: guild.iconURL({ extension: "png", size: 1024, forceStatic: false }) || undefined,
      color: 0x22d3ee
    }));
    return true;
  }

  if (interaction.commandName !== "config") return false;

  if (!interaction.guild || !interaction.member) {
    await replyV2(
      interaction,
      "Este comando só funciona dentro de um servidor."
    );
    return true;
  }

  if (!canManage(interaction.guild, interaction.member)) {
    await replyV2(
      interaction,
      `${UI.alerta} Você não tem permissão para configurar este servidor.`
    );
    return true;
  }

  await interaction.reply(configMenu());
  return true;
}

// INTERAÇÕES DO CONFIG

async function handleBanConfirmation(interaction) {
  if (!interaction.isButton?.() || !String(interaction.customId).startsWith("gojo_ban:")) return false;
  const isConfirm = interaction.customId.endsWith(":confirm");
  const key = interaction.customId.slice(0, interaction.customId.lastIndexOf(":"));
  const pending = pendingBans.get(key);
  if (!pending || pending.expiresAt <= Date.now()) {
    if (pending?.timer) clearTimeout(pending.timer);
    pendingBans.delete(key);
    await interaction.update({ content: "⏱️ Esta confirmação expirou. Solicite o banimento novamente.", components: [], allowedMentions: { parse: [] } });
    return true;
  }
  if (interaction.user.id !== pending.moderatorId) {
    await interaction.reply({ content: "Somente o moderador que solicitou pode confirmar ou cancelar este banimento.", flags: MessageFlags.Ephemeral });
    return true;
  }
  clearTimeout(pending.timer);
  pendingBans.delete(key);
  if (!isConfirm) {
    await interaction.update({ content: "Banimento cancelado.", components: [], allowedMentions: { parse: [] } });
    return true;
  }
  await interaction.deferUpdate();
  try {
    const guild = interaction.guild || await interaction.client.guilds.fetch(pending.guildId);
    const moderator = await guild.members.fetch(pending.moderatorId);
    if (!canManage(guild, moderator)) throw new Error("Você não possui mais permissão para moderar este servidor.");
    await moderation.banById(guild, pending.targetId, moderator.user, pending.reason);
    await interaction.editReply({ content: `✅ Usuário <@${pending.targetId}> banido.\nMotivo: ${pending.reason}`, components: [], allowedMentions: { parse: [] } });
  } catch (error) {
    await interaction.editReply({ content: "❌ " + String(error.message || "Não foi possível banir.").slice(0, 800), components: [], allowedMentions: { parse: [] } });
  }
  return true;
}

async function handleConfigInteraction(interaction) {
  if (await handleBanConfirmation(interaction)) return true;
  if (await announcements.handleInteraction(interaction)) return true;
  if (await handleClearOwnMessages(interaction)) return true;
  if (interaction.isModalSubmit() && interaction.customId === "gojo_feedback_submit") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const rating = Number(getField(interaction, "feedback_rating"));
      const subject = getField(interaction, "feedback_subject");
      const body = getField(interaction, "feedback_text");
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("A avaliação deve ser um número de 1 a 5.");
      const logs = require("./logs");
      const cfg = logs.getConfig(interaction.guildId);
      const channel = await interaction.guild.channels.fetch(cfg.channels.feedback || cfg.channels.server).catch(() => null);
      if (!channel?.isTextBased()) throw new Error("Ative os logs do servidor para receber feedbacks.");
      const { EmbedBuilder } = require("discord.js");
      const embed = new EmbedBuilder().setColor(0x22C7D8).setAuthor({ name: "ZYPhor • Feedback da comunidade", iconURL: interaction.user.displayAvatarURL() }).setTitle(subject.slice(0, 240)).setDescription(body.slice(0, 3900)).addFields({ name: "Avaliação", value: "⭐".repeat(rating) + " (" + rating + "/5)", inline: true }, { name: "Enviado por", value: "<@" + interaction.user.id + ">", inline: true }).setFooter({ text: "Gojo Feedback • Obrigado por ajudar a melhorar" }).setTimestamp();
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
      await logs.record(interaction.guildId, "feedback_submitted", { userId: interaction.user.id, rating, subject });
      await interaction.editReply({ content: "Seu feedback foi enviado! Obrigado por ajudar a melhorar o Gojo. 💠" });
    } catch (error) { await interaction.editReply({ content: String(error.message || "Não foi possível enviar o feedback.") }); }
    return true;
  }
  if (await handleOwnerModal(interaction)) return true;
  if (await handleOwnerSelect(interaction)) return true;
  if (await handleConfigModal(interaction)) return true;

  if (!interaction.isStringSelectMenu()) return false;

  if (interaction.customId === "gojo_config_format") {
    if (!interaction.guild || !canManage(interaction.guild, interaction.member)) {
      await replyV2(interaction, `${UI.alerta} Você não tem permissão para alterar esta configuração.`);
      return true;
    }
    const [moduleName, format] = interaction.values[0].split(":");
    const server = storage.getServer(interaction.guildId);
    if (moduleName === "tickets") {
      server.tickets ??= {};
      server.tickets.format = format;
    } else if (moduleName === "verification") {
      server.verification ??= {};
      server.verification.format = format;
    } else if (moduleName === "welcome") {
      server.welcome ??= {};
      server.welcome.format = format;
    } else if (moduleName === "goodbye") {
      server.welcome ??= {};
      server.welcome.goodbyeFormat = format;
    } else if (moduleName === "giveaways") {
      server.giveaways ??= {};
      server.giveaways.format = format;
    } else if (moduleName === "panels") {
      server.panels ??= {};
      server.panels.defaultFormat = format;
    } else if (moduleName === "shop") {
      server.shop ??= {};
      server.shop.format = format;
    }
    await storage.save();
    await replyV2(interaction, `${UI.online} Formato atualizado!\\n**Módulo:** ${moduleName}\\n**Formato:** ${format === "normal" ? "Mensagem normal" : format === "embed" ? "Embed" : "Components V2"}`);
    return true;
  }

  if (interaction.customId !== "gojo_config_category") return false;

  if (
    !interaction.guild ||
    !canManage(interaction.guild, interaction.member)
  ) {
    await replyV2(
      interaction,
      `${UI.alerta} Você não tem permissão para configurar este servidor.`
    );

    return true;
  }

  const category = interaction.values[0];

  try {
    if (category === "panels") {
      await showPanelsConfig(interaction);
      return true;
    }

    if (category === "tickets") {
      await showTicketConfig(interaction);
      return true;
    }

    if (category === "verification") {
      await showVerificationConfig(interaction);
      return true;
    }

    if (category === "security") {
      await showSecurityConfig(interaction);
      return true;
    }

    if (category === "blocked_words") {
      await showBlockedWordsConfig(interaction);
      return true;
    }

    if (category === "welcome") {
      await showWelcomeConfig(interaction);
      return true;
    }

    if (category === "announcements") {
      await announcements.openConfig(interaction);
      return true;
    }

    if (category === "giveaways") {
      await showGiveawayConfig(interaction);
      return true;
    }

    if (category === "shop") {
      await showShopConfig(interaction);
      return true;
    }

    if (category === "economy") {
      await showEconomyConfig(interaction);
      return true;
    }

    if (category === "moderation") {
      await replyV2(
        interaction,
        `## Moderação do Gojo\n` +
        `Use os comandos abaixo no servidor:\n\n` +
        `\`z.warn @usuário motivo\` — Aplicar aviso.\n` +
        `\`z.timeout @usuário 10m motivo\` — Aplicar timeout.\n` +
        `\`z.unmute @usuário motivo\` — Remover timeout.\n` +
        `\`z.kick @usuário motivo\` — Expulsar membro.\n` +
        `\`z.ban @usuário motivo\` — Banir membro.\n` +
        `\`z.purge quantidade\` — Limpar mensagens.\n\n` +
        `As proteções automáticas ficam na categoria Segurança.`
      );

      return true;
    }

    if (category === "ai") {
      const status = ai.getAIStatus();

      await replyV2(
        interaction,
        `## Estado da IA do Gojo\n` +
        `**Sistema:** ${status.enabled ? "Ativado" : "Desativado"}\n` +
        `**Chave Groq:** ${status.configured ? "Configurada" : "Não configurada"}\n` +
        `**Modelo:** \`${status.model}\`\n` +
        `**Conversas registradas:** ${status.conversations}\n\n` +
        `As opções atuais da IA são globais para o bot, não individuais por servidor.`
      );

      return true;
    }

    await replyV2(
      interaction,
      `${UI.alerta} Categoria não encontrada.`
    );

    return true;
  } catch (error) {
    console.error("[GOJO CONFIG MENU]", error);

    await replyV2(
      interaction,
      `${UI.alerta} ${
        String(error.message || "Não foi possível abrir esta categoria.")
          .slice(0, 1000)
      }`
    );

    return true;
  }
}

module.exports = {
  PREFIX,
  slashCommands,
  handlePrefixMessage,
  handleSlashInteraction,
  handleConfigInteraction,
  helpMessage,
  configMenu,
  ownerPanel,
  parseBlockedWords
};
