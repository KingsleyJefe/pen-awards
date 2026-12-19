import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cfg=window.AWARDS_SUPABASE||{},db=cfg.url&&cfg.anonKey?createClient(cfg.url,cfg.anonKey):null;
const $=(s,r=document)=>r.querySelector(s), esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let session=null,election=null,stats=null,setId=null,xlsx=null,mammothLoad=null,draftDirty=false;let makeupCategories=[],makeupSelectedVoter=null,makeupLookupTimer=0,makeupLookupSequence=0;let registrationSession=null,registrationSessions=[],registrationSnapshot=null,registrationTimer=0;const registrationStorageKey="penultimate-registration-host-v1",registrationSessionsKey="penultimate-registration-host-sessions-v1";const registrationApi=String(window.LIVE_EVENT_API_BASE||"").replace(/\/$/,"");
const recoveryStorageKey="penultimate-admin-ballot-recovery-v1";
let recoveryRecord=null,recoveryTimer=0;
try{const stored=JSON.parse(localStorage.getItem(recoveryStorageKey)||"null");if(stored?.version===1&&Array.isArray(stored.rows)&&typeof stored.savedAt==="string")recoveryRecord=stored;}catch{}
const titles={overview:"Overview",awards:"Awards & nominees",voters:"Voter codes",registration:"Attendees & raffle",voting:"Voting controls",results:"Results & activity"};
function msg(s,t,cl=""){const e=$(s);e.textContent=t||"";e.className="message "+cl;}
if(!db){$("#configNotice").hidden=false;$("#loginButton").disabled=true;}
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();if(!db)return;$("#loginButton").disabled=true;
 const {data,error}=await db.auth.signInWithPassword({email:$("#email").value.trim(),password:$("#password").value});$("#loginButton").disabled=false;
 if(error){msg("#loginMessage","Sign-in failed. Check the administrator email and password.");return;}await enter(data.session);});
async function enter(s){if(!s||!db)return;const {data:a,error}=await db.from("admin_users").select("user_id").eq("user_id",s.user.id).maybeSingle();
 if(error||!a){await db.auth.signOut();$("#app").hidden=true;$("#login").hidden=false;msg("#loginMessage","This account does not have administrator access.");return;}
 session=s;$("#login").hidden=true;$("#app").hidden=false;$("#signedInAs").textContent=s.user.email||"Admin";$("#topUser").textContent=s.user.email||"";await refresh();await resumeRegistrationEvent();}
if(db){const {data}=await db.auth.getSession();if(data.session)await enter(data.session);}
$("#signOut").addEventListener("click",async()=>{await db.auth.signOut();clearInterval(registrationTimer);$("#app").hidden=true;$("#login").hidden=false;$("#password").value="";session=null;registrationSession=null;});
function view(n){document.querySelectorAll(".view").forEach(x=>x.hidden=x.id!=="view-"+n);document.querySelectorAll(".nav [data-view]").forEach(x=>x.classList.toggle("active",x.dataset.view===n));$("#sectionTitle").textContent=titles[n]||"Overview";}
document.querySelectorAll(".nav [data-view]").forEach(x=>x.addEventListener("click",()=>view(x.dataset.view)));
document.querySelectorAll("[data-jump]").forEach(x=>x.addEventListener("click",()=>view(x.dataset.jump)));
function badge(s,t="#overviewStatus"){const e=$(t);e.dataset.state=s||"draft";e.textContent=(s||"draft").replace(/^./,x=>x.toUpperCase());}
function date(v){return v?new Intl.DateTimeFormat("en-NG",{timeZone:"Africa/Lagos",dateStyle:"medium",timeStyle:"short"}).format(new Date(v)):"Not set";}
function local(v){return v?new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(v)).replace(" ","T"):"";}
async function refresh(){if(!db||!session)return;const a=await db.from("election_settings").select("*").eq("singleton",true).single();if(!a.error)election=a.data;
 const r=await db.rpc("get_admin_statistics");if(!r.error)stats=r.data;
 const ballot=await db.rpc("get_public_ballot");if(!ballot.error)makeupCategories=ballot.data?.categories||[];renderMakeupCategoryOptions();
 $("#syncState").textContent=a.error||r.error?"Supabase could not be reached. Check connection and project setup.":"Connected to Supabase.";
 if(election){$("#startsAt").value=local(election.starts_at);$("#endsAt").value=local(election.ends_at);$("#anonymous").checked=!!election.anonymous_voting;privacy();}
 if(stats)render(stats);await draftList();}
