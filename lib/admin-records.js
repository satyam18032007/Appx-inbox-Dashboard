const { randomUUID } = require("node:crypto");
const bucketName = "appx-private-payment-proofs";
const isMissing = error => ["404","NoSuchKey"].includes(String(error?.statusCode || error?.status || error?.code)) || /not found/i.test(error?.message || "");
const isDuplicate = error => String(error?.statusCode || error?.status) === "409" || /already exists|duplicate/i.test(error?.message || "");
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const paymentPath = id => id + "/pending.json";
const supportPath = id => "support/" + id + ".json";
const ticketId = value => typeof value === "string" && /^\d{13}-[a-f0-9-]{36}$/.test(value);
const plans = {
  monthly:{label:"Monthly",duration:"1 month",amount:699,days:30},
  yearly:{label:"Yearly",duration:"1 year",amount:6999,days:365},
};
const proofKey = proof => proof.utr + ":" + proof.submitted_at;

async function privateBucket(sb, create = false) {
  const {data,error} = await sb.storage.getBucket(bucketName);
  if (!data) {
    if (!isMissing(error)) throw new Error("Private storage is unavailable.");
    if (!create) return null;
    const result = await sb.storage.createBucket(bucketName,{public:false,fileSizeLimit:3*1024*1024,allowedMimeTypes:["application/json"]});
    if (result.error && !isDuplicate(result.error)) throw new Error("Private storage could not be created.");
    return privateBucket(sb);
  }
  if (data.public) throw new Error("Private storage is unavailable.");
  return sb.storage.from(bucketName);
}

async function readRecord(bucket,path) {
  if (!bucket) return null;
  const {data,error}=await bucket.download(path);
  if (data) return JSON.parse(await data.text());
  if (isMissing(error)) return null;
  throw new Error("Could not read the private record.");
}

async function writeRecord(bucket,path,body,upsert=false) {
  return (await bucket.upload(path,JSON.stringify(body),{contentType:"application/json",upsert})).error;
}

function subscription(user) {
  const saved = user.workspace_preferences?.subscription;
  if (!saved || !Object.hasOwn(plans,saved.plan) || !Number.isFinite(Date.parse(saved.expires_at))) return null;
  return {plan:saved.plan, starts_at:saved.starts_at || null, expires_at:saved.expires_at, active:Date.parse(saved.expires_at)>Date.now()};
}

function freeAccessExpiry(user) {
  const expiry=user.workspace_preferences?.free_access_expires_at;
  return typeof expiry==="string" && Number.isFinite(Date.parse(expiry)) ? expiry : null;
}

function paymentStatus(user, proof) {
  const review = user.workspace_preferences?.payment_review;
  return review?.key === proofKey(proof) ? review.status : "pending";
}

const topics = new Set(["Meta API setup","Campaigns and delivery","AI Replies","Plans and payments","Something else"]);

async function raiseTicket(sb,user,{category,subject,description} = {}) {
  const clean = (value,max) => typeof value === "string" && value.trim().length <= max ? value.trim() : "";
  subject=clean(subject,120);
  description=clean(description,1000);
  if (!topics.has(category) || !subject || !description) throw new Error("Choose a category and fill in the subject and description.");
  const bucket=await privateBucket(sb,true);
  const id=Date.now()+"-"+randomUUID();
  const ticket={id,owner_id:user.id,customer_name:user.name,email:user.email,category,subject,description,status:"open",created_at:new Date().toISOString()};
  if (await writeRecord(bucket,supportPath(id),ticket)) throw new Error("Could not save the support request.");
  return {id,status:ticket.status};
}

async function supportHistory(sb,userId) {
  const bucket=await privateBucket(sb);
  const tickets=[];
  if (!bucket) return tickets;
  const limit=30;
  for (let offset=0;;offset+=limit) {
    const {data,error}=await bucket.list("support",{limit,offset,sortBy:{column:"name",order:"desc"}});
    if (error) throw new Error("Could not load support requests.");
    const records=await Promise.all(data.filter(row=>ticketId(row.name.replace(/\.json$/,"")) && row.name.endsWith(".json"))
      .map(row=>readRecord(bucket,"support/"+row.name)));
    for (const ticket of records) {
      if (ticket?.owner_id!==userId) continue;
      const {id,category,subject,description,status,created_at,resolved_at}=ticket;
      tickets.push({id,category,subject,description,status,created_at,resolved_at:resolved_at || null});
    }
    if (data.length<limit) break;
  }
  return tickets;
}

async function ownerRecord(sb,id) {
  const {data,error}=await sb.from("users").select("id,name,email,workspace_preferences").eq("id",id).maybeSingle();
  if (error) throw new Error("Could not load the workspace.");
  return data;
}

async function reviewPayment(sb,id,key,decision,selectedPlan) {
  if (!uuid(id) || typeof key !== "string" || !["approved","rejected"].includes(decision)) throw new Error("Choose a valid payment and decision.");
  const bucket=await privateBucket(sb);
  const [owner,proof]=await Promise.all([ownerRecord(sb,id),readRecord(bucket,paymentPath(id))]);
  if (!owner || !proof || proofKey(proof)!==key) throw new Error("This payment changed. Refresh and review again.");
  if (paymentStatus(owner,proof)!=="pending") throw new Error("This payment has already been reviewed.");
  const preferences=owner.workspace_preferences || {};
  const updates={...preferences,payment_review:{key,status:decision,at:new Date().toISOString()}};
  if (decision==="approved") {
    const plan=Object.hasOwn(plans,proof.plan) ? plans[proof.plan] : null;
    if (!plan || selectedPlan!==proof.plan || proof.amount!==plan.amount || !/^\d{12}$/.test(proof.utr) || proof.owner_id!==id) throw new Error("Payment details do not match the selected plan.");
    const claimPath="used-utr/"+proof.utr+".json";
    const claimError=await writeRecord(bucket,claimPath,{owner_id:id,key});
    if (claimError) {
      if (!isDuplicate(claimError)) throw new Error("Could not reserve the payment reference.");
      const claim=await readRecord(bucket,claimPath);
      if (claim?.owner_id!==id || claim.key!==key) throw new Error("This payment reference was already used.");
    }
    const prior=subscription(owner);
    const now=Date.now();
    const renewalBase=Math.max(now,prior?.active ? Date.parse(prior.expires_at) : 0);
    updates.subscription={
      plan:proof.plan,
      starts_at:prior?.active && prior.starts_at ? prior.starts_at : new Date(now).toISOString(),
      expires_at:new Date(renewalBase+plan.days*86400000).toISOString(),
    };
    delete updates.free_access_expires_at;
  }
  const columns={workspace_preferences:updates,...(decision==="approved" ? {beta_message_limit:null} : {})};
  const {data,error}=await sb.from("users").update(columns).eq("id",id)
    .eq("workspace_preferences",JSON.stringify(preferences)).select("id").maybeSingle();
  if (error || !data) throw new Error("Workspace changed during review. Refresh and retry.");
  return {status:decision,subscription:subscription({workspace_preferences:updates})};
}

module.exports={privateBucket,readRecord,writeRecord,isDuplicate,isMissing,uuid,paymentPath,supportPath,ticketId,proofKey,subscription,freeAccessExpiry,paymentStatus,raiseTicket,supportHistory,ownerRecord,reviewPayment,plans};
