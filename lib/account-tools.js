const { privateBucket, readRecord, writeRecord, isDuplicate, paymentPath, paymentStatus, subscription } = require("./admin-records");
const plans = {
  monthly: { label:"Monthly", amount:699, qrEnv:"APPX_MONTHLY_UPI_QR_URL", defaultQr:"/chalado-monthly-upi-699.jpg" },
  yearly: { label:"Yearly", amount:6999, defaultQr:"/chalado-yearly-upi-6999.jpg" },
};
function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

function planQr(plan) {
  return (plan.qrEnv && httpsUrl(process.env[plan.qrEnv])) || plan.defaultQr || "";
}

function accountInfo(user) {
  const details = user.workspace_preferences?.account || {};
  return {name:user.name, email:user.email, phone:details.phone || "", connectedPhone:user.connected_phone || "", website:details.website || ""};
}

function normalizeContactMobile(value) {
  if (typeof value !== "string" || value.length > 25) return null;
  const number = value.trim().replace(/[\s()-]/g,"");
  if (!number) return "";
  if (!/^\+?[1-9]\d{9,14}$/.test(number)) return null;
  if (number.startsWith("+")) return number;
  return number.length === 10 ? "+91"+number : "+"+number;
}

function supportInfo() {
  const phone = String(process.env.APPX_SUPPORT_WHATSAPP || "").trim().replace(/^\+/,"");
  return { whatsapp: /^[1-9]\d{9,14}$/.test(phone) ? "https://wa.me/" + phone : "" };
}

async function upgradeInfo(sb,user) {
  const proof = await readRecord(await privateBucket(sb), paymentPath(user.id));
  const status = proof ? paymentStatus(user,proof) : "";
  const pending = status === "pending" ? { plan:proof.plan, amount:proof.amount, submitted_at:proof.submitted_at } : null;
  return { plans:Object.fromEntries(Object.entries(plans).map(([key,plan]) =>
    [key,{ label:plan.label, amount:plan.amount, qr:planQr(plan) }])), pending, status, subscription:subscription(user) };
}

async function submitPayment(sb,user,{plan,utr,screenshot} = {}) {
  if (typeof plan !== "string" || !Object.hasOwn(plans,plan) || !planQr(plans[plan])) throw new Error("UPI checkout is unavailable for this plan.");
  if (typeof utr !== "string" || !/^\d{12}$/.test(utr)) throw new Error("Enter your 12-digit UPI transaction reference.");
  if (typeof screenshot !== "string" || !screenshot || screenshot.length > 2800000 ||
      screenshot.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(screenshot)) throw new Error("Attach a JPEG or PNG payment screenshot up to 2 MB.");
  const image = Buffer.from(screenshot,"base64");
  const png = image.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"));
  const jpg = image.subarray(0,3).equals(Buffer.from("ffd8ff","hex"));
  if ((!png && !jpg) || image.length > 2*1024*1024) throw new Error("Attach a valid JPEG or PNG payment screenshot up to 2 MB.");
  const bucket = await privateBucket(sb,true);
  const path = paymentPath(user.id);
  const existing = await readRecord(bucket,path);
  if (existing) {
    if (paymentStatus(user,existing)==="pending") throw new Error("A payment is already pending verification.");
    const archive = user.id + "/reviewed-" + existing.utr + "-" + Date.parse(existing.submitted_at) + ".json";
    const {error} = await bucket.move(path,archive);
    if (error) throw new Error("Your previous payment changed. Refresh before retrying.");
  }
  const record = {owner_id:user.id,plan,amount:plans[plan].amount,utr,submitted_at:new Date().toISOString()};
  const proof = {...record, image_type:png ? "image/png" : "image/jpeg", screenshot};
  const error = await writeRecord(bucket,path,proof);
  if (error) {
    if (isDuplicate(error)) throw new Error("A payment is already pending verification.");
    throw new Error("Could not save the payment proof. Refresh to check its status before retrying.");
  }
  return {plan:record.plan,amount:record.amount,submitted_at:record.submitted_at};
}

module.exports = {accountInfo, normalizeContactMobile, supportInfo, upgradeInfo, submitPayment, httpsUrl};
