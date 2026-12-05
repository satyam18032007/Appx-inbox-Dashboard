const {createCipheriv, createDecipheriv, hkdfSync, randomBytes} = require("node:crypto");

const endpoints = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/models",
  openai: "https://api.openai.com/v1/models",
};

function publicBusiness(user) {
  if (!user.ai_business_profile) return null;
  const { provider_connection, ...facts } = user.ai_business_profile;
  return Object.keys(facts).length ? facts : null;
}

function connection(user) {
  return user.ai_business_profile?.provider_connection;
}

function publicConnection(user) {
  const saved = connection(user);
  return saved ? { provider: saved.provider, model: saved.model, connected: Boolean(saved.secret) } : null;
}

function aiAvailable(user) {
  const saved = connection(user);
  return saved ? Boolean(saved.secret) : Boolean(process.env.GEMINI_API_KEY?.trim());
}

function cipherKey() {
  const secret = process.env.APPX_AI_KEY_ENCRYPTION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("AI credential storage is unavailable.");
  return hkdfSync("sha256", secret, "appx-ai-v1", "workspace provider credentials", 32);
}

function seal(user, key, provider) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  cipher.setAAD(Buffer.from(user.id + ":" + provider));
  const encrypted = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function reveal(user, saved) {
  try {
    const value = Buffer.from(saved.secret, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), value.subarray(0,12));
    decipher.setAAD(Buffer.from(user.id + ":" + saved.provider));
    decipher.setAuthTag(value.subarray(12,28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Reconnect the workspace AI key in AI Replies.");
  }
}

function credentials(user, provider, candidate) {
  if (!Object.hasOwn(endpoints, provider)) throw new Error("Choose Gemini or OpenAI.");
  if (candidate !== undefined && typeof candidate !== "string") throw new Error("Enter a valid provider API key.");
  const key = candidate?.trim();
  if (key) {
    if (!/^[!-~]{12,512}$/.test(key)) throw new Error("Enter a valid provider API key.");
    return key;
  }
  const saved = connection(user);
  if (saved?.provider === provider && saved.secret) return reveal(user, saved);
  throw new Error("Enter the API key for this provider.");
}

function headers(provider, key) {
  return { "Content-Type": "application/json", ...(provider === "gemini"
    ? { "x-goog-api-key": key } : { Authorization: "Bearer " + key }) };
}

async function providerRequest(url, provider, key, body) {
  let response;
  try {
    response = await fetch(url, {
      headers: headers(provider, key), signal: AbortSignal.timeout(12000),
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error("AI provider could not be reached.");
  }
  if (!response.ok) {
    const reason = response.status === 429 ? " Check your provider quota or billing."
      : [401,403].includes(response.status) ? " Check the API key and its permissions." : "";
    throw new Error("AI provider rejected the request (" + response.status + ")." + reason);
  }
  return response.json().catch(() => { throw new Error("AI provider returned an invalid response."); });
}

const modelName = /^[a-zA-Z0-9._-]{1,120}$/;
async function listModels(user, provider, candidate) {
  const key = credentials(user, provider, candidate);
  const models = [];
  let next;
  let pages = 0;
  do {
    const url = new URL(endpoints[provider]);
    if (provider === "gemini") {
      url.searchParams.set("pageSize","100");
      if (next) url.searchParams.set("pageToken", next);
    }
    const data = await providerRequest(url, provider, key);
    const choices = provider === "gemini"
      ? (data.models || []).filter(item => item.supportedGenerationMethods?.includes("generateContent"))
          .map(item => item.name?.replace(/^models\//,"")).filter(id => /^gemini-/.test(id || ""))
      : (data.data || []).map(item => item.id).filter(id => /^(gpt-|o[1-9])/.test(id || ""));
    models.push(...choices.filter(id => modelName.test(id) && !/audio|realtime|transcri|embedding|image|tts|computer-use|moderation|live|search|deep-research|codex|instruct/i.test(id)));
    next = provider === "gemini" ? data.nextPageToken : null;
  } while (next && ++pages < 3);
  return [...new Set(models)].sort((a,b) => b.localeCompare(a, undefined, {numeric:true}));
}

async function connectProvider(user, { provider, model, apiKey }) {
  const key = credentials(user, provider, apiKey);
  if (typeof model !== "string" || !(await listModels(user, provider, key)).includes(model)) throw new Error("Choose a reply model available to this API key.");
  return { provider, model, secret: seal(user, key, provider) };
}

async function generateWorkspaceText(user, request) {
  const saved = connection(user);
  if (!saved) {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw new Error("Connect an AI provider in AI Replies.");
    return require("../api/_lib").generateGeminiText(key, request);
  }
  if (!saved.secret) throw new Error("Connect an AI provider in AI Replies.");
  const { provider, model } = saved;
  const key = reveal(user, saved);
  let text;
  if (provider === "gemini") {
    const data = await providerRequest(endpoints.gemini + "/" + encodeURIComponent(model) + ":generateContent", provider, key, request);
    text = data.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text || "").join("");
  } else {
    const parts = request.contents.flatMap(message => message.parts);
    const input = parts.map(part => part.text || (part.inlineData ? "[Audio is unavailable for this model. Ask the customer to send the details as text.]" : "")).filter(Boolean).join("\n");
    const data = await providerRequest("https://api.openai.com/v1/responses", provider, key, {
      model, input,
      instructions: request.systemInstruction?.parts?.map(part => part.text).join("\n"),
      store: false,
      ...(request.generationConfig?.responseMimeType === "application/json" ? { text: { format: { type: "json_object" } } } : {}),
    });
    text = data.output?.flatMap(item => item.content || []).filter(item => item.type === "output_text").map(item => item.text).join("");
  }
  if (!text?.trim()) throw new Error("The selected AI model did not return a reply.");
  return text.trim();
}

module.exports = { publicBusiness, publicConnection, aiAvailable, listModels, connectProvider, generateWorkspaceText };
