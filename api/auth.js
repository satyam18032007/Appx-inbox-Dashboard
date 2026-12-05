const { accountInfo, supportInfo, upgradeInfo, submitPayment, httpsUrl } = require("../lib/account-tools");
const crypto = require("crypto");
const { getSupabase, hashPassword, verifyPassword, requireUser, getAuthToken, createSessionToken, sessionDigest, setSessionCookie, sameOrigin, sanitizeUser } = require("./_lib");

module.exports = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const sb = getSupabase();

    if (req.method === "GET") {
      if (req.query.action === "account_tools") {
        const self = await requireUser(req, res);
        if (!self) return;
        const ownWorkspace = !req.headers["x-appx-workspace"] || req.headers["x-appx-workspace"] === self.id;
        return res.json({ account: accountInfo(self), support: supportInfo(), ...(ownWorkspace && req.query.section === "upgrade" ? {upgrade:await upgradeInfo(sb,self)} : {}) });
      }
      const user = await requireUser(req, res, "auth");
      if (!user) return;
      return res.status(200).json({ user: sanitizeUser(user) });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    if (!sameOrigin(req)) return res.status(403).json({ error: "Invalid request origin." });
    const action = req.query.action || (req.body && req.body.action) || "login";

    if (["account_profile","change_password","payment_proof"].includes(action)) {
      const user = await requireUser(req, res, undefined, { allowExpired:true });
      if (!user) return;
      if (action === "account_profile") {
        const {name, phone="", website=""} = req.body || {};
        const safePhone = typeof phone === "string" ? phone.trim().replace(/[\s()-]/g,"") : null;
        const safeWebsite = typeof website === "string" && website.length <= 350 ? website.trim() : null;
        if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
            safePhone === null || (safePhone && !/^\+?[1-9]\d{9,14}$/.test(safePhone)) ||
            safeWebsite === null || (safeWebsite && !httpsUrl(safeWebsite))) {
          return res.status(400).json({error:"Enter a name, a valid phone number, and an HTTPS website if supplied."});
        }
        const details = { phone:safePhone, website:safeWebsite ? httpsUrl(safeWebsite) : "" };
        const {data,error} = await sb.from("users").update({name:name.trim(),workspace_preferences:{...user.workspace_preferences,account:details}})
          .eq("id",user.id).eq("workspace_preferences",JSON.stringify(user.workspace_preferences || {})).select("*").maybeSingle();
        if (error) throw error;
        if (!data) return res.status(409).json({error:"Profile settings changed. Reload Profile and try again."});
        return res.json({account:accountInfo(data)});
      }
      if (action === "payment_proof") {
        if (req.headers["x-appx-workspace"] && req.headers["x-appx-workspace"] !== user.id) return res.status(403).json({error:"Open your own workspace to upgrade."});
        try { return res.status(201).json({pending:await submitPayment(sb,user,req.body || {})}); }
        catch (err) { return res.status(400).json({error:err.message}); }
      }
      const { currentPassword, newPassword } = req.body || {};
      if (typeof currentPassword !== "string" || currentPassword.length > 256 || typeof newPassword !== "string" ||
          newPassword.length < 6 || newPassword.length > 256 || currentPassword === newPassword) {
        return res.status(400).json({error:"Choose a different password of 6 to 256 characters."});
      }
      const {data:permitted,error:rateError} = await sb.rpc("appx_allow_auth_request",{ p_key:sessionDigest("change-password:" + user.id) });
      if (rateError) throw rateError;
      if (!permitted) return res.status(429).json({error:"Too many attempts. Try again later."});
      if (!verifyPassword(currentPassword,user.password_hash)) return res.status(400).json({error:"Current password is incorrect."});
      const {data:updated,error} = await sb.from("users").update({password_hash:hashPassword(newPassword)})
        .eq("id",user.id).eq("password_hash",user.password_hash).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) return res.status(409).json({error:"Your password changed elsewhere. Try again with the current password."});
      const {error:sessionError} = await sb.from("sessions").delete().eq("user_id",user.id).neq("token",sessionDigest(getAuthToken(req)));
      return res.json({status:"updated",sessionsRevoked:!sessionError});
    }

    if (action === "workspace_preferences") {
      const user = await requireUser(req, res, "workspace_preferences");
      if (!user) return;
      const { name, accent, home, logo } = req.body || {};
      const displayName = typeof name === "string" ? name.trim() : "";
      if (!displayName || displayName.length > 80 || typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent) ||
          !["chat", "dashboard", "sheet"].includes(home)) {
        return res.status(400).json({ error: "Enter a workspace name, a valid brand color and a start page." });
      }
      if (typeof logo !== "string" || logo.length > 24000 ||
          (logo && !/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo))) {
        return res.status(400).json({ error: "Choose a smaller PNG, JPG or WebP logo." });
      }
      const preferences = { ...user.workspace_preferences, name: displayName, accent, home, logo };
      const { data: updated, error } = await sb.from("users")
        .update({ workspace_preferences: preferences }).eq("id", user.id).eq("workspace_preferences", JSON.stringify(user.workspace_preferences || {})).select("*").maybeSingle();
      if (error) throw error;
      if (!updated) return res.status(409).json({error:"Profile settings changed. Reopen Customize workspace and try again."});
      return res.status(200).json({ user: sanitizeUser(updated) });
    }

    if (action === "beta_feedback") {
      const user = await requireUser(req, res, "beta_feedback");
      if (!user) return;
      if (!user.beta_ends_at) return res.status(403).json({ error: "Feedback is available to beta workspaces." });
      const body = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (!body || body.length > 2000) return res.status(400).json({ error: "Enter feedback between 1 and 2,000 characters." });
      const { error } = await sb.from("beta_feedback").insert({ user_id: user.id, body });
      if (error) throw error;
      return res.status(201).json({ saved: true });
    }

    if (action === "logout") {
      const token = getAuthToken(req);
      if (token) {
        const { error } = await sb.from("sessions").delete().eq("token", sessionDigest(token));
        if (error) throw error;
      }
      setSessionCookie(res);
      return res.status(200).json({ status: "signed_out" });
    }

    const { name = "", email = "", password = "" } = req.body || {};
    const cleanEmail = String(email).trim().toLowerCase();
    if (cleanEmail.length > 254 || String(password).length > 256 || String(name).length > 120) {
      return res.status(400).json({ error: "Account details exceed supported length." });
    }

    const ip = (req.headers["x-vercel-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
    const { data: permitted, error: rateError } = await sb.rpc("appx_allow_auth_request", {
      p_key: sessionDigest(ip),
    });
    if (rateError) throw rateError;
    if (!permitted) {
      res.setHeader("Retry-After", "600");
      return res.status(429).json({ error: "Too many requests. Try again later." });
    }

    if (action === "register") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || typeof password !== "string" || password.length < 6) {
        return res.status(400).json({ error: "A valid email and a password of at least 6 characters are required." });
      }
      const verifyToken = `appx_${crypto.randomBytes(6).toString("hex")}`;
      const { data: created, error: cErr } = await sb
        .from("users")
        .insert({
          name: String(name).trim() || cleanEmail.split("@")[0],
          email: cleanEmail,
          password_hash: hashPassword(String(password)),
          verify_token: verifyToken,
          graph_version: "v21.0",
          beta_message_limit: 500,
          ai_business_profile: { provider_connection: { provider: "", model: "" } },
        })
        .select("*")
        .single();

      if (cErr) {
        if (cErr.code === "23505") {
          return res.status(409).json({ error: "This email is already registered. Please sign in." });
        }
        throw cErr;
      }

      const token = createSessionToken();
      const { error: sessionError } = await sb.from("sessions").insert({ token: sessionDigest(token), user_id: created.id });
      if (sessionError) throw sessionError;
      setSessionCookie(res, token);
      return res.status(201).json({ user: sanitizeUser(created) });
    }

    if (action === "login") {
      const { data: user, error: uErr } = await sb
        .from("users")
        .select("*")
        .eq("email", cleanEmail)
        .maybeSingle();

      if (uErr || !user || !verifyPassword(String(password), user.password_hash)) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      const token = createSessionToken();
      const { error: sessionError } = await sb.from("sessions").insert({ token: sessionDigest(token), user_id: user.id });
      if (sessionError) throw sessionError;
      setSessionCookie(res, token);
      return res.status(200).json({ user: sanitizeUser(user) });
    }

    return res.status(400).json({ error: "Invalid auth action." });
  } catch (err) {
    return res.status(500).json({ error: "Authentication service unavailable." });
  }
};
