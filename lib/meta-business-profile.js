const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const digits = value => typeof value === "string" && /^\d{1,30}$/.test(value);

function metaClient(user) {
  if (!digits(user.phone_number_id) || !user.whatsapp_token) throw new Error("Connect a WhatsApp number in Meta API Setup first.");
  const version = /^v\d{1,3}\.\d{1,3}$/.test(user.graph_version || "") ? user.graph_version : "v21.0";
  return async (path, { method = "GET", body, binary = false, stage, timeout = 6500 } = {}) => {
    const headers = { Authorization: (binary ? "OAuth " : "Bearer ") + user.whatsapp_token };
    if (binary) headers.file_offset = "0";
    else if (body) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch("https://graph.facebook.com/" + version + "/" + path, {
        method, headers, body: binary || !body ? body : JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: "error",
      });
    } catch {
      throw new Error("Could not reach Meta while " + stage + ". Refresh the profile before retrying.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
      const code = Number(data.error?.code);
      const subcode = Number(data.error?.error_subcode);
      const reference = code ? " (code " + code + (subcode ? ", subcode " + subcode : "") + ")" : "";
      const hint = code === 190 ? "Reconnect an active access token in Meta API Setup."
        : code === 10 || code === 200 ? "Check the token's WhatsApp Business permissions and access to this number."
        : code === 100 ? "Check that the Phone Number ID belongs to the connected WhatsApp Business Account."
        : "Refresh to retry.";
      const error = new Error("Meta rejected " + stage + reference + ". " + hint);
      error.metaCode = code;
      throw error;
    }
    return data;
  };
}

async function readBusinessProfile(user) {
  const request = metaClient(user);
  const fields = "about,address,description,email,profile_picture_url,websites,vertical";
  async function readSender() {
    try {
      const sender = await request(user.phone_number_id + "?fields=display_phone_number,verified_name",
        { stage: "reading the sender name", timeout: 4000 });
      if (sender.verified_name) return { sender };
      return { sender, warning: "Meta did not return a display name for the connected number." };
    } catch (error) {
      if (digits(user.waba_id) && error.metaCode !== 190) {
        try {
          const fields = new URLSearchParams({ fields:"phone_numbers.limit(100){id,display_phone_number,verified_name}" });
          const account = await request(user.waba_id + "?" + fields, { stage:"reading the business account numbers", timeout:4000 });
          const sender = account.phone_numbers?.data?.find(number => number.id === user.phone_number_id);
          if (sender?.verified_name) return { sender };
        } catch { /* Preserve the original sender lookup error. */ }
      }
      return { sender: {}, warning: error.message };
    }
  }
  const [identity, business] = await Promise.allSettled([
    readSender(),
    request(user.phone_number_id + "/whatsapp_business_profile?fields=" + fields, { stage:"reading the business profile", timeout:4000 }),
  ]);
  const { sender, warning } = identity.status === "fulfilled" ? identity.value : {sender:{},warning:"Meta sender name is unavailable."};
  const profile = business.status === "fulfilled" ? business.value.data?.[0] : null;
  const profileWarning = profile ? "" : business.status === "rejected"
    ? business.reason.message : "Meta did not return a business profile for this number.";
  const livePhone = typeof sender.display_phone_number === "string" ? sender.display_phone_number : "";
  const savedPhone = typeof user.connected_phone === "string" && user.connected_phone !== user.phone_number_id ? user.connected_phone : "";
  const values = {
    name:sender.verified_name, phone:livePhone || savedPhone, photo:profile?.profile_picture_url,
    about:profile?.about, address:profile?.address, description:profile?.description,
    email:profile?.email, category:profile?.vertical,
  };
  return {
    ...Object.fromEntries(Object.entries(values).map(([key,value]) => [key,typeof value === "string" ? value : ""])),
    websites:Array.isArray(profile?.websites) ? profile.websites.filter(value => typeof value === "string") : [],
    phoneFromSettings:Boolean(!livePhone && savedPhone),
    warnings:[warning, profileWarning].filter(Boolean),
  };
}

function decodePicture(base64) {
  if (typeof base64 !== "string" || base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 ||
      base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error("Choose a JPEG or PNG up to 2 MB.");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Choose a JPEG or PNG up to 2 MB.");
  if (bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))) return { bytes, mime:"image/png", filename:"profile.png" };
  if (bytes.subarray(0,3).equals(Buffer.from("ffd8ff","hex"))) return { bytes, mime:"image/jpeg", filename:"profile.jpg" };
  throw new Error("Choose a valid JPEG or PNG.");
}

async function updateProfilePicture(user, { photo, app_id } = {}) {
  if (app_id && !digits(app_id)) throw new Error("Enter the numeric Meta App ID from your Meta app.");
  const { bytes, mime, filename } = decodePicture(photo);
  const request = metaClient(user);
  let appId = app_id;
  if (!appId) {
    const app = await request("app?fields=id", { stage:"identifying the connected Meta app" }).catch(() => null);
    appId = app?.id;
    if (!digits(appId)) throw new Error("Enter your connected Meta App ID and try again. Find it in the Meta app dashboard under App Settings.");
  }
  const parameters = new URLSearchParams({ file_name:filename, file_length:String(bytes.length), file_type:mime });
  const session = await request(appId + "/uploads?" + parameters, { method:"POST", stage:"starting the profile photo upload" });
  if (typeof session.id !== "string" || !/^upload:[A-Za-z0-9_+\/=:?&%-]+$/.test(session.id)) throw new Error("Meta did not return a valid upload session.");
  const file = await request(session.id, { method:"POST", binary:true, body:bytes, stage:"uploading the profile photo" });
  if (typeof file.h !== "string" || !file.h) throw new Error("Meta did not return a profile photo handle.");
  const result = await request(user.phone_number_id + "/whatsapp_business_profile", {
    method:"POST", body:{ messaging_product:"whatsapp", profile_picture_handle:file.h }, stage:"publishing the profile photo",
  });
  if (result.success !== true) throw new Error("Meta did not confirm the profile photo update.");
}

module.exports = { readBusinessProfile, updateProfilePicture };
