const legacyQuery = new URLSearchParams(location.search);
const legacyHash = new URLSearchParams(location.hash.slice(1));
if (legacyQuery.has("workspace") || legacyQuery.has("signup") || legacyHash.has("invite") || location.hash === "#access-revoked") {
  location.replace("/app" + location.search + location.hash);
}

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
