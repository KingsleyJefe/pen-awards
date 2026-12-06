import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cfg=window.AWARDS_SUPABASE||{},db=cfg.url&&cfg.anonKey?createClient(cfg.url,cfg.anonKey):null;
const $=(s,r=document)=>r.querySelector(s), esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let session=null,election=null,stats=null,setId=null,xlsx=null,mammothLoad=null,draftDirty=false;
const titles={overview:"Overview",awards:"Awards & nominees",voters:"Voter codes",voting:"Voting controls",results:"Results & activity"};
function msg(s,t,cl=""){const e=$(s);e.textContent=t||"";e.className="message "+cl;}
if(!db){$("#configNotice").hidden=false;$("#loginButton").disabled=true;}
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();if(!db)return;$("#loginButton").disabled=true;
 const {data,error}=await db.auth.signInWithPassword({email:$("#email").value.trim(),password:$("#password").value});$("#loginButton").disabled=false;
 if(error){msg("#loginMessage","Sign-in failed. Check the administrator email and password.");return;}await enter(data.session);});
async function enter(s){if(!s||!db)return;const {data:a,error}=await db.from("admin_users").select("user_id").eq("user_id",s.user.id).maybeSingle();
 if(error||!a){await db.auth.signOut();$("#app").hidden=true;$("#login").hidden=false;msg("#loginMessage","This account does not have administrator access.");return;}
 session=s;$("#login").hidden=true;$("#app").hidden=false;$("#signedInAs").textContent=s.user.email||"Admin";$("#topUser").textContent=s.user.email||"";await refresh();}
if(db){const {data}=await db.auth.getSession();if(data.session)await enter(data.session);}
$("#signOut").addEventListener("click",async()=>{await db.auth.signOut();$("#app").hidden=true;$("#login").hidden=false;$("#password").value="";session=null;});
function view(n){document.querySelectorAll(".view").forEach(x=>x.hidden=x.id!=="view-"+n);document.querySelectorAll(".nav [data-view]").forEach(x=>x.classList.toggle("active",x.dataset.view===n));$("#sectionTitle").textContent=titles[n]||"Overview";}
document.querySelectorAll(".nav [data-view]").forEach(x=>x.addEventListener("click",()=>view(x.dataset.view)));
document.querySelectorAll("[data-jump]").forEach(x=>x.addEventListener("click",()=>view(x.dataset.jump)));
function badge(s,t="#overviewStatus"){const e=$(t);e.dataset.state=s||"draft";e.textContent=(s||"draft").replace(/^./,x=>x.toUpperCase());}
function date(v){return v?new Intl.DateTimeFormat("en-NG",{timeZone:"Africa/Lagos",dateStyle:"medium",timeStyle:"short"}).format(new Date(v)):"Not set";}
function local(v){return v?new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(v)).replace(" ","T"):"";}
async function refresh(){if(!db||!session)return;const a=await db.from("election_settings").select("*").eq("singleton",true).single();if(!a.error)election=a.data;
 const r=await db.rpc("get_admin_statistics");if(!r.error)stats=r.data;
 $("#syncState").textContent=a.error||r.error?"Supabase could not be reached. Check connection and project setup.":"Connected to Supabase.";
 if(election){$("#startsAt").value=local(election.starts_at);$("#endsAt").value=local(election.ends_at);$("#anonymous").checked=!!election.anonymous_voting;privacy();}
 if(stats)render(stats);await draftList();}
