const {createHmac,randomBytes,randomUUID,timingSafeEqual}=require("node:crypto");
const {getSupabase,verifyPassword,sessionDigest}=require("./_lib");
const records=require("../lib/admin-records");
const portal=require("../lib/admin-page");
const cookieName="__Host-appx_admin";
const ttl=7*86400;
const pageSize=20;
const userFields="id,name,email,created_at,account_access";
const accessStates=["pending","active","suspended"];
const archivedTest=JSON.stringify({admin_test_archived:true});

function configured(req) {
  const origin=process.env.APPX_ADMIN_ORIGIN || "";
  const email=process.env.APPX_ADMIN_EMAIL?.trim().toLowerCase();
  const hash=process.env.APPX_ADMIN_PASSWORD_HASH;
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin) || "https://"+req.headers.host!==origin) return null;
  const ready=Boolean(email && /^[a-f0-9]{32}\$[a-f0-9]{64}$/.test(hash || "") && secret);
  return {origin,email,hash,secret,ready};
}

function signature(config,value) {
  return createHmac("sha256",config.secret).update(JSON.stringify(["appx-admin-v1",config.origin,config.email,config.hash,value])).digest("hex");
}

function sessionValid(req,config) {
  const match=(req.headers.cookie || "").match(/(?:^|;\s*)__Host-appx_admin=(\d{10}\.[a-f0-9]{48})\.([a-f0-9]{64})(?:;|$)/);
  if (!match || Number(match[1].split(".")[0])<=Date.now()/1000) return false;
  return timingSafeEqual(Buffer.from(signature(config,match[1]),"hex"),Buffer.from(match[2],"hex"));
}

function setCookie(res,token="",age=0) {
  res.setHeader("Set-Cookie",cookieName+"="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+age);
}

async function list(bucket,prefix,offset) {
  if (!bucket) return [];
  const {data,error}=await bucket.list(prefix,{limit:pageSize,offset,sortBy:{column:"name",order:prefix ? "desc" : "asc"}});
  if (error) throw new Error("Could not load the private inbox.");
  return data;
}

const safeProof=({screenshot,image_type,...summary})=>summary;

function paymentSummary(owner,proof) {
  if (!proof) return null;
  return {...safeProof(proof),id:owner.id,name:owner.name,email:owner.email,key:records.proofKey(proof),
    status:records.paymentStatus(owner,proof),subscription:records.subscription(owner),plans:records.plans};
}