function audit(rows,n){const a=(rows||[]).slice(0,n);return a.length?a.map(x=>'<div class="audit-row"><time>'+esc(date(x.happened_at))+'</time><span>'+esc(x.action)+'</span><span>'+esc(x.entity)+'</span></div>').join(""):'<div class="empty">No admin actions recorded yet.</div>';}
const csvCell=value=>{let text=String(value??"");if(/^[\u0000-\u0020]*[=+\-@]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
function downloadCsv(filename,rows){const csv="\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n"),url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"})),link=document.createElement("a");link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function downloadResults(mode){if(!stats||stats.status!=="closed")return;const categories=stats.categories||[];if(!categories.length)return;const full=mode==="full",rows=[["Category",full?"Nominee":"Winner","Vote count","Vote share","Category vote total","Outcome"]];
 for(const category of categories){const title=category.title||"Untitled category",total=Math.max(0,Number(category.total)||0),nominees=(category.nominees||[]).map(n=>({name:n.name||"Unnamed nominee",votes:Math.max(0,Number(n.votes)||0)}));
  if(!nominees.length){rows.push([title,"No nominees",0,"0.0%",total,"No nominees"]);continue;}
  const top=Math.max(0,...nominees.map(n=>n.votes)),leaders=top>0?nominees.filter(n=>n.votes===top):[];
  if(full){for(const nominee of nominees){const share=total?nominee.votes*100/total:0,outcome=!top?"No votes recorded":nominee.votes===top?(leaders.length>1?"Joint winner":"Winner"):"Other";rows.push([title,nominee.name,nominee.votes,share.toFixed(1)+"%",total,outcome]);}}
  else if(!leaders.length)rows.push([title,"No votes recorded",0,"0.0%",total,"No votes recorded"]);
  else for(const nominee of leaders)rows.push([title,nominee.name,nominee.votes,(total?nominee.votes*100/total:0).toFixed(1)+"%",total,leaders.length>1?"Joint winner":"Winner"]);
 }
 const dateStamp=new Date().toISOString().slice(0,10);downloadCsv(`penultimate-awards-${full?"full-results":"winners"}-${dateStamp}.csv`,rows);}
function updateExportControls(s,categories){const ready=s.status==="closed"&&categories.length>0;$("#exportFullResults").disabled=!ready;$("#exportWinners").disabled=!ready;$("#exportHint").textContent=ready?"Voting is closed. These exports contain aggregate results only.":s.status==="closed"?"Voting is closed, but there are no category results to export.":"Exports become available after voting is closed.";}
function render(s){const b=Number(s.ballots||0),e=Number(s.eligible_voters||0),u=Number(s.used_codes||0),cats=s.categories||[],rate=e?Math.round(u*100/e)+"%":"—";
 [["mBallots",b],["rBallots",b],["mEligible",e],["rEligible",e],["rUsed",u],["mProgress",rate],["rProgress",rate],["mCategories",cats.length],["codeIssued",e],["makeupCodesIssued",Number(s.makeup_codes_issued||0)],["makeupCodesUsed",Number(s.makeup_codes_used||0)]].forEach(([id,v])=>$("#"+id).textContent=typeof v==="number"?v.toLocaleString():v);
 updateExportControls(s,cats);badge(s.status);badge(s.status,"#votingStatus");$("#windowSummary").textContent="Starts "+date(s.starts_at)+" · Ends "+date(s.ends_at);$("#recentAudit").innerHTML=audit(s.audit,4);$("#auditLog").innerHTML=audit(s.audit,30);updateMakeupFormState();
 $("#resultCategories").innerHTML=cats.length?cats.map(c=>'<div class="surface"><div class="surface-head"><h3>'+esc(c.title)+'</h3><span class="hint">'+Number(c.total||0)+' votes</span></div>'+(c.nominees||[]).map(n=>'<div class="bar-row"><span>'+esc(n.name)+'</span><div class="bar-track"><div class="bar-fill" style="width:'+Math.max(0,Math.min(100,Number(n.percentage||0)))+'%"></div></div><span>'+Number(n.votes||0)+' · '+Number(n.percentage||0).toFixed(1)+'%</span></div>').join("")+'</div>').join(""):'<div class="surface empty">Publish an awards setup to see results.</div>';
 $("#activity").innerHTML=(s.activity||[]).length?s.activity.map(d=>'<div class="audit-row"><time>'+esc(d.day)+'</time><span>'+Number(d.count)+' ballots</span><span>Submitted that day</span></div>').join(""):'<div class="empty">No ballots submitted yet.</div>';
 const named=s.identified_ballots||[];$("#identifiedSurface").hidden=!!s.anonymous_voting||!named.length;$("#identifiedBallots").innerHTML=named.map(v=>'<div class="audit-row"><span>'+esc(v.name)+'</span><time>'+esc(v.submitted_day)+'</time><span>'+v.selections.map(x=>esc(x.category)+": "+esc(x.nominee)).join(" · ")+'</span></div>').join("");}
function privacy(){$("#privacyHint").textContent=$("#anonymous").checked?"No voter identifier is stored with ballot choices. Admins receive aggregate results.":"Names are stored alongside choices and visible to admins; this locks after the first submission.";}
$("#anonymous").addEventListener("change",privacy);
function savePayload(status,now=false){const start=now?new Date().toISOString():($("#startsAt").value?new Date($("#startsAt").value+":00+01:00").toISOString():null),end=$("#endsAt").value?new Date($("#endsAt").value+":00+01:00").toISOString():null;
 if(start&&end&&new Date(end)<=new Date(start))throw Error("End time must be after start.");if(status==="scheduled"&&(!start||!end))throw Error("Set both dates before scheduling.");if(now&&end&&new Date(end)<=new Date())throw Error("End time has passed.");
 return{status:status||election.status,starts_at:start,ends_at:end,anonymous_voting:$("#anonymous").checked};}
async function saveWindow(status,now=false){try{const {error}=await db.from("election_settings").update(savePayload(status,now)).eq("singleton",true);if(error)throw error;msg("#votingMessage","Settings saved.","success");await refresh();}catch(e){msg("#votingMessage",e.message||"Could not save settings.");}}
$("#saveWindow").addEventListener("click",()=>saveWindow());$("#scheduleVoting").addEventListener("click",()=>saveWindow("scheduled"));$("#openVoting").addEventListener("click",()=>{if(confirm("Open voting now? Ballots are final."))saveWindow("open",true);});
$("#closeVoting").addEventListener("click",async()=>{if(!confirm("Close voting now?"))return;const {error}=await db.from("election_settings").update({status:"closed"}).eq("singleton",true);if(error)msg("#votingMessage","Could not close voting.");else{msg("#votingMessage","Voting is closed.","success");await refresh();}});
$("#refreshStats").addEventListener("click",refresh);
$("#exportFullResults").addEventListener("click",()=>downloadResults("full"));$("#exportWinners").addEventListener("click",()=>downloadResults("winners"));
async function wordTable(file){
 if(!mammothLoad)mammothLoad=new Promise((resolve,reject)=>{const script=document.createElement("script");script.src="https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js";script.onload=()=>resolve(window.mammoth);script.onerror=()=>{mammothLoad=null;reject(Error("Could not load the Word document reader. Check your internet connection and try again."));};document.head.append(script);});
 const mammoth=await mammothLoad;if(!mammoth?.convertToHtml)throw Error("The Word document reader could not start.");
 const result=await mammoth.convertToHtml({arrayBuffer:await file.arrayBuffer()}),doc=new DOMParser().parseFromString(result.value,"text/html");
 const table=[...doc.querySelectorAll("table")].find(t=>t.rows.length>1&&t.rows[0].cells.length);
 if(!table)throw Error("No Word table found. Add a table with column headers in its first row.");
 const headers=[...table.rows[0].cells].map(cell=>(cell.innerText||cell.textContent||"").replace(/\s+/g," ").trim());
 if(!headers.some(Boolean))throw Error("The first row of the Word table must contain column headers.");
 return [...table.rows].slice(1).map(row=>{const cells=[...row.cells],item={};headers.forEach((header,i)=>{if(header)item[header]=(cells[i]?.innerText||cells[i]?.textContent||"").replace(/\s+/g," ").trim();});return item;}).filter(item=>Object.values(item).some(Boolean));
}
async function sheet(file){if(/\.docx$/i.test(file.name))return wordTable(file);xlsx=xlsx||await import("https://esm.sh/xlsx@0.18.5");const w=xlsx.read(await file.arrayBuffer(),{type:"array"}),s=w.Sheets[w.SheetNames[0]];if(!s)throw Error("No worksheet found.");return xlsx.utils.sheet_to_json(s,{defval:"",raw:false});}
const key=v=>String(v).trim().toLowerCase().replace(/[\s-]+/g,"_");function norm(r){const o={};Object.entries(r||{}).forEach(([k,v])=>o[key(k)]=String(v??"").trim());return o;}function first(r,ks){for(const k of ks)if(r[k])return r[k];return "";}
let previewVisible=false;
const collapsedCategories=new Set();
function previewPhoto(value){if(!value)return "";try{const url=new URL(value,location.href);return url.protocol==="https:"?url.href:"";}catch{return "";}}
function previewInitials(value){return String(value||"").replace(/[^A-Za-z ]/g,"").split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase();}
function renderBallotPreview(rows){
 const groups=new Map();
 rows.forEach(r=>{const title=String(r.category||"").trim();if(!title)return;const key=title.toLowerCase();if(!groups.has(key))groups.set(key,{title,nominees:[]});if(String(r.nominee||"").trim())groups.get(key).nominees.push({name:r.nominee.trim(),photo:previewPhoto(r.photo_url)});});
 const categories=[...groups.values()];
 $("#previewContent").innerHTML=categories.length?'<h3>The realm awaits your judgement. Choose wisely.</h3>'+categories.map(c=>'<section class="preview-category"><h4>'+esc(c.title)+'</h4>'+(c.nominees.length?'<div class="preview-rail">'+c.nominees.map(n=>'<article class="preview-card">'+(n.photo?'<img src="'+esc(n.photo)+'" alt="" width="600" height="750" loading="lazy" decoding="async">':'')+'<span class="preview-initials"'+(n.photo?' hidden':'')+'>'+esc(previewInitials(n.name))+'</span><span class="preview-nominee-name">'+esc(n.name)+'</span></article>').join("")+'</div>':'<div class="preview-empty">Add nominees to preview this category.</div>')+'</section>').join(""):'<div class="preview-empty">Add categories and nominees to see the ballot preview.</div>';
 $("#previewContent").querySelectorAll(".preview-card img").forEach(img=>img.addEventListener("error",()=>{const fallback=img.parentElement.querySelector(".preview-initials");img.remove();if(fallback)fallback.hidden=false;},{once:true}));
}
function draw(rows){
 const groups=new Map();
 rows.forEach(r=>{const title=String(r.category||"").trim(),key=title.toLowerCase()||"__new_category";if(!groups.has(key))groups.set(key,{title:title||"New category",rows:[]});groups.get(key).rows.push(r);});
 $("#awardTableWrap").hidden=!rows.length;$("#rowTools").hidden=false;$("#reorderHint").hidden=!rows.length;$("#publishDraft").disabled=!setId||draftDirty;
 let rowIndex=0;
 $("#awardRows").innerHTML=[...groups.entries()].map(([key,group],groupIndex)=>{const collapsed=collapsedCategories.has(key),items=group.rows.map(r=>'<tr data-nominee-row data-category-group="'+esc(key)+'" data-row-index="'+rowIndex+++'"'+(collapsed?' hidden':'')+'><td><input data-f="category" value="'+esc(r.category)+'"></td><td><input data-f="category_description" value="'+esc(r.category_description)+'"></td><td><input data-f="nominee" value="'+esc(r.nominee)+'"></td><td><input data-f="nominee_description" value="'+esc(r.nominee_description)+'"></td><td><input class="photo" data-f="photo_url" value="'+esc(r.photo_url)+'"><input type="file" data-up accept="image/*" aria-label="Upload nominee photo"></td><td><button class="btn danger" type="button" data-remove>Remove</button></td></tr>').join("");return '<tr class="category-group-row"><td colspan="6"><div class="category-group-header"><button class="category-toggle" type="button" data-category-toggle="'+esc(key)+'" aria-expanded="'+(!collapsed)+'"><span class="category-chevron" aria-hidden="true"></span><strong>'+esc(group.title)+'</strong><span class="category-count">'+group.rows.length+' nominee'+(group.rows.length===1?'':'s')+'</span></button><div class="category-order-controls"><button class="category-order-button" type="button" data-category-move="up" data-category-key="'+esc(key)+'" aria-label="Move '+esc(group.title)+' up"'+(groupIndex===0?' disabled':'')+'>↑</button><button class="category-order-button" type="button" data-category-move="down" data-category-key="'+esc(key)+'" aria-label="Move '+esc(group.title)+' down"'+(groupIndex===groups.size-1?' disabled':'')+'>↓</button><button class="category-order-button category-drag-handle" type="button" draggable="true" data-category-drag data-category-key="'+esc(key)+'" aria-label="Drag to reorder '+esc(group.title)+'" title="Drag to reorder"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="3" r="1.3"/><circle cx="11" cy="3" r="1.3"/><circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="8" r="1.3"/><circle cx="5" cy="13" r="1.3"/><circle cx="11" cy="13" r="1.3"/></svg></button><button class="category-order-button" type="button" data-category-rename data-category-key="'+esc(key)+'" aria-label="Rename category '+esc(group.title)+'" title="Rename category"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 11.5V13h1.5L13 4.5 11.5 3 3 11.5Z"/><path d="m10.8 3.7 1.5 1.5"/></svg></button><button class="category-order-button category-delete-button" type="button" data-category-delete data-category-key="'+esc(key)+'" aria-label="Delete category '+esc(group.title)+'" title="Delete category"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5m-6 .5.6 8h4.8l.6-8M7 7v4M9 7v4"/></svg></button></div></div></td></tr>'+items;}).join("");
  enhanceNomineeRowsForMobile();renderBallotPreview(rows);
}
function enhanceNomineeRowsForMobile(){
 const labels=["Category","Category description","Nominee","Nominee description","Photo URL or upload","Remove"];
 $("#awardRows").querySelectorAll("tr[data-nominee-row]").forEach(row=>{
  const cells=[...row.cells];cells.forEach((cell,index)=>{const text=labels[index]||"Field",label=document.createElement("span");label.className="mobile-cell-label";label.textContent=text;cell.insertBefore(label,cell.firstChild);cell.querySelectorAll("[data-f]").forEach(input=>input.setAttribute("aria-label",text));});
  const photoCell=cells[4];if(photoCell){const fields=document.createElement("div");fields.className="photo-fields";[...photoCell.querySelectorAll("input")].forEach(input=>fields.append(input));photoCell.append(fields);}
 });
}
function markDraftDirty(){draftDirty=true;$("#publishDraft").disabled=true;scheduleProgressSave();}
function rowsNow(){return [...$("#awardRows").querySelectorAll("tr[data-nominee-row]")].map(tr=>{const r={};tr.querySelectorAll("[data-f]").forEach(x=>r[x.dataset.f]=x.value.trim());return r;});}
function setPreviewVisible(visible){previewVisible=visible;$("#awardEditor").hidden=visible;$("#ballotPreview").hidden=!visible;if(visible)renderBallotPreview(rowsNow());}
function categoryOrderNow(){return [...$("#awardRows").querySelectorAll("[data-category-toggle]")].map(button=>button.dataset.categoryToggle);}
function applyCategoryOrder(order){
 const rows=rowsNow(),elements=[...$("#awardRows").querySelectorAll("tr[data-nominee-row]")],groups=new Map();
 elements.forEach((element,index)=>{const key=element.dataset.categoryGroup;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(rows[index]);});
 const orderedRows=order.flatMap(key=>groups.get(key)||[]);if(orderedRows.length!==rows.length)return;
 markDraftDirty();draw(orderedRows);msg("#awardMessage","Category order changed. Save as draft to apply it to the live ballot.","success");
}
function moveCategoryBy(key,offset){const order=categoryOrderNow(),from=order.indexOf(key),to=from+offset;if(from<0||to<0||to>=order.length)return;const [moved]=order.splice(from,1);order.splice(to,0,moved);applyCategoryOrder(order);}
function moveCategoryRelative(sourceKey,targetKey,after){const order=categoryOrderNow(),from=order.indexOf(sourceKey);if(from<0||sourceKey===targetKey)return;order.splice(from,1);const target=order.indexOf(targetKey);if(target<0)return;order.splice(target+(after?1:0),0,sourceKey);applyCategoryOrder(order);}
function recoveryTime(value){const date=new Date(value);return Number.isNaN(date.getTime())?"recently":new Intl.DateTimeFormat("en-NG",{dateStyle:"medium",timeStyle:"short"}).format(date);}
function updateRecoveryNotice(){if(!recoveryRecord)return;$("#recoverySavedAt").textContent=recoveryTime(recoveryRecord.savedAt);$("#recoveryNotice").hidden=false;}
function saveProgressLocally(){
 const record={version:1,setId,setName:$("#setName").value,rows:rowsNow(),savedAt:new Date().toISOString()};
 try{localStorage.setItem(recoveryStorageKey,JSON.stringify(record));recoveryRecord=record;$("#progressStatus").textContent="Saved on this device at "+new Intl.DateTimeFormat("en-NG",{hour:"numeric",minute:"2-digit"}).format(new Date(record.savedAt))+".";if(!$("#recoveryNotice").hidden)updateRecoveryNotice();return true;}
 catch{$("#progressStatus").textContent="Could not save locally. Use Save as draft to store it in Supabase.";return false;}
}
function scheduleProgressSave(){clearTimeout(recoveryTimer);$("#progressStatus").textContent="Saving progress on this device…";recoveryTimer=setTimeout(()=>{recoveryTimer=0;saveProgressLocally();},300);}
function clearRecovery(message="No local recovery copy."){clearTimeout(recoveryTimer);recoveryTimer=0;try{localStorage.removeItem(recoveryStorageKey);}catch{}recoveryRecord=null;$("#recoveryNotice").hidden=true;$("#progressStatus").textContent=message;}
function flushProgressSave(){clearTimeout(recoveryTimer);recoveryTimer=0;if(draftDirty)saveProgressLocally();}
updateRecoveryNotice();
$("#restoreProgress").addEventListener("click",()=>{
 if(!recoveryRecord)return;const record=recoveryRecord;setPreviewVisible(false);setId=record.setId&&[...$("#draftSelect").options].some(option=>option.value===record.setId)?record.setId:null;
 $("#draftSelect").value=setId||"";$("#awardFile").value="";$("#setName").value=String(record.setName||"Class of 2026 ballot");collapsedCategories.clear();draw(record.rows);$("#recoveryNotice").hidden=true;view("awards");markDraftDirty();msg("#awardMessage","Unsaved progress restored from this device.","success");
});
$("#discardProgress").addEventListener("click",()=>clearRecovery("Local recovery copy discarded."));
$("#saveProgress").addEventListener("click",()=>saveProgressLocally());
window.addEventListener("pagehide",flushProgressSave);
$("#awardRows").addEventListener("input",()=>{markDraftDirty();if(previewVisible)renderBallotPreview(rowsNow());});
$("#setName").addEventListener("input",markDraftDirty);
$("#togglePreview").addEventListener("click",()=>setPreviewVisible(true));
$("#backToEditor").addEventListener("click",()=>setPreviewVisible(false));
$("#addNominee").addEventListener("click",()=>{
 const categories=new Map();rowsNow().forEach(r=>{const title=r.category.trim(),key=title.toLowerCase();if(title&&!categories.has(key))categories.set(key,title);});
 if(!categories.size){msg("#awardMessage","Add a category before adding a nominee.");return;}
 $("#nomineeCategory").innerHTML='<option value="" disabled selected>Select a category</option>'+[...categories.entries()].map(([key,title])=>'<option value="'+esc(key)+'">'+esc(title)+'</option>').join("");
 $("#addNomineeDialog").showModal();
});
$("#cancelAddNominee").addEventListener("click",()=>$("#addNomineeDialog").close());
$("#addNomineeForm").addEventListener("submit",ev=>{
 ev.preventDefault();const rows=rowsNow(),key=$("#nomineeCategory").value;let lastIndex=-1;rows.forEach((r,index)=>{if(r.category.trim().toLowerCase()===key)lastIndex=index;});
 const category=rows.find(r=>r.category.trim().toLowerCase()===key);if(!category)return;
 const insertAt=lastIndex+1;rows.splice(insertAt,0,{category:category.category,category_description:category.category_description,nominee:"",nominee_description:"",photo_url:""});
 collapsedCategories.delete(key);markDraftDirty();draw(rows);$("#addNomineeDialog").close();$("#awardRows").querySelector('tr[data-row-index="'+insertAt+'"] [data-f="nominee"]')?.focus();
});
$("#addCategory").addEventListener("click",()=>{const rows=rowsNow();rows.push({category:"",category_description:"",nominee:"",nominee_description:"",photo_url:""},{category:"",category_description:"",nominee:"",nominee_description:"",photo_url:""});markDraftDirty();draw(rows);});
$("#awardFile").addEventListener("change",async ev=>{try{const rows=(await sheet(ev.target.files[0])).map(norm).map(r=>({category:first(r,["category","category_name","award_category"]),category_description:first(r,["category_description","description","category_line"]),nominee:first(r,["nominee","nominee_name","name"]),nominee_description:first(r,["nominee_description","bio","details"]),photo_url:first(r,["photo_url","photo","image_url"])})).filter(r=>r.category||r.nominee);
 if(!rows.length)throw Error("No category and nominee rows found.");setId=null;$("#draftSelect").value="";collapsedCategories.clear();markDraftDirty();draw(rows);msg("#awardMessage",rows.length+" nominees loaded. Review and edit before saving.","success");}catch(e){msg("#awardMessage",e.message||"Could not read this file.");}});
let activeRenameCategoryKey=null;
$("#awardRows").addEventListener("click",ev=>{
 const move=ev.target.closest("[data-category-move]");if(move){moveCategoryBy(move.dataset.categoryKey,move.dataset.categoryMove==="up"?-1:1);return;}
 const toggle=ev.target.closest("[data-category-toggle]");
 if(toggle){const key=toggle.dataset.categoryToggle,collapse=toggle.getAttribute("aria-expanded")==="true";toggle.setAttribute("aria-expanded",String(!collapse));if(collapse)collapsedCategories.add(key);else collapsedCategories.delete(key);$("#awardRows").querySelectorAll("tr[data-nominee-row]").forEach(row=>{if(row.dataset.categoryGroup===key)row.hidden=collapse;});return;}
 const rename=ev.target.closest("[data-category-rename]");
 if(rename){const key=rename.dataset.categoryKey,rows=rowsNow(),elements=[...$("#awardRows").querySelectorAll("tr[data-nominee-row]")],selected=elements.filter(row=>row.dataset.categoryGroup===key);if(!selected.length)return;
  activeRenameCategoryKey=key;$("#renameCategoryError").textContent="";$("#renameCategoryInput").value=rows[elements.indexOf(selected[0])]?.category||"";$("#renameCategoryDialog").showModal();requestAnimationFrame(()=>{$("#renameCategoryInput").focus();$("#renameCategoryInput").select();});return;}
 const deleteCategory=ev.target.closest("[data-category-delete]");
 if(deleteCategory){const key=deleteCategory.dataset.categoryKey,rows=rowsNow(),elements=[...$("#awardRows").querySelectorAll("tr[data-nominee-row]")],selected=elements.filter(row=>row.dataset.categoryGroup===key);if(!selected.length)return;
  const title=deleteCategory.closest(".category-group-row")?.querySelector(".category-toggle strong")?.textContent||"New category";
  if(!confirm('Delete "'+title+'" and all '+selected.length+' nominee'+(selected.length===1?"":"s")+' in this category? Save the draft to keep this change.'))return;
  const remaining=rows.filter((_,index)=>elements[index]?.dataset.categoryGroup!==key);collapsedCategories.delete(key);markDraftDirty();draw(remaining);msg("#awardMessage",'"'+title+'" and its nominees were removed. Save as draft to keep the change.',"success");return;}
 const remove=ev.target.closest("[data-remove]");if(!remove)return;const row=remove.closest("tr[data-nominee-row]"),rows=rowsNow();rows.splice(Number(row.dataset.rowIndex),1);markDraftDirty();draw(rows);
});
$("#cancelRenameCategory").addEventListener("click",()=>{$("#renameCategoryDialog").close();activeRenameCategoryKey=null;});
$("#renameCategoryForm").addEventListener("submit",ev=>{
 ev.preventDefault();const key=activeRenameCategoryKey,title=$("#renameCategoryInput").value.trim(),error=$("#renameCategoryError"),rows=rowsNow(),elements=[...$("#awardRows").querySelectorAll("tr[data-nominee-row]")];
 if(!title){error.textContent="Enter a category name.";$("#renameCategoryInput").focus();return;}
 const selected=new Set(elements.map((row,index)=>row.dataset.categoryGroup===key?index:-1).filter(index=>index>=0));
 if(!key||!selected.size){error.textContent="This category is no longer available. Close the dialog and try again.";return;}
 const newKey=title.toLowerCase(),conflict=rows.some((row,index)=>!selected.has(index)&&row.category.trim().toLowerCase()===newKey);
 if(conflict){error.textContent="Another category already uses that name. Choose a different name to keep the groups separate.";$("#renameCategoryInput").focus();return;}
 rows.forEach((row,index)=>{if(selected.has(index))row.category=title;});const wasCollapsed=collapsedCategories.has(key);collapsedCategories.delete(key);if(wasCollapsed)collapsedCategories.add(newKey);
 markDraftDirty();draw(rows);$("#renameCategoryDialog").close();activeRenameCategoryKey=null;msg("#awardMessage",'Category renamed to "'+title+'". Save as draft to keep the change.',"success");
});
let draggedCategoryKey=null;
function clearCategoryDragState(){draggedCategoryKey=null;$("#awardRows").querySelectorAll(".category-group-row").forEach(row=>row.classList.remove("is-dragging","drop-before","drop-after"));}
$("#awardRows").addEventListener("dragstart",ev=>{const handle=ev.target.closest("[data-category-drag]");if(!handle)return;draggedCategoryKey=handle.dataset.categoryKey;handle.closest(".category-group-row").classList.add("is-dragging");if(ev.dataTransfer){ev.dataTransfer.effectAllowed="move";ev.dataTransfer.setData("text/plain",draggedCategoryKey);}});
$("#awardRows").addEventListener("dragover",ev=>{if(!draggedCategoryKey)return;const targetRow=ev.target.closest(".category-group-row"),target=targetRow?.querySelector("[data-category-toggle]");$("#awardRows").querySelectorAll(".category-group-row").forEach(row=>row.classList.remove("drop-before","drop-after"));if(!target||target.dataset.categoryToggle===draggedCategoryKey)return;ev.preventDefault();if(ev.dataTransfer)ev.dataTransfer.dropEffect="move";const rect=targetRow.getBoundingClientRect();targetRow.classList.add(ev.clientY>rect.top+rect.height/2?"drop-after":"drop-before");});
$("#awardRows").addEventListener("drop",ev=>{if(!draggedCategoryKey)return;ev.preventDefault();const source=draggedCategoryKey,targetRow=ev.target.closest(".category-group-row"),target=targetRow?.querySelector("[data-category-toggle]");if(target&&target.dataset.categoryToggle!==source){const rect=targetRow.getBoundingClientRect();moveCategoryRelative(source,target.dataset.categoryToggle,ev.clientY>rect.top+rect.height/2);}clearCategoryDragState();});
$("#awardRows").addEventListener("dragend",clearCategoryDragState);
async function canvasBlob(canvas,quality){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?.type==="image/webp"?resolve(blob):reject(Error("This browser cannot encode WebP images.")),"image/webp",quality));}
async function compressNomineeImage(file){
 let bitmap;
 try{bitmap=await createImageBitmap(file);}catch{throw Error("Could not read this image. Try another image file.");}
 const baseWidth=Math.min(600,bitmap.width),baseHeight=Math.max(1,Math.round(bitmap.height*(baseWidth/bitmap.width))),canvas=document.createElement("canvas"),context=canvas.getContext("2d");
 if(!context){bitmap.close?.();throw Error("Image compression is unavailable in this browser.");}
 let best=null;
 for(const scale of [1,.85,.7,.55]){
  canvas.width=Math.max(1,Math.round(baseWidth*scale));canvas.height=Math.max(1,Math.round(baseHeight*scale));
  context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  for(const quality of [.82,.74,.66,.58]){const blob=await canvasBlob(canvas,quality);if(!best||blob.size<best.size)best=blob;if(blob.size<=100*1024){bitmap.close?.();return new File([blob],file.name.replace(/\.[^.]+$/,"")+".webp",{type:"image/webp",lastModified:Date.now()});}}
 }
 bitmap.close?.();
 if(!best||best.size>2*1024*1024)throw Error("The compressed image is still over 2 MB. Choose a smaller image.");
 return new File([best],file.name.replace(/\.[^.]+$/,"")+".webp",{type:"image/webp",lastModified:Date.now()});
}
$("#awardRows").addEventListener("change",async ev=>{
 const input=ev.target.closest("[data-up]");if(!input||!input.files[0])return;
 const file=input.files[0];if(!file.type.startsWith("image/")){msg("#awardMessage","Choose a valid image file.");input.value="";return;}
 if(file.size>2*1024*1024)msg("#awardMessage","Large original image; compressing before upload…");else msg("#awardMessage","Compressing image…");
 try{
  const compressed=await compressNomineeImage(file);
  if(compressed.size>2*1024*1024)throw Error("The compressed image is over 2 MB. Choose a smaller image.");
  const path=crypto.randomUUID()+".webp";msg("#awardMessage","Uploading WebP ("+(compressed.size/1024).toFixed(0)+" KB)…");
  const {error}=await db.storage.from("awards-photos").upload(path,compressed,{contentType:"image/webp",cacheControl:"31536000"});
  if(error)throw Error("Upload failed. Check Supabase storage setup.");
  input.closest("tr").querySelector('[data-f="photo_url"]').value=db.storage.from("awards-photos").getPublicUrl(path).data.publicUrl;
  markDraftDirty();msg("#awardMessage","Photo compressed to WebP and uploaded ("+(compressed.size/1024).toFixed(0)+" KB). Save the draft to keep it.","success");
 }catch(error){msg("#awardMessage",error.message||"Image compression or upload failed.");}
 input.value="";
});function grouped(rows){const map=new Map();rows.forEach(r=>{if(!r.category||!r.nominee)throw Error("Every row needs category and nominee names.");const k=r.category.toLowerCase();if(!map.has(k))map.set(k,{title:r.category,description:r.category_description||"",nominees:[]});map.get(k).nominees.push({name:r.nominee,description:r.nominee_description||"",photo_url:r.photo_url||""});});
 const cats=[...map.values()];if(!cats.length||cats.some(c=>c.nominees.length<2))throw Error("Every category needs at least two nominees.");return cats;}
