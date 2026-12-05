const { readBusinessProfile, updateProfilePicture } = require("../lib/meta-business-profile");
const { getSupabase, requireUser, sanitizeUser, verifyMetaCredentials } = require("./_lib");

const META_LIMITS = { TIER_50: 50, TIER_250: 250, TIER_2K: 2000, TIER_10K: 10000, TIER_100K: 100000 };

module.exports = async (req, res) => {
  try {
    const readingLimits = req.method === "GET" && req.query.action === "limits";
    const user = await requireUser(req, res, readingLimits ? "meta_limits" : "meta");
    if (!user) return;
    if (readingLimits) {
      if (!user.whatsapp_token || !/^\d{1,30}$/.test(user.waba_id || "")) return res.json({ status: "unconfigured" });
      const url = `https://graph.facebook.com/v27.0/${user.waba_id}?fields=whatsapp_business_manager_messaging_limit`;
      try {
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${user.whatsapp_token}` },
          signal: AbortSignal.timeout(5000),
        });
        const tier = response.ok ? (await response.json()).whatsapp_business_manager_messaging_limit : null;
        if (tier === "TIER_UNLIMITED") return res.json({ status: "unlimited" });
        if (typeof tier === "string" && Object.hasOwn(META_LIMITS, tier)) return res.json({ status: "limited", recipients: META_LIMITS[tier] });
        if (tier === "UNTIERED") return res.json({ status: "untiered" });
      } catch {}
      return res.json({ status: "unavailable" });
    }

    if (req.query.action === "business_profile") {
      res.setHeader("Cache-Control", "private, no-store");
      if (req.method === "GET") return res.json({ profile: await readBusinessProfile(user) });
      if (req.method === "POST") {
        await updateProfilePicture(user, req.body || {});
        return res.json({ status: "published" });
      }
      return res.status(405).json({ error: "Method not allowed." });
    }

    if (req.method !== "PUT") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const { whatsapp_token = "", phone_number_id = "", meta_app_secret = "", waba_id = "", verify_token = "", graph_version = "v21.0" } = req.body || {};
    const finalToken = String(whatsapp_token).trim() || user.whatsapp_token || "";
    const finalPhoneId = String(phone_number_id).trim();
    const finalVerify = String(verify_token).trim() || user.verify_token;
    const finalVersion = String(graph_version).trim() || "v21.0";
    const finalSecret = String(meta_app_secret).trim() || user.meta_app_secret || "";
    const finalWaba = String(waba_id).trim() || user.waba_id || "";

    if (!/^v\d{1,3}\.\d{1,3}$/.test(finalVersion) || !/^\d{1,30}$/.test(finalPhoneId) ||
        (waba_id && !/^\d{1,30}$/.test(String(waba_id).trim()))) {
      return res.status(400).json({ error: "Invalid Meta identifiers or Graph API version." });
    }
    if (!finalToken || !finalPhoneId) {
      return res.status(400).json({ error: "Both Meta WhatsApp Access Token and Phone Number ID are required." });
    }
    if (user.beta_ends_at && (!finalSecret || !finalWaba)) {
      return res.status(400).json({ error: "Enter the Meta App Secret and WABA ID so incoming messages and templates can work." });
    }

    // Verify live against Meta Graph API before saving so user gets instant feedback
    const metaInfo = await verifyMetaCredentials(finalToken, finalPhoneId, finalVersion);

    const sb = getSupabase();
    const { data: updated, error } = await sb
      .from("users")
      .update({
        whatsapp_token: finalToken,
        meta_app_secret: finalSecret,
        phone_number_id: finalPhoneId,
        waba_id: finalWaba,
        verify_token: finalVerify,
        graph_version: finalVersion,
        connected_phone: metaInfo.display_phone_number || finalPhoneId,
      })
      .eq("id", user.id)
      .select("*")
      .single();

    if (error?.code === "23505") {
      return res.status(409).json({ error: "This WhatsApp number is already connected to another workspace. Use that workspace or a different number." });
    }
    if (error) throw error;

    return res.status(200).json({
      status: "connected",
      meta_info: metaInfo,
      user: sanitizeUser(updated),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || "Meta verification failed" });
  }
};