module.exports=async (req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  res.setHeader("X-Robots-Tag","noindex, nofollow");
  const config=configured(req);
  if (!config) return res.status(404).json({error:"Not found."});
  const action=req.query.action;
  if (req.method==="GET" && !action) {
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    return res.send(config.ready ? portal :
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ChalaDo Admin</title><main><h1>ChalaDo Admin</h1><p>Admin sign-in has not been configured.</p></main></html>');
  }
  if (!config.ready) return res.status(503).json({error:"Admin sign-in has not been configured."});
  if (req.method==="POST" && req.headers.origin!==config.origin) return res.status(403).json({error:"Invalid origin."});
  try {
    if (req.method==="POST" && action==="login") {
      const sb=getSupabase();
      const ip=String(req.headers["x-vercel-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
      const {data:allowed,error}=await sb.rpc("appx_allow_auth_request",{p_key:sessionDigest("portal-login:"+ip)});
      if (error) throw error;
      if (!allowed) return res.status(429).json({error:"Too many attempts. Try again later."});
      const {email,password}=req.body || {};
      const valid=typeof password==="string" && password.length<=256 && verifyPassword(password,config.hash);
      if (!valid || typeof email!=="string" || email.trim().toLowerCase()!==config.email) return res.status(401).json({error:"Invalid email or password."});
      const value=Math.floor(Date.now()/1000+ttl)+"."+randomBytes(24).toString("hex");
      setCookie(res,value+"."+signature(config,value),ttl);
      return res.json({signedIn:true});
    }
    if (!sessionValid(req,config)) return res.status(401).json({error:"Sign in to the admin portal."});
    if (req.method==="POST" && action==="logout") {
      setCookie(res);
      return res.json({signedIn:false});
    }
    if (req.method==="GET" && action==="session") return res.json({signedIn:true});

    const sb=getSupabase();
    if (req.method==="GET" && action==="users") {
      const offset=Number(req.query.offset ?? 0);
      const search=typeof req.query.search==="string" ? req.query.search.trim() : "";
      const filter=req.query.status || "";
      if (!Number.isSafeInteger(offset) || offset<0 || search.length>254 || (filter && !accessStates.includes(filter))) {
        return res.status(400).json({error:"Invalid user filters."});
      }
      let query=sb.from("users").select(userFields+",workspace_preferences,connected_phone,beta_message_limit,beta_messages_used,beta_messages_pending",{count:"exact"})
        .not("workspace_preferences","cs",archivedTest)
        .order("created_at",{ascending:false}).order("id").range(offset,offset+pageSize-1);
      if (filter) query=query.eq("account_access",filter);
      if (search) {
        const pattern=JSON.stringify("%"+search.replace(/[\\%_*]/g,"\\$&")+"%");
        query=query.or(`name.ilike.${pattern},email.ilike.${pattern}`);
      }
      const {data,error,count}=await query;
      if (error) throw new Error("Could not load users.");
      const items=data.map(({workspace_preferences,connected_phone,beta_message_limit,beta_messages_used,beta_messages_pending,...user})=>({
        ...user,
        contact_mobile:workspace_preferences?.account?.phone || "",
        connected_phone:connected_phone || "",
        subscription:records.subscription({workspace_preferences}),
        free_access_expires_at:records.freeAccessExpiry({workspace_preferences}),
        free_messages_remaining:beta_message_limit == null ? null
          : Math.max(0,beta_message_limit-beta_messages_used-beta_messages_pending),
      }));
      return res.json({items,total:count,more:offset+pageSize<count,plans:records.plans});
    }
    if (req.method==="POST" && action==="grant_free_access") {
      const {id,plan}=req.body || {};
      if (!records.uuid(id) || typeof plan!=="string" || !Object.hasOwn(records.plans,plan)) {
        return res.status(400).json({error:"Choose an account and either 1 month or 1 year."});
      }
      const {data:owner,error:readError}=await sb.from("users").select("account_access,beta_message_limit,workspace_preferences")
        .eq("id",id).not("workspace_preferences","cs",archivedTest).maybeSingle();
      if (readError) throw new Error("Could not load the account.");
      if (!owner) return res.status(404).json({error:"Account not found."});
      if (records.subscription(owner)) return res.status(409).json({error:"This account has a paid-plan record. Review its plan in Payments."});
      const expiresAt=new Date(Date.now()+records.plans[plan].days*86400000).toISOString();
      const updates={
        account_access:"active",
        beta_message_limit:owner.beta_message_limit ?? 500,
        workspace_preferences:{...owner.workspace_preferences,free_access_expires_at:expiresAt},
      };
      if (owner.account_access!=="active") updates.access_version=randomUUID();
      const {data,error}=await sb.from("users").update(updates).eq("id",id)
        .eq("account_access",owner.account_access).eq("workspace_preferences",JSON.stringify(owner.workspace_preferences))
        .select("id").maybeSingle();
      if (error) throw new Error("Could not grant free access.");
      if (!data) return res.status(409).json({error:"This account changed. Refresh Users and try again."});
      return res.json({expires_at:expiresAt});
    }
    if (req.method==="GET" && action==="user_payment" && records.uuid(req.query.id)) {
      const [owner,bucket]=await Promise.all([records.ownerRecord(sb,req.query.id),records.privateBucket(sb)]);
      if (!owner) return res.status(404).json({error:"Account not found."});
      const proof=await records.readRecord(bucket,records.paymentPath(owner.id));
      return res.json({payment:paymentSummary(owner,proof),plans:records.plans});
    }
    if (req.method==="POST" && action==="user_access") {
      const {id,from,to}=req.body || {};
      if (!records.uuid(id) || !accessStates.includes(from) || !["active","suspended"].includes(to) || from===to) {
        return res.status(400).json({error:"Choose a valid account access change."});
      }
      const {data,error}=await sb.from("users").update({account_access:to,access_version:randomUUID()})
        .not("workspace_preferences","cs",archivedTest)
        .eq("id",id).eq("account_access",from).select(userFields).maybeSingle();
      if (error) throw new Error("Could not update account access.");
      if (!data) return res.status(409).json({error:"This account changed. Refresh Users and try again."});
      return res.json({user:data});
    }
    if (req.method==="POST" && action==="review") {
      const {id,key,decision,plan}=req.body || {};
      return res.json(await records.reviewPayment(sb,id,key,decision,plan));
    }
    const bucket=await records.privateBucket(sb);
    if (req.method==="GET" && action==="inbox") {
      const offset=Number(req.query.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset<0 || offset>100000) return res.status(400).json({error:"Invalid page."});
      if (req.query.kind==="support") {
        const entries=await list(bucket,"support",offset);
        const tickets=await Promise.all(entries.filter(row=>row.name.endsWith(".json")).map(row=>records.readRecord(bucket,"support/"+row.name)));
        return res.json({items:tickets.filter(Boolean),more:entries.length===pageSize});
      }
      if (req.query.kind!=="payments") return res.status(400).json({error:"Choose an inbox."});
      const entries=await list(bucket,"",offset);
      const items=await Promise.all(entries.filter(row=>records.uuid(row.name)).map(async row=>{
        const proof=await records.readRecord(bucket,records.paymentPath(row.name));
        if (!proof) return null;
        const owner=await records.ownerRecord(sb,row.name);
        if (!owner) return null;
        return paymentSummary(owner,proof);
      }));
      return res.json({items:items.filter(Boolean),more:entries.length===pageSize});
    }
    if (req.method==="GET" && action==="proof" && records.uuid(req.query.id)) {
      const proof=await records.readRecord(bucket,records.paymentPath(req.query.id));
      if (!proof || records.proofKey(proof)!==req.query.key) return res.status(404).json({error:"Payment proof not found."});
      return res.json({image:proof.screenshot,type:proof.image_type});
    }
    if (req.method==="POST" && action==="ticket" && records.ticketId(req.body?.id)) {
      const path=records.supportPath(req.body.id);
      const ticket=await records.readRecord(bucket,path);
      if (!ticket) return res.status(404).json({error:"Support request not found."});
      const status=req.body.status;
      if (!["open","resolved"].includes(status)) return res.status(400).json({error:"Choose a valid ticket status."});
      if (ticket.status!==status) {
        const resolved_at=status==="resolved" ? new Date().toISOString() : null;
        if (await records.writeRecord(bucket,path,{...ticket,status,resolved_at},true)) throw new Error("Could not update the support request.");
      }
      return res.json({status});
    }
    return res.status(404).json({error:"Not found."});
  } catch(error) {
    return res.status(400).json({error:error instanceof Error ? error.message : "Admin request failed."});
  }
};
