const $=selector=>document.querySelector(selector);
const params=new URLSearchParams(location.search),pin=params.get("pin")||"";
const fragment=new URLSearchParams(location.hash.slice(1));
const tokenKey=`penultimate-registration-staff-${pin}`;
let token=fragment.get("token")||sessionStorage.getItem(tokenKey)||"";
if(token){sessionStorage.setItem(tokenKey,token);history.replaceState(null,"",location.pathname+location.search);}
let selectedPerson=null,searchTimer=0,searchSequence=0,refreshTimer=0;
const api=String(window.LIVE_EVENT_API_BASE||"").replace(/\/$/,"");
const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
function message(selector,text,type=""){const node=$(selector);node.textContent=text||"";node.className="message"+(type?` ${type}`:"");}
function connection(online,text){const node=$("#registrationConnection");node.dataset.online=String(online);node.textContent=text;}
async function request(path,{method="GET",body}={}){
 const response=await fetch(`${api}/api/registration-events/${pin}/${path}`,{method,headers:{...(body?{"Content-Type":"application/json"}:{}),Authorization:`Bearer ${token}`},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json().catch(()=>({}));if(!response.ok||!data.ok)throw Error(data.message||"Could not reach the registration service.");return data;
}
function selectPerson(person){
 selectedPerson=person;$("#selectedAttendeeName").textContent=person.display_name;$("#attendeeRegisterForm").hidden=person.registered;$("#attendeeTicketNumber").value="";$("#attendeeSearchResults").replaceChildren();
  if(person.registered)message("#attendeeSearchMessage",`${person.display_name} has already been registered. Choose another attendee.`,"error");
 else{message("#attendeeSearchMessage","");$("#attendeeTicketNumber").focus();}
}
async function search(query,sequence){
 if(query.trim().length<2){$("#attendeeSearchResults").replaceChildren();message("#attendeeSearchMessage","");return;}
 try{const data=await request(`search?q=${encodeURIComponent(query.trim())}`);if(sequence!==searchSequence)return;
  const matches=data.matches||[];$("#attendeeSearchResults").innerHTML=matches.map((person,index)=>`<button class="registration-search-option" type="button" role="option" data-index="${index}" ${person.registered?"aria-disabled=\"true\"":""}><strong>${escapeHTML(person.display_name)}</strong><span>${person.registered?"Already registered":"Select attendee"}</span></button>`).join("");
  $("#attendeeSearchResults").querySelectorAll("[data-index]").forEach(button=>button.addEventListener("click",()=>selectPerson(matches[Number(button.dataset.index)])));
  message("#attendeeSearchMessage",matches.length?"Select the matching attendee.":"No class members match that search.");
 }catch(error){if(sequence===searchSequence)message("#attendeeSearchMessage",error.message,"error");}
}
async function refresh(){
 if(!api||!/^\d{6}$/.test(pin)||!token){connection(false,"Staff link is incomplete");message("#attendeeSearchMessage","Open the private staff link supplied by the event organizer.","error");return;}
 try{const state=await request("staff-snapshot");$("#registrationEventName").textContent=state.title;$("#registrationStaffPin").textContent=`PIN ${state.pin}`;$("#registrationStaffCount").textContent=`${Number(state.registeredCount).toLocaleString()} of ${Number(state.rosterCount).toLocaleString()} registered`;
  const open=state.phase==="open";$("#staffPhase").textContent=open?"Registration open":"Closed";$("#staffPhase").dataset.phase=open?"voting":"finished";$("#attendeeSearch").disabled=!open;$("#registerAttendeeButton").disabled=!open;
  connection(true,"Connected to registration service");if(!open)message("#attendeeSearchMessage","Registration has closed for this event.");
 }catch(error){connection(false,error.message);}
}
$("#attendeeSearch").addEventListener("input",()=>{clearTimeout(searchTimer);const sequence=++searchSequence;searchTimer=setTimeout(()=>search($("#attendeeSearch").value,sequence),250);});
$("#attendeeSearchForm").addEventListener("submit",event=>{event.preventDefault();clearTimeout(searchTimer);const sequence=++searchSequence;search($("#attendeeSearch").value,sequence);});
$("#attendeeRegisterForm").addEventListener("submit",async event=>{
 event.preventDefault();if(!selectedPerson)return;const button=$("#registerAttendeeButton");button.disabled=true;message("#attendeeRegisterMessage","Saving registration…");
 try{const result=await request("register",{method:"POST",body:{voterId:selectedPerson.voter_id,ticketNumber:$("#attendeeTicketNumber").value}});message("#attendeeRegisterMessage",`${result.attendee.display_name} registered with number ${result.attendee.ticket_number}.`,"success");$("#attendeeRegisterForm").hidden=true;$("#attendeeSearch").value="";selectedPerson=null;await refresh();}
 catch(error){message("#attendeeRegisterMessage",error.message,"error");}
 finally{button.disabled=false;}
});
$("#clearAttendeeSelection").addEventListener("click",()=>{selectedPerson=null;$("#attendeeRegisterForm").hidden=true;$("#attendeeSearch").focus();});
await refresh();refreshTimer=setInterval(refresh,5000);
window.addEventListener("pagehide",()=>clearInterval(refreshTimer));
