const { aiAvailable } = require("../lib/workspace-ai");
const { sendMetaWhatsApp, sendOwnerAlert, runGeminiSalesAgent, selectAssetKit, ASSET_BUCKET } = require("../api/_lib");

const validWorkflowId = value => typeof value === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
const fallbackModes = ["ai", "team", "none"];
const DAY = 86400000;
const clean = (value, max) => typeof value === "string" && value.trim().length <= max ? value.trim() : null;

function validateCampaign(value) {
  if (!value || typeof value !== "object") return null;
  const template = clean(value.template, 512);
  const language = clean(value.language, 16);
  const label = clean(value.label, 100);
  const yes = clean(value.yes ?? "", 1400);
  const no = clean(value.no ?? "", 1400);
  const stop = clean(value.stop ?? "", 1400);
  const goal = clean(value.goal ?? "", 700);
  if (!template || !/^[a-z0-9_]+$/.test(template) || !language || !/^[a-z_]+$/i.test(language) || !label ||
      ["appx (marketing)", "meta whatsapp campaign"].includes(label.toLowerCase()) ||
      [yes, no, stop, goal].includes(null) || !fallbackModes.includes(value.fallback)) return null;
  if (value.fallback === "ai" && !goal) return null;
  const yes_kit_id = value.yes_kit_id ?? "";
  if (typeof yes_kit_id !== "string" || (yes_kit_id && (!/^[1-9]\d{0,18}$/.test(yes_kit_id) || yes.length > 1024))) return null;
  return { template, language, label, yes, no, stop, fallback: value.fallback, goal, yes_kit_id };
}

