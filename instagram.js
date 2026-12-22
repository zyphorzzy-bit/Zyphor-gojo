
const storage = require("./storage");

function getDatabase(guildId) {
  const server = storage.getServer(guildId);

  if (!server.instagram) {
    server.instagram = {
      enabled: true,
      feedChannelId: null,
      submissionChannelId: null,
      approvalRequired: false,
      emojis: { like: "❤️", trash: "🗑️", instagram: "📸", heart: "💗", link: "🔗" },
      posts: []
    };
  }

  server.instagram.submissionChannelId ??= null;
  server.instagram.emojis ||= { like: "❤️", trash: "🗑️", instagram: "📸", heart: "💗", link: "🔗" };

  if (!Array.isArray(server.instagram.posts)) {
    server.instagram.posts = [];
  }

  return server.instagram;
}

const EMOJI_KEYS = ["like", "trash", "instagram", "heart", "link"];

function getEmojiSettings(guildId) {
  const db = getDatabase(guildId);
  return { like: "❤️", trash: "🗑️", instagram: "📸", heart: "💗", link: "🔗", ...(db.emojis || {}) };
}

async function configureEmojiSettings(guildId, changes = {}) {
  const db = getDatabase(guildId);
  for (const [key, value] of Object.entries(changes)) {
    if (!EMOJI_KEYS.includes(key)) continue;
    const emoji = String(value || "").trim();
    if (!emoji || emoji.length > 100) throw new Error("Emoji inválido para " + key + ".");
    db.emojis[key] = emoji;
  }
  await storage.save();
  return getEmojiSettings(guildId);
}

function getPost(guildId, postId) {
  return getDatabase(guildId).posts.find(
    post => post.id === String(postId)
  ) || null;
}

async function createPost(guildId, userId, data = {}) {
  const db = getDatabase(guildId);

  if (!db.enabled) {
    throw new Error("O Instagram do servidor está desativado.");
  }

  const caption = String(data.caption || "").trim();
  const mediaUrl = String(data.mediaUrl || "").trim();

  if (!caption && !mediaUrl) {
    throw new Error("Adicione uma legenda ou mídia.");
  }

  if (caption.length > 2000) {
    throw new Error("A legenda não pode ultrapassar 2000 caracteres.");
  }

  if (mediaUrl) {
    let url;

    try {
      url = new URL(mediaUrl);
    } catch {
      throw new Error("Link de mídia inválido.");
    }

    if (!["https:", "http:"].includes(url.protocol)) {
      throw new Error("Protocolo de mídia inválido.");
    }
  }

  const mediaUrls = Array.isArray(data.mediaUrls)
    ? [...new Set(data.mediaUrls.map(value => String(value || "").trim()).filter(Boolean))].slice(0, 4)
    : (mediaUrl ? [mediaUrl] : []);

  for (const value of mediaUrls) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error("Um dos links de mídia é inválido.");
    }
    if (!["https:", "http:"].includes(parsed.protocol)) {
      throw new Error("Protocolo de mídia inválido.");
    }
  }

  const post = {
    id: `${Date.now()}-${require("crypto").randomBytes(4).toString("hex")}`,
    guildId: String(guildId),
    authorId: String(userId),
    caption,
    mediaUrl: mediaUrls[0] || null,
    mediaUrls,
    likes: [],
    comments: [],
    status: db.approvalRequired ? "pending" : "approved",
    createdAt: Date.now(),
    editedAt: null
  };

  db.posts.unshift(post);
  db.posts = db.posts.slice(0, 2000);

  await storage.save();

  return post;
}

async function approvePost(guildId, postId, moderatorId) {
  const post = getPost(guildId, postId);

  if (!post) throw new Error("Publicação não encontrada.");
  if (post.status !== "pending") {
    throw new Error("Esta publicação já foi analisada.");
  }

  post.status = "approved";
  post.moderatorId = String(moderatorId);
  post.approvedAt = Date.now();

  await storage.save();
  return post;
}

