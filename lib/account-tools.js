const plans = {
  monthly: { label:"Monthly", amount:699, qrEnv:"APPX_MONTHLY_UPI_QR_URL", defaultQr:"/appx-monthly-upi-699.jpg" },
  yearly: { label:"Yearly", amount:6999, defaultQr:"/appx-yearly-upi-6999.jpg" },
};
const bucketName = "appx-private-payment-proofs";
const proofPath = user => user.id + "/pending.json";
const notFound = error => String(error?.statusCode || error?.status) === "404" || /not found/i.test(error?.message || "");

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

function supportInfo() {
  const phone = String(process.env.APPX_SUPPORT_WHATSAPP || "").trim().replace(/^\+/,"");
  return { whatsapp: /^[1-9]\d{9,14}$/.test(phone) ? "https://wa.me/" + phone : "" };
}

async function upgradeInfo(sb,user) {
  let pending = null;
  const {data,error} = await sb.storage.from(bucketName).download(proofPath(user));
  if (data) {
    const proof = await data.json();
    pending = { plan:proof.plan, amount:proof.amount, submitted_at:proof.submitted_at };
  } else if (error && !notFound(error)) throw error;
  return { plans:Object.fromEntries(Object.entries(plans).map(([key,plan]) =>
    [key,{ label:plan.label, amount:plan.amount, qr:planQr(plan) }])), pending };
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
  const {data:existing,error:lookupError} = await sb.storage.getBucket(bucketName);
  if (existing?.public) throw new Error("Payment proof storage is unavailable.");
  if (!existing) {
    if (!notFound(lookupError)) throw new Error("Payment proof storage is unavailable.");
    const {error} = await sb.storage.createBucket(bucketName,{public:false,fileSizeLimit:3*1024*1024,allowedMimeTypes:["application/json"]});
    if (error) {
      const {data} = await sb.storage.getBucket(bucketName);
      if (!data || data.public) throw new Error("Payment proof storage is unavailable.");
    }
  }
  const record = {owner_id:user.id,plan,amount:plans[plan].amount,utr,submitted_at:new Date().toISOString()};
  const proof = JSON.stringify({...record, image_type:png ? "image/png" : "image/jpeg", screenshot});
  const {error} = await sb.storage.from(bucketName).upload(proofPath(user), proof, {contentType:"application/json",upsert:false});
  if (error) {
    if (String(error.statusCode || error.status) === "409" || /already exists|duplicate/i.test(error.message || "")) throw new Error("A payment is already pending verification.");
    throw new Error("Could not save the payment proof. Refresh to check its status before retrying.");
  }
  return {plan:record.plan,amount:record.amount,submitted_at:record.submitted_at};
}

module.exports = {accountInfo, supportInfo, upgradeInfo, submitPayment, httpsUrl};
