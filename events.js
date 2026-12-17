
const { Events } = require("discord.js");

const welcome = require("./welcome");

function registerEvents(client) {
  client.on(Events.GuildMemberAdd, async (member) => {
    console.log(
      `[GOJO] Novo membro: ${member.user.tag} | ${member.guild.name}`
    );

    await welcome.sendWelcome(member).catch(error => {
      console.error("[GOJO] Erro no Welcome:", error);
    });
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    console.log(
      `[GOJO] Membro saiu: ${member.user.tag} | ${member.guild.name}`
    );

    await welcome.sendGoodbye(member).catch(error => {
      console.error("[GOJO] Erro na despedida:", error);
    });
  });

  client.on(Events.GuildCreate, (guild) => {
    console.log(
      `[GOJO] Adicionado ao servidor: ${guild.name} (${guild.id})`
    );
  });

  client.on(Events.GuildDelete, (guild) => {
    console.log(
      `[GOJO] Removido do servidor: ${guild.name} (${guild.id})`
    );
  });

  client.on(Events.Warn, (warning) => {
    console.warn("[GOJO] Aviso:", warning);
  });

  client.on(Events.Error, (error) => {
    console.error("[GOJO] Erro:", error);
  });
}

module.exports = { registerEvents };
