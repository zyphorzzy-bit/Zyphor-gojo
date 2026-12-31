"use strict";

const {
  Client,
  GatewayIntentBits,
  Partials,
  ActivityType,
  Events,
  REST,
  Routes,
  MessageFlags,
  ContainerBuilder,
  TextDisplayBuilder
} = require("discord.js");

const config = require("./config");
const storage = require("./storage");
const EMOJIS = require("./emojis");
const commands = require("./commands");
const eventModule = require("./events");
const giveaways = require("./giveaways");
const tickets = require("./tickets");
const reports = require("./reports");
const verification = require("./verification");
const shop = require("./shop");
const api = require("./api");

const TOKEN = process.env.DISCORD_TOKEN;

if (!TOKEN) {
  console.error("[GOJO] DISCORD_TOKEN não foi configurado.");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel, Partials.Message]
});

global.client = client;

const statusMessages = [
  "✦ ZYPhor • Gojo",
  "z.help  |  central de comandos",
  "🎫 Tickets • Verificação • Suporte",
  "⚖️ Tribunal / Proxy",
  "🔊 Música e diversão",
  "🛡️ Proteção e moderação",
  "✨ Seu servidor, mais completo",
  "📡 Comunidade ZYPhor"
];

let statusIndex = 0;
let presenceCycleIndex = 0;
let presenceInterval = null;
let apiServer = null;
let shuttingDown = false;
let rankResetInterval = null;

function updatePresence() {
  if (!client.user) return;

  const streamingUrl = config.CONFIG.streaming?.url;
  const canStream =
    config.CONFIG.streaming?.enabled &&
    config.isValidStreamingUrl(streamingUrl);

  // Alterna atividades para o perfil não ficar preso em um único status.
  // A cada quatro atualizações, mostra o status roxo de streaming; nas demais,
  // apresenta mensagens curtas e variadas sobre os recursos do Gojo.
  const showStreaming = canStream && presenceCycleIndex % 4 === 3;
  const activity = showStreaming
    ? { name: "ZYPhor • Gojo", type: ActivityType.Streaming, url: streamingUrl }
    : { name: statusMessages[statusIndex], type: ActivityType.Playing };

  presenceCycleIndex = (presenceCycleIndex + 1) % 4;

  client.user.setPresence({
    status: "online",
    activities: [activity]
  });

  statusIndex = (statusIndex + 1) % statusMessages.length;
}

async function startDashboardApi() {
  if (apiServer) return;

  const port = Number(
    process.env.DASHBOARD_API_PORT ||
    process.env.PORT
  );

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.warn(
      "[ZYPhor API] Porta não configurada. API não iniciada."
    );
    return;
  }

  try {
    const result = await api.startApiServer(client, {
      port
    });

    apiServer = result.server;

    console.log(
      `[ZYPhor API] API disponível na porta ${result.port}.`
    );
  } catch (error) {
    console.error(
      "[ZYPhor API] Falha ao iniciar a API:",
      error
    );
  }
}

async function registerSlashCommands() {
  if (!client.user) return;

  const rest = new REST({ version: "10" }).setToken(TOKEN);

  try {
    await rest.put(
      Routes.applicationCommands(client.user.id),
      {
        body: commands.slashCommands
      }
    );

    console.log("[GOJO] Comandos slash registrados.");
  } catch (error) {
    console.error(
      "[GOJO] Erro ao registrar comandos slash:",
      error
    );
  }
}

function interactionErrorMessage() {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "## " + EMOJIS.alerta + " Erro ao executar\n" +
        "Ocorreu um erro ao processar essa interação. " +
        "Tente novamente."
      )
    );

  return {
    flags:
      MessageFlags.IsComponentsV2 |
      MessageFlags.Ephemeral,
    components: [container],
    allowedMentions: { parse: [] }
  };
}

async function handleInteraction(interaction) {
  try {
    if (await require("./social").handleInteraction(interaction)) return;

    if (await reports.handleInteraction(interaction)) return;

    if (await tickets.handleTicketInteraction(interaction)) {
      return;
    }

    if (await verification.handleInteraction(interaction)) {
      return;
    }

    if (await giveaways.handleInteraction(interaction)) {
      return;
    }

    if (await shop.handleInteraction(interaction)) {
      return;
    }
    if (await require("./music").handleInteraction(interaction)) {
      return;
    }

    if (await commands.handleSlashInteraction(interaction)) {
      return;
    }

    if (await commands.handleConfigInteraction(interaction)) {
      return;
    }
  } catch (error) {
    console.error(
      "[GOJO] Erro na interação:",
      error
    );

    if (!interaction.isRepliable()) return;

    const response = interactionErrorMessage();

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(response).catch(() => null);
    } else {
      await interaction.reply(response).catch(() => null);
    }
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`[GOJO] Encerrando por ${signal}...`);

  if (presenceInterval) {
    clearInterval(presenceInterval);
    presenceInterval = null;
  }

  if (apiServer) {
    await new Promise(resolve => {
      apiServer.close(error => {
        if (error) {
          console.error(
            "[ZYPhor API] Erro ao encerrar API:",
            error
          );
        }

        resolve();
      });
    });

    apiServer = null;
  }

  try {
    await storage.save();
  } catch (error) {
    console.error("[GOJO] Erro ao salvar dados:", error);
  }

  client.destroy();

  console.log("[GOJO] Encerrado.");
  process.exit(0);
}

