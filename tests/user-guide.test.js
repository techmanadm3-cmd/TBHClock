const assert=require('assert/strict'),fs=require('fs'),vm=require('vm');
const {TOPICS,COPY}=require('../public/user-guide');
assert.deepEqual(TOPICS.map(t=>t.id),['normal','night','adjust','gps','otApply','otApproval','otStatus','apply','entitlement','status','advance']);
for(const lang of ['en','zh','ms']){
 const c=COPY[lang];
 for(const t of TOPICS){const item=c[t.id];assert(item.title&&item.summary&&item.intro&&item.rules.length);assert(item.timeline||item.steps||item.example)}
 assert(c.ui.ot&&c.otApproval.steps.length===4);assert(c.otApproval.steps.some(r=>r.join(' ').includes('Before OT Approval')));assert(c.otApproval.steps.some(r=>r.join(' ').includes('After OT Approval')));assert(c.otApproval.steps.some(r=>r.join(' ').includes('View → Edit → Add After Images → Save Images')));assert(c.otApply.rules.some(r=>r.includes('2 MB')&&r.includes('8 MB')));assert(c.otApply.steps.some(r=>r.join(' ').includes('HH:MM')&&r.join(' ').includes('02:30')));assert(c.otStatus.intro.includes('Before')&&c.otStatus.intro.includes('After'));assert(c.otStatus.steps.some(r=>r[0]==='Pending After'));assert(c.otStatus.steps.some(r=>r[0]==='Awaiting Before Images'));assert(c.otApproval.rules.some(r=>r.includes('Before Image')&&r.includes('After Image')));
 assert.equal(c.normal.timeline.length,4);assert.equal(c.night.timeline[3][1],'Overnight Out');assert(c.ui.notice.includes('3'));
 assert(c.gps.intro.includes('50'));assert(c.apply.example.some(r=>r[1]==='2.0'));assert(c.advance.example.some(r=>r[1]==='1.00'));assert(c.advance.example.some(r=>r[1]==='0.50'));assert(c.advance.example.some(r=>r[1]==='2.00'));assert(c.advance.example.some(r=>r[1].startsWith('-0.50')));assert(c.advance.example.some(r=>r[1]==='0.00'));assert(c.advance.rules.some(r=>r.includes('8/12')&&r.includes('12/12')&&r.includes('16/12')));
}
// Exercise actual guide interactions without invoking the app or a backend.
const nodes=new Map();
function el(id){if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',dataset:{},open:false,disabled:false,scrollTop:0,attrs:{},events:{},classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.events[k]=v},showModal(){this.open=true},close(){this.open=false;this.events.close?.()}});return nodes.get(id)}
const ctx=vm.createContext({document:{getElementById:el},window:{},localStorage:{getItem:()=>null,setItem(){}}});
vm.runInContext(fs.readFileSync('public/user-guide.js','utf8'),ctx);
assert.equal((el('guideCards').innerHTML.match(/data-guide-topic=/g)||[]).length,11);
assert(el('guideCards').innerHTML.includes('Overtime (OT)'));
el('guideCards').events.click({target:{closest:()=>({dataset:{guideTopic:'otApproval'}})}});
assert(el('userGuideDialog').open);assert.equal(el('guideTopic').value,'otApproval');assert(el('guideDialogContent').innerHTML.includes('Before OT Approval'));assert(el('guideDialogContent').innerHTML.includes('After OT Approval'));
el('guideDialogLanguage').onchange({target:{value:'ms'}});assert(el('guideDialogTitle').textContent.includes('Kelulusan OT'));
el('guideDialogLanguage').onchange({target:{value:'en'}});el('guideClose').onclick();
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
console.log('User Guide: 11 topics, EN/ZH/MS, navigation, quick help isolation and no API writes PASS');

const sidebar=html.slice(html.indexOf('<aside id="sidebar"'),html.indexOf('</aside>'));
const footer=sidebar.slice(sidebar.indexOf('<div class="sidebar-footer">'));
assert(sidebar.indexOf('</nav>')<sidebar.indexOf('<div class="sidebar-footer">'));
assert(footer.indexOf('data-view="guide"')>=0&&footer.indexOf('data-view="guide"')<footer.indexOf('class="sidebar-powered"'));
assert(footer.includes('src="/techman-logo.webp"')&&footer.includes('Powered by Techman')&&footer.includes('Transform Information(M) Sdn Bhd.'));
assert.equal((sidebar.match(/data-view="guide"/g)||[]).length,1);
const footerCss=fs.readFileSync('public/styles.css','utf8'),logoBytes=fs.readFileSync('public/techman-logo.webp');
assert(footerCss.includes('.sidebar-footer{margin-top:auto;flex:0 0 auto'));
assert(footerCss.includes('#sidebar{display:flex;flex-direction:column;overflow-y:auto'));
assert(footerCss.includes('.sidebar-collapsed .sidebar-powered-copy{display:none}'));
assert.equal(logoBytes.toString('ascii',0,4),'RIFF');assert.equal(logoBytes.toString('ascii',8,12),'WEBP');assert.equal(logoBytes.readUInt32LE(4)+8,logoBytes.length);
console.log('Sidebar footer: original Techman artwork, bottom alignment, responsive collapse and guide order PASS');

assert(footer.includes('alt="Techman" width="64" height="64"'));
assert(footerCss.includes('.sidebar-techman-logo{width:64px;height:64px;aspect-ratio:1/1;object-fit:contain'));
assert(footerCss.includes('.sidebar-collapsed .sidebar-techman-logo{width:60px;height:60px'));
console.log('Techman logo: square display, preserved artwork proportions, expanded and collapsed sidebar PASS');

assert(footer.indexOf('data-view="loginlog"')>=0&&footer.indexOf('data-view="loginlog"')<footer.indexOf('data-view="guide"'));
assert.equal((sidebar.match(/data-view="loginlog"/g)||[]).length,1);
console.log('User Login Log and User Guide share anchored sidebar footer PASS');
