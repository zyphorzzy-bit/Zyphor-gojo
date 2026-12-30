"use strict";

const { createCanvas, loadImage } = require("@napi-rs/canvas");

function rounded(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function fitText(ctx, value, maxWidth) {
  let text = String(value ?? "");
  while (text.length > 3 && ctx.measureText(text).width > maxWidth) text = text.slice(0, -2) + "…";
  return text;
}

async function createRankingImage(guild, kind, title, rankedUsers, settings = {}) {
  const width = 1200;
  const rowHeight = 104;
  const headerHeight = 230;
  const users = Array.isArray(rankedUsers) ? rankedUsers.slice(0, 10) : [];
  const height = headerHeight + Math.max(users.length, 1) * rowHeight + 54;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const accent = /^#[0-9a-f]{6}$/i.test(settings.photoAccent || "") ? settings.photoAccent : "#9b87f5";
  const bg = "#090a0f";
  const panel = "#151720";
  const foreground = "#f7f7fb";
  const muted = "#969aaa";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width - 100, 30, 10, width - 100, 30, 650);
  glow.addColorStop(0, accent + "38");
  glow.addColorStop(1, "#090a0f00");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, 260);

  rounded(ctx, 42, 38, width - 84, 150, 26, "#171923");
  rounded(ctx, 42, 38, 8, 150, 4, accent);
  ctx.fillStyle = muted;
  ctx.font = "600 17px sans-serif";
  ctx.fillText("ZYPhor GOJO  /  RANKING DO SERVIDOR", 78, 78);
  ctx.fillStyle = foreground;
  ctx.font = "bold 48px sans-serif";
  ctx.fillText(fitText(ctx, title || "Ranking", 1000), 76, 137);
  ctx.fillStyle = muted;
  ctx.font = "20px sans-serif";
  ctx.fillText(fitText(ctx, guild.name, 1000), 80, 166);

  for (let i = 0; i < Math.max(users.length, 1); i++) {
    const y = headerHeight + i * rowHeight;
    const item = users[i];
    const isTop = i < 3;
    rounded(ctx, 42, y, width - 84, 86, 18, isTop ? "#1b1d29" : panel);
    if (isTop) rounded(ctx, 42, y, 5, 86, 3, accent);
    if (!item) {
      ctx.fillStyle = foreground;
      ctx.font = "23px sans-serif";
      ctx.fillText("Ainda não há participantes registrados.", 78, y + 51);
      break;
    }
    const member = await guild.members.fetch(item.userId).catch(() => null);
    const rankColor = i === 0 ? "#f4c96b" : i === 1 ? "#c5cbd8" : i === 2 ? "#d69a70" : accent;
    rounded(ctx, 64, y + 19, 48, 48, 14, "#252837");
    ctx.fillStyle = rankColor;
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1).padStart(2, "0"), 88, y + 50);
    ctx.textAlign = "left";
    if (settings.showAvatars !== false && member) {
      try {
        const avatar = await loadImage(member.displayAvatarURL({ extension: "png", size: 96 }));
        ctx.save();
        ctx.beginPath();
        ctx.arc(151, y + 43, 27, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatar, 124, y + 16, 54, 54);
        ctx.restore();
      } catch {}
    }
    const nameX = settings.showAvatars === false ? 132 : 195;
    ctx.fillStyle = foreground;
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(fitText(ctx, member?.displayName || "Membro", 510), nameX, y + 39);
    let value = "";
    let detail = "";
    if (kind === "economy") {
      value = Math.max(0, Number(item.balance) || 0).toLocaleString("pt-BR") + " ZCoins";
      detail = "SALDO";
    } else if (kind === "messages") {
      value = Number(item.messages || 0).toLocaleString("pt-BR") + " mensagens";
      detail = Number(item.totalXp || 0).toLocaleString("pt-BR") + " XP";
    } else {
      const minutes = Math.floor(Number(item.totalMs || 0) / 60000);
      value = Math.floor(minutes / 60) + "h " + (minutes % 60) + "min";
      detail = "TEMPO EM CHAMADAS";
    }
    ctx.textAlign = "right";
    ctx.fillStyle = muted;
    ctx.font = "600 13px sans-serif";
    if (settings.showValues !== false) ctx.fillText(detail, width - 78, y + 32);
    ctx.fillStyle = foreground;
    ctx.font = "bold 23px sans-serif";
    if (settings.showValues !== false) ctx.fillText(fitText(ctx, value, 350), width - 78, y + 61);
    ctx.textAlign = "left";
    if (settings.showBadges !== false && i < 3) {
      ctx.fillStyle = rankColor;
      ctx.font = "bold 12px sans-serif";
      ctx.fillText(["1º LUGAR", "2º LUGAR", "3º LUGAR"][i], nameX, y + 66);
    }
  }

  ctx.fillStyle = "#777b8b";
  ctx.font = "15px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("ZYPhor Gojo  •  Ranking automático", width / 2, height - 20);
  return await canvas.encode("png");
}

module.exports = { createRankingImage };