async function start() {
  try {
    storage.load();

    const savedStreaming = storage.getData().global?.settings?.streaming;
    const savedUrl = String(savedStreaming?.url || config.CONFIG.streaming.url);
    const streamingUrl = config.isValidStreamingUrl(savedUrl) ? savedUrl : "https://www.twitch.tv/discord";
    const streamingInterval = Math.max(15, Math.min(300, Number(savedStreaming?.interval) || 30));
    config.CONFIG.streaming = {
      enabled: savedStreaming?.enabled === false ? false : true,
      url: streamingUrl,
      interval: streamingInterval * 1000
    };
    if (!savedStreaming || !config.isValidStreamingUrl(String(savedStreaming.url || ""))) {
      storage.getData().global.settings.streaming = { enabled: true, url: streamingUrl, interval: streamingInterval };
      await storage.save();
    }

    console.log("[GOJO] Dados carregados.");

    eventModule.registerEvents(client);

    client.on("gojoPrefixMessage", async message => {
      try {
        await commands.handlePrefixMessage(message);
      } catch (error) {
        console.error(
          "[GOJO] Erro no comando por prefixo:",
          error
        );
      }
    });

    client.on("gojoInteraction", handleInteraction);

    client.on("gojoStreamingUpdated", () => {
      if (!client.user) return;
      updatePresence();
      if (presenceInterval) clearInterval(presenceInterval);
      presenceInterval = setInterval(updatePresence, Math.max(15000, Number(config.CONFIG.streaming.interval) || 30000));
      presenceInterval.unref?.();
    });

    client.on(Events.GuildCreate, async guild => {
      try {
        const owner = require("./owner");
        if (owner.getGlobalSetting("automaticLogSetup", false) !== true) return;
        const logs = require("./logs");
        await logs.configure(guild.id, { enabled: true });
        await logs.setupGuild(guild);
        console.log("[GOJO LOGS] Central criada no novo servidor " + guild.id + " por configuração global do Owner.");
      } catch (error) {
        console.error("[GOJO LOGS] Falha ao configurar logs no novo servidor:", error);
      }
    });

    client.once(Events.ClientReady, async readyClient => {
      console.log("--------------------------------");
      console.log(`[GOJO] Online como ${readyClient.user.tag}`);
      console.log(`[GOJO] Servidores: ${readyClient.guilds.cache.size}`);
      console.log(`[GOJO] Versão: ${config.CONFIG.version}`);
      console.log("--------------------------------");

      updatePresence();

      const progression = require("./progression");
      const refreshRankPeriods = async () => {
        for (const guild of readyClient.guilds.cache.values()) {
          await progression.applyRankResets(guild.id).catch(error => console.error("[GOJO RANKINGS] Falha ao aplicar reset:", guild.id, error));
        }
      };
      await refreshRankPeriods();
      if (rankResetInterval) clearInterval(rankResetInterval);
      rankResetInterval = setInterval(() => { void refreshRankPeriods(); }, 60 * 60 * 1000);
      rankResetInterval.unref?.();

      for (const guild of readyClient.guilds.cache.values()) {
        await progression.resetCallSessions(guild.id).catch(error => console.error("[GOJO RANK CALLS] Falha ao reiniciar sessões:", guild.id, error));
        for (const state of guild.voiceStates.cache.values()) {
          const member = state.member;
          if (!member || member.user?.bot || !state.channelId || state.selfMute || state.selfDeaf || state.serverMute || state.serverDeaf) continue;
          await progression.startCall(guild.id, member.id, Date.now()).catch(error => console.error("[GOJO RANK CALLS] Falha ao retomar sessão:", guild.id, member.id, error));
        }
      }

      if (presenceInterval) {
        clearInterval(presenceInterval);
      }

      presenceInterval = setInterval(
        updatePresence,
        Math.max(
          15000,
          Number(config.CONFIG.streaming.interval) || 30000
        )
      );

      presenceInterval.unref?.();

      await startDashboardApi();
      await registerSlashCommands();

      // O Owner Panel controla apenas a criação automática em novos servidores; nunca faz varredura em massa.
    });

    await client.login(TOKEN);
  } catch (error) {
    console.error("[GOJO] Falha ao iniciar:", error);

    try {
      await storage.save();
    } catch (saveError) {
      console.error("[GOJO] Falha ao salvar dados:", saveError);
    }

    process.exit(1);
  }
}

client.on(Events.Warn, warning => {
  console.warn("[GOJO] Aviso:", warning);
});

client.on(Events.Error, error => {
  console.error("[GOJO] Erro do Discord:", error);
});

process.on("unhandledRejection", error => {
  console.error("[GOJO] Erro não tratado:", error);
});

process.on("uncaughtException", error => {
  console.error("[GOJO] Exceção não tratada:", error);
});

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

start();
