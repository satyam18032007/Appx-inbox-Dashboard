module.exports = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>ChalaDo Admin</title>
<style>
:root{color-scheme:light;font:16px system-ui;color:#15332e;background:#edf5f2}*{box-sizing:border-box}
body{margin:0}header{background:#143a33;color:#fff;padding:1rem max(1rem,calc((100vw - 68rem)/2));display:flex;justify-content:space-between;align-items:center;gap:1rem}
main{width:min(100%,70rem);padding:1rem;margin:auto}h1,h2,p{margin:0}h2{font-size:1.2rem}
form,article{background:white;padding:1.15rem;border:1px solid #cbded8;border-radius:.85rem;display:grid;gap:.8rem;overflow-wrap:anywhere}
form{max-width:28rem;margin:2rem auto}label{display:grid;gap:.3rem}input,button{font:inherit;border:1px solid #a8c5b9;border-radius:.5rem;padding:.55rem .75rem}
input{min-width:0}button{background:#fff;color:#18493d;cursor:pointer}button:disabled{opacity:.55;cursor:default}
.primary,[aria-pressed=true]{background:#166852;color:white;border-color:#166852}.reject{color:#922e39}
nav,.actions{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}.bar{display:flex;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1rem}
#items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:.85rem}
#status{margin:.75rem 0;min-height:1.2em}.muted{color:#536e67;font-size:.88rem}
#user-filters{display:flex;align-items:end;gap:.65rem;flex-wrap:wrap;max-width:none;margin:0 0 1rem}
#user-filters label:first-child{flex:1 1 16rem}select{font:inherit;border:1px solid #a8c5b9;border-radius:.5rem;padding:.55rem .75rem;background:#fff;color:inherit}
.access-status{font-weight:600;text-transform:capitalize}
.desc{white-space:pre-wrap}img{max-width:100%;height:auto;max-height:65vh;object-fit:contain}
[hidden]{display:none!important}
</style><script src="/admin-portal.js" defer></script></head>
<body><header><strong>ChalaDo Admin</strong><button id="logout" hidden>Sign out</button></header>
<main>
<form id="login"><h1>Admin sign in</h1>
<label>Email<input type="email" name="email" autocomplete="username" maxlength="254" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" maxlength="256" required></label>
<button class="primary" type="submit">Sign in</button></form>
<section id="dashboard" hidden>
<div class="bar"><nav aria-label="Admin sections"><button data-kind="payments" aria-pressed="true">Payments</button><button data-kind="support" aria-pressed="false">Support requests</button><button data-kind="users" aria-pressed="false">Users</button></nav>
<div class="actions"><button id="previous">Previous</button><button id="next">Next</button><button id="refresh">Refresh</button></div></div>
<form id="user-filters" hidden>
<label>Name or email<input name="search" type="search" maxlength="254"></label>
<label>Access status<select name="status"><option value="">All statuses</option><option value="pending">Pending approval</option><option value="active">Active</option><option value="suspended">Suspended</option></select></label>
<button type="submit">Search</button>
</form>
<div id="items"></div></section>
<p role="status" id="status"></p></main></body></html>`;
