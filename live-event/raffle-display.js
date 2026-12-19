const $=selector=>document.querySelector(selector);
const pin=new URLSearchParams(location.search).get("pin")||"";
const api=String(window.LIVE_EVENT_API_BASE||"").replace(/\/$/,"");
let currentDrawId=null,pollTimer=0;
const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
function date(value){return value?new Intl.DateTimeFormat("en-NG",{timeZone:"Africa/Lagos",dateStyle:"medium",timeStyle:"short"}).format(new Date(value)):"";}
function render(data){
 $("#raffleDisplayTitle").textContent=data.title||"Penultimate Awards Raffle";$("#raffleDisplayEyebrow").textContent=data.phase==="closed"?"Registration closed · drawing winners":"Registration open · drawing winners";
 const draws=data.draws||[],latest=draws[0]||null;$("#raffleEmpty").hidden=!!latest;$("#raffleLatest").hidden=!latest;$("#raffleHistorySection").hidden=draws.length<2;
 if(latest){$("#raffleLatestPrize").textContent=latest.prize_name;$("#raffleLatestWinners").innerHTML=(latest.winners||[]).map((winner,index)=>`<div class="raffle-winner${index===0?" is-first":""}"><span class="raffle-winner-label">${Number(winner.position)===1?"Winner":"Winner "+Number(winner.position)}</span><strong>${escapeHTML(winner.display_name)}</strong><span class="raffle-ticket-number">Number ${escapeHTML(winner.ticket_number)}</span></div>`).join("");$("#raffleLatestTime").textContent=date(latest.created_at);
  if(currentDrawId!==latest.id){currentDrawId=latest.id;$("#raffleLatest").classList.remove("is-revealed");requestAnimationFrame(()=>requestAnimationFrame(()=>$("#raffleLatest").classList.add("is-revealed")));}
 }
 $("#raffleHistory").innerHTML=draws.slice(1).map(draw=>`<article class="raffle-history-item"><div><strong>${escapeHTML(draw.prize_name)}</strong><small>${escapeHTML(date(draw.created_at))}</small></div><div>${(draw.winners||[]).map(winner=>`${escapeHTML(winner.display_name)} · #${escapeHTML(winner.ticket_number)}`).join("<br>")}</div></article>`).join("");
 $("#raffleDisplayStatus").textContent=`${Number(data.registeredCount||0).toLocaleString()} attendee${Number(data.registeredCount||0)===1?"":"s"} registered`;
}
async function refresh(){
 if(!api||!/^\d{6}$/.test(pin)){$("#raffleDisplayStatus").textContent="Open a valid raffle display link from the organizer.";return;}
 try{const response=await fetch(`${api}/api/registration-events/${pin}/public`,{cache:"no-store"}),data=await response.json();if(!response.ok||!data.ok)throw Error(data.message||"Could not load raffle event.");render(data);}
 catch(error){$("#raffleDisplayStatus").textContent=error.message;}
}
await refresh();pollTimer=setInterval(refresh,2500);window.addEventListener("pagehide",()=>clearInterval(pollTimer));
