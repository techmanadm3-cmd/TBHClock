const crypto=require('crypto');
const CLOCK_FORM_TTL_MS=5*60*1000;
function formSubject(user){return JSON.stringify([String(user.staffCode||''),String(user.email||''),!!user.public])}
function signature(body,secret){return crypto.createHmac('sha256',secret).update('tbh-clock-form-v1:'+body).digest('base64url')}
function issueClockForm(user,secret,now=Date.now()){
  const form={subject:formSubject(user),issuedAt:now,expiresAt:now+CLOCK_FORM_TTL_MS,nonce:crypto.randomBytes(16).toString('hex')};
  const body=Buffer.from(JSON.stringify(form)).toString('base64url');
  return {token:body+'.'+signature(body,secret),issuedAt:form.issuedAt,expiresAt:form.expiresAt};
}
function verifyClockForm(token,user,secret,now=Date.now()){
  try{
    if(typeof token!=='string'||token.length>2048)return null;
    const parts=token.split('.');
    if(parts.length!==2)return null;
    const [body,sig]=parts,expected=signature(body,secret);
    if(Buffer.byteLength(sig)!==Buffer.byteLength(expected)||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))return null;
    const f=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
    if(f.subject!==formSubject(user)||!Number.isSafeInteger(f.issuedAt)||f.expiresAt!==f.issuedAt+CLOCK_FORM_TTL_MS||now<f.issuedAt||now>=f.expiresAt)return null;
    return f;
  }catch{return null}
}
function clockFormEvidenceValid(form,image,location,now){
  if(!form||!image||!location)return false;
  const photo=image.capturedAt,gps=Date.parse(location.capturedAt);
  // The browser supplies capture metadata; this is a freshness check, not device attestation.
  return Number.isFinite(photo)&&photo>=form.issuedAt&&photo<form.expiresAt&&photo<=now+1000&&Number.isFinite(gps)&&gps>=form.issuedAt-1000&&gps<=now+5000;
}
module.exports={CLOCK_FORM_TTL_MS,issueClockForm,verifyClockForm,clockFormEvidenceValid};
