
const GROQ_API_KEY = process.env.GROQ_API_KEY;

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "llama-3.3-70b-versatile";

const conversations = new Map();

const SYSTEM_PROMPT = `
Você é Gojo, assistente oficial da ZYPhor.

Personalidade:
- Natural, comunicativo e descontraído.
- Fale português brasileiro.
- Use linguagem informal sem exagerar.
- Evite respostas repetitivas.
- Seja útil, respeitoso e direto.
- Não invente informações sobre servidores ou usuários.
- Não afirme ter executado ações que não executou.
`;

function getConversationKey(guildId, userId) {
  return `${guildId || "dm"}:${userId}`;
}

function getHistory(key) {
  if (!conversations.has(key)) {
    conversations.set(key, [
      {
        role: "system",
        content: SYSTEM_PROMPT
      }
    ]);
  }

  return conversations.get(key);
}

function clearConversation(guildId, userId) {
  conversations.delete(getConversationKey(guildId, userId));
}

function trimHistory(history) {
  const system = history[0];

  const messages = history.slice(1).slice(-20);

  return [system, ...messages];
}

async function chat({
  userId,
  guildId = null,
  message
}) {
  if (!GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY não configurada na hospedagem.");
  }

  if (!userId || typeof message !== "string" || !message.trim()) {
    throw new Error("Mensagem inválida.");
  }

  const key = getConversationKey(guildId, userId);
  const history = getHistory(key);

  history.push({
    role: "user",
    content: message.trim().slice(0, 4000)
  });

  const messages = trimHistory(history);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature: 0.8,
        max_tokens: 700
      }),
      signal: controller.signal
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.error?.message || `Groq retornou HTTP ${response.status}.`
      );
    }

    const answer = result.choices?.[0]?.message?.content?.trim();

    if (!answer) {
      throw new Error("A Groq retornou uma resposta vazia.");
    }

    history.push({
      role: "assistant",
      content: answer
    });

    conversations.set(key, trimHistory(history));

    return answer;
  } catch (error) {
    history.pop();

    if (error.name === "AbortError") {
      throw new Error("A IA demorou demais para responder.");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  chat,
  clearConversation
};
