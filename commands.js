
"use strict";

const {
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  SlashCommandBuilder
} = require("discord.js");

const config = require("./config");
const storage = require("./storage");
const permissions = require("./permissions");
const moderation = require("./moderation");
const ai = require("./ai");
const prefixes = require("./prefixes");

const PREFIX = "z.";

const EMOJIS = {
  certo: "<:certo:1580339742539522199>",
  erro: "<:erro:1580339754694611015>",
  alerta: "<:alerta:1580339737770721412>",
  config: "<:config:1580339747845574887>",
  load: "<a:load:1580345338219471051>"
};

function v2(content) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(content)
    );

  return {
    flags: MessageFlags.IsComponentsV2,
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
  return userId === config.OWNER_ID;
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
    `\`z.config\` — Abrir configuração do servidor.\n` +
    `\`z.ia <mensagem>\` — Conversar com o Gojo.\n` +
    `\`z.warn @usuário motivo\` — Aplicar aviso.\n` +
    `\`z.timeout @usuário tempo motivo\` — Silenciar temporariamente.\n` +
    `\`z.unmute @usuário\` — Remover timeout.\n` +
    `\`z.kick @usuário motivo\` — Expulsar membro.\n` +
    `\`z.ban @usuário motivo\` — Banir membro.\n` +
    `\`z.purge quantidade\` — Limpar mensagens.\n\n` +
    `### Painel global\n` +
    `\`z.painel\` — Acesso exclusivo ao proprietário global.`
  );
}

function configMenu() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJIS.config} Configuração do Gojo\n` +
        `Escolha uma categoria para configurar este servidor.\n\n` +
        `Selecione uma opção no menu abaixo.`
      )
    );

  const menu = new StringSelectMenuBuilder()
    .setCustomId("gojo_config_category")
    .setPlaceholder("Selecione uma categoria")
    .addOptions(
      {
        label: "Painéis",
        value: "panels",
        description: "Criar e gerenciar painéis"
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
        description: "Configurar ferramentas de moderação"
      },
      {
        label: "Segurança",
        value: "security",
        description: "Anti-spam, flood e links"
      },
      {
        label: "Boas-vindas",
        value: "welcome",
        description: "Mensagens de entrada e saída"
      },
      {
        label: "Sorteios",
        value: "giveaways",
        description: "Gerenciar sorteios"
      },
      {
        label: "Loja",
        value: "shop",
        description: "Produtos e pedidos"
      },
      {
        label: "Economia",
        value: "economy",
        description: "Moedas e sistemas econômicos"
      },
      {
        label: "IA",
        value: "ai",
        description: "Configurações da inteligência artificial"
      }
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

function ownerPanel() {
  return v2(
    `## ${EMOJIS.config} ZYPhor — Owner Panel\n` +
    `Acesso global restrito.\n\n` +
    `### Gerenciamento\n` +
    `• Estatísticas globais\n` +
    `• Servidores conectados\n` +
    `• Licenças e planos\n` +
    `• Assinaturas e pedidos\n` +
    `• Manutenção global\n` +
    `• Logs e segurança\n\n` +
    `Este painel não concede permissões de gerenciamento dentro dos servidores.`
  );
}

// Envia mensagem normal no canal, sem referência à mensagem original.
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

  return send(
    message,
    v2(
      `## ${EMOJIS.certo} Gojo está online\n` +
      `**Latência:** ${latency}ms\n` +
      `**API Discord:** ${apiLatency}ms`
    )
  );
}

async function handleAI(message, prompt) {
  if (!prompt) {
    return send(
      message,
      v2(`${EMOJIS.alerta} Escreva uma mensagem para conversar com o Gojo.`)
    );
  }

  if (!process.env.GROQ_API_KEY) {
    return send(
      message,
      v2(`${EMOJIS.erro} A chave da IA não está configurada na hospedagem.`)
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
      server
    });

    const answer = typeof result === "string"
      ? result
      : result?.text || "Não consegui responder agora.";

    return send(
      message,
      v2(`## Gojo\n${answer.slice(0, 3500)}`)
    );
  } catch (error) {
    console.error("[GOJO] Erro na IA:", error);

    return send(
      message,
      v2(`${EMOJIS.erro} Não consegui responder agora. Tente novamente.`)
    );
  }
}

async function handleModeration(message, command, args) {
  if (!message.guild || !message.member) return;

  if (!canManage(message.guild, message.member)) {
    return send(
      message,
      v2(`${EMOJIS.erro} Você não tem permissão para gerenciar este servidor.`)
    );
  }

  const target = message.mentions.members.first();

  if (!target && command !== "purge") {
    return send(
      message,
      v2(`${EMOJIS.alerta} Mencione um membro válido.`)
    );
  }

  try {
    if (command === "purge") {
      const amount = Number(args[0]);

      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        throw new Error("Informe uma quantidade entre 1 e 100.");
      }

      const deleted = await moderation.purge(
        message.channel,
        amount,
        message.author
      );

      return send(
        message,
        v2(`${EMOJIS.certo} ${deleted} mensagens removidas.`)
      );
    }

    let reason = "Sem motivo informado.";

    if (command === "timeout") {
      const duration = args[1];
      reason = args.slice(2).join(" ") || "Sem motivo informado.";

      await moderation.timeout(
        message.guild,
        target,
        duration,
        message.author,
        reason
      );
    } else {
      reason = args.slice(1).join(" ") || "Sem motivo informado.";

      if (command === "warn") {
        await moderation.warn(message.guild, target, message.author, reason);
      } else if (command === "kick") {
        await moderation.kick(message.guild, target, message.author, reason);
      } else if (command === "ban") {
        await moderation.ban(message.guild, target, message.author, reason);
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
      v2(`${EMOJIS.certo} Ação de moderação executada.`)
    );
  } catch (error) {
    return send(
      message,
      v2(`${EMOJIS.erro} ${String(error.message || "Erro na moderação.").slice(0, 500)}`)
    );
  }
}

async function handlePrefixMessage(message) {
  if (!message || message.author?.bot) return false;

  const prefix = getPrefix(
    message.guild?.id,
    message.content || ""
  );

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
      await send(
        message,
        v2(`${EMOJIS.erro} Apenas a posse ou o proprietário do servidor pode abrir a configuração.`)
      );
      return true;
    }

    await send(message, configMenu());
    return true;
  }

  if (command === "painel") {
    if (!isOwner(message.author.id)) {
      await send(
        message,
        v2(`${EMOJIS.erro} Você não tem autorização para acessar o Owner Panel.`)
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
  if (!interaction.isStringSelectMenu()) return false;
  if (interaction.customId !== "gojo_config_category") return false;

  const category = interaction.values[0];

  const descriptions = {
    panels: "Gerencie os painéis publicados no servidor.",
    tickets: "Configure categorias, cargos e atendimento dos tickets.",
    verification: "Configure canal, cargo e sistema de verificação.",
    moderation: "Gerencie as opções de moderação.",
    security: "Configure as proteções contra spam, flood e links.",
    welcome: "Configure mensagens de boas-vindas e despedida.",
    giveaways: "Gerencie sorteios e participantes.",
    shop: "Configure produtos, carrinho e pedidos.",
    economy: "Gerencie moedas, loja e economia.",
    ai: "Configure os recursos de IA do Gojo."
  };

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${EMOJIS.config} ${category.toUpperCase()}\n` +
        `${descriptions[category] || "Categoria não encontrada."}\n\n` +
        `Esta categoria ainda precisa ser conectada ao painel funcional do módulo.`
      )
    );

  await interaction.reply({
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container]
  });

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
