const { publicBusiness, aiAvailable, generateWorkspaceText, listModels, connectProvider } = require("../lib/workspace-ai");
const { randomUUID } = require("node:crypto");
const { manageAutomation } = require("../lib/automation");
const { getSupabase, requireUser, sanitizeUser, runGeminiSalesAgent, REPLY_LANGUAGES, ASSET_BUCKET, ASSET_MEDIA, ensurePrivateAssetStorage, selectAssetKit } = require("./_lib");

module.exports = async (req, res) => {
  try {
    const user = await requireUser(req, res, "ai");
    if (!user) return;
    const sb = getSupabase();
    if (req.query.action === "workflows" || String(req.query.action || "").startsWith("workflow_")) {
      return await manageAutomation(req, res, sb, user);
    }

    if (req.method === "POST" && req.query.action === "provider_models") {
      const { provider, apiKey } = req.body || {};
      return res.json({ models: await listModels(user, provider, apiKey) });
    }
    if (req.method === "POST" && req.query.action === "provider_remove") {
      const profile = { ...publicBusiness(user), provider_connection: { provider: "", model: "" } };
      const { data, error } = await sb.from("users").update({ ai_business_profile: profile, ai_enabled: false })
        .eq("id", user.id).select("*").single();
      if (error) throw error;
      return res.json({ user: sanitizeUser(data) });
    }
    if (req.method === "GET") {
      const { data: kits = [], error } = await sb
        .from("asset_kits")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return res.status(200).json({ user: sanitizeUser(user), kits });
    }

    if (req.method === "PUT") {
      const {
        ai_enabled = user.ai_enabled,
        ai_max_questions = user.ai_max_questions ?? 0,
        ai_reply_language = user.ai_reply_language || "auto",
        ai_reply_limit = user.ai_reply_limit ?? 0,
        ai_system_prompt = user.ai_system_prompt ?? "",
        owner_alert_phone = user.owner_alert_phone ?? "",
        fast2sms_api_key = "",
      } = req.body || {};

      const ceiling = Number(ai_max_questions);
      if (!Number.isInteger(ceiling) || ceiling < 0 || ceiling > 8) {
        return res.status(400).json({ error: "Set the optional question limit to 0 through 8." });
      }
      const replyLimit = Number(ai_reply_limit);
      if (!Number.isInteger(replyLimit) || replyLimit < 0 || replyLimit > 50 ||
          typeof ai_reply_language !== "string" || !Object.hasOwn(REPLY_LANGUAGES, ai_reply_language)) {
        return res.status(400).json({ error: "Choose a supported language and an automatic reply limit from 0 to 50." });
      }
      const { business_setup, provider_setup } = req.body || {};
      let profile = user.ai_business_profile;
      if (business_setup !== undefined) {
        if (!business_setup || typeof business_setup !== "object" || Array.isArray(business_setup)) throw new Error("Enter valid business settings.");
        const facts = {};
        for (const [field,limit] of Object.entries({business:700, offerings:4000, questions:5000, working_hours:300, rules:1500, handoff_keywords:500})) {
          const value = business_setup[field] ?? "";
          if (typeof value !== "string" || value.length > limit) throw new Error("One of your business settings is too long.");
          facts[field] = value.trim();
        }
        if (Object.values(facts).some(Boolean)) {
          if (!facts.business) throw new Error("Describe what your business does.");
          const { tone, next_step } = business_setup;
          if (!["professional","warm","casual"].includes(tone) || !["answer","quote","appointment","order"].includes(next_step)) throw new Error("Choose a reply style and goal.");
          profile = { ...profile, ...facts, tone, next_step };
        } else if (publicBusiness(user)) {
          throw new Error("Keep a business description or update it through guided setup.");
        }
      }
      if (provider_setup !== undefined) {
        if (!provider_setup || typeof provider_setup !== "object") throw new Error("Choose an AI provider.");
        profile = { ...profile, provider_connection: await connectProvider(user, provider_setup) };
      }
      if (Boolean(ai_enabled) && !aiAvailable({ ...user, ai_business_profile: profile })) {
        throw new Error("Connect an AI provider before enabling replies.");
      }
      if (user.beta_ends_at && Boolean(ai_enabled) && !publicBusiness({ ai_business_profile: profile }) && !String(ai_system_prompt || "").trim()) {
        return res.status(400).json({ error: "Complete guided setup before enabling automatic replies." });
      }
      const updates = {
        ...(profile !== user.ai_business_profile ? {ai_business_profile:profile} : {}),
        ai_enabled: Boolean(ai_enabled),
        ai_max_questions: ceiling,
        ai_reply_language,
        ai_reply_limit: replyLimit,
        ai_system_prompt: String(ai_system_prompt || "").trim(),
        owner_alert_phone: String(owner_alert_phone || "").trim(),
      };
      if (String(fast2sms_api_key).trim()) {
        updates.fast2sms_api_key = String(fast2sms_api_key).trim();
      }

      const { data: updated, error } = await sb
        .from("users")
        .update(updates)
        .eq("id", user.id)
        .select("*")
        .single();
      if (error) throw error;
      return res.status(200).json({ status: "saved", user: sanitizeUser(updated) });
    }

    if (req.method === "POST" && req.query.action === "onboard") {
      const { answers, enable } = req.body || {};
      const limits = { business: 700, offerings: 1800, questions: 2400, handoff: 1200, materials: 1000 };
      const facts = {};
      for (const [key, limit] of Object.entries(limits)) {
        const answer = answers?.[key] ?? "";
        if (typeof answer !== "string" || answer.trim().length > limit) {
          return res.status(400).json({ error: "One of your answers is too long or invalid." });
        }
        facts[key] = answer.trim();
      }
      if (!facts.business || !facts.offerings || typeof enable !== "boolean") {
        return res.status(400).json({ error: "Describe your business and what you offer." });
      }
      const previous = publicBusiness(user);
      const tone = previous?.tone || "professional";
      const nextStep = previous?.next_step || "answer";
      const { data: updated, error } = await sb.from("users").update({
        ai_business_profile: { ...user.ai_business_profile, ...facts, tone, next_step: nextStep },
        ai_enabled: enable && aiAvailable(user),
      }).eq("id", user.id).select("*").single();
      if (error) throw error;
      return res.status(200).json({ user: sanitizeUser(updated) });
    }

    if (req.method === "POST" && req.query.action === "asset_upload") {
      const { mime, size } = req.body || {};
      const format = Object.hasOwn(ASSET_MEDIA, mime) ? ASSET_MEDIA[mime] : null;
      if (!format || !Number.isSafeInteger(size) || size < 1 || size > format.maxMB * 1024 * 1024) {
        return res.status(400).json({ error: "Use JPG/PNG up to 5 MB, MP4 up to 16 MB, or PDF up to 25 MB." });
      }
      await ensurePrivateAssetStorage(sb);
      const path = `${user.id}/${randomUUID()}.${format.extension}`;
      const { data, error } = await sb.storage.from(ASSET_BUCKET).createSignedUploadUrl(path, { upsert: false });
      if (error) throw error;
      return res.status(200).json({ path, uploadUrl: data.signedUrl });
    }

    // 1-Click AI Suggest Script based on user's business goal
    if (req.method === "POST" && req.query.action === "suggest") {
      const { goal = user.beta_ends_at ? "" : "ChalaDo branded teaching app and social media marketing for educators" } = req.body || {};
      if (typeof goal !== "string" || !goal.trim()) return res.status(400).json({ error: "Describe your business and what the assistant should help with first." });
      if (!aiAvailable(user)) {
        return res.status(503).json({ error: "Connect Gemini or OpenAI in AI Replies." });
      }
      const prompt = `Write a concise, practical system instruction (max 5 lines) for a WhatsApp sales qualifier bot that uses professional English by default and Roman Hindi when the customer uses Hindi or Hinglish for this business: "${goal}". Ask one question only when the conversation needs it. Share a relevant kit as soon as the lead is ready, skip a separate reply when the kit is enough, and stay silent when nothing is needed. Return plain text only.`;
      const suggested = await generateWorkspaceText(user, {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      });
      return res.status(200).json({ suggested_prompt: suggested });
    }

    // Live Dry-Run Test of AI Sales Agent without messaging any real customer
    if (req.method === "POST" && req.query.action === "test") {
      const { message = user.beta_ends_at ? "Hi, can you tell me what you offer?" : "Haan interested hoon, main Physics padhata hoon" } = req.body || {};
      if (!aiAvailable(user)) {
        return res.status(503).json({ error: "Connect Gemini or OpenAI in AI Replies." });
      }
      if (typeof message !== "string" || !message.trim() || message.length > 2000) {
        return res.status(400).json({ error: "Enter a customer message up to 2,000 characters." });
      }
      const { data: kits = [], error: kitsError } = await sb.from("asset_kits").select("*").eq("user_id", user.id);
      if (kitsError) throw kitsError;
      const result = await runGeminiSalesAgent({
        user,
        lead: { name: user.beta_ends_at ? "Test Customer" : "Test Teacher", ai_questions_asked: 1, assets_sent: false },
        history: [{ direction: "incoming", body: String(message) }],
        assetKits: kits,
      });
      if (!result) return res.status(400).json({ error: "The selected model did not return a valid reply." });
      const exactKits = kits.filter(kit => kit.category_name.toLowerCase() === result.detected_category.toLowerCase());
      const brochure = result.send_assets ? selectAssetKit(exactKits, result.detected_category) : null;
      return res.status(200).json({ result: { ...result, send_assets: Boolean(brochure), detected_category: brochure?.category_name || "" } });
    }

    if (req.method === "POST" || req.method === "PATCH") {
      const editing = req.method === "PATCH";
      const kitId = Number(req.query.id);
      let existing = null;
      if (editing) {
        if (!Number.isSafeInteger(kitId) || kitId < 1) return res.status(400).json({ error: "Valid asset kit id required." });
        const { data, error } = await sb.from("asset_kits").select("asset_url, asset_type").eq("id", kitId).eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Kit not found." });
        existing = data;
      }
      const { category_name = "", keywords = "", message_text = "", asset_url = "", asset_type = "document", asset_path = "" } = req.body || {};
      if (!String(category_name).trim()) {
        return res.status(400).json({ error: "Category name (e.g. Physics, UPSC, GPSC) is required." });
      }
      let attachment = String(asset_url).trim();
      let attachmentType = ["document", "image", "video"].includes(asset_type) ? asset_type : "document";
      if (asset_path) {
        const prefix = `${user.id}/`;
        if (attachment || typeof asset_path !== "string" || !asset_path.startsWith(prefix) ||
            !/^[a-f0-9-]{36}\.(jpg|png|mp4|pdf)$/.test(asset_path.slice(prefix.length))) {
          return res.status(400).json({ error: "Choose a local file or a public URL." });
        }
        const { data: file, error } = await sb.storage.from(ASSET_BUCKET).info(asset_path);
        if (error || !file) return res.status(400).json({ error: "File upload is missing. Select the file and try again." });
        const format = Object.hasOwn(ASSET_MEDIA, file.contentType) ? ASSET_MEDIA[file.contentType] : null;
        if (!format || !asset_path.endsWith("." + format.extension) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > format.maxMB * 1024 * 1024) {
          return res.status(400).json({ error: "The uploaded file type or size is not supported." });
        }
        attachment = "storage:" + asset_path;
        attachmentType = format.type;
      } else if (attachment && !/^https?:\/\//i.test(attachment)) {
        return res.status(400).json({ error: "Enter a public HTTP(S) URL or select a file." });
      }
      if (!attachment && !asset_path && existing) {
        attachment = existing.asset_url || "";
        attachmentType = existing.asset_type;
      }
      if (!attachment && !String(message_text).trim()) {
        return res.status(400).json({ error: "Add a brochure file, link, or message." });
      }

      const values = {
          user_id: user.id,
          category_name: String(category_name).trim(),
          keywords: String(keywords || category_name).trim(),
          message_text: String(message_text).trim(),
          asset_url: attachment,
          asset_type: attachmentType,
      };
      const table = sb.from("asset_kits");
      const query = editing ? table.update(values).eq("id", kitId).eq("user_id", user.id) : table.insert(values);
      const { data: kit, error } = await query.select("*").single();
      if (error) throw error;
      return res.status(editing ? 200 : 201).json({ kit });
    }

    if (req.method === "DELETE") {
      const id = Number(req.query.id);
      if (!id) return res.status(400).json({ error: "Asset kit id required." });
      const { error } = await sb.from("asset_kits").delete().eq("id", id).eq("user_id", user.id);
      if (error) throw error;
      return res.status(200).json({ deleted: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    return res.status(err.code === "GEMINI_UNAVAILABLE" ? 503 : 500).json({ error: err.message || "Internal server error" });
  }
};
