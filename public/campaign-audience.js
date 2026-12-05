function setupCampaignAudience(form) {
  const el = id => document.getElementById("bulk-" + id);
  const mapping = el("mapping"), status = el("counts");
  let tables = [], approved = null, version = 0, library;
  function invalidate(clear = false) {
    version++;
    approved = null;
    status.textContent = "";
    if (clear) { tables = []; mapping.replaceChildren(); }
  }
  for (const control of [form.elements.file, form.elements.recipient_mode, el("source-url")])
    control.addEventListener("input", () => invalidate(true));
  form.addEventListener("reset", () => invalidate(true));
  el("skip-contacted").addEventListener("change", () => invalidate());
  function select(label, values, selected) {
    const wrapper = document.createElement("label");
    wrapper.className = "block";
    wrapper.append(label + " ");
    const input = document.createElement("select");
    input.className = "rounded border p-1";
    values.forEach(([value, title]) => input.add(new Option(title, value)));
    input.value = selected;
    wrapper.append(input); mapping.append(wrapper);
    input.onchange = () => invalidate();
    return input;
  }
  let current, fields;
  function mapSheet(index) {
    mapping.replaceChildren();
    const sheet = select("Sheet", tables.map((t,i) => [String(i), t.name]), String(index));
    sheet.onchange = () => { invalidate(); mapSheet(Number(sheet.value)); };
    current = tables[index].rows;
    const options = (current[0] || []).map((v,i) => [String(i), String(v || "Column " + (i+1))]);
    fields = {};
    for (const [key, title, pattern] of [["phone","WhatsApp number",/phone|mobile|whatsapp|number/i],["name","Contact name",/^(full.?name|name|student name|customer name)$/i],["business_name","Business name",/business|institute|academy/i]]) {
      fields[key] = select(title, [["",key === "phone" ? "Choose column" : "Optional"], ...options], options.find(o => pattern.test(o[1]))?.[0] || "");
    }
  }
  async function excel(bytes) {
    if (!library) library = new Promise((resolve,reject) => {
      const script = document.createElement("script"); script.src = "/vendor/exceljs.min.js";
      script.onload = resolve; script.onerror = () => { library = null; reject(Error("Could not load Excel reader.")); };
      document.head.append(script);
    });
    await library;
    const book = new ExcelJS.Workbook(); await book.xlsx.load(bytes);
    return book.worksheets.map(sheet => {
      const rows = [];
      sheet.eachRow(row => { const cells = []; row.eachCell((cell,col) => { cells[col-1] = cell.text; }); rows.push(Array.from(cells, v => v || "")); });
      return {name:sheet.name,rows};
    }).filter(sheet => sheet.rows.length);
  }
  el("fetch").onclick = async () => {
    invalidate(true);
    const ticket = version;
    try {
      let file = form.elements.file.files[0], csv;
      if (form.elements.recipient_mode.value === "link") {
        const url = new URL(el("source-url").value.trim());
        const google = url.hostname === "docs.google.com" && url.pathname.match(/^\/spreadsheets\/d\/([\w-]+)/);
        if (google) {
          url.pathname = "/spreadsheets/d/" + google[1] + "/export";
          const gid = url.searchParams.get("gid") || new URLSearchParams(url.hash.slice(1)).get("gid");
          url.search = gid ? new URLSearchParams({format:"csv",gid}).toString() : "format=xlsx";
          url.hash = ""; csv = Boolean(gid);
        } else if (/^(1drv\.ms|onedrive\.live\.com)$/.test(url.hostname) || url.hostname.endsWith(".sharepoint.com")) {
          url.searchParams.set("download","1"); csv = false;
        } else throw Error("Choose a Google Sheets or Microsoft Excel link.");
        if (url.protocol !== "https:") throw Error("Use an HTTPS spreadsheet link.");
        const response = await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer"});
        if (!response.ok || /text\/html/.test(response.headers.get("content-type") || "")) throw Error("This link requires access. Upload the workbook or use a viewable download link.");
        file = await response.blob();
      } else csv = /\.csv$/i.test(file?.name);
      if (!file || file.size > 12*1024*1024) throw Error("Choose a spreadsheet under 12 MB.");
      const loaded = csv ? [{name:"CSV",rows:parseCsvText((await file.text()).replace(/^\uFEFF/,""),true)}] : await excel(await file.arrayBuffer());
      if (ticket !== version) return;
      if (!loaded.length || !loaded[0].rows.length) throw Error("The spreadsheet is empty.");
      tables = loaded; mapSheet(0); status.textContent = "Choose columns and review recipients.";
    } catch(error) { if (ticket === version) status.textContent = error instanceof TypeError ? "Cannot read this link. Upload the workbook or use a viewable download link." : error.message; }
  };
  el("review").onclick = async () => {
    invalidate();
    const ticket = version;
    try {
      if (!tables.length || fields.phone.value === "") throw Error("Load a sheet and select its phone column.");
      const rows = [], seen = new Set();
      let invalid = 0, duplicate = 0, opted = 0, contacted = 0;
      for (const values of current.slice(1)) {
        const row = Object.fromEntries(Object.entries(fields).map(([k,input]) => [k,values[input.value] || ""]));
        let phone = String(row.phone).trim().replace(/[\s().-]/g,"").replace(/^\+/,"");
        if (!/^[1-9]\d{9,14}$/.test(phone)) { invalid++; continue; }
        if (phone.length === 10) phone = "91"+phone;
        if (seen.has(phone)) { duplicate++; continue; }
        seen.add(phone); rows.push({...row,phone});
      }
      const eligible = [];
      for (let i=0; i<rows.length; i+=100) {
        const batch = rows.slice(i,i+100);
        const result = await apiFetch("/api/leads?action=audience_review",{method:"POST",body:JSON.stringify({phones:batch.map(r=>r.phone),skipContacted:el("skip-contacted").checked})});
        if (ticket !== version) return;
        for (const row of batch) {
          if (result.opted.includes(row.phone)) opted++;
          else if (result.contacted.includes(row.phone)) contacted++;
          else eligible.push(row);
        }
      }
      approved = eligible;
      status.textContent = [current.length-1+" rows",duplicate+" duplicates",invalid+" invalid",opted+" opted out",contacted+" previously contacted",eligible.length+" eligible"].join(" · ");
      if (eligible.length) status.textContent += " — " + eligible.slice(0,3).map(r=>[r.name,r.phone].filter(Boolean).join(" ")).join(", ");
    } catch(error) { if(ticket === version) status.textContent = error.message; }
  };
  return {snapshot() { if (!approved?.length) throw Error("Review recipients and confirm there are eligible numbers first."); return approved.slice(); }};
}