function audit(rows,n){const a=(rows||[]).slice(0,n);return a.length?a.map(x=>'<div class="audit-row"><time>'+esc(date(x.happened_at))+'</time><span>'+esc(x.action)+'</span><span>'+esc(x.entity)+'</span></div>').join(""):'<div class="empty">No admin actions recorded yet.</div>';}
function render(s){const b=Number(s.ballots||0),e=Number(s.eligible_voters||0),u=Number(s.used_codes||0),cats=s.categories||[],rate=e?Math.round(u*100/e)+"%":"—";
 [["mBallots",b],["rBallots",b],["mEligible",e],["rEligible",e],["rUsed",u],["mProgress",rate],["rProgress",rate],["mCategories",cats.length],["codeIssued",e]].forEach(([id,v])=>$("#"+id).textContent=typeof v==="number"?v.toLocaleString():v);
 badge(s.status);badge(s.status,"#votingStatus");$("#windowSummary").textContent="Starts "+date(s.starts_at)+" · Ends "+date(s.ends_at);$("#recentAudit").innerHTML=audit(s.audit,4);$("#auditLog").innerHTML=audit(s.audit,30);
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
function draw(rows){$("#awardTableWrap").hidden=!rows.length;$("#rowTools").hidden=!rows.length;$("#publishDraft").disabled=!setId||draftDirty;$("#awardRows").innerHTML=rows.map(r=>'<tr><td><input data-f="category" value="'+esc(r.category)+'"></td><td><input data-f="category_description" value="'+esc(r.category_description)+'"></td><td><input data-f="nominee" value="'+esc(r.nominee)+'"></td><td><input data-f="nominee_description" value="'+esc(r.nominee_description)+'"></td><td><input class="photo" data-f="photo_url" value="'+esc(r.photo_url)+'"><input type="file" data-up accept="image/*" aria-label="Upload nominee photo"></td><td><button class="btn danger" type="button" data-remove>Remove</button></td></tr>').join("");}
function markDraftDirty(){draftDirty=true;$("#publishDraft").disabled=true;}
function rowsNow(){return [...$("#awardRows").querySelectorAll("tr")].map(tr=>{const r={};tr.querySelectorAll("[data-f]").forEach(x=>r[x.dataset.f]=x.value.trim());return r;});}
$("#awardRows").addEventListener("input",markDraftDirty);
$("#setName").addEventListener("input",markDraftDirty);
$("#addNominee").addEventListener("click",()=>{const rows=rowsNow(),last=rows[rows.length-1]||{};rows.push({category:last.category||"",category_description:last.category_description||"",nominee:"",nominee_description:"",photo_url:""});markDraftDirty();draw(rows);});
$("#addCategory").addEventListener("click",()=>{const rows=rowsNow();rows.push({category:"",category_description:"",nominee:"",nominee_description:"",photo_url:""},{category:"",category_description:"",nominee:"",nominee_description:"",photo_url:""});markDraftDirty();draw(rows);});
$("#awardFile").addEventListener("change",async ev=>{try{const rows=(await sheet(ev.target.files[0])).map(norm).map(r=>({category:first(r,["category","category_name","award_category"]),category_description:first(r,["category_description","description","category_line"]),nominee:first(r,["nominee","nominee_name","name"]),nominee_description:first(r,["nominee_description","bio","details"]),photo_url:first(r,["photo_url","photo","image_url"])})).filter(r=>r.category||r.nominee);
 if(!rows.length)throw Error("No category and nominee rows found.");setId=null;$("#draftSelect").value="";draw(rows);msg("#awardMessage",rows.length+" nominees loaded. Review and edit before saving.","success");}catch(e){msg("#awardMessage",e.message||"Could not read this file.");}});
$("#awardRows").addEventListener("click",ev=>{if(ev.target.closest("[data-remove]")){ev.target.closest("tr").remove();markDraftDirty();$("#awardTableWrap").hidden=!$("#awardRows").querySelector("tr");$("#rowTools").hidden=$("#awardTableWrap").hidden;}});
$("#awardRows").addEventListener("change",async ev=>{const input=ev.target.closest("[data-up]");if(!input||!input.files[0])return;const file=input.files[0];if(!file.type.startsWith("image/")||file.size>8*1024*1024){msg("#awardMessage","Choose an image under 8 MB.");return;}
 const path=crypto.randomUUID()+"-"+file.name.replace(/[^a-zA-Z0-9._-]/g,"-");msg("#awardMessage","Uploading photo…");const {error}=await db.storage.from("awards-photos").upload(path,file,{contentType:file.type,cacheControl:"3600"});
 if(error){msg("#awardMessage","Upload failed. Check Supabase storage setup.");return;}input.closest("tr").querySelector('[data-f="photo_url"]').value=db.storage.from("awards-photos").getPublicUrl(path).data.publicUrl;markDraftDirty();msg("#awardMessage","Photo uploaded. Save the draft to keep it.","success");});
function grouped(rows){const map=new Map();rows.forEach(r=>{if(!r.category||!r.nominee)throw Error("Every row needs category and nominee names.");const k=r.category.toLowerCase();if(!map.has(k))map.set(k,{title:r.category,description:r.category_description||"",nominees:[]});map.get(k).nominees.push({name:r.nominee,description:r.nominee_description||"",photo_url:r.photo_url||""});});
 const cats=[...map.values()];if(!cats.length||cats.some(c=>c.nominees.length<2))throw Error("Every category needs at least two nominees.");return cats;}
async function draftList(){const {data}=await db.from("award_sets").select("id,name,updated_at").eq("status","draft").order("updated_at",{ascending:false});const s=$("#draftSelect"),old=s.value;s.innerHTML='<option value="">New draft</option>'+(data||[]).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+" · "+esc(date(x.updated_at))+"</option>").join("");if(old&&[...s.options].some(x=>x.value===old))s.value=old;}
$("#loadDraft").addEventListener("click",async()=>{const id=$("#draftSelect").value;if(!id){setId=null;draftDirty=false;draw([]);return;}const {data:s}=await db.from("award_sets").select("id,name,status").eq("id",id).single();if(!s||s.status!=="draft"){msg("#awardMessage","Draft not found.");return;}
 const {data:cats,error}=await db.from("award_categories").select("*").eq("award_set_id",id).order("sort_order");if(error){msg("#awardMessage","Categories could not load.");return;}const rows=[];for(const c of cats||[]){const q=await db.from("award_nominees").select("*").eq("category_id",c.id).order("sort_order");if(q.error){msg("#awardMessage","Nominees could not load.");return;}q.data.forEach(n=>rows.push({category:c.title,category_description:c.description,nominee:n.name,nominee_description:n.description,photo_url:n.photo_url||""}));}
 setId=s.id;draftDirty=false;$("#setName").value=s.name;draw(rows);$("#publishDraft").disabled=false;msg("#awardMessage","Draft loaded.","success");});