async function editPost(guildId, postId, userId, changes = {}) {
  const post = getPost(guildId, postId);

  if (!post) throw new Error("Publicação não encontrada.");

  if (post.authorId !== String(userId)) {
    throw new Error("Você não é o autor desta publicação.");
  }

  if (changes.caption !== undefined) {
    const caption = String(changes.caption).trim();

    if (caption.length > 2000) {
      throw new Error("Legenda muito longa.");
    }

    post.caption = caption;
  }

  post.editedAt = Date.now();

  await storage.save();
  return post;
}

async function deletePost(guildId, postId, userId, isModerator = false) {
  const db = getDatabase(guildId);
  const index = db.posts.findIndex(
    post => post.id === String(postId)
  );

  if (index === -1) {
    throw new Error("Publicação não encontrada.");
  }

  const post = db.posts[index];

  if (post.authorId !== String(userId) && !isModerator) {
    throw new Error("Você não pode excluir esta publicação.");
  }

  db.posts.splice(index, 1);

  await storage.save();
  return true;
}

async function toggleLike(guildId, postId, userId) {
  const post = getPost(guildId, postId);

  if (!post || post.status !== "approved") {
    throw new Error("Publicação indisponível.");
  }

  const id = String(userId);
  const index = post.likes.indexOf(id);

  if (index >= 0) {
    post.likes.splice(index, 1);
  } else {
    post.likes.push(id);
  }

  await storage.save();

  return {
    liked: index === -1,
    total: post.likes.length
  };
}

async function addComment(guildId, postId, userId, content) {
  const post = getPost(guildId, postId);

  if (!post || post.status !== "approved") {
    throw new Error("Publicação indisponível.");
  }

  const text = String(content || "").trim();

  if (!text || text.length > 1000) {
    throw new Error("Comentário inválido.");
  }

  const comment = {
    id: `${Date.now()}-${require("crypto").randomBytes(3).toString("hex")}`,
    userId: String(userId),
    content: text,
    createdAt: Date.now()
  };

  post.comments.push(comment);

  await storage.save();
  return comment;
}

async function deleteComment(guildId, postId, commentId, userId, isModerator = false) {
  const post = getPost(guildId, postId);

  if (!post) throw new Error("Publicação não encontrada.");

  const index = post.comments.findIndex(
    comment => comment.id === String(commentId)
  );

  if (index === -1) {
    throw new Error("Comentário não encontrado.");
  }

  const comment = post.comments[index];

  if (comment.userId !== String(userId) && !isModerator) {
    throw new Error("Você não pode excluir este comentário.");
  }

  post.comments.splice(index, 1);

  await storage.save();
  return true;
}

function listPosts(guildId, options = {}) {
  const db = getDatabase(guildId);
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 20));

  return db.posts
    .filter(post => {
      if (!options.includePending && post.status !== "approved") {
        return false;
      }

      if (options.userId && post.authorId !== String(options.userId)) {
        return false;
      }

      return true;
    })
    .slice(0, limit);
}

async function configureInstagram(guildId, changes = {}) {
  const db = getDatabase(guildId);

  if (typeof changes.enabled === "boolean") {
    db.enabled = changes.enabled;
  }

  if (typeof changes.approvalRequired === "boolean") {
    db.approvalRequired = changes.approvalRequired;
  }

  if (changes.feedChannelId !== undefined) db.feedChannelId = changes.feedChannelId ? String(changes.feedChannelId) : null;
  if (changes.submissionChannelId !== undefined) db.submissionChannelId = changes.submissionChannelId ? String(changes.submissionChannelId) : null;

  await storage.save();
  return db;
}

function getInstagramStatus(guildId) {
  const db = getDatabase(guildId);

  return {
    enabled: db.enabled,
    approvalRequired: db.approvalRequired,
    feedChannelId: db.feedChannelId,
    submissionChannelId: db.submissionChannelId || null,
    totalPosts: db.posts.length,
    approvedPosts: db.posts.filter(p => p.status === "approved").length,
    pendingPosts: db.posts.filter(p => p.status === "pending").length
  };
}

module.exports = {
  getDatabase,
  getEmojiSettings,
  configureEmojiSettings,
  getPost,
  createPost,
  approvePost,
  editPost,
  deletePost,
  toggleLike,
  addComment,
  deleteComment,
  listPosts,
  configureInstagram,
  getInstagramStatus
};
