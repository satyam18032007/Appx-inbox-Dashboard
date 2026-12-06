const adminPortal = "https://chalado-admin.vercel.app/admin";

async function sendSupportEmail(ticket) {
  const {CHALADO_RESEND_API_KEY:key,CHALADO_SUPPORT_FROM_EMAIL:from}=process.env;
  if (!key || !from) return "unconfigured";
  try {
    const response=await fetch("https://api.resend.com/emails",{
      method:"POST",
      headers:{
        Authorization:"Bearer "+key,
        "Content-Type":"application/json",
        "Idempotency-Key":"chalado-support-"+ticket.id,
      },
      body:JSON.stringify({
        from,
        to:["chalado.support@gmail.com"],
        subject:"ChalaDo support request "+ticket.id,
        text:[ticket.category,ticket.subject,"From "+ticket.email,"",ticket.description,"",adminPortal].join("\n"),
      }),
      signal:AbortSignal.timeout(5000),
    });
    if (response.ok && typeof (await response.json()).id==="string") return "sent";
    console.warn("Support email rejected",response.status);
  } catch {
    console.warn("Support email request failed");
  }
  return "failed";
}

module.exports={sendSupportEmail};