function campaignBranch(text, optedOut = false) {
  const answer = String(text || "").trim().toLowerCase().replace(/[.!?]+$/, "").trim();
  if (optedOut || /^(?:please )?(?:stop(?: (?:messaging|contacting) me| sending (?:me )?messages)?|unsubscribe(?: me)?|opt[ -]out)$/.test(answer)) return "stop";
  if (/^(yes|yes[, ]+interested|interested|i(?:'m| am) interested|haan|ha|हाँ|हां|confirm attendance)$/.test(answer)) return "yes";
  if (/^(no|no thanks|not interested|i(?:'m| am) not interested|nahi chahiye|नहीं)$/.test(answer)) return "no";
  return "other";
}

async function getActiveCampaignWorkflow(sb, userId, id) {
  if (!validWorkflowId(id)) return null;
  const { data, error } = await sb.from("appx_workflows")
    .select("id,approved,approved_revision,enabled").eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.enabled && data.approved?.campaign ? data : null;
}

function isCampaignPdf(kit) {
  return kit?.asset_type === "document" && typeof kit.asset_url === "string" && Boolean(kit.asset_url);
}

async function campaignMediaUrl(sb, user, kit) {
  if (!kit?.asset_url) return "";
  if (!kit.asset_url.startsWith("storage:")) return kit.asset_url;
  const path = kit.asset_url.slice("storage:".length);
  if (!path.startsWith(user.id + "/")) throw new Error("Invalid brochure ownership.");
  const { data, error } = await sb.storage.from(ASSET_BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error("Campaign brochure is unavailable.");
  return data.signedUrl;
}

async function respondToCampaignWorkflow(sb, user, lead, incomingId, text, { contextId, timestamp, optedOut, confirmOptOut, eligible }) {
  const base = () => sb.from("messages").select("id,body,campaign_workflow_id,campaign_workflow_closed_at")
    .eq("user_id", user.id).eq("lead_id", lead.id).eq("direction", "outgoing").neq("wa_message_id", "");
  let origin;
  if (contextId) {
    const { data, error } = await base().eq("wa_message_id", contextId).limit(1).maybeSingle();
    if (error) throw error;
    if (data?.body.startsWith("[Template:")) origin = data;
  }
  if (!origin) {
    const { data, error } = await base().like("body", "[Template:%").order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    origin = data;
  }
  if (!origin?.campaign_workflow_id) return false;

  const workflow = await getActiveCampaignWorkflow(sb, user.id, origin.campaign_workflow_id);
  if (!workflow) return !optedOut;
  const branch = campaignBranch(text, optedOut);
  if (branch === "stop" ? !confirmOptOut : !eligible || lead.ai_paused || origin.campaign_workflow_closed_at) return true;
  const received = timestamp ? Number(timestamp) * 1000 : Date.now();
  const age = Date.now() - received;
  if (!Number.isFinite(age) || age < -300000 || age >= DAY) return true;

  const flow = workflow.approved.campaign;
  const { data: run, error: claimError } = await sb.from("appx_workflow_runs").insert({
    user_id: user.id, workflow_id: workflow.id, approved_revision: workflow.approved_revision, incoming_id: incomingId,
    workflow_name: workflow.approved.name, status: "running",
  }).select("id").single();
  if (claimError?.code === "23505") return true;
  if (claimError) throw claimError;

  let completed = 0;
  let detail = null;
  let status = "completed";
  try {
    let reply = branch === "other" ? "" : flow[branch];
    let handoff = branch === "other" && flow.fallback === "team";
    let summary = handoff ? text : "";
    let ai = false;
    let brochure;
    if (branch === "yes" && flow.yes_kit_id) {
      const {data, error} = await sb.from("asset_kits").select("id,category_name,asset_url,asset_type")
        .eq("user_id",user.id).eq("id",flow.yes_kit_id).maybeSingle();
      if (error || !isCampaignPdf(data)) throw new Error("The selected YES brochure is unavailable.");
      brochure = data;
    }
    if (branch === "other" && flow.fallback === "ai") {
      if (user.ai_enabled && aiAvailable(user) && (!user.ai_reply_limit || Number(lead.ai_reply_turns || 0) < Number(user.ai_reply_limit))) {
        const { data: history, error: historyError } = await sb.from("messages").select("direction,body")
          .eq("user_id", user.id).eq("lead_id", lead.id).order("id", { ascending: false }).limit(14);
        if (historyError) throw historyError;
        try {
          const {data: kits, error} = await sb.from("asset_kits").select("*").eq("user_id", user.id);
          if (error) throw error;
          const decision = await runGeminiSalesAgent({ user, lead, history: history.reverse(), assetKits: kits, latestMessage: text, campaignGoal: flow.goal });
          if (!decision) throw new Error("AI returned no decision.");
          reply = decision.reply;
          handoff = decision.team_handoff || decision.demo_booked;
          summary = decision.demo_time_text || text;
          if (decision.send_assets) brochure = selectAssetKit(kits, decision.detected_category);
          ai = true;
          const { error: turnError } = await sb.from("leads").update({ ai_reply_turns: Number(lead.ai_reply_turns || 0) + 1 })
            .eq("user_id", user.id).eq("id", lead.id).neq("reply_type", "Opted out");
          if (turnError) throw turnError;
        } catch {
          reply = "";
          brochure = null;
          handoff = true;
          summary = text;
          detail = "AI was unavailable. Sent to the team inbox.";
        }
      } else {
        handoff = true;
        summary = text;
        detail = "AI is off, unavailable, or has reached its reply limit.";
      }
    }
    if (branch === "no" || handoff) {
      const at = new Date().toISOString();
      const { data: closed, error: closeError } = await sb.from("messages").update({ campaign_workflow_closed_at: at })
        .eq("id", origin.id).eq("user_id", user.id).is("campaign_workflow_closed_at", null).select("id").maybeSingle();
      if (closeError) throw closeError;
      if (!closed) return true;
      const changes = handoff
        ? { ai_paused: true, ticket_state: "Pending", workflow_handoff_at: at,
            notes: [lead.notes, `Workflow handoff (${workflow.approved.name}): ${String(summary || text).slice(0, 600)}`].filter(Boolean).join(" | ") }
        : { reply_type: "Not interested", status: "Not Interested" };
      const result = await sb.from("leads").update(changes).eq("id", lead.id).eq("user_id", user.id)
        .neq("reply_type", "Opted out").select("id").maybeSingle();
      if (result.error || !result.data) throw result.error || new Error("Contact opted out before the handoff.");
      completed++;
      if (handoff) {
        const alert = await sendOwnerAlert({ user, smsOnly: true,
          message: `AppX team handoff: ${lead.name} (+${lead.phone}). ${String(summary || text).slice(0, 180)}. Open AppX Inbox.` });
        if (!alert && user.fast2sms_api_key) detail = "Handoff is visible in Inbox. SMS alert was not confirmed.";
      }
    } else if (branch === "yes") {
      const { error: updateError } = await sb.from("leads").update({ reply_type: "Interested" })
        .eq("id", lead.id).eq("user_id", user.id).neq("reply_type", "Opted out");
      if (updateError) throw updateError;
    }
    if (brochure && !reply && branch !== "yes") reply = brochure.message_text || "";
    if (reply || brochure?.asset_url) {
      const { data: current, error: contactError } = await sb.from("leads").select("reply_type")
        .eq("user_id", user.id).eq("id", lead.id).maybeSingle();
      if (contactError || !current || (branch !== "stop" && current.reply_type === "Opted out")) throw contactError || new Error("Contact unavailable.");
      const mediaUrl = await campaignMediaUrl(sb, user, brochure);
      const waId = await sendMetaWhatsApp({ user, toPhone: lead.phone, text: mediaUrl ? reply.slice(0,1024) : reply,
        mode: mediaUrl ? "media" : "reply", mediaUrl, mediaType: brochure?.asset_type, signal: AbortSignal.timeout(10000) });
      const body = mediaUrl ? [reply, "[Brochure] " + brochure.category_name].filter(Boolean).join("\n") : reply;
      if (!waId) throw new Error("WhatsApp did not confirm the reply.");
      const { error: insertError } = await sb.from("messages").insert({
        user_id: user.id, lead_id: lead.id, direction: "outgoing", body, wa_message_id: waId, delivery_status: "Sent",
        ...(ai ? { ai_generated: true } : {}),
      });
      if (insertError) throw insertError;
      const { error: leadError } = await sb.from("leads").update({ last_message: body, updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("id", lead.id);
      if (leadError) throw leadError;
      completed++;
    }
  } catch (error) {
    status = "failed";
    detail = error.metaCode ? `WhatsApp error ${error.metaCode}. Check the chat before retrying.` : "An action could not be confirmed. Check Inbox.";
  } finally {
    const update = await sb.from("appx_workflow_runs").update({ status, detail, completed_actions: completed })
      .eq("id", run.id).eq("user_id", user.id);
    if (update.error) console.error("Campaign workflow run could not be updated", update.error.code);
  }
  return true;
}

module.exports = { validWorkflowId, validateCampaign, campaignBranch, getActiveCampaignWorkflow, respondToCampaignWorkflow, isCampaignPdf };
