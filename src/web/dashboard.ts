import type { Config } from "../config.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function dashboardHtml(c: Config): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Scoutbook · an agent that pays its own way</title>
<meta name="description" content="Scoutbook finds and ranks open crypto contests, sells its picks over x402 on Hedera, and runs its own books.">
<style>
:root{--bg:#0d0f12;--panel:#15181d;--line:#262a31;--text:#e7e9ec;--mute:#8b929c;--ok:#4cc38a;--bad:#e5484d;--warn:#f5a524;--accent:#7aa2f7}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:22px;margin:0}h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:28px 0 10px;font-weight:600}
.sub{color:var(--mute);margin:4px 0 0}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:20px}
.kpi{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px 14px}.kpi b{display:block;font-size:20px;font-variant-numeric:tabular-nums}.kpi span{color:var(--mute);font-size:12px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:14px}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--mute);font-weight:500}
td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.tag{display:inline-block;padding:1px 7px;border-radius:4px;font-size:12px;border:1px solid var(--line)}
.earn{color:var(--ok)}.spend{color:var(--warn)}.swap{color:var(--accent)}.decision{color:var(--mute)}.health{color:var(--mute)}
.ok{color:var(--ok)}.bad{color:var(--bad)}
form{display:flex;gap:8px}input{flex:1;background:#0b0d10;border:1px solid var(--line);color:var(--text);border-radius:6px;padding:9px 11px;font:inherit}
button{background:var(--accent);color:#0b0d10;border:0;border-radius:6px;padding:9px 14px;font-weight:600;cursor:pointer}button:disabled{opacity:.5}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:760px){.grid2{grid-template-columns:1fr}}
code{font-size:12px;color:var(--mute)}.call{font-weight:700;font-size:18px}
</style></head><body><main>
<h1>Scoutbook</h1>
<p class="sub">Finds and ranks open crypto contests, sells its picks to people and agents over x402 on Hedera, and runs its own books. Every earn, spend and decision below is on HCS.</p>
<div class="kpis" id="kpis"></div>

<h2>Try it: enter or skip?</h2>
<div class="panel">
<form id="vf"><input id="vu" placeholder="Paste a contest or bounty link" required><button id="vb">Get verdict</button></form>
<div id="vout" style="margin-top:12px"></div>
<p class="sub" style="font-size:13px">Free for people, 10 an hour. Agents pay per call: <code>POST /api/verdict</code> and <code>GET /api/feed</code> over x402 in HBAR. <a href="/.well-known/agent-card.json">Agent card</a> · <a href="/llms.txt">llms.txt</a> · ENS <code>${esc(c.ENS_NAME)}</code></p>
</div>

<div class="grid2">
<div><h2>The books decide</h2><div class="panel" id="books"></div></div>
<div><h2>Treasury (SaucerSwap)</h2><div class="panel" id="treasury"></div></div>
</div>

<h2>Ledger <a id="topic" style="text-transform:none;letter-spacing:0;font-weight:400"></a></h2>
<div class="panel"><table><thead><tr><th>When (UTC)</th><th>Kind</th><th>What</th><th class="num">Amount</th><th>Proof</th></tr></thead><tbody id="ledger"></tbody></table></div>

<h2>Find me on ENS <span class="sub" style="text-transform:none;letter-spacing:0;font-weight:400">ENSv2 on Sepolia, resolved live through the Universal Resolver</span></h2>
<div class="panel" id="ens"><p class="sub" style="margin:0">Resolving…</p></div>

<div class="grid2">
<div><h2>Top open contests right now</h2><div class="panel" id="feed"></div></div>
<div><h2>Health</h2><div class="panel" id="health"></div></div>
</div>
</main>
<script>
const $=(id)=>document.getElementById(id);
const esc=(s)=>String(s??"").replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
const hb=(t)=>(Number(t)/1e8).toLocaleString("en-US",{maximumFractionDigits:4});
async function load(){
  const s=await fetch("/api/state").then(r=>r.json());
  const b=s.books;
  const k=(label,val)=>'<div class="kpi"><b>'+val+'</b><span>'+label+'</span></div>';
  $("kpis").innerHTML=b?[
    k("HBAR balance",b.hbarBalance.toLocaleString("en-US",{maximumFractionDigits:3})),
    k("USDC runway",b.usdcBalance.toLocaleString("en-US",{maximumFractionDigits:2})),
    k("Revenue, 24h (HBAR)",b.revenue24hHbar.toLocaleString("en-US",{maximumFractionDigits:4})),
    k("Costs, 24h (HBAR)",b.cost24hHbar.toLocaleString("en-US",{maximumFractionDigits:4})),
    k("Mode",esc(s.mode)),
    k("Price per verdict (HBAR)",s.prices.verdictHbar)].join(""):k("Books","unavailable: "+esc(s.booksError));
  $("books").innerHTML=b?'<p style="margin:0 0 8px"><code>'+esc(s.summary)+'</code></p><p class="sub" style="font-size:13px;margin:0">Prices rise when busy or short on runway and never drop below cost. Spending stops at the daily cap or below $0.50. Every rule is in <a href="https://github.com/safwaankira/scoutbook/blob/main/src/policy/books.ts">src/policy/books.ts</a> with tests.</p>':"";
  let t=s.treasury;
  if(!t){const e=s.ledger.find(x=>x.kind==="swap"||(x.kind==="decision"&&x.memo.startsWith("treasury")));if(e)t={result:e.memo,txUrl:e.txUrl};}
  $("treasury").innerHTML=t?('<p style="margin:0">'+esc(t.result??t.note??"")+(t.reason?' <span class="bad">('+esc(t.reason)+')</span>':'')+'</p>'+(t.proposal?'<p class="sub" style="font-size:13px">Model proposed '+esc(t.proposal.direction)+' '+esc(t.proposal.amountHbar)+' HBAR: '+esc(t.proposal.reason)+'</p>':'')+(t.txUrl?'<a href="'+t.txUrl+'">swap on HashScan</a>':'')):'<p class="sub" style="margin:0">No treasury run yet.</p>';
  if(s.agent.topicUrl){$("topic").href=s.agent.topicUrl;$("topic").textContent="HCS topic "+s.agent.topic;}
  $("ledger").innerHTML=s.ledger.map(e=>'<tr><td>'+esc(e.ts.slice(5,16).replace("T"," "))+'</td><td><span class="tag '+e.kind+'">'+e.kind+'</span></td><td>'+esc(e.memo)+'</td><td class="num">'+(e.amountTinybar==="0"?"":e.token==="HBAR"?hb(e.amountTinybar)+" ℏ":e.token==="USDC"?(Number(e.amountTinybar)/1e6).toLocaleString("en-US",{maximumFractionDigits:6})+" USDC":"")+'</td><td>'+(e.txUrl?'<a href="'+e.txUrl+'">tx</a>':'')+(e.hcsSeq?' <code>#'+e.hcsSeq+'</code>':'')+'</td></tr>').join("")||'<tr><td colspan="5" class="sub">No events yet.</td></tr>';
  $("feed").innerHTML=(s.preview.length?'<table>'+s.preview.map(i=>'<tr><td><a href="'+esc(i.url)+'">'+esc(i.title)+'</a><br><span class="sub" style="font-size:12px">'+esc(i.why.join(" · "))+'</span></td><td class="num">'+i.score+'</td></tr>').join("")+'</table><p class="sub" style="font-size:12px;margin:8px 0 0">Top 5 of '+s.feedSize+'. Full feed: <code>GET /api/feed</code> (x402).</p>':'<p class="sub" style="margin:0">First scan running.</p>');
  const h=Object.entries(s.health);
  $("health").innerHTML=h.length?'<table>'+h.map(([n,v])=>'<tr><td>'+esc(n)+'</td><td class="'+(v.ok?"ok":"bad")+'">'+(v.ok?"ok":"down")+'</td><td class="sub">'+esc(v.detail)+'</td></tr>').join("")+'</table>':'<p class="sub" style="margin:0">Checks start after the first scan.</p>';
}
async function ens(){
  try{const p=await fetch("/api/ens").then(r=>r.json());if(p.error)throw new Error(p.error);
    $("ens").innerHTML='<table>'+p.entries.map(e=>'<tr><td><code>'+esc(e.name)+'</code></td><td>'+(e.web?'<a href="'+esc(e.web)+'">'+esc(e.web.replace("https://",""))+'</a>':'<span class="sub">no endpoint</span>')+'</td><td class="sub" style="font-size:12px">'+esc((e.context??"").split(String.fromCharCode(10))[0].slice(0,110))+'</td></tr>').join("")+'</table><p class="sub" style="font-size:12px;margin:8px 0 0">ENSIP-26 <code>agent-endpoint[web]</code> and <code>agent-context</code> records, read just now via <code>'+esc(p.resolver)+'</code>. JSON: <a href="/api/ens">/api/ens</a></p>';
  }catch(err){$("ens").innerHTML='<p class="sub" style="margin:0">ENS lookup failed: '+esc(err.message)+'</p>';}
}
ens();
$("vf").onsubmit=async(e)=>{e.preventDefault();$("vb").disabled=true;$("vout").innerHTML='<span class="sub">Reading the page…</span>';
  try{const r=await fetch("/api/try-verdict",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:$("vu").value})});const j=await r.json();
  if(!r.ok){$("vout").innerHTML='<span class="bad">'+esc(j.error)+'</span>';}
  else{$("vout").innerHTML='<div class="call '+(j.call==="ENTER"?"ok":j.call==="SKIP"?"bad":"")+'">'+j.call+'</div><table>'+j.checks.map(c=>'<tr><td>'+esc(c.rule.replace("_"," "))+'</td><td class="'+(c.pass===true?"ok":c.pass===false?"bad":"sub")+'">'+(c.pass===true?"yes":c.pass===false?"no":"unknown")+'</td><td class="sub">'+esc(c.evidence)+'</td></tr>').join("")+'</table>';load();}}
  catch(err){$("vout").textContent=String(err);}finally{$("vb").disabled=false;}};
load();setInterval(load,30000);
</script></body></html>`;
}
