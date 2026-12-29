"use strict";

const { AttachmentBuilder } = require("discord.js");

const API_URL = "https://voicehue.com/v1/audio/speech";
const DEFAULT_VOICE_ID = "vh-s3-ptbr-beatriz";
const MAX_INPUT = 4500;
const TIMEOUT_MS = 45000;

function isConfigured() {
  return Boolean(process.env.VOICEHUE_API_KEY);
}

async function synthesize(text, voiceId = DEFAULT_VOICE_ID) {
  const apiKey = process.env.VOICEHUE_API_KEY;
  if (!apiKey) return null;

  const input = String(text || "").trim().slice(0, MAX_INPUT);
  if (!input) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "voicehue-tts",
        voice: [DEFAULT_VOICE_ID, "vh-s3-ptbr-rafael"].includes(String(voiceId || "")) ? String(voiceId) : DEFAULT_VOICE_ID,
        input,
        response_format: "mp3",
        speed: 1.05
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({}));
      const detail = errorBody.error?.message || errorBody.error?.code || `HTTP ${response.status}`;
      throw new Error(`VoiceHue: ${detail}`);
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("audio/")) {
      throw new Error("VoiceHue não retornou um arquivo de áudio.");
    }

    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length) throw new Error("VoiceHue retornou um áudio vazio.");

    return new AttachmentBuilder(audio, {
      name: "resposta.mp3",
      description: "Resposta em áudio"
    });
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { isConfigured, synthesize, DEFAULT_VOICE_ID };
