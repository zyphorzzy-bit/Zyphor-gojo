
const {
  Client,
  GatewayIntentBits,
  ActivityType,
  Events
} = require("discord.js");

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
    GatewayIntentBits.MessageContent
  ]
});

const STREAMING_URL =
  process.env.STREAMING_URL || "https://www.twitch.tv/discord";

const streamingMessages = [
  "/config",
  "use z.help",
  "ZYPhor • Gojo"
];

let currentStatus = 0;

function updatePresence() {
  if (!client.user) return;

  client.user.setPresence({
    status: "online",
    activities: [
      {
        name: streamingMessages[currentStatus],
        type: ActivityType.Streaming,
        url: STREAMING_URL
      }
    ]
  });

  currentStatus =
    (currentStatus + 1) % streamingMessages.length;
}

client.once(Events.ClientReady, (readyClient) => {
  console.log("--------------------------------");
  console.log(`[GOJO] Online como ${readyClient.user.tag}`);
  console.log(`[GOJO] Servidores: ${readyClient.guilds.cache.size}`);
  console.log("--------------------------------");

  updatePresence();

  const presenceInterval = setInterval(updatePresence, 30000);
  presenceInterval.unref();
});

client.on(Events.GuildCreate, (guild) => {
  console.log(`[GOJO] Entrou no servidor: ${guild.name} (${guild.id})`);
});

client.on(Events.GuildDelete, (guild) => {
  console.log(`[GOJO] Saiu do servidor: ${guild.name} (${guild.id})`);
});

client.on(Events.Warn, (warning) => {
  console.warn("[GOJO] Aviso:", warning);
});

client.on(Events.Error, (error) => {
  console.error("[GOJO] Erro do Discord:", error);
});

process.on("unhandledRejection", (error) => {
  console.error("[GOJO] Erro não tratado:", error);
});

process.on("uncaughtException", (error) => {
  console.error("[GOJO] Exceção não tratada:", error);
});

client.login(TOKEN).catch((error) => {
  console.error("[GOJO] Não foi possível conectar:", error);
  process.exit(1);
});
