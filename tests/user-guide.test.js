const assert=require('assert/strict'),fs=require('fs'),vm=require('vm');
const {TOPICS,COPY}=require('../public/user-guide');
assert.deepEqual(TOPICS.map(t=>t.id),['normal','night','adjust','gps','apply','entitlement','status','advance']);
for(const lang of ['en','zh','ms']){
 const c=COPY[lang];
 for(const t of TOPICS){const item=c[t.id];assert(item.title&&item.summary&&item.intro&&item.rules.length);assert(item.timeline||item.steps||item.example)}
 assert.equal(c.normal.timeline.length,4);assert.equal(c.night.timeline[3][1],'Overnight Out');assert(c.ui.notice.includes('3'));
 assert(c.gps.intro.includes('50'));assert(c.apply.example.some(r=>r[1]==='2.0'));assert(c.advance.example.some(r=>r[1]==='−1'));
}
// Exercise actual guide interactions without invoking the app or a backend.
const nodes=new Map();
function el(id){if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',dataset:{},open:false,disabled:false,scrollTop:0,attrs:{},events:{},classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.events[k]=v},showModal(){this.open=true},close(){this.open=false;this.events.close?.()}});return nodes.get(id)}
const ctx=vm.createContext({document:{getElementById:el},window:{},localStorage:{getItem:()=>null,setItem(){}}});
vm.runInContext(fs.readFileSync('public/user-guide.js','utf8'),ctx);
assert.equal((el('guideCards').innerHTML.match(/data-guide-topic=/g)||[]).length,8);
el('quickGuideBtn').dataset.guideMode='clock';el('quickGuideBtn').onclick();
assert(el('userGuideDialog').open);assert.equal(el('guideTopic').value,'normal');assert.equal((el('guideTopic').innerHTML.match(/<option/g)||[]).length,4);
el('guideNext').onclick();assert.equal(el('guideTopic').value,'night');assert(el('guideDialogContent').innerHTML.includes('Overnight Out'));
el('guideDialogLanguage').onchange({target:{value:'zh'}});assert(el('guideDialogTitle').textContent.includes('夜班'));
el('guideClose').onclick();assert(!el('userGuideDialog').open);
el('quickGuideBtn').dataset.guideMode='leave';el('quickGuideBtn').onclick();assert.equal(el('guideTopic').value,'apply');assert.equal((el('guideTopic').innerHTML.match(/<option/g)||[]).length,4);
ctx.window.TBHUserGuide.close();assert(!el('userGuideDialog').open);
const html=fs.readFileSync('public/index.html','utf8'),app=fs.readFileSync('public/app.js','utf8'),guide=fs.readFileSync('public/user-guide.js','utf8');
assert(html.indexOf('data-view="guide"')>html.indexOf('data-view="loginlog"'));
assert(html.indexOf('/user-guide.js')<html.indexOf('/app.js'));
assert(app.includes("$('#guideView').classList.toggle('hidden',view!=='guide')"));
assert(app.includes("view==='guide'&&(authMode!=='sso'||!currentUser||currentUser.public)"));
assert(!/\b(?:fetch|setView|refreshClockForm|discardClockForm|clearClockPhoto|loadLeaveForm)\s*\(/.test(guide));
assert(!guide.includes('/api/'));
console.log('User Guide: 8 topics, EN/ZH/MS, navigation, quick help isolation and no API writes PASS');
