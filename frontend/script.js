"use strict";

const $ = id => document.getElementById(id);
const state = {user:null, csrf:null, buckets:[], bucket:null, categories:[], category:null, tasks:[], dialog:null};

function notice(message, type="success") {
  const el = $("notice"); el.textContent = message; el.className = `notice ${type}`; el.hidden = false;
}
function errMessage(e) { return e instanceof Error ? e.message : "Something went wrong"; }
async function api(path, method="GET", payload) {
  // Actor ID is never sent from the browser; Flask reads its signed login session.
  const headers = {Accept:"application/json"};
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = state.csrf || "";
  const response = await fetch(path, {
    method, headers, credentials:"same-origin",
    ...(payload !== undefined ? {body:JSON.stringify(payload)} : {})
  });
  const contentType = response.headers.get("content-type") || "";
  const result = contentType.includes("application/json") ? await response.json() : null;
  if (response.status === 401) { window.location.assign("/"); throw Error("Please sign in again"); }
  if (!response.ok) throw Error(result?.error || `Request failed: HTTP ${response.status}`);
  if (result === null) throw Error("Expected JSON response from Flask. Open this site on port 5000.");
  return result;
}
async function safe(fn) { try {await fn();} catch(e) {notice(errMessage(e), "error");} }
function text(tag, content, cls="") {const el=document.createElement(tag);el.textContent=content; if(cls) el.className=cls;return el;}
function button(label, fn, cls="") {const el=text("button",label,cls);el.type="button";el.addEventListener("click",fn);return el;}
function showBuckets() {
  state.bucket=null;state.category=null;
  $("bucketScreen").hidden=false;$("detailScreen").hidden=true;$("crumb").textContent="My Buckets";
  renderNav();
}
function renderNav() {
  const nav=$("bucketNav");nav.replaceChildren();
  state.buckets.forEach(b => nav.append(button(`▤   ${b.bucket_name}`,()=>safe(()=>openBucket(b.bucket_id)),`nav-bucket ${state.bucket?.bucket_id===b.bucket_id?"selected":""}`)));
  if (!state.buckets.length) nav.append(text("p","No buckets yet","nav-placeholder"));
  $("allBuckets").classList.toggle("active",!state.bucket);
}
function renderBuckets() {
  $("bucketCount").textContent=state.buckets.length;
  $("leaderCount").textContent=state.buckets.filter(b=>b.role?.toUpperCase()==="LEADER").length;
  const grid=$("bucketGrid");grid.replaceChildren();
  $("emptyBuckets").hidden=state.buckets.length!==0;
  for (const b of state.buckets) {
    const card=document.createElement("article");card.className="bucket-card";
    const icon=text("span","▤","bucket-icon");card.append(icon);
    const label=text("span",b.role?.toUpperCase()==="LEADER"?"Leader":"Member","role-pill");card.append(label);
    card.append(text("h3",b.bucket_name));
    card.append(text("p",b.progress_summary || "Organize categories and tasks inside this bucket.","bucket-description"));
    card.append(button("Open bucket  →",()=>safe(()=>openBucket(b.bucket_id)),"open-bucket"));
    grid.append(card);
  }
  renderNav();
}
async function refreshBuckets(selectId=null) {
  state.buckets=await api("/api/buckets/mine");renderBuckets();
  if(selectId !== null) await openBucket(selectId);
}
async function openBucket(id) {
  const b=state.buckets.find(item=>item.bucket_id===id);
  if(!b) throw Error("This bucket is no longer available");
  const categories=await api(`/api/buckets/${id}/categories`);
  state.bucket=b;state.categories=categories;state.category=null;
  $("bucketScreen").hidden=true;$("detailScreen").hidden=false;$("taskSection").hidden=true;
  $("crumb").textContent=b.bucket_name;$("bucketHeading").textContent=b.bucket_name;
  $("bucketSummary").textContent=b.progress_summary || "Your project workspace";
  $("rolePill").textContent=b.role?.toUpperCase()==="LEADER"?"Leader":"Member";
  const isLeader=b.role?.toUpperCase()==="LEADER";
  $("createCategory").hidden=!isLeader;$("emptyCategoryCreate").hidden=!isLeader;
  renderCategories();renderNav();
}
function renderCategories() {
  const grid=$("categoryGrid");grid.replaceChildren();
  $("emptyCategories").hidden=state.categories.length!==0;
  for(const c of state.categories) {
    const card=button("",()=>safe(()=>openCategory(c.category_id)),"category-card");
    card.append(text("span","▤","category-icon"));card.append(text("strong",c.category_name));
    card.append(text("span","View tasks  →","category-link"));grid.append(card);
  }
}
async function openCategory(id) {
  const category=state.categories.find(c=>c.category_id===id);
  if(!category) throw Error("Category not found");
  state.category=category;$("taskSection").hidden=false;$("categoryHeading").textContent=category.category_name;
  $("createTask").hidden=state.bucket.role?.toUpperCase()!=="LEADER";
  await loadTasks();$("taskSection").scrollIntoView({behavior:"smooth",block:"start"});
}
async function loadTasks() {
  if (!state.category) return;
  const id=state.category.category_id;
  const [items,progress]=await Promise.all([
    api(`/api/categories/${id}/tasks?sort=${encodeURIComponent($("sortTasks").value)}`),
    api(`/api/categories/${id}/progress`)
  ]);
  state.tasks=items;$("categoryProgress").textContent=`${progress.completed} of ${progress.total} tasks complete`;
  $("progressFill").style.width=`${progress.total?Math.round(100*progress.completed/progress.total):0}%`;
  const target=$("taskList");target.replaceChildren();$("emptyTasks").hidden=items.length!==0;
  for(const item of items) target.append(renderTask(item));
}
function renderTask(task) {
  const card=document.createElement("article");card.className=`task-card ${task.is_complete?"completed":""}`;
  const top=document.createElement("div");top.className="task-top";
  top.append(text("h3",task.task_name),text("span",task.is_complete?"Completed":"In progress",`task-status ${task.is_complete?"done":""}`));card.append(top);
  if(task.task_description) card.append(text("p",task.task_description,"task-description"));
  const meta=text("div",`Due: ${task.due_date||"Not set"}   ·   Urgency: ${task.urgency??"Not set"}   ·   Assignee: ${task.assignee_name||"Unassigned"}`,"task-meta");card.append(meta);
  if(task.notes) {const notes=text("div",task.notes,"task-notes");card.append(notes);}
  if(task.subtasks?.length) {const section=document.createElement("ul");section.className="subtasks";for(const sub of task.subtasks)section.append(text("li",`${sub.is_complete?"✓":"○"} ${sub.task_name}`));card.append(section);}
  const actions=document.createElement("div");actions.className="task-actions";
  actions.append(button("+ Note",()=>openEditor("note",task),"btn subtle small"));
  actions.append(button("+ Subtask",()=>openEditor("subtask",task),"btn subtle small"));
  if(!task.is_complete && (state.bucket?.role?.toUpperCase()==="LEADER" || task.user_id===state.user?.user_id)) {
    actions.append(button("✓ Complete",()=>safe(async()=>{await api(`/api/tasks/${task.task_id}/complete`,"POST");await loadTasks();notice("Task marked complete.");}),"btn finish small"));
  }
  card.append(actions);return card;
}
function openEditor(kind, task=null) {
  if ((kind==="category" || kind==="task") && state.bucket?.role?.toUpperCase()!=="LEADER") {
    notice("Only bucket leaders can create categories and tasks.","error");return;
  }
  if(kind==="category" && !state.bucket) return;
  if(kind==="task" && !state.category) return;
  const options={
    bucket:{title:"Create a bucket",description:"A bucket is a project. Add categories and tasks whenever you're ready.",fields:[{name:"bucket_name",label:"Bucket name",required:true,placeholder:"Software engineering project"},{name:"progress_summary",label:"Description (optional)",type:"textarea",placeholder:"What is this project about?"}]},
    category:{title:"New category",description:`Inside ${state.bucket?.bucket_name||"your bucket"}`,fields:[{name:"category_name",label:"Category name",required:true,placeholder:"Frontend development"}]},
    task:{title:"New task",description:`Inside ${state.category?.category_name||"your category"}`,fields:[{name:"task_name",label:"Task name",required:true,placeholder:"Build login page"},{name:"task_description",label:"Description (optional)",type:"textarea"},{name:"due_date",label:"Due date (optional)",type:"date"},{name:"urgency",label:"Urgency (optional)",type:"number",placeholder:"1–5"}]},
    note:{title:"Add a note",description:`${task?.task_name||"Task"}`,fields:[{name:"text",label:"Note",type:"textarea",required:true}]},
    subtask:{title:"Add a subtask",description:`${task?.task_name||"Task"}`,fields:[{name:"title",label:"Subtask title",required:true,placeholder:"Write unit tests"}]}
  };
  const config=options[kind];state.dialog={kind,task};$("dialogError").hidden=true;$("dialogError").textContent="";$("dialogTitle").textContent=config.title;$("dialogDescription").textContent=config.description;
  const fields=$("dialogFields");fields.replaceChildren();
  for(const f of config.fields) {
    const wrapper=document.createElement("div");wrapper.className="field";const id=`field_${f.name}`;
    const label=text("label",f.label);label.htmlFor=id;
    const input=document.createElement(f.type==="textarea"?"textarea":"input");input.id=id;input.name=f.name;
    if(f.type!=="textarea")input.type=f.type||"text";
    if(f.placeholder)input.placeholder=f.placeholder;if(f.required)input.required=true;
    wrapper.append(label,input);fields.append(wrapper);
  }
  $("submitDialog").textContent="Create";$("editorDialog").showModal();
  const first=fields.querySelector("input, textarea");if(first)first.focus();
}
async function submitEditor(event) {
  event.preventDefault();if(!state.dialog)return;
  const {kind,task}=state.dialog;const data={};
  for(const [key,value] of new FormData($("editorForm"))) if(String(value).trim()!=="")data[key]=String(value).trim();
  if(kind==="task" && data.urgency!==undefined)data.urgency=Number(data.urgency);
  let endpoint, payload=data;
  if(kind==="bucket")endpoint="/api/buckets";
  if(kind==="category"){endpoint="/api/categories";payload={...data,bucket_id:state.bucket.bucket_id};}
  if(kind==="task"){endpoint="/api/tasks";payload={...data,category_id:state.category.category_id};}
  if(kind==="note")endpoint=`/api/tasks/${task.task_id}/notes`;
  if(kind==="subtask")endpoint=`/api/tasks/${task.task_id}/subtasks`;
  const submit=$("submitDialog");submit.disabled=true;
  try {
    const result=await api(endpoint,"POST",payload);
    $("editorDialog").close();state.dialog=null;
    if(kind==="bucket")await refreshBuckets(result.id);
    else if(kind==="category")await openBucket(state.bucket.bucket_id);
    else await loadTasks();
    notice(`${({bucket:"Bucket",category:"Category",task:"Task",note:"Note",subtask:"Subtask"})[kind]} created successfully.`);
  } catch(e) {$("dialogError").textContent=errMessage(e);$("dialogError").hidden=false;} finally {submit.disabled=false;}
}
async function logout(){await api("/api/logout","POST");window.location.assign("/");}
function bind() {
  for(const id of ["createBucket","emptyCreate","sidebarCreate"]) $(id).addEventListener("click",()=>openEditor("bucket"));
  for(const id of ["createCategory","emptyCategoryCreate"]) $(id).addEventListener("click",()=>openEditor("category"));
  $("createTask").addEventListener("click",()=>openEditor("task"));
  $("backToBuckets").addEventListener("click",showBuckets);$("allBuckets").addEventListener("click",showBuckets);
  $("backToCategories").addEventListener("click",()=>{$("taskSection").hidden=true;state.category=null;});
  $("sortTasks").addEventListener("change",()=>safe(loadTasks));
  $("logout").addEventListener("click",()=>safe(logout));
  $("editorForm").addEventListener("submit",submitEditor);
  $("closeDialog").addEventListener("click",()=>$("editorDialog").close());
  $("cancelDialog").addEventListener("click",()=>$("editorDialog").close());
}
async function init() {
  bind();
  try {
    state.user=await api("/api/users/me");state.csrf=state.user.csrf_token;
    $("sidebarUsername").textContent=state.user.username;$("topUsername").textContent=state.user.username;
    $("avatar").textContent=state.user.username.slice(0,1).toUpperCase();
    await refreshBuckets();showBuckets();
  } catch(e) {notice(errMessage(e),"error");}
}
document
    .getElementById("logoutBtn")
    .addEventListener(
        "click",
        async () => {

            try {

                const response =
                    await fetch(
                        "/api/logout",
                        {
                            method: "POST",
                            credentials: "same-origin"
                        }
                    );

                const data =
                    await response.json();

                window.location.href =
                    data.redirect;

            } catch (err) {

                alert(
                    "Logout failed"
                );
            }
        }
    );
