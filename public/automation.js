(() => {
  const element = name => document.getElementById("automation-" + name);
  const ownerState = { userId: null, workflows: [], selected: null, connected: false, runs: [], kits: [], templates: [] };
  const lookup = () => ownerState.workflows.find(workflow => workflow.id === ownerState.selected);
  const request = (action, body) => apiFetch(`/api/ai?action=${action}`, body
    ? { method: "POST", body: JSON.stringify(body) } : undefined);
  let working = false;
  let loadVersion = 0;
  let plan, dirty = false, selectedNode = "opening";
  const actionNames = { reply: "Send message", brochure: "Send brochure", buttons: "Send button menu",
    status: "Set lead status", add_tag: "Add tag", remove_tag: "Remove tag", handoff: "Hand off to team" };
  const statuses = ["Interested", "Demo Requested", "Follow-up Due", "Not Interested"];
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const emptyRule = (button = "") => ({ button, terms: [], any_message: false, first_inbound: false, requires_tag: "", days: [], actions: [] });
  const choicesFor = draft => draft.rules.flatMap(rule => rule.actions.flatMap(action => action.buttons || []));
  const splitList = value => value.split(",").map(item => item.trim()).filter(Boolean);
  const option = (value, label, selected) => `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const flowModes = { ai: "AI replies, then hands off", team: "Send straight to the team", none: "Wait for a manual reply" };
  const branchNames = { yes: "YES", no: "NO", stop: "STOP", other: "Anything else" };

  function renderCampaignGraph() {
    const flow = plan.campaign;
    const node = (id, eyebrow, title, detail) => `<button type="button" data-flow-node="${id}" aria-pressed="${selectedNode === id}" class="workflow-node">
      <span class="workflow-node-label">${eyebrow}</span><strong>${title}</strong>
      <span class="workflow-node-detail">${escapeHtml(detail)}</span></button>`;
    const chosen = ownerState.templates.find(item => item.name === flow.template && item.language === flow.language);
    element("graph").innerHTML = `<div class="workflow-graph-entry">
      ${node("opening", "CAMPAIGN START", "Send template", chosen?.name || flow.template || "Choose an approved template")}
      <span class="workflow-wire" aria-hidden="true"></span><span class="workflow-reply-marker">Customer replies</span>
    </div>
    <div class="workflow-graph-branches">
      ${Object.entries(branchNames).map(([key, label]) => node(key, label, { yes: "Reply", no: "Close campaign", stop: "Unsubscribe", other: "Fallback" }[key],
        key === "other" ? flowModes[flow.fallback] : flow[key] || (key === "stop" ? "Optional confirmation" : "Optional saved reply"))).join("")}
    </div>
    ${flow.fallback !== "none" ? `<div class="workflow-graph-handoff"><span class="workflow-wire" aria-hidden="true"></span>
      ${node("handoff", "TEAM", "Hand off in Inbox", "Flag the chat and pause AI")}</div>` : ""}`;
  }

  function renderCampaignInspector() {
    const flow = plan.campaign;
    const key = selectedNode;
    const title = { opening: "Starting message", yes: "When YES comes in", no: "When NO comes in", stop: "When STOP comes in", other: "If they write something else", handoff: "Team handoff" }[key];
    let fields;
    if (key === "opening") {
      const templates = ownerState.templates;
      const saved = `${flow.template}|${flow.language}`;
      const options = templates.map(item => option(`${item.name}|${item.language}`, `${item.name} · ${item.language}`, saved === `${item.name}|${item.language}`));
      if (flow.template && !templates.some(item => `${item.name}|${item.language}` === saved)) options.push(option(saved, `${flow.template} · ${flow.language}`, true));
      fields = `<label class="workflow-field">Campaign label<input data-campaign-field="label" maxlength="100" value="${escapeHtml(flow.label)}" placeholder="e.g. December appointments" /></label>
        <label class="workflow-field">Approved WhatsApp template<select data-campaign-field="opening">${option("", "Choose a template…", !flow.template)}${options.join("")}</select></label>
        ${!templates.length ? '<p>Connect WhatsApp or sync your approved templates.</p>' : ""}
        <button type="button" data-sync-flow-templates class="workflow-control">Sync templates</button>
        <p>Set recipients and fill template variables or media when launching the campaign.</p>`;
    } else if (key === "other") {
      fields = `<label class="workflow-field">How to respond<select data-campaign-field="fallback">
        ${Object.entries(flowModes).map(([value, label]) => option(value, label, value === flow.fallback)).join("")}</select></label>
        ${flow.fallback === "ai" ? `<label class="workflow-field">AI goal<textarea data-campaign-field="goal" maxlength="700" rows="4" placeholder="e.g. Answer product questions. If they request a call, ask for a suitable time.">${escapeHtml(flow.goal)}</textarea></label>
        <p>AI answers first. It uses your saved business facts and matches the customer's language.</p>` : ""}`;
    } else if (key === "handoff") {
      fields = '<p>The team sees a handoff badge and the request in the Inbox. AI pauses for that chat. If the workspace owner has SMS alerts configured, the owner can also receive an SMS.</p>';
    } else {
      const note = { yes: "The contact is marked Interested.", no: "This campaign stops for that contact.", stop: "The contact is opted out across the workspace. One confirmation is optional." }[key];
      const pdfs = ownerState.kits.filter(kit => kit.pdf);
      const selectedPdf = flow.yes_kit_id || "";
      if (selectedPdf && !pdfs.some(kit => kit.id === selectedPdf)) pdfs.push({ id:selectedPdf, name:"Previously selected PDF is unavailable" });
      const attachment = key === "yes" ? `<label class="workflow-field">Attach saved PDF<select data-campaign-field="yes_kit_id">
        ${option("", "No PDF", !selectedPdf)}${pdfs.map(kit => option(kit.id, kit.name, kit.id === selectedPdf)).join("")}</select></label>` : "";
      fields = `<label class="workflow-field">Saved reply<textarea data-campaign-field="${key}" maxlength="${key === "yes" && selectedPdf ? 1024 : 1400}" rows="5" placeholder="Write the reply you want to send">${escapeHtml(flow[key])}</textarea></label>${attachment}<p>${note}</p>`;
    }
    element("inspector").innerHTML = `<h2 class="font-semibold text-slate-900">${title}</h2>${fields}`;
  }

  function markEdited() {
    if (dirty) return;
    dirty = true;
    render();
  }

  function renderCanvas() {
    const choices = choicesFor(plan);
    element("canvas-name").value = plan.name;
    const campaign = Boolean(plan.campaign);
    element("canvas").classList.toggle("hidden", campaign);
    element("campaign-editor").classList.toggle("hidden", !campaign);
    element("ai-draft").classList.toggle("hidden", campaign);
    element("add-trigger").classList.toggle("hidden", campaign);
    element("manage-kits").classList.toggle("hidden", campaign);
    if (campaign) {
      element("canvas").replaceChildren();
      renderCampaignGraph();
      renderCampaignInspector();
      return;
    }
    element("add-trigger").disabled = plan.rules.length >= 5;
    element("canvas").innerHTML = plan.rules.map((rule, i) => {
      const mode = rule.button ? "button" : rule.any_message ? "any" : "terms";
      const label = choices.find(choice => choice.key === rule.button)?.title || "Unlinked choice";
      const triggerControls = rule.button ? `<p>When the customer taps <strong>${escapeHtml(label)}</strong></p>` : `
        <label class="workflow-field">Incoming message<select data-field="mode">
          ${option("terms", "Matches keywords or phrases", mode === "terms")}
          ${option("any", "Any eligible message", mode === "any")}
        </select></label>
        ${mode === "terms" ? `<label class="workflow-field">Keywords or phrases, separated by commas
          <input data-field="terms" value="${escapeHtml(rule.terms.join(", "))}" maxlength="1464" required placeholder="e.g. government exams, SSC, railway" /></label>
          ${rule.actions.some(action => action.type === "brochure") ? '<button type="button" data-op="kit-terms" class="workflow-control">Use brochure keywords</button>' : ""}` : ""}
        <label class="workflow-check"><input type="checkbox" data-field="first_inbound"${rule.first_inbound ? " checked" : ""} /> First customer message only</label>`;
      const addable = Object.entries(actionNames).filter(([type]) => !rule.actions.some(action => action.type === type));
      return `<section class="workflow-lane" tabindex="-1" data-rule="${i}">
        <div class="workflow-card workflow-trigger">
          <div class="workflow-card-heading"><strong>${rule.button ? "Menu branch" : "Trigger"}</strong>
          <div class="workflow-controls">
          <button class="workflow-control" type="button" data-op="rule-up"${i === 0 ? " disabled" : ""} aria-label="Move trigger up">↑</button>
          <button class="workflow-control" type="button" data-op="rule-down"${i === plan.rules.length - 1 ? " disabled" : ""} aria-label="Move trigger down">↓</button>
          <button class="workflow-control" type="button" data-op="remove-rule">Remove</button></div></div>
          ${triggerControls}
          <details${rule.days.length || rule.requires_tag ? " open" : ""}>
            <summary>Days and contact filters</summary>
            <label class="workflow-field">Contact must have this tag<input data-field="requires_tag" maxlength="40" value="${escapeHtml(rule.requires_tag)}" /></label>
            <div class="workflow-controls" aria-label="Days (IST)">${days.map(day => `<label class="workflow-check"><input type="checkbox" data-field="days" value="${day}"${rule.days.includes(day) ? " checked" : ""} /> ${day}</label>`).join("")}</div>
          </details>
        </div>
        ${rule.actions.map((action, j) => renderCard(action, j, rule.actions.length)).join("")}
        ${addable.length ? `<div class="workflow-connector" aria-hidden="true">↓</div>
          <label class="workflow-field workflow-add">Connect an action<select data-field="add-action">
          ${option("", "Choose an action…", true)}${addable.map(([value, title]) => option(value, title)).join("")}</select></label>` : ""}
      </section>`;
    }).join("");
  }

  function renderCard(action, i, total) {
    let editor = "";
    if (["reply", "buttons"].includes(action.type)) {
      editor = `<label class="workflow-field">WhatsApp message<textarea rows="2" data-field="text" maxlength="${action.type === "buttons" ? 1024 : 1400}" required>${escapeHtml(action.text || "")}</textarea></label>`;
    }
    if (action.type === "buttons") {
      editor += (action.buttons || []).map((choice, j) => {
        const linked = plan.rules.some(rule => rule.button === choice.key);
        return `<div class="workflow-choice" data-choice="${j}">
          <label class="workflow-field">Button label<input data-field="choice-title" maxlength="20" required value="${escapeHtml(choice.title)}" /></label>
          <button type="button" data-op="connect-choice" class="workflow-control"${!linked && plan.rules.length >= 5 ? " disabled" : ""}>${linked ? "↳ Open branch" : "+ Connect branch"}</button>
          <button type="button" data-op="remove-choice" class="workflow-control" aria-label="Remove button choice">×</button>
        </div>`;
      }).join("");
      if (action.buttons.length < 3) editor += '<button type="button" data-op="add-choice" class="workflow-control">+ Add button choice</button>';
    }
    if (action.type === "brochure") {
      const unavailable = action.kit_id && !ownerState.kits.some(kit => kit.id === action.kit_id);
      editor = `<label class="workflow-field">Saved brochure<select data-field="kit_id" required>
        ${option("", unavailable ? "Previous brochure unavailable" : "Choose a brochure…", !action.kit_id || unavailable)}
        ${ownerState.kits.map(kit => option(kit.id, kit.name, kit.id === action.kit_id)).join("")}
      </select></label>`;
      if (!ownerState.kits.length) editor += "<p>Add a brochure in AI Agent to connect it here.</p>";
    }
    if (action.type === "status") editor = `<label class="workflow-field">Lead status<select data-field="status">${statuses.map(status => option(status, status, status === action.status)).join("")}</select></label>`;
    if (["add_tag", "remove_tag"].includes(action.type)) editor = `<label class="workflow-field">Tag<input data-field="tag" maxlength="40" required value="${escapeHtml(action.tag || "")}" /></label>`;
    return `<div class="workflow-connector" aria-hidden="true">↓</div><div class="workflow-card" data-action-index="${i}">
      <div class="workflow-card-heading"><strong>${actionNames[action.type]}</strong><div class="workflow-controls">
        <button class="workflow-control" type="button" data-op="action-up"${i === 0 ? " disabled" : ""} aria-label="Move action up">↑</button>
        <button class="workflow-control" type="button" data-op="action-down"${i === total - 1 ? " disabled" : ""} aria-label="Move action down">↓</button>
        <button class="workflow-control" type="button" data-op="remove-action">Remove</button>
      </div></div>${editor}</div>`;
  }

  function renderActions(actions) {
    return `<ol class="list-decimal space-y-1 pl-5">${actions.map(action => {
      if (action.type === "reply") return `<li><strong>Reply:</strong> <span class="whitespace-pre-wrap">${escapeHtml(action.text)}</span></li>`;
      if (action.type === "buttons") {
        return `<li><strong>Send a menu:</strong> ${escapeHtml(action.text)}
          <div class="mt-1 flex flex-wrap gap-1.5">${action.buttons.map(button => `<span class="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs text-indigo-700">${escapeHtml(button.title)}</span>`).join("")}</div></li>`;
      }
      if (action.type === "brochure") return `<li><strong>Share brochure:</strong> ${escapeHtml(action.name)}${action.asset?.text ? ` <span class="whitespace-pre-wrap">${escapeHtml(action.asset.text)}</span>` : ""}</li>`;
      if (action.type === "status") return `<li><strong>Set lead status:</strong> ${escapeHtml(action.status)}</li>`;
      if (action.type === "add_tag" || action.type === "remove_tag") {
        return `<li><strong>${action.type === "add_tag" ? "Add tag" : "Remove tag"}:</strong> ${escapeHtml(action.tag)}</li>`;
      }
      return "<li><strong>Hand off to team.</strong> Flag the chat in Inbox and pause AI on this chat.</li>";
    }).join("")}</ol>`;
  }

  function renderRules(plan) {
    if (plan.campaign) return `<p><strong>${escapeHtml(plan.campaign.label)}</strong> · ${escapeHtml(plan.campaign.template)}</p>
      ${["yes", "no", "stop"].map(key => `<p><strong>${key.toUpperCase()}</strong> · ${escapeHtml(plan.campaign[key] || "No reply")}</p>`).join("")}
      <p><strong>Anything else</strong> · ${escapeHtml(flowModes[plan.campaign.fallback])}</p>`;
    return plan.rules.map(rule => {
      const picked = plan.rules.flatMap(item => item.actions.flatMap(action => action.buttons || [])).find(button => button.key === rule.button);
      const trigger = rule.button ? `Customer taps ${picked?.title || rule.button}`
        : rule.any_message ? "Any eligible inbound message" : `Message matches any of ${rule.terms.join(", ")}`;
      const timing = rule.days.length ? ` · ${rule.days.join(", ")} (IST)` : "";
      const conditions = [rule.first_inbound ? "First customer message only" : "", rule.requires_tag ? `Requires tag: ${rule.requires_tag}` : ""].filter(Boolean);
      return `<div class="break-words rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <p class="mb-2 font-semibold text-slate-900">${escapeHtml([trigger + timing, ...conditions].join(" · "))}</p>${renderActions(rule.actions)}
      </div>`;
    }).join("");
  }

  function stateLabel(workflow) {
    if (workflow.enabled) return workflow.revision === workflow.approved_revision ? "Active" : "Active · edits awaiting approval";
    return workflow.approved_revision ? "Paused" : "Draft";
  }

  function render() {
    const selected = lookup();
    element("list").replaceChildren(...ownerState.workflows.map(workflow => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.workflowId = workflow.id;
      button.className = "w-full break-words rounded-lg px-3 py-2 text-left hover:bg-slate-50";
      button.disabled = working;
      if (workflow === selected) {
        button.classList.add("bg-indigo-50", "text-indigo-700");
        button.setAttribute("aria-current", "true");
      }
      const name = document.createElement("strong");
      name.textContent = workflow.draft.name;
      const badge = document.createElement("span");
      badge.className = "block text-xs text-slate-500";
      badge.textContent = stateLabel(workflow);
      button.append(name, badge);
      return button;
    }));
    element("new").disabled = working;
    element("new-campaign").disabled = working;
    element("canvas-fields").disabled = working;
    element("generate").disabled = working || dirty;
    element("test-form").querySelector("button").disabled = working || dirty;
    element("review").classList.toggle("hidden", !selected);
    element("recipes").classList.toggle("hidden", Boolean(selected));
    element("instruction-label").textContent = selected ? "What should change?" : "What should happen?";
    element("generate").textContent = selected ? "Revise draft" : "Create draft";
    if (selected) {
      const isCurrent = selected.enabled && selected.revision === selected.approved_revision;
      const campaign = Boolean(selected.draft.campaign);
      element("title").textContent = selected.draft.name;
      element("state").textContent = dirty ? "Unsaved card changes" : stateLabel(selected);
      const choice = element("choice");
      const previousChoice = choice.value;
      const options = new Map(selected.draft.rules.flatMap(rule => rule.actions.flatMap(action => action.buttons || [])).map(button => [button.key, button.title]));
      choice.replaceChildren(new Option("Test a text message", ""), ...[...options].map(([key, title]) => new Option(title, key)));
      choice.value = options.has(previousChoice) ? previousChoice : "";
      element("choice-wrap").classList.toggle("hidden", campaign || !options.size);
      element("test-form").querySelectorAll("[data-rule-test]").forEach(field => field.classList.toggle("hidden", campaign));
      element("active-rules").classList.toggle("hidden", !selected.approved || selected.revision === selected.approved_revision);
      element("approved-content").innerHTML = selected.approved ? renderRules(selected.approved) : "";
      element("approve").disabled = working || dirty || !ownerState.connected || isCurrent;
      element("approve").textContent = isCurrent ? "Approved & active" : "Approve & activate";
      element("pause").classList.toggle("hidden", !selected.enabled);
      element("pause").disabled = working;
      element("launch").classList.toggle("hidden", !campaign);
      element("launch").disabled = working || dirty || !isCurrent;
      element("connection").textContent = ownerState.connected
        ? campaign ? "Activate the draft, then use it in a campaign to connect the replies." : "The first matching rule runs. If more than one automation matches, the oldest one runs."
        : "Connect WhatsApp in Settings to activate. You can draft and test now.";
    }
    element("history").innerHTML = ownerState.runs.map(run => {
      const state = run.status === "running" && Date.now() - Date.parse(run.created_at) > 120000 ? "Outcome unconfirmed" : run.status;
      return `<div class="break-words border-b border-slate-100 pb-2"><strong>${escapeHtml(run.workflow_name)}</strong> · ${escapeHtml(state)}
        · ${Number(run.completed_actions)} actions · ${escapeHtml(new Date(run.created_at).toLocaleString())}
        ${run.detail ? `<p class="text-rose-700">${escapeHtml(run.detail)}</p>` : ""}</div>`;
    }).join("") || "No live runs yet.";
  }

  function choose(id, campaign = false) {
    ownerState.selected = id;
    plan = lookup() ? structuredClone(lookup().draft) : campaign ? {
      name: "", rules: [], campaign: { template: "", language: "", label: "", yes: "", no: "", stop: "", fallback: "ai", goal: "" },
    } : { name: "", rules: [emptyRule()] };
    selectedNode = "opening";
    dirty = false;
    element("instruction").value = "";
    element("test-form").reset();
    element("test-result").textContent = "";
    element("notice").textContent = "";
    renderCanvas();
    render();
  }

  async function perform(work) {
    if (working) return;
    const token = state.token;
    working = true;
    render();
    try {
      await work(() => token === state.token);
    } catch (error) {
      if (token === state.token) element("notice").textContent = error.message;
    } finally {
      working = false;
      render();
    }
  }

  function updateWorkflow(workflow) {
    const index = ownerState.workflows.findIndex(item => item.id === workflow.id);
    if (index < 0) ownerState.workflows.push(workflow);
    else ownerState.workflows[index] = workflow;
  }

  window.loadAutomationBuilder = async function () {
    const id = state.user?.id;
    const token = state.token;
    if (!id) return;
    if (ownerState.userId !== id) {
      Object.assign(ownerState, { userId: id, workflows: [], selected: null, connected: false, runs: [], kits: [], templates: [] });
      choose(null);
    }
    const version = ++loadVersion;
    try {
      const data = await request("workflows");
      if (version !== loadVersion || token !== state.token || ownerState.userId !== id) return;
      Object.assign(ownerState, { workflows: data.workflows, runs: data.runs, connected: data.connected, kits: data.kits || [] });
      renderCanvas();
      render();
      if (ownerState.connected) loadFlowTemplates().catch(() => {});
    } catch (error) {
      if (token === state.token) element("notice").textContent = error.message;
    }
  };

  element("new").addEventListener("click", () => {
    if (dirty && !confirm("Discard unsaved card changes?")) return;
    choose(null);
    element("canvas-name").focus();
  });
  element("new-campaign").addEventListener("click", () => {
    if (dirty && !confirm("Discard unsaved card changes?")) return;
    choose(null, true);
    element("canvas-name").focus();
  });

  async function loadFlowTemplates() {
    const token = state.token;
    const { templates } = await apiFetch("/api/templates");
    if (token !== state.token) return;
    ownerState.templates = (templates || []).filter(template => template.status === "APPROVED");
    if (plan?.campaign && selectedNode === "opening") renderCampaignInspector();
  }

  element("graph").addEventListener("click", event => {
    const card = event.target.closest("[data-flow-node]");
    if (!card) return;
    selectedNode = card.dataset.flowNode;
    for (const button of element("graph").querySelectorAll("[data-flow-node]")) {
      button.setAttribute("aria-pressed", String(button === card));
    }
    renderCampaignInspector();
    const field = element("inspector").querySelector("input, select, textarea");
    field?.focus({ preventScroll: true });
    if (mobileWorkspace.matches) element("inspector").scrollIntoView({ block: "nearest" });
  });
  element("inspector").addEventListener("click", event => {
    if (event.target.closest("[data-sync-flow-templates]")) {
      loadFlowTemplates().catch(error => { element("notice").textContent = error.message; });
    }
  });
  element("inspector").addEventListener("input", event => {
    const { campaignField } = event.target.dataset;
    if (!campaignField) return;
    if (campaignField === "opening") {
      [plan.campaign.template, plan.campaign.language] = event.target.value.split("|");
    } else {
      plan.campaign[campaignField] = event.target.value;
    }
    markEdited();
    renderCampaignGraph();
    if (campaignField === "fallback" || campaignField === "yes_kit_id") renderCampaignInspector();
  });
  element("launch").addEventListener("click", () => window.openWorkflowCampaign(lookup()));
  element("canvas-name").addEventListener("input", event => {
    plan.name = event.target.value;
    markEdited();
  });
  element("add-trigger").addEventListener("click", () => {
    plan.rules.push(emptyRule());
    markEdited();
    renderCanvas();
    element("canvas").lastElementChild.focus();
  });
  element("manage-kits").addEventListener("click", () => switchTab("ai", "form-add-kit"));

  function newChoice() {
    return { key: "b_" + crypto.randomUUID().slice(0, 18), title: "" };
  }

  element("canvas").addEventListener("input", event => {
    const input = event.target;
    const field = input.dataset.field;
    if (!field) return;
    const rule = plan.rules[Number(input.closest("[data-rule]").dataset.rule)];
    const card = input.closest("[data-action-index]");
    const action = card && rule.actions[Number(card.dataset.actionIndex)];
    if (field === "add-action") {
      const type = input.value;
      if (!Object.hasOwn(actionNames, type)) return;
      rule.actions.push(type === "buttons" ? { type, buttons: [newChoice()] }
        : type === "status" ? { type, status: statuses[0] } : { type });
      markEdited();
      renderCanvas();
      element("canvas").querySelector(`[data-rule="${plan.rules.indexOf(rule)}"] [data-action-index="${rule.actions.length - 1}"]`).querySelector("input, textarea, select, button")?.focus();
      return;
    }
    if (field === "mode") {
      rule.any_message = input.value === "any";
      if (rule.any_message) rule.terms = [];
      renderCanvas();
    } else if (field === "terms") rule.terms = splitList(input.value);
    else if (field === "days") rule.days = input.checked ? [...rule.days, input.value] : rule.days.filter(day => day !== input.value);
    else if (field === "choice-title") action.buttons[Number(input.closest("[data-choice]").dataset.choice)].title = input.value;
    else (action || rule)[field] = input.type === "checkbox" ? input.checked : input.value;
    markEdited();
  });

  element("canvas").addEventListener("click", event => {
    const button = event.target.closest("[data-op]");
    if (!button) return;
    const ruleIndex = Number(button.closest("[data-rule]").dataset.rule);
    const rule = plan.rules[ruleIndex];
    const cardIndex = Number(button.closest("[data-action-index]")?.dataset.actionIndex);
    const action = rule.actions[cardIndex];
    const choiceIndex = Number(button.closest("[data-choice]")?.dataset.choice);
    const op = button.dataset.op;
    let destination = ruleIndex;
    if (op === "connect-choice") {
      const key = action.buttons[choiceIndex].key;
      destination = plan.rules.findIndex(branch => branch.button === key);
      if (destination < 0) {
        plan.rules.push(emptyRule(key));
        destination = plan.rules.length - 1;
        markEdited();
      }
    } else {
      if (op === "remove-rule") plan.rules.splice(ruleIndex, 1);
      if (op === "remove-action") rule.actions.splice(cardIndex, 1);
      if (op === "add-choice") action.buttons.push(newChoice());
      if (op === "remove-choice") {
        const [removed] = action.buttons.splice(choiceIndex, 1);
        if (!choicesFor(plan).some(choice => choice.key === removed.key)) {
          plan.rules = plan.rules.filter(branch => branch.button !== removed.key);
        }
      }
      if (op === "kit-terms") {
        const kit = ownerState.kits.find(kit => kit.id === rule.actions.find(action => action.type === "brochure")?.kit_id);
        if (!kit?.keywords) {
          element("notice").textContent = "Select a brochure with saved keywords, or enter your own phrases.";
          return;
        }
        rule.terms = splitList(kit.keywords).slice(0, 24);
      }
      if (op.endsWith("-up") || op.endsWith("-down")) {
        const isRule = op.startsWith("rule-");
        const list = isRule ? plan.rules : rule.actions;
        const index = isRule ? ruleIndex : cardIndex;
        const next = index + (op.endsWith("-up") ? -1 : 1);
        [list[index], list[next]] = [list[next], list[index]];
        if (isRule) destination = next;
      }
      if (!plan.rules.length) plan.rules.push(emptyRule());
      markEdited();
    }
    renderCanvas();
    element("canvas").querySelector(`[data-rule="${destination}"]`)?.focus();
  });

  element("canvas-form").addEventListener("submit", event => {
    event.preventDefault();
    if (plan.rules.some(rule => !rule.actions.length)) {
      element("notice").textContent = "Connect at least one action to every trigger.";
      return;
    }
    const choices = choicesFor(plan);
    if (choices.some(choice => !plan.rules.some(rule => rule.button === choice.key)) ||
        plan.rules.some(rule => rule.button && !choices.some(choice => choice.key === rule.button))) {
      element("notice").textContent = "Connect each menu choice to a branch and remove any unlinked branches.";
      return;
    }
    perform(async current => {
      loadVersion++;
      const selected = lookup();
      const { workflow } = await request("workflow_save", { id: selected?.id, revision: selected?.revision, plan });
      if (!current()) return;
      updateWorkflow(workflow);
      choose(workflow.id);
      element("notice").textContent = "Draft saved. Try a sample message before activating.";
    });
  });
  element("recipes").addEventListener("click", event => {
    const recipe = event.target.closest("[data-automation-recipe]")?.dataset.automationRecipe;
    if (!recipe) return;
    const input = element("instruction");
    input.value = recipe === "menu"
      ? 'When a customer says “help” or “support”, send “What can we help you with?” with two buttons: “Order help” and “Talk to team”. On “Order help”, reply “Please share your order number” and flag the chat for the team. On “Talk to team”, reply “I’ll bring our team in” and hand off.'
      : 'On the first inbound WhatsApp message from a customer, reply “Thanks for reaching out! What can we help you with?” and add the tag “new inquiry”.';
    input.focus();
  });
  element("list").addEventListener("click", event => {
    const button = event.target.closest("[data-workflow-id]");
    if (button && !working && (!dirty || confirm("Discard unsaved card changes?"))) choose(button.dataset.workflowId);
  });
  element("refresh").addEventListener("click", () => window.loadAutomationBuilder());

  element("draft-form").addEventListener("submit", event => {
    event.preventDefault();
    perform(async current => {
      loadVersion++;
      const selected = lookup();
      element("notice").textContent = "Preparing draft…";
      const { workflow } = await request("workflow_draft", {
        id: selected?.id, revision: selected?.revision, instruction: element("instruction").value.trim(),
      });
      if (!current()) return;
      updateWorkflow(workflow);
      choose(workflow.id);
      element("notice").textContent = "Draft saved. Test the rules and approve when ready.";
    });
  });

  element("test-form").addEventListener("submit", event => {
    event.preventDefault();
    perform(async current => {
      const { id, revision } = lookup();
      element("notice").textContent = "";
      element("test-result").textContent = "Testing…";
      try {
        const { match, campaign } = await request("workflow_test", {
          id, revision, sample: element("sample").value, date: element("date").value,
          firstInbound: element("first-message").checked, sampleTags: element("sample-tags").value, pickedButton: element("choice").value,
        });
        if (!current()) return;
        if (campaign) {
          const route = campaign.branch === "other" ? flowModes[campaign.fallback] : branchNames[campaign.branch];
          element("test-result").textContent = [route, campaign.reply, campaign.brochure ? "PDF: " + campaign.brochure : ""].filter(Boolean).join(" · ");
          return;
        }
        element("test-result").innerHTML = match
          ? `<p class="mb-1 font-medium">This draft would run these actions</p>${renderActions(match.actions)}`
          : "This message would not trigger the draft.";
      } catch (error) {
        if (current()) element("test-result").textContent = error.message;
      }
    });
  });

  for (const [button, action, feedback] of [
    ["approve", "workflow_approve", "Approved and active."], ["pause", "workflow_pause", "Automation paused."],
  ]) {
    element(button).addEventListener("click", () => perform(async current => {
      const { id, revision } = lookup();
      loadVersion++;
      element("notice").textContent = "Saving…";
      const { workflow } = await request(action, { id, revision });
      if (!current()) return;
      updateWorkflow(workflow);
      element("notice").textContent = feedback;
    }));
  }
})();
