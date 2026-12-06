(() => {
  const el=id=>document.getElementById(id);
  const status=el("status"), login=el("login"), items=el("items");
  const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0});
  let kind="payments",offset=0,revision=0,more=false;

  function show(signedIn) {
    revision++;
    login.hidden=signedIn;
    el("dashboard").hidden=el("logout").hidden=!signedIn;
    if (!signedIn) items.replaceChildren();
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

  function paymentCard(item) {
    const card=text("article","");
    card.append(text("h2",item.name || "Workspace"),text("p",item.email,"muted"),
      text("p",item.plan+" · "+money.format(item.amount)+" · "+item.status),
      text("p","UTR "+item.utr+" · "+new Date(item.submitted_at).toLocaleString(),"muted"));
    if (item.subscription) card.append(text("p","Plan expiry "+new Date(item.subscription.expires_at).toLocaleDateString(),"muted"));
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
      const review=decision=>async()=>{
        const message=decision==="approved"
          ? "Confirm you matched the credited payment amount and UTR. Approve this plan?"
          : "Reject this payment proof?";
        if (!confirm(message)) return;
        await request("review",{id:item.id,key:item.key,decision});
        await refresh();
      };
      actions.append(button("Approve plan",review("approved"),"primary"),button("Reject",review("rejected"),"reject"));
    }
    card.append(actions,image);
    return card;
  }

  function ticketCard(item) {
    const card=text("article","");
    card.append(text("h2",item.subject),text("p",item.email+" · "+item.category,"muted"),
      text("p",item.description,"desc"),text("p",item.status+" · "+new Date(item.created_at).toLocaleString(),"muted"));
    const nextStatus=item.status==="resolved" ? "open" : "resolved";
    card.append(button(nextStatus==="open" ? "Reopen" : "Mark resolved",async()=>{
      await request("ticket",{id:item.id,status:nextStatus});
      await refresh();
    }));
    return card;
  }

  async function refresh() {
    const current=++revision;
    const inbox=kind;
    status.textContent="Loading…";
    items.replaceChildren();
    el("next").disabled=el("previous").disabled=true;
    try {
      const result=await request("inbox",undefined,{kind:inbox,offset});
      if (current!==revision) return;
      more=result.more;
      for (const item of result.items) items.append(inbox==="payments" ? paymentCard(item) : ticketCard(item));
      el("previous").disabled=offset===0;
      el("next").disabled=!more;
      status.textContent=result.items.length ? "" : "No records on this page.";
    } catch(error) { status.textContent=error.message; }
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
  el("previous").onclick=()=>{offset=Math.max(0,offset-20);refresh();};
  el("next").onclick=()=>{if(more){offset+=20;refresh();}};
  request("session").then(()=>{show(true);return refresh();}).catch(()=>{show(false);});
})();
