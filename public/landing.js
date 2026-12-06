const legacyQuery = new URLSearchParams(location.search);
const legacyHash = new URLSearchParams(location.hash.slice(1));
if (legacyQuery.has("workspace") || legacyQuery.has("signup") || legacyHash.has("invite") || location.hash === "#access-revoked") {
  location.replace("/app" + location.search + location.hash);
}

const featureSearch = document.getElementById("feature-search");
const filterBar = document.getElementById("feature-filters");
const searchWrap = document.getElementById("feature-search-wrap");
const featureCards = [...document.querySelectorAll("[data-feature]")].map(card => ({
  card, searchable: card.textContent.toLowerCase(),
}));

function filterFeatures() {
  const category = filterBar.querySelector('[aria-pressed="true"]').dataset.filter;
  const terms = featureSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let visible = 0;
  for (const { card, searchable } of featureCards) {
    card.hidden = (category !== "all" && category !== card.dataset.feature) ||
      !terms.every(term => searchable.includes(term));
    if (!card.hidden) visible++;
  }
  document.getElementById("feature-count").textContent = `${visible} ${visible === 1 ? "feature" : "features"}`;
  document.getElementById("feature-empty").hidden = visible > 0;
}

filterBar.addEventListener("click", event => {
  const selected = event.target.closest("[data-filter]");
  if (!selected) return;
  for (const button of filterBar.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button === selected));
  filterFeatures();
});
featureSearch.addEventListener("input", filterFeatures);
document.getElementById("feature-reset").addEventListener("click", () => {
  featureSearch.value = "";
  filterBar.querySelector('[data-filter="all"]').click();
  featureSearch.focus();
});
filterBar.hidden = searchWrap.hidden = false;
filterFeatures();

const industryCases = {
  education: [
    ["Course discovery", "Which batches are available?", "Reply with saved batch information and share a matching course brochure."],
    ["Demo enquiry", "Can I book a demo class?", "Collect the preferred time and flag the request for the team to confirm."],
    ["Admissions follow-up", "Please send me the admission details.", "Send an approved template and track delivery and replies."],
  ],
  retail: [
    ["Product enquiry", "Can you show me your collection?", "Send a matching catalogue or PDF based on what the customer asks about."],
    ["Order support", "I need help with an order.", "Offer an Order Help button, ask for the order number and hand off to the team."],
    ["Offers", "What is on sale this week?", "Use saved offer details in AI replies or send an approved campaign to your recipient list."],
  ],
  services: [
    ["Service enquiry", "What services do you offer?", "Use saved business information and share the relevant service brochure."],
    ["Quote request", "Can you give me a quote?", "Collect the details your team needs and mark the chat for follow-up."],
    ["Appointment enquiry", "Can I visit on Friday?", "Capture the proposed date and hand off for availability confirmation."],
  ],
  property: [
    ["Property discovery", "Can you send details for this project?", "Share the relevant project PDF or price list from your saved materials."],
    ["Lead qualification", "Do you have anything in my budget?", "Use verified project details, ask one follow-up question and tag the conversation."],
    ["Site visit", "Can I see the property this weekend?", "Collect the preferred slot and flag the request for your sales team."],
  ],
  events: [
    ["Event information", "Where is the event being held?", "Answer from your saved venue, date and event details."],
    ["Programme enquiry", "Can you send the schedule?", "Share the relevant programme PDF or brochure in the chat."],
    ["Attendee updates", "Will I get a reminder before it starts?", "Schedule an approved template campaign and review delivery outcomes."],
  ],
};
const industryBar = document.getElementById("industry-filters");
industryBar.hidden = false;
industryBar.addEventListener("click", event => {
  const selected = event.target.closest("[data-industry]");
  if (!selected) return;
  for (const button of industryBar.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button === selected));
  document.getElementById("industry-caption").textContent = selected.textContent;
  const rows = industryCases[selected.dataset.industry].map(([workflow, question, solution]) => {
    const row = document.createElement("tr");
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = workflow;
    row.append(heading);
    for (const [label, content] of [["Customer", `“${question}”`], ["ChalaDo", solution]]) {
      const cell = row.insertCell();
      const mobileLabel = document.createElement("span");
      mobileLabel.setAttribute("aria-hidden", "true");
      mobileLabel.textContent = label;
      cell.append(mobileLabel, document.createTextNode(content));
    }
    return row;
  });
  document.getElementById("industry-rows").replaceChildren(...rows);
});

const demoReplies = {
  courses: "The assistant shares the course brochure and asks what the customer would like to learn.",
  team: "The chat is flagged for a team reply, and automated replies pause for this contact.",
};

const demoButtons = document.querySelectorAll("[data-demo]");
for (const button of demoButtons) {
  button.addEventListener("click", () => {
    for (const option of demoButtons) option.setAttribute("aria-pressed", String(option === button));
    document.getElementById("demo-response").textContent = demoReplies[button.dataset.demo];
  });
}