$("#clearDraft").addEventListener("click",()=>{setId=null;draftDirty=false;$("#draftSelect").value="";$("#awardFile").value="";$("#setName").value="Class of 2026 ballot";draw([]);msg("#awardMessage","");});
$("#saveDraft").addEventListener("click",async()=>{try{const {data,error}=await db.rpc("save_award_draft",{p_set_id:setId,p_name:$("#setName").value.trim()||"Class of 2026 ballot",p_categories:grouped(rowsNow())});if(error)throw error;setId=data;draftDirty=false;await draftList();$("#draftSelect").value=setId;$("#publishDraft").disabled=false;msg("#awardMessage","Draft saved. Review, then publish when ready.","success");}catch(e){msg("#awardMessage",e.message||"Could not save draft.");}});
$("#publishDraft").addEventListener("click",async()=>{if(!setId||!confirm("Publish this ballot? It locks when voting is scheduled or the first ballot is submitted."))return;const {error}=await db.rpc("publish_award_set",{p_set_id:setId});if(error)msg("#awardMessage",error.message||"Could not publish.");else{setId=null;await refresh();msg("#awardMessage","Ballot published.","success");}});
$("#rosterFile").addEventListener("change",async()=>{try{const rows=(await sheet($("#rosterFile").files[0])).map(norm).map(r=>({name:first(r,["name","display_name","student_name"]),label:first(r,["label","disambiguator","class","group"])})).filter(r=>r.name);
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
view("overview");