async function draftList(){const {data}=await db.from("award_sets").select("id,name,updated_at").eq("status","draft").order("updated_at",{ascending:false});const s=$("#draftSelect"),old=s.value;s.innerHTML='<option value="">New draft</option>'+(data||[]).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+" · "+esc(date(x.updated_at))+"</option>").join("");if(old&&[...s.options].some(x=>x.value===old))s.value=old;}
$("#loadDraft").addEventListener("click",async()=>{flushProgressSave();const id=$("#draftSelect").value;if(!id){setPreviewVisible(false);setId=null;draftDirty=false;collapsedCategories.clear();draw([]);return;}const {data:s}=await db.from("award_sets").select("id,name,status").eq("id",id).single();if(!s||s.status!=="draft"){msg("#awardMessage","Draft not found.");return;}
 const {data:cats,error}=await db.from("award_categories").select("*").eq("award_set_id",id).order("sort_order");if(error){msg("#awardMessage","Categories could not load.");return;}const rows=[];for(const c of cats||[]){const q=await db.from("award_nominees").select("*").eq("category_id",c.id).order("sort_order");if(q.error){msg("#awardMessage","Nominees could not load.");return;}q.data.forEach(n=>rows.push({category:c.title,category_description:c.description,nominee:n.name,nominee_description:n.description,photo_url:n.photo_url||""}));}
 setId=s.id;draftDirty=false;$("#setName").value=s.name;collapsedCategories.clear();draw(rows);$("#publishDraft").disabled=false;msg("#awardMessage","Draft loaded.","success");});
