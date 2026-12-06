(() => {
  const byId = id => document.getElementById(id);
  const profile = byId("account-profile-form");
  const password = byId("account-password-form");
  const payment = byId("account-payment-form");
  const supportForm = byId("account-support-form");
  const supportLink = byId("account-support-link");
  const supportTopic = byId("account-support-topic");
  const supportHistory = byId("account-support-history");
  const supportSummary = byId("account-support-summary");
  const refreshSupport = byId("account-support-refresh");
  const checkout = byId("account-checkout");
  const options = byId("account-plan-options");
  const upgradeStatus = byId("account-upgrade-status");
  const rupees = value => new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR",maximumFractionDigits:0}).format(value);
  let generation = 0, selected = "", upgrade = null, supportUrl = "";
  let supportGeneration = 0;
  const ticketDate = new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});

  function historyText(tag, value, className = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    return node;
  }

  async function loadSupportHistory() {
    const current = ++supportGeneration;
    const token = state.token;
    supportSummary.textContent = "Loading requests…";
    refreshSupport.disabled = true;
    try {
      const {tickets} = await apiFetch("/api/auth?action=support_history");
      if (current !== supportGeneration || token !== state.token) return;
      if (!Array.isArray(tickets)) throw new Error("Support history is temporarily unavailable.");
      const resolved = tickets.filter(ticket => ticket.status === "resolved").length;
      supportSummary.textContent = tickets.length
        ? `${tickets.length} submitted · ${tickets.length - resolved} open · ${resolved} resolved`
        : "You haven’t submitted a support request yet.";
      supportHistory.replaceChildren(...tickets.map(ticket => {
        const row = historyText("details","","account-ticket");
        const summary = document.createElement("summary");
        const heading = historyText("span","","account-ticket-summary");
        const badge = historyText("span",ticket.status === "resolved" ? "Resolved" : "Open","account-ticket-badge");
        badge.dataset.status = ticket.status;
        heading.append(historyText("strong",ticket.subject),badge);
        summary.append(heading);
        row.append(summary,
          historyText("p",ticket.category+" · Submitted "+ticketDate.format(new Date(ticket.created_at))+" IST"),
          historyText("p",ticket.description,"account-ticket-description"));
        if (ticket.resolved_at) row.append(historyText("p","Resolved "+ticketDate.format(new Date(ticket.resolved_at))+" IST"));
        return row;
      }));
    } catch (error) {
      if (current === supportGeneration && token === state.token) {
        supportSummary.textContent = "Could not load support history. Tap Refresh status to try again.";
      }
    } finally {
      if (current === supportGeneration) refreshSupport.disabled = false;
    }
  }

  refreshSupport.addEventListener("click",loadSupportHistory);

  function renderPlans() {
    const plans = upgrade?.plans || {};
    if (!plans[selected]) selected = Object.keys(plans)[0] || "";
    options.replaceChildren();
    for (const [key,plan] of Object.entries(plans)) {
      const card = document.createElement("article");
      card.className = "account-card";
      const title = document.createElement("h2");
      title.textContent = plan.label;
      const price = document.createElement("div");
      price.className = "account-price";
      price.textContent = rupees(plan.amount) + (key === "monthly" ? " / month" : " / year");
      const items = document.createElement("ul");
      for (const feature of [
        "Bulk campaigns and scheduling within your applicable Meta limits",
        "Import Google Sheets, Excel or CSV and preview recipients before sending",
        "Shared two-way WhatsApp inbox, AI Replies and campaign workflows",
        "WhatsApp support when configured",
        "Meta and AI provider charges billed separately",
      ]) {
        const item = document.createElement("li");
        item.textContent = feature;
        items.append(item);
      }
      const choose = document.createElement("button");
      choose.type = "button";
      choose.className = "workflow-control";
      choose.setAttribute("aria-pressed", String(selected === key));
      choose.textContent = selected === key ? plan.label + " selected" : "Select " + plan.label;
      choose.disabled = Boolean(upgrade?.pending);
      choose.addEventListener("click", () => { selected = key; payment.reset(); renderPlans(); options.querySelector('[aria-pressed="true"]')?.focus(); });
      card.append(title,price,items,choose);
      options.append(card);
    }
    const plan = plans[selected];
    const canPay = Boolean(plan?.qr) && !upgrade?.pending;
    checkout.hidden = !plan || Boolean(upgrade?.pending);
    byId("account-qr-card").hidden = !canPay;
    payment.querySelector('button[type="submit"]').disabled = !canPay;
    const qr = byId("account-plan-qr");
    const bundledQr = ["/chalado-monthly-upi-699.jpg", "/chalado-yearly-upi-6999.jpg"].includes(plan?.qr);
    byId("account-plan-qr-frame").classList.toggle("account-qr-cropped", bundledQr);
    if (canPay) {
      qr.src = plan.qr;
      byId("account-checkout-price").textContent = "Pay " + rupees(plan.amount) + " via UPI";
    } else {
      qr.removeAttribute("src");
    }
    const paid = upgrade?.subscription;
    upgradeStatus.textContent = upgrade?.pending
      ? "Payment proof submitted · Pending verification · " + rupees(upgrade.pending.amount)
      : upgrade?.status === "rejected" ? "Your last payment proof was rejected. Review the payment details before submitting again."
      : paid?.active ? (paid.plan === "yearly" ? "Yearly" : "Monthly") + " plan active until " + new Date(paid.expires_at).toLocaleDateString()
      : plan?.qr ? "" : "Payment submissions open once the UPI QR for this plan is available.";
  }

  window.loadAccountTools = async section => {
    const ticket = ++generation;
    const token = state.token;
    const status = byId(section === "profile" ? "profile-status" : "account-" + section + "-status");
    status.textContent = "Loading…";
    if (section === "profile") profile.hidden = password.hidden = true;
    if (section === "support") {
      supportLink.hidden = true;
      supportUrl = "";
      supportHistory.replaceChildren();
      loadSupportHistory();
    }
    if (section === "upgrade") { upgrade = null; options.replaceChildren(); checkout.hidden = true; }
    try {
      const result = await apiFetch("/api/auth?action=account_tools&section=" + section);
      if (ticket !== generation || token !== state.token) return;
      status.textContent = "";
      if (section === "profile") {
        for (const field of ["name","email","phone","website","connectedPhone"]) profile.elements[field].value = result.account[field] || "";
        const quota = state.user.team_role ? null : state.user.beta_message_quota;
        const paid = state.user.subscription;
        byId("profile-plan-status").textContent = state.user.team_role ? ""
          : paid ? (paid.plan === "yearly" ? "Yearly" : "Monthly") + (paid.active ? " plan · Expires " : " plan · Expired ") + new Date(paid.expires_at).toLocaleDateString()
          : state.user.beta_expired ? "Free beta ended"
          : quota ? `Free beta · ${Math.max(0,quota.limit - (quota.used || 0) - (quota.pending || 0))} of ${quota.limit} messages remaining`
            + (state.user.free_access_expires_at ? " · Expires "+new Date(state.user.free_access_expires_at).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})+" IST" : "")
            : "";
        profile.hidden = password.hidden = false;
      } else if (section === "support") {
        supportUrl = result.support.whatsapp;
        supportLink.hidden = !supportUrl;

      } else {
        if (!result.upgrade) throw new Error("Open your own workspace to view upgrade options.");
        upgrade = result.upgrade;
        renderPlans();
      }
    } catch (error) {
      if (ticket === generation && token === state.token) status.textContent = error.message;
    }
  };

  supportLink.addEventListener("click", () => {
    if (!supportUrl || !supportForm.reportValidity()) return;
    const {subject, description} = supportForm.elements;
    for (const field of [subject, description]) {
      if (!field.value.trim()) {
        field.value = "";
        field.reportValidity();
        return;
      }
    }
    const url = new URL(supportUrl);
    url.searchParams.set("text", [
      "Hi ChalaDo Support,",
      "",
      "Category: " + supportTopic.value,
      "Subject: " + subject.value.trim(),
      "Description: " + description.value.trim(),
    ].join("\n"));
    window.open(url.href, "_blank", "noopener,noreferrer");
  });
  submit(supportForm,byId("account-support-status"),async ({subject,description},token) => {
    await post("support_ticket",{category:supportTopic.value,subject,description});
    if (token !== state.token) return;
    supportForm.reset();
    byId("account-support-status").textContent = "The ChalaDo support team has received your request.";
    await loadSupportHistory();
  });
  byId("account-show-passwords").addEventListener("change", event => {
    for (const name of ["currentPassword","newPassword","confirmation"]) password.elements[name].type = event.target.checked ? "text" : "password";
  });
  function submit(form, status, handler) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      const token = state.token;
      button.disabled = true;
      status.textContent = "";
      try {
        await handler(Object.fromEntries(new FormData(form)), token);
      } catch (error) {
        if (token === state.token) status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }
  const post = (action,body) => apiFetch("/api/auth?action=" + action,{method:"POST",body:JSON.stringify(body)});
  submit(profile,byId("profile-status"),async (data,token) => {
    await post("account_profile",{name:data.name,phone:data.phone,website:data.website});
    if (token !== state.token) return;
    byId("profile-status").textContent = "Profile saved.";
  });
  submit(password,byId("account-password-status"),async (data,token) => {
    if (data.newPassword !== data.confirmation) throw new Error("New passwords do not match.");
    const saved = await post("change_password",{currentPassword:data.currentPassword,newPassword:data.newPassword});
    if (token !== state.token) return;
    password.reset();
    for (const field of ["currentPassword","newPassword","confirmation"]) password.elements[field].type = "password";
    byId("account-password-status").textContent = saved.sessionsRevoked ? "Password updated. Other sign-ins have been ended." : "Password updated. Other sign-ins could not be ended.";
  });
  submit(payment,upgradeStatus,async ({utr,proof},token) => {
    const plan = selected;
    if (upgrade?.pending || !upgrade?.plans[plan]?.qr) throw new Error("UPI checkout is unavailable.");
    if (!proof?.size || proof.size > 2*1024*1024) throw new Error("Choose a JPEG or PNG payment screenshot up to 2 MB.");
    const screenshot = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(new Error("Could not read your screenshot."));
      reader.readAsDataURL(proof);
    });
    if (token !== state.token) return;
    const {pending} = await post("payment_proof",{plan,utr,screenshot});
    if (token !== state.token) return;
    payment.reset();
    if (upgrade) { upgrade.pending = pending; renderPlans(); }
  });
  if (["profile","support","upgrade"].includes(state.activeTab) && state.user) {
    window.loadAccountTools(state.activeTab);
  }
})();
