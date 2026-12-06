const { subscription } = require("./admin-records");
const { createHash, randomUUID } = require("node:crypto");

const MB = 1024 * 1024;
const BUCKET = "appx-outbound-media";
const MIME = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png", ogg: "audio/ogg" };
const plans = { monthly: { pdf: 10, image: 3 }, yearly: { pdf: 25, image: 5 }, legacy: { pdf: 20, image: 3 } };

function mediaLimits(user) {
  const paid = subscription(user);
  if (paid?.active) return plans[paid.plan];
  const listed = variable => (process.env[variable] || "").split(",").some(id => id.trim() === String(user.id));
  return plans[listed("APPX_YEARLY_WORKSPACES") ? "yearly" : listed("APPX_MONTHLY_WORKSPACES") ? "monthly" : "legacy"];
}

function maxMB(user, kind) {
  return kind === "ogg" ? 16 : mediaLimits(user)[kind === "pdf" ? "pdf" : "image"];
}

function checkSize(user, kind, size) {
  const limit = maxMB(user, kind);
  if (!Number.isSafeInteger(size) || size < 1 || size > limit * MB) throw new Error("Choose a file up to " + limit + " MB.");
}

async function prepareMedia(sb, user, { kind, digest, size }) {
  if (!Object.hasOwn(MIME, kind) || (kind !== "ogg" && !/^[a-f0-9]{64}$/.test(digest || ""))) throw new Error("Select a valid PDF, JPEG, PNG or voice note.");
  checkSize(user, kind, size);
  if (!user.whatsapp_token || !/^\d+$/.test(user.phone_number_id || "")) throw new Error("Connect WhatsApp first.");
  const { data: existing, error: lookupError } = await sb.storage.getBucket(BUCKET);
  if (!existing) {
    if (lookupError && !missing(lookupError)) throw lookupError;
    const { error } = await sb.storage.createBucket(BUCKET, {
      public: false, fileSizeLimit: 25 * MB, allowedMimeTypes: [...Object.values(MIME), "application/json"],
    });
    if (error && !(await sb.storage.getBucket(BUCKET)).data) throw error;
  } else if (existing.public) throw new Error("Outbound media storage must be private.");
  const ref = kind === "ogg" ? randomUUID() + ".ogg" : digest + "." + kind;
  const path = user.id + "/" + ref;
  const bucket = sb.storage.from(BUCKET);
  if (kind !== "ogg") {
    const { data, error } = await bucket.info(path);
    if (data) return { ref };
    if (error && !missing(error)) throw error;
  }
  const { data, error } = await bucket.createSignedUploadUrl(path);
  if (error) throw error;
  return { ref, uploadUrl: data.signedUrl, mime: MIME[kind] };
}

function missing(error) {
  return String(error.statusCode || error.status) === "404" || /not found/i.test(error.message || "");
}

function mediaKind(ref) {
  if (typeof ref !== "string") return "";
  if (/^[a-f0-9]{64}\.(pdf|jpg|png)$/.test(ref)) return ref.split(".")[1];
  return /^[a-f0-9-]{36}\.ogg$/.test(ref) ? "ogg" : "";
}

async function resolveSavedMedia(sb, user, ref, expected, filename, asLink = false) {
  const kind = mediaKind(ref);
  if (!kind || (kind === "pdf" ? "document" : kind === "ogg" ? "voice" : "image") !== expected)
    throw new Error("Choose an attachment matching the message type.");
  const { uploadWhatsAppMedia, validateWhatsAppPdf } = require("../api/_lib");
  const bucket = sb.storage.from(BUCKET);
  const path = user.id + "/" + ref;
  const name = kind === "pdf" ? validateWhatsAppPdf(Buffer.from("%PDF-"), filename || "attachment.pdf") : "attachment." + kind;
  const metaPath = path + (asLink ? ".verified.json" : "." + user.phone_number_id + ".json");
  if (!/^\d+$/.test(user.phone_number_id || "")) throw new Error("Connect WhatsApp first.");
  if (kind !== "ogg") {
    const { data } = await bucket.download(metaPath);
    let cached;
    if (data) {
      try { cached = JSON.parse(await data.text()); } catch { /* Refresh invalid cache. */ }
    }
    if (asLink && cached?.size) {
      checkSize(user, kind, cached.size);
      return signedPdf(bucket, path, name);
    }
    if (cached && cached.expires > Date.now() && /^\d+$/.test(cached.id || "")) {
      checkSize(user, kind, cached.size);
      return { id: cached.id, filename: name };
    }
  }
  const { data, error } = await bucket.download(path);
  if (error || !data) throw new Error("Attachment upload is missing. Select the file again.");
  try {
    checkSize(user, kind, data.size);
    const bytes = Buffer.from(await data.arrayBuffer());
    if (kind !== "ogg" && createHash("sha256").update(bytes).digest("hex") !== ref.split(".")[0]) throw new Error("Attachment contents do not match. Select the file again.");
    const valid = kind === "pdf" ? bytes.toString("ascii", 0, 5) === "%PDF-"
      : kind === "png" ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      : kind === "jpg" ? bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
      : bytes.toString("ascii", 0, 4) === "OggS" && bytes.indexOf("OpusHead") >= 0 && bytes.indexOf("OpusHead") <= 128;
    if (!valid) throw new Error("Attachment contents do not match the selected file type.");
    const id = asLink ? null : await uploadWhatsAppMedia(user, bytes, MIME[kind], name, kind);
    if (kind !== "ogg") {
      const result = await bucket.upload(metaPath, JSON.stringify({ id, size: data.size, expires: Date.now() + 25 * 86400000 }), { contentType: "application/json", upsert: true });
      if (result.error) throw new Error("Could not save the reusable WhatsApp attachment. Try again.");
    }
    return asLink ? signedPdf(bucket, path, name) : { id, filename: name };
  } finally {
    if (kind === "ogg") await bucket.remove([path]);
  }
}

async function signedPdf(bucket, path, filename) {
  const { data, error } = await bucket.createSignedUrl(path, 48 * 3600, { download: filename });
  if (error || !data?.signedUrl) throw new Error("Could not create the PDF download link.");
  return { filename, url: data.signedUrl };
}

async function savedTemplateHeader(sb, user, template, ref, filename) {
  const kind = String(template.header_format || "").toLowerCase();
  if (!["image", "document"].includes(kind)) throw new Error("Choose an approved image or document template.");
  const media = await resolveSavedMedia(sb, user, ref, kind, filename);
  const value = kind === "document" ? media : { id: media.id };
  return { type: "header", parameters: [{ type: kind, [kind]: value }] };
}

module.exports = { checkSize, mediaLimits, prepareMedia, resolveSavedMedia, savedTemplateHeader };
