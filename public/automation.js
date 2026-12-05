(() => {
  const element = name => document.getElementById("automation-" + name);
  const ownerState = { userId: null, workflows: [], selected: null, connected: false, runs: [] };
  const lookup = () => ownerState.workflows.find(workflow => workflow.id === ownerState.selected);
  const request = (action, body) => apiFetch(`/api/ai?action=${action}`, body
    ? { method: "POST", body: JSON.stringify(body) } : undefined);
  let working = false;
  let loadVersion = 0;

  function renderActions(actions) {
    return `<ol class="list-decimal space-y-1 pl-5">${actions.map(action => {
      if (action.type === "reply") return `<li><strong>Reply:</strong> <span class="whitespace-pre-wrap">${escapeHtml(action.text)}</span></li>`;
      if (action.type === "brochure") return `<li><strong>Share brochure:</strong> ${escapeHtml(action.name)}${action.asset?.text ? ` <span class="whitespace-pre-wrap">${escapeHtml(action.asset.text)}</span>` : ""}</li>`;
      if (action.type === "status") return `<li><strong>Set lead status:</strong> ${escapeHtml(action.status)}</li>`;
      if (action.type === "add_tag" || action.type === "remove_tag") {
        return `<li><strong>${action.type === "add_tag" ? "Add tag" : "Remove tag"}:</strong> ${escapeHtml(action.tag)}</li>`;
      }
      return "<li><strong>Hand off to team.</strong> Flag the chat in Inbox and pause AI on this chat.</li>";
    }).join("")}</ol>`;
  }

  function renderRules(plan) {
    return plan.rules.map(rule => {
      const trigger = rule.any_message ? "Any eligible inbound message" : `Message matches any of ${rule.terms.join(", ")}`;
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
    element("generate").disabled = working;
    element("test-form").querySelector("button").disabled = working;
    element("review").classList.toggle("hidden", !selected);
    element("instruction-label").textContent = selected ? "What should change?" : "What should happen?";
    element("generate").textContent = selected ? "Revise draft" : "Create draft";
    if (selected) {
      const isCurrent = selected.enabled && selected.revision === selected.approved_revision;
      element("title").textContent = selected.draft.name;
      element("state").textContent = stateLabel(selected);
      element("rules").innerHTML = renderRules(selected.draft);
      element("active-rules").classList.toggle("hidden", !selected.approved || selected.revision === selected.approved_revision);
      element("approved-content").innerHTML = selected.approved ? renderRules(selected.approved) : "";
      element("approve").disabled = working || !ownerState.connected || isCurrent;
      element("approve").textContent = isCurrent ? "Approved & active" : "Approve & activate";
      element("pause").classList.toggle("hidden", !selected.enabled);
      element("pause").disabled = working;
      element("connection").textContent = ownerState.connected
        ? "The first matching rule runs. If more than one automation matches, the oldest one runs."
        : "Connect WhatsApp in Settings to activate. You can draft and test now.";
    }
    element("history").innerHTML = ownerState.runs.map(run => {
      const state = run.status === "running" && Date.now() - Date.parse(run.created_at) > 120000 ? "Outcome unconfirmed" : run.status;
      return `<div class="break-words border-b border-slate-100 pb-2"><strong>${escapeHtml(run.workflow_name)}</strong> · ${escapeHtml(state)}
        · ${Number(run.completed_actions)} actions · ${escapeHtml(new Date(run.created_at).toLocaleString())}
        ${run.detail ? `<p class="text-rose-700">${escapeHtml(run.detail)}</p>` : ""}</div>`;
    }).join("") || "No live runs yet.";
  }

  function choose(id) {
    ownerState.selected = id;
    element("instruction").value = "";
    element("test-form").reset();
    element("test-result").textContent = "";
    element("notice").textContent = "";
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
      Object.assign(ownerState, { userId: id, workflows: [], selected: null, connected: false, runs: [] });
      choose(null);
    }
    const version = ++loadVersion;
    try {
      const data = await request("workflows");
      if (version !== loadVersion || token !== state.token || ownerState.userId !== id) return;
      Object.assign(ownerState, { workflows: data.workflows, runs: data.runs, connected: data.connected });
      render();
    } catch (error) {
      if (token === state.token) element("notice").textContent = error.message;
    }
  };

  element("new").addEventListener("click", () => {
    choose(null);
    element("instruction").focus();
  });
  element("list").addEventListener("click", event => {
    const button = event.target.closest("[data-workflow-id]");
    if (button && !working) choose(button.dataset.workflowId);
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
        const { match } = await request("workflow_test", {
          id, revision, sample: element("sample").value, date: element("date").value,
          firstInbound: element("first-message").checked, sampleTags: element("sample-tags").value,
        });
        if (!current()) return;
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
