(() => {
  const el=id=>document.getElementById(id);
  const status=el("status"), login=el("login"), items=el("items");
  const userFilters=el("user-filters");
  const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0});
  const planDate=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
  let kind="payments",offset=0,revision=0,more=false;

  function show(signedIn) {
    revision++;
    login.hidden=signedIn;
    el("dashboard").hidden=el("logout").hidden=!signedIn;
    if (!signedIn) {
      items.replaceChildren();
      userFilters.reset();
      offset=0;
    }
  }

  async function request(action,body,query={}) {
    const params=new URLSearchParams({action,...query});
    const response=await fetch("/api/admin?"+params,body===undefined ? undefined : {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    const result=await response.json().catch(()=>({}));
    if (!response.ok) {
      if (response.status===401 && action!=="login") show(false);
      throw new Error(result.error || "Request failed.");
    }
    return result;
  }

  function text(tag,value,className="") {
    const node=document.createElement(tag);
    node.className=className;
    node.textContent=value;
    return node;
  }

  function button(label,handler,className="") {
    const node=text("button",label,className);
    node.type="button";
    node.onclick=async()=>{
      node.disabled=true;
      try { await handler(); } catch (error) { status.textContent=error.message; }
      finally { node.disabled=false; }
    };
    return node;
  }

  function paidPlanActions(plans, item) {
    const actions=text("div","","actions");
    for (const [key,plan] of Object.entries(plans)) {
      const approve=button(`Approve ${plan.label} · ${money.format(plan.amount)}`,async()=>{
        if (!confirm(`Grant ${plan.days} days to ${item.email}? Confirm that ${money.format(item.amount)} with UTR ${item.utr} was credited to your bank account.`)) return;
        await request("review",{id:item.id,key:item.key,decision:"approved",plan:key});
        await refresh();
      },"primary");
      approve.disabled=item?.status!=="pending" || item.plan!==key || item.amount!==plan.amount;
      actions.append(approve);
    }
    return actions;
  }

  function paymentCard(item, showAccount=true) {
    const card=text("article","");
    if (showAccount) card.append(text("h2",item.name || "Workspace"),text("p",item.email,"muted"));
    const submittedPlan=item.plans[item.plan];
    card.append(text("p","Customer selected "+(submittedPlan ? submittedPlan.label+" · "+submittedPlan.days+" days · " : "Unknown plan · ")+money.format(item.amount)+" · "+item.status),
      text("p","UTR "+item.utr+" · "+new Date(item.submitted_at).toLocaleString(),"muted"));
    if (item.subscription) card.append(text("p","Plan expiry "+planDate.format(new Date(item.subscription.expires_at))+" IST","muted"));
    const actions=text("div","","actions");
    const image=document.createElement("img");
    image.alt="Payment screenshot submitted by the workspace";
    image.hidden=true;
    actions.append(button("View screenshot",async()=>{
      const proof=await request("proof",undefined,{id:item.id,key:item.key});
      if (!["image/jpeg","image/png"].includes(proof.type) || !/^[A-Za-z0-9+/]+={0,2}$/.test(proof.image || "")) throw new Error("Invalid screenshot.");
      image.src="data:"+proof.type+";base64,"+proof.image;
      image.hidden=false;
    }));
    if (item.status==="pending") {
      actions.append(button("Reject payment",async()=>{
        if (!confirm("Reject this payment proof?")) return;
        await request("review",{id:item.id,key:item.key,decision:"rejected"});
        await refresh();
      },"reject"));
    }
    card.append(actions,image);
    if (item.status==="pending") {
      card.append(text("p","Match the amount and UTR with your bank before approving.","muted"),paidPlanActions(item.plans,item));
    }
    return card;
  }

  function ticketCard(item) {
    const card=text("article","");
    const customer=[item.customer_name,item.email].filter(Boolean).join(" · ");
    card.append(text("h2",item.subject),text("p",customer,"muted"),text("p",item.category,"muted"),
      text("p",item.description,"desc"),text("p",(item.status==="resolved" ? "Resolved" : "Open")+" · Submitted "+planDate.format(new Date(item.created_at))+" IST","muted"));
    if (item.resolved_at) card.append(text("p","Resolved "+planDate.format(new Date(item.resolved_at))+" IST","muted"));
    const nextStatus=item.status==="resolved" ? "open" : "resolved";
    card.append(button(nextStatus==="open" ? "Reopen" : "Mark resolved",async()=>{
      await request("ticket",{id:item.id,status:nextStatus});
      await refresh();
    }));
    return card;
  }

  function userCard(item,plans) {
    const card=text("article","");
    const access=item.account_access;
    card.append(text("h2",item.name),text("p",item.email,"muted"),
      text("p",access==="pending" ? "Pending approval" : access,"access-status"));
    for (const [label,number] of [["Owner’s contact mobile",item.contact_mobile],["Connected WhatsApp",item.connected_phone]]) {
      const row=text("p",label+" · ","muted");
      const dial=typeof number==="string" ? number.replace(/[\s()-]/g,"") : "";
      if (/^\+?[1-9]\d{9,14}$/.test(dial)) {
        const link=text("a",number);
        link.href="tel:"+(/^[1-9]\d{9}$/.test(dial) ? "+91"+dial : dial);
        row.append(link);
      } else {
        row.append(number || "Not provided");
      }
      card.append(row);
    }
    if (item.created_at) card.append(text("p","Registered "+new Date(item.created_at).toLocaleDateString(),"muted"));
    if (item.subscription) {
      const plan=item.subscription;
      card.append(text("p",`${plan.plan==="monthly" ? "Monthly" : "Yearly"} plan · ${plan.active ? "Active" : "Expired"}`));
      if (plan.starts_at) card.append(text("p","Started "+planDate.format(new Date(plan.starts_at))+" IST","muted"));
      card.append(text("p",(plan.active ? "Expires " : "Expired ")+planDate.format(new Date(plan.expires_at))+" IST","muted"));
    } else {
      card.append(text("p","No paid plan","muted"));
      if (item.free_messages_remaining!=null) {
        card.append(text("p",item.free_messages_remaining+" free messages remaining","muted"));
      }
      if (item.free_access_expires_at) card.append(text("p","Free access expiry "+planDate.format(new Date(item.free_access_expires_at))+" IST","muted"));
    }
    const actions=text("div","","actions");
    const change=(label,to,className)=>button(label,async()=>{
      if (!confirm(label+" for "+item.email+"?")) return;
      await request("user_access",{id:item.id,from:access,to});
      if (kind==="users") await refresh();
    },className);
    if (access==="active") actions.append(change("Suspend access","suspended","reject"));
    if (item.subscription && access==="suspended") actions.append(change("Restore access","active","primary"));
    if (access==="pending") {
      if (item.subscription) actions.append(change("Grant access","active","primary"));
      actions.append(change("Deny access","suspended","reject"));
    }
    if (!item.subscription) {
      const free=text("div","","actions");
      free.hidden=true;
      for (const [key,plan] of Object.entries(plans)) {
        const label=`${plan.duration} (${plan.days} days)`;
        free.append(button(label,async()=>{
          if (!confirm(`Set free access for ${item.email} to ${label} from today? Existing message usage is preserved.`)) return;
          const result=await request("grant_free_access",{id:item.id,plan:key});
          if (kind==="users") {
            await refresh();
            status.textContent="Free access granted until "+planDate.format(new Date(result.expires_at))+" IST.";
          }
        },"primary"));
      }
      actions.append(button("Grant free access",()=>{free.hidden=!free.hidden;},"primary"));
      card.append(actions,free);
    } else card.append(actions);
    const payment=text("section","");
    payment.hidden=true;
    actions.append(button("Review payment & grant plan",async()=>{
      payment.replaceChildren();
      payment.hidden=true;
      const result=await request("user_payment",undefined,{id:item.id});
      if (result.payment) payment.append(paymentCard(result.payment,false));
      else payment.append(text("p","Waiting for payment proof. Approval opens after the customer submits a UTR and screenshot.","muted"),
        paidPlanActions(result.plans));
      payment.hidden=false;
    }));
    card.append(payment);
    return card;
  }

  async function refresh() {
    const current=++revision;
    const inbox=kind;
    userFilters.hidden=inbox!=="users";
    status.textContent="Loading…";
    items.replaceChildren();
    el("next").disabled=el("previous").disabled=true;
    try {
      const result=inbox==="users"
        ? await request("users",undefined,{offset,...Object.fromEntries(new FormData(userFilters))})
        : await request("inbox",undefined,{kind:inbox,offset});
      if (current!==revision) return;
      if (inbox==="users" && !result.items.length && offset>0) {
        offset=result.total ? Math.floor((result.total-1)/20)*20 : 0;
        return refresh();
      }
      more=result.more;
      const render={payments:paymentCard,support:ticketCard,users:userCard}[inbox];
      for (const item of result.items) items.append(inbox==="users" ? render(item,result.plans) : render(item));
      el("previous").disabled=offset===0;
      el("next").disabled=!more;
      status.textContent=inbox==="users"
        ? (result.total===0 ? "No matching users." : `Showing ${offset+1}–${offset+result.items.length} of ${result.total} users`)
        : (result.items.length ? "" : "No records on this page.");
    } catch(error) { if (current===revision || login.hidden===false) status.textContent=error.message; }
  }

  login.addEventListener("submit",async event=>{
    event.preventDefault();
    const submit=login.querySelector("button");
    if (submit.disabled) return;
    submit.disabled=true;
    try {
      await request("login",Object.fromEntries(new FormData(login)));
      show(true);
      await refresh();
    } catch(error) { status.textContent=error.message; }
    finally { login.elements.password.value="";submit.disabled=false; }
  });
  el("logout").onclick=async()=>{
    try { await request("logout",{});show(false);status.textContent="Signed out."; }
    catch(error) { status.textContent=error.message; }
  };
  document.querySelectorAll("[data-kind]").forEach(node=>node.onclick=()=>{
    kind=node.dataset.kind;offset=0;
    document.querySelectorAll("[data-kind]").forEach(button=>button.setAttribute("aria-pressed",String(button===node)));
    refresh();
  });
  el("refresh").onclick=refresh;
  userFilters.onsubmit=event=>{event.preventDefault();offset=0;refresh();};
  el("previous").onclick=()=>{offset=Math.max(0,offset-20);refresh();};
  el("next").onclick=()=>{if(more){offset+=20;refresh();}};
  request("session").then(()=>{show(true);return refresh();}).catch(()=>{show(false);});
})();