$("#clearDraft").addEventListener("click",()=>{setPreviewVisible(false);setId=null;draftDirty=false;collapsedCategories.clear();$("#draftSelect").value="";$("#awardFile").value="";$("#setName").value="Class of 2026 ballot";clearRecovery("Progress cleared.");draw([]);msg("#awardMessage","");});
$("#saveDraft").addEventListener("click",async()=>{try{const {data,error}=await db.rpc("save_award_draft",{p_set_id:setId,p_name:$("#setName").value.trim()||"Class of 2026 ballot",p_categories:grouped(rowsNow())});if(error)throw error;setId=data;draftDirty=false;clearRecovery("Draft saved to Supabase.");await draftList();$("#draftSelect").value=setId;$("#publishDraft").disabled=false;msg("#awardMessage","Draft saved. Review, then publish when ready.","success");}catch(e){msg("#awardMessage",e.message||"Could not save draft.");}});
$("#publishDraft").addEventListener("click",async()=>{if(!setId||!confirm("Publish this ballot? It locks when voting is scheduled or the first ballot is submitted."))return;const {error}=await db.rpc("publish_award_set",{p_set_id:setId});if(error)msg("#awardMessage",error.message||"Could not publish.");else{setId=null;await refresh();msg("#awardMessage","Ballot published.","success");}});
function renderMakeupCategoryOptions(){
 const target=$("#makeupCategoryOptions");if(!target)return;
 target.innerHTML=makeupCategories.map(category=>'<label class="makeup-category-option"><input type="checkbox" value="'+esc(category.id)+'"><span>'+esc(category.title)+'</span></label>').join("");
 updateMakeupFormState();
}
function updateMakeupFormState(){
 const open=stats?.status==="open",selected=Boolean($("#makeupVoterId")?.value),checks=$("#makeupCategoryOptions")?[...$("#makeupCategoryOptions").querySelectorAll('input[type="checkbox"]:checked')]:[];
 $("#makeupVoterSearch").disabled=!open;
 $("#makeupCategoryFieldset").disabled=!open||!selected;
 $("#makeupSubmit").disabled=!open||!selected||checks.length===0||checks.length>=makeupCategories.length;
 $("#makeupAvailability").textContent=open?(makeupCategories.length?"Voting is open. Search for a voter who used their original code.":"The published ballot categories could not be loaded."):"Make-up codes are available only while voting is open.";
}
$("#makeupCategoryOptions").addEventListener("change",updateMakeupFormState);
$("#makeupVoterSearch").addEventListener("input",()=>{
 clearTimeout(makeupLookupTimer);const query=$("#makeupVoterSearch").value.trim(),sequence=++makeupLookupSequence;
 makeupSelectedVoter=null;$("#makeupVoterId").value="";$("#makeupVoterChoice").textContent="No voter selected.";$("#makeupVoterResults").replaceChildren();$("#makeupCategoryOptions").querySelectorAll('input[type="checkbox"]').forEach(input=>input.checked=false);msg("#makeupMessage","");updateMakeupFormState();
 if(query.length<2)return;
 makeupLookupTimer=setTimeout(async()=>{
  let data=null,error=null;try{({data,error}=await db.functions.invoke("lookup-makeup-voters",{body:{query}}));}catch(caught){error=caught;}
  if(sequence!==makeupLookupSequence)return;
  if(error){let message=data?.error||"";if(!message&&error?.context?.json)try{message=((await error.context.json())||{}).error||"";}catch{}msg("#makeupMessage",message||"Eligible voters could not be searched. Try again.");return;}
  const matches=data?.matches||[];
  matches.forEach(match=>{const option=document.createElement("button");option.type="button";option.setAttribute("role","option");option.append(document.createTextNode(match.display_name));const detail=document.createElement("small");detail.textContent=match.has_makeup_code?"Unused make-up code exists · a replacement invalidates it":"Original code used · make-up code not yet issued";option.append(detail);option.addEventListener("click",()=>{makeupSelectedVoter=match;$("#makeupVoterId").value=match.voter_id;$("#makeupVoterSearch").value=match.display_name;$("#makeupVoterChoice").textContent="Selected · "+match.display_name;$("#makeupVoterResults").replaceChildren();msg("#makeupMessage","");updateMakeupFormState();});$("#makeupVoterResults").append(option);});
  if(!matches.length){const empty=document.createElement("p");empty.className="hint";empty.textContent="No submitted voter found. A make-up code that has already been used cannot be replaced.";$("#makeupVoterResults").append(empty);}
 },220);
});
$("#makeupForm").addEventListener("submit",async event=>{
 event.preventDefault();const excluded=[...$("#makeupCategoryOptions").querySelectorAll('input[type="checkbox"]:checked')].map(input=>input.value);
 if(!makeupSelectedVoter||!excluded.length||excluded.length>=makeupCategories.length){msg("#makeupMessage","Select a submitted voter and the categories they already voted in.");return;}
 const excludedTitles=makeupCategories.filter(category=>excluded.includes(category.id)).map(category=>category.title);
 if(!confirm((makeupSelectedVoter.has_makeup_code?"Replace the unused make-up code for ":"Issue one make-up code to ")+makeupSelectedVoter.display_name+"? Their previous ballot will remain counted. The new code will not accept these categories: "+excludedTitles.join(", ")+". Any additional votes will change the live totals. Confirm that the voter reported these categories."))return;
 const button=$("#makeupSubmit");button.disabled=true;msg("#makeupMessage","Generating a private make-up code…");
 let data=null,error=null;try{({data,error}=await db.functions.invoke("generate-makeup-voter-codes",{body:{voters:[{parent_voter_id:makeupSelectedVoter.voter_id,display_name:makeupSelectedVoter.display_name,excluded_category_ids:excluded}]}}));}catch(caught){error=caught;}
 if(error||!data?.codes?.length){let message=data?.error||"";if(!message&&error?.context?.json)try{message=((await error.context.json())||{}).error||"";}catch{}if(!message)message=error?.message||"Could not generate a make-up code.";msg("#makeupMessage",message);updateMakeupFormState();return;}
 const csvRows=[["name","one_time_code","categories_available_to_vote_in"],...data.codes.map(code=>[code.name,code.code,(code.eligible_categories||[]).join("; ")])];
 const csv=csvRows.map(row=>row.map(value=>'"'+String(value??"").replace(/"/g,'""')+'"').join(",")).join("\n");
 const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"})),link=document.createElement("a");link.href=url;link.download="penultimate-awards-makeup-code.csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 $("#makeupVoterSearch").value="";$("#makeupVoterId").value="";$("#makeupVoterChoice").textContent="No voter selected.";$("#makeupCategoryOptions").querySelectorAll('input[type="checkbox"]').forEach(input=>input.checked=false);$("#makeupVoterResults").replaceChildren();makeupSelectedVoter=null;
 msg("#makeupMessage","Make-up code generated. The file contains the only plaintext copy; privately give the voter the code and category list.","success");await refresh();
});$("#rosterFile").addEventListener("change",async()=>{try{const rows=(await sheet($("#rosterFile").files[0])).map(norm).map(r=>({name:first(r,["name","display_name","student_name"]),label:first(r,["label","disambiguator","class","group"])})).filter(r=>r.name);
 const counts={};rows.forEach(r=>counts[r.name.toLowerCase()]=(counts[r.name.toLowerCase()]||0)+1);if(rows.some(r=>counts[r.name.toLowerCase()]>1&&!r.label))throw Error("Duplicate names need a unique label.");$("#rosterFile").dataset.rows=JSON.stringify(rows);msg("#voterMessage",rows.length+" names loaded. Generate and download codes.","success");}catch(e){$("#rosterFile").dataset.rows="";msg("#voterMessage",e.message||"Could not read class list.");}});
$("#makeCodes").addEventListener("click",async()=>{
 let voters=[];try{voters=JSON.parse($("#rosterFile").dataset.rows||"[]");}catch{}
 if(!voters.length){msg("#voterMessage","Choose a class list first.");return;}
 if(voters.length>1000){msg("#voterMessage","Upload no more than 1,000 voter names at a time.");return;}
 if(Number(stats?.eligible_voters||0)>0&&!confirm("This replaces unused codes and invalidates earlier code lists. Continue?"))return;
 $("#makeCodes").disabled=true;msg("#voterMessage","Generating codes…");
 let data=null,error=null;
 try{({data,error}=await db.functions.invoke("generate-voter-codes",{body:{voters:voters}}));}
 catch(e){error=e;}
 finally{$("#makeCodes").disabled=false;}
 if(error||!data?.codes){
  let t=data?.error||"";
  if(!t&&error?.context?.json)try{t=((await error.context.json())||{}).error||"";}catch{}
  if(!t)t=error?.message||"Could not generate codes.";
  const status=error?.context?.status;if(status)t+=" (HTTP "+status+")";
  msg("#voterMessage",t);return;
 }
 const csv="name,one_time_code\n"+data.codes.map(x=>'"'+x.name.replace(/"/g,'""')+'","'+x.code+'"').join("\n"),url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=url;a.download="penultimate-awards-private-codes.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 $("#rosterFile").value="";$("#rosterFile").dataset.rows="";msg("#voterMessage",data.created+" codes generated. The plaintext file cannot be downloaded again.","success");await refresh();
});

async function registrationRequest(path,{method="GET",token="",body}={}){
 if(!registrationApi)throw Error("Set the Cloudflare Worker URL in live-event/config.js first.");
 const response=await fetch(`${registrationApi}${path}`,{method,headers:{...(body?{"Content-Type":"application/json"}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const result=await response.json().catch(()=>({}));if(!response.ok||!result.ok)throw Error(result.message||"The registration service could not complete that request.");return result;
}
function registrationStaffUrl(){const url=new URL("./live-event/registration-staff.html",location.href);url.searchParams.set("pin",registrationSession.pin);url.hash=new URLSearchParams({token:registrationSession.staffToken||""}).toString();return url.href;}
function raffleDisplayUrl(){const url=new URL("./live-event/raffle-display.html",location.href);url.searchParams.set("pin",registrationSession.pin);return url.href;}
function showRegistrationSession(){
 if(!registrationSession)return;$("#registrationEventPanel").hidden=false;$("#registrationEventTitle").textContent=registrationSession.title;$("#registrationPin").textContent=registrationSession.pin;$("#registrationEventSelect").innerHTML=registrationSessions.map(item=>`<option value="${esc(item.pin)}">${esc(item.title)} · ${esc(item.pin)}</option>`).join("");$("#registrationEventSelect").value=registrationSession.pin;
 const staffUrl=registrationStaffUrl(),displayUrl=raffleDisplayUrl();$("#registrationStaffLink").href=staffUrl;$("#registrationStaffLink").textContent=staffUrl;$("#raffleDisplayLink").href=displayUrl;$("#raffleDisplayLink").textContent=displayUrl;
 if(window.QRCode?.toCanvas)window.QRCode.toCanvas($("#registrationStaffQr"),staffUrl,{width:180,margin:1,color:{dark:"#10100e",light:"#ffffff"}}).catch(()=>{});
}
async function refreshRegistrationSnapshot(){
 if(!registrationSession)return false;
 try{const snapshot=await registrationRequest(`/api/registration-events/${registrationSession.pin}/host-snapshot`,{token:registrationSession.hostToken});registrationSnapshot=snapshot;renderRegistrationSnapshot(snapshot);return true;}
 catch(error){msg("#registrationSetupMessage",error.message,"error");clearInterval(registrationTimer);registrationTimer=0;return false;}
}
function renderRegistrationSnapshot(snapshot){
 $("#registrationRosterCount").textContent=Number(snapshot.rosterCount||0).toLocaleString();$("#registrationCount").textContent=Number(snapshot.registeredCount||0).toLocaleString();
 const draws=snapshot.draws||[],winners=draws.flatMap(draw=>draw.winners||[]);$("#raffleEligibleCount").textContent=Math.max(0,Number(snapshot.registeredCount||0)-new Set(winners.map(w=>w.voter_id)).size).toLocaleString();
 $("#registrationPhase").textContent=snapshot.phase==="closed"?"Registration closed":"Registration open";$("#closeRegistration").disabled=snapshot.phase==="closed";$("#registrationCloseHint").textContent=snapshot.phase==="closed"?"Check-in is closed.":"Close check-in before the first draw.";
 $("#drawRaffleWinners").disabled=snapshot.phase!=="closed"||Number(snapshot.registeredCount||0)<=new Set(winners.map(w=>w.voter_id)).size;
 $("#registrationAttendees").innerHTML=(snapshot.attendees||[]).map(person=>`<tr><td>${esc(person.display_name)}</td><td>${esc(person.ticket_number)}</td><td>${esc(date(person.registered_at))}</td></tr>`).join("")||'<tr><td colspan="3" class="hint">No attendees registered yet.</td></tr>';
 $("#raffleDrawHistory").innerHTML=draws.map(draw=>`<div class="audit-row"><time>${esc(date(draw.created_at))}</time><span><strong>${esc(draw.prize_name)}</strong><br>${(draw.winners||[]).map(w=>`${esc(w.display_name)} · #${esc(w.ticket_number)}`).join("<br>")}</span><span>${Number(draw.winner_count||0)} winner${Number(draw.winner_count||0)===1?"":"s"}</span></div>`).join("")||'<div class="empty">No raffle draws yet.</div>';
}
async function resumeRegistrationEvent(){
 let stored=null;try{stored=JSON.parse(localStorage.getItem(registrationStorageKey)||"null");registrationSessions=JSON.parse(localStorage.getItem(registrationSessionsKey)||"[]");}catch{registrationSessions=[];}
 if(!Array.isArray(registrationSessions))registrationSessions=[];if(!stored?.pin||!stored?.hostToken)stored=registrationSessions.at(-1);if(!stored?.pin||!stored?.hostToken)return;
 if(!registrationSessions.some(item=>item.pin===stored.pin))registrationSessions.push(stored);registrationSession=stored;localStorage.setItem(registrationSessionsKey,JSON.stringify(registrationSessions.slice(-50)));localStorage.setItem(registrationStorageKey,JSON.stringify(stored));showRegistrationSession();const valid=await refreshRegistrationSnapshot();clearInterval(registrationTimer);if(valid)registrationTimer=setInterval(refreshRegistrationSnapshot,5000);
}
$("#createRegistrationEvent").addEventListener("click",async()=>{
 const button=$("#createRegistrationEvent"),hostPassword=$("#registrationHostPassword").value,title=$("#registrationTitle").value.trim()||"Penultimate Awards Raffle";if(!hostPassword){msg("#registrationSetupMessage","Enter the Cloudflare host password.","error");return;}if(!session){msg("#registrationSetupMessage","Sign in to the admin dashboard first.","error");return;}
 button.disabled=true;msg("#registrationSetupMessage","Syncing the current class list…");
 try{const {data:roster,error}=await db.rpc("get_registration_roster");if(error)throw Error(error.message||"Could not read the class list. Apply the registration roster migration first.");if(!Array.isArray(roster)||!roster.length)throw Error("No eligible class members were found. Generate the voter list first.");
 const result=await registrationRequest("/api/registration-events",{method:"POST",body:{hostPassword,title,roster}});registrationSession={pin:result.pin,title:result.title,hostToken:result.hostToken,staffToken:result.staffToken};registrationSessions=[...registrationSessions.filter(item=>item.pin!==registrationSession.pin),registrationSession].slice(-50);localStorage.setItem(registrationSessionsKey,JSON.stringify(registrationSessions));localStorage.setItem(registrationStorageKey,JSON.stringify(registrationSession));$("#registrationHostPassword").value="";showRegistrationSession();const valid=await refreshRegistrationSnapshot();clearInterval(registrationTimer);if(valid)registrationTimer=setInterval(refreshRegistrationSnapshot,5000);msg("#registrationSetupMessage",`Registration event created with ${Number(result.rosterCount).toLocaleString()} class members synced to Cloudflare.`,"success");
 }catch(error){msg("#registrationSetupMessage",error.message||"Could not create the registration event.","error");}finally{button.disabled=false;}
});
$("#registrationEventSelect").addEventListener("change",async()=>{const next=registrationSessions.find(item=>item.pin===$("#registrationEventSelect").value);if(!next)return;clearInterval(registrationTimer);registrationSession=next;registrationSnapshot=null;localStorage.setItem(registrationStorageKey,JSON.stringify(next));showRegistrationSession();const valid=await refreshRegistrationSnapshot();if(valid)registrationTimer=setInterval(refreshRegistrationSnapshot,5000);});
$("#refreshRegistration").addEventListener("click",refreshRegistrationSnapshot);
$("#copyRegistrationStaffLink").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(registrationStaffUrl());msg("#registrationSetupMessage","Private staff link copied.","success");}catch{msg("#registrationSetupMessage","Could not copy the staff link on this device.","error");}});
$("#copyRaffleDisplayLink").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(raffleDisplayUrl());msg("#registrationSetupMessage","Raffle display link copied.","success");}catch{msg("#registrationSetupMessage","Could not copy the display link on this device.","error");}});
$("#closeRegistration").addEventListener("click",async()=>{if(!registrationSession||!confirm("Close attendee registration now? Staff will no longer be able to add people, and this event cannot be reopened."))return;try{await registrationRequest(`/api/registration-events/${registrationSession.pin}/close`,{method:"POST",token:registrationSession.hostToken,body:{}});await refreshRegistrationSnapshot();msg("#raffleMessage","Registration is closed. You can now draw winners.","success");}catch(error){msg("#raffleMessage",error.message,"error");}});
$("#drawRaffleWinners").addEventListener("click",async()=>{if(!registrationSession)return;const prizeName=$("#rafflePrizeName").value.trim(),winnerCount=Number($("#raffleWinnerCount").value);if(!prizeName){msg("#raffleMessage","Enter a prize name.","error");return;}if(!confirm(`Draw ${winnerCount} winner${winnerCount===1?"":"s"} for “${prizeName}”? Previous winners are excluded.`))return;const button=$("#drawRaffleWinners");button.disabled=true;msg("#raffleMessage","Selecting winner(s)…");try{const result=await registrationRequest(`/api/registration-events/${registrationSession.pin}/draw`,{method:"POST",token:registrationSession.hostToken,body:{prizeName,winnerCount}});await refreshRegistrationSnapshot();msg("#raffleMessage",`${result.draw.winners.length} winner${result.draw.winners.length===1?"":"s"} drawn. Open the raffle display to reveal them.`,"success");$("#rafflePrizeName").value="";}catch(error){msg("#raffleMessage",error.message,"error");}finally{button.disabled=!registrationSnapshot||registrationSnapshot.phase!=="closed";}});
$("#exportAttendees").addEventListener("click",()=>{if(!registrationSnapshot)return;const rows=[["Name","Number","Registered at"],...(registrationSnapshot.attendees||[]).map(person=>[person.display_name,person.ticket_number,date(person.registered_at)])];downloadCsv(`penultimate-attendees-${registrationSession.pin}.csv`,rows);});
view("overview");
