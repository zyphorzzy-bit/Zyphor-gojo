"use strict";

const { createCanvas, loadImage } = require("@napi-rs/canvas");

async function createRankingImage(guild, kind, title, rankedUsers, settings) {
  const width = 1100, rowHeight = 88, headerHeight = 180;
  const canvas = createCanvas(width, Math.max(340, headerHeight + Math.max(rankedUsers.length, 1) * rowHeight + 36));
  const ctx = canvas.getContext("2d");
  const bg = settings.photoBackground || "#171923";
  const accent = settings.photoAccent || "#8b5cf6";
  ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (settings.photoStyle === "gradient") {
    const gradient = ctx.createLinearGradient(0, 0, width, canvas.height);
    gradient.addColorStop(0, accent); gradient.addColorStop(1, bg);
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, canvas.height);
  }
  if (settings.photoStyle === "minimal") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, canvas.height); }
  const foreground = settings.photoStyle === "minimal" ? "#171923" : "#ffffff";
  const muted = settings.photoStyle === "minimal" ? "#475569" : "#cbd5e1";
  ctx.fillStyle = accent; ctx.fillRect(0, 0, width, 10);
  ctx.fillStyle = foreground; ctx.font = "bold 46px sans-serif"; ctx.fillText(title, 55, 78);
  ctx.fillStyle = muted; ctx.font = "23px sans-serif"; ctx.fillText(guild.name + " - ZYPhor Gojo", 58, 122);
  for (let i = 0; i < Math.max(rankedUsers.length, 1); i++) {
    const y = headerHeight + i * rowHeight;
    ctx.fillStyle = settings.photoStyle === "minimal" ? (i % 2 ? "#f1f5f9" : "#e2e8f0") : (i % 2 ? "rgba(255,255,255,.04)" : "rgba(255,255,255,.09)");
    ctx.fillRect(40, y, width - 80, 72);
    const item = rankedUsers[i];
    if (!item) { ctx.fillStyle = foreground; ctx.font = "24px sans-serif"; ctx.fillText("Ainda não há participantes registrados.", 70, y + 44); break; }
    const member = await guild.members.fetch(item.userId).catch(() => null);
    if (settings.showAvatars !== false && member) {
      try {
        const avatar = await loadImage(member.displayAvatarURL({ extension: "png", size: 96 }));
        ctx.save(); ctx.beginPath(); ctx.arc(82, y + 36, 25, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(avatar, 57, y + 11, 50, 50); ctx.restore();
      } catch {}
    }
    ctx.fillStyle = accent; ctx.font = "bold 21px sans-serif";
    ctx.fillText(["1.", "2.", "3."][i] || String(i + 1) + ".", 125, y + 43);
    ctx.fillStyle = foreground; ctx.font = "bold 24px sans-serif";
    ctx.fillText((member?.displayName || "Membro").slice(0, 26), 195, y + 34);
    let value = "", detail = "";
    if (kind === "economy") { value = Math.max(0, Number(item.balance) || 0).toLocaleString("pt-BR") + " ZCoins"; detail = "Saldo no período"; }
    else if (kind === "messages") { value = Number(item.messages || 0).toLocaleString("pt-BR") + " mensagens"; detail = Number(item.totalXp || 0).toLocaleString("pt-BR") + " XP"; }
    else { const minutes = Math.floor(Number(item.totalMs || 0) / 60000); value = Math.floor(minutes / 60) + "h " + (minutes % 60) + "min"; detail = "Tempo em chamadas"; }
    ctx.fillStyle = muted; ctx.font = "18px sans-serif";
    if (settings.showValues !== false) ctx.fillText(detail, 195, y + 59);
    ctx.textAlign = "right"; ctx.fillStyle = foreground; ctx.font = "bold 23px sans-serif";
    ctx.fillText(value, width - 76, y + 47); ctx.textAlign = "left";
    if (settings.showBadges !== false && i < 3) {
      ctx.fillStyle = accent; ctx.font = "bold 12px sans-serif";
      ctx.fillText(["1o LUGAR", "2o LUGAR", "3o LUGAR"][i], 195, y + 76);
    }
  }
  return await canvas.encode("png");
}

module.exports = { createRankingImage };
