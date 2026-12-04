import {sheetIdFromUrl} from './connect.js';
const encoder=new TextEncoder();
const sessionName='__Host-librarydesk';
const lifetime=8*3600;
const safeId=/^[a-z0-9][a-z0-9-]{0,47}$/;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const hash=async value=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const privateHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'};
function cookie(value,age){return sessionName+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age}
function redirect(path,sessionCookie){
  const headers={...privateHeaders,Location:path};
  if(sessionCookie)headers['Set-Cookie']=sessionCookie;
  return new Response(null,{status:303,headers});
}
function libraries(env){
  const list=JSON.parse(env.LIBRARIES_JSON||'{}');
  return list;
}
async function profile(env,id){
  const list=libraries(env);
  if(!safeId.test(id))return null;
  if(Object.hasOwn(list,id))return list[id];
  return (await env.BUCKET.get('accounts/'+id))?.json() ?? null;
}
function loginPage(rawId='',error='',status=200){
  const id=safeId.test(rawId)?rawId:'';
  const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Library Desk</title><style>*{box-sizing:border-box}body{margin:0;background:#f4f6f2;color:#183b30;font:17px/1.5 system-ui,sans-serif}main{max-width:30rem;margin:8vh auto;padding:2rem;border-top:5px solid #245341}h1{font:500 3rem Georgia,serif}form{padding:1.4rem;background:white;border:1px solid #cfdbd4;border-radius:.6rem}label,input,button{display:block;width:100%;font:inherit}input,button{padding:.65rem;border-radius:.4rem}input{margin:.25rem 0 1rem;border:1px solid #819a8a}button{background:#234f3e;color:white;border:none;cursor:pointer}</style><main><h1>Library Desk</h1><form method="POST" action="/login"><label for="id">Library ID</label><input id="id" name="library" value="'+id+'" maxlength="48" autocomplete="username" autocapitalize="none" required><label for="pw">Library password</label><input id="pw" type="password" name="password" maxlength="256" required autocomplete="current-password"><button>Open library</button></form><p><a href="/register">Create a library</a></p><p role="status">'+error+'</p></main></html>';
  return new Response(html,{status,headers:{...privateHeaders,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
function registerPage(error='',status=200){
  return accountPage('Create a library','<form method="post" action="/register"><label>Library ID<input name="library" required maxlength="48" pattern="[a-z0-9][a-z0-9\\-]{0,47}" autocapitalize="none" autocomplete="username" placeholder="chinese-lab"></label><label>Shared password<input name="password" type="password" minlength="12" maxlength="256" required autocomplete="new-password"></label><label>Confirm password<input name="confirm" type="password" required autocomplete="new-password"></label><fieldset><legend>Connect Google Sheets</legend><label>Google Sheets URL (optional)<input name="sheet" type="url" placeholder="https://docs.google.com/spreadsheets/d/…"></label><small>Choose a spreadsheet you can edit. After creating the library, authorize Google to sync its catalog and loans.</small></fieldset><button>Create library</button></form><p><a href="/login">Back to sign in</a></p>',error,status);
}
export function accountPage(title,body,message='',status=200){
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' · Library Desk</title><style>*{box-sizing:border-box}body{background:#f4f6f2;color:#183b30;font:16px/1.5 system-ui,sans-serif}main{max-width:31rem;margin:5vh auto;padding:1.5rem;border-top:5px solid #245341}h1{font:500 2.65rem Georgia,serif}form{padding:1.3rem;background:white;border:1px solid #cdd9d1;border-radius:.6rem}input,button{width:100%;font:inherit;border-radius:.4rem;padding:.6rem}input{border:1px solid #809688;margin:.25rem 0 1rem}fieldset{border:1px solid #cdd9d1;margin:0 0 1rem}button{background:#245341;color:white;border:0}a{color:#245341}</style><main><h1>'+title+'</h1><p role="status">'+message+'</p>'+body+'</main></html>',{status,headers:{...privateHeaders,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
function sessionToken(req){
  const token=req.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(sessionName+'='))?.slice(sessionName.length+1);
  return /^[0-9a-f]{64}$/.test(token||'')?token:null;
}
export async function authenticate(req,env){
  const token=sessionToken(req);if(!token)return null;
  const item=await env.BUCKET.get('sessions/'+await hash(token));if(!item)return null;
  const record=await item.json(), config=await profile(env,record.id);
  if(!config||record.expires<=Date.now()||config.verifier!==record.version)return null;
  return {id:record.id,config,sessionKey:await hash(token)};
}
export async function authRoute(req,env){
  const url=new URL(req.url);
  if(!['/login','/register','/logout'].includes(url.pathname))return null;
  if(req.method==='GET'&&url.pathname==='/register')return registerPage();
  if(req.method==='GET'&&url.pathname==='/login')return loginPage(url.searchParams.get('library')||'');
  if(req.method!=='POST'||req.headers.get('origin')!==url.origin)return new Response('Invalid request.',{status:403,headers:privateHeaders});
  if(url.pathname==='/logout'){
    const token=sessionToken(req);if(token)await env.BUCKET.delete('sessions/'+await hash(token));
    return redirect('/login',cookie('',0));
  }
  const ip=req.headers.get('CF-Connecting-IP')||'unknown';
  if(!(await env.LOGIN_LIMIT.limit({key:ip})).success)return loginPage('','Too many attempts. Try again in a minute.',429);
  if(!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return loginPage('','Use the sign-in form.',400);
  const raw=await req.text();if(raw.length>4096)return loginPage('','Check the library ID and password.',400);
  const form=new URLSearchParams(raw),id=(form.get('library')||'').trim().toLowerCase(),pw=form.get('password')||'';
  const registering=url.pathname==='/register';
  const fail=registering ? registerPage : (message,status)=>loginPage(id,message,status);
  if(pw.length>256)return fail('Use a password of at most 256 characters.',400);
  let config=await profile(env,id);
  if(registering){
    if(!safeId.test(id)||['constructor','__proto__','prototype'].includes(id))return fail('Use 1–48 lowercase letters, digits or hyphens for your library ID.',400);
    if(config)return fail('This library ID is taken. Choose another.',409);
    if(pw.length<12||pw!==form.get('confirm'))return fail('Use at least 12 characters and enter the same password twice.',400);
    let requestedSheet='';
    try{requestedSheet=sheetIdFromUrl(form.get('sheet')||'');}catch(e){return fail(e.message,400);}
    const salt=crypto.getRandomValues(new Uint8Array(16));
    config={salt:btoa(String.fromCharCode(...salt)),verifier:await passwordVerifier(pw,salt),requestedSheet};
    const saved=await env.BUCKET.put('accounts/'+id,JSON.stringify(config),{onlyIf:{etagDoesNotMatch:'*'}});
    if(!saved)return fail('This library ID is taken. Choose another.',409);
    return issueSession(env,id,config,requestedSheet?'/settings/sheets':'/');
  }
  const salt=Uint8Array.from(atob(config?.salt||'AAAAAAAAAAAAAAAAAAAAAA=='),c=>c.charCodeAt(0));
  const actual=await passwordVerifier(pw,salt);
  const expected=config?.verifier||'0'.repeat(64);
  let difference=0;for(let i=0;i<64;i++)difference|=actual.charCodeAt(i)^expected.charCodeAt(i);
  if(difference||!config||!pw)return loginPage(id,'Check the library ID and password.',401);
  return issueSession(env,id,config,'/');
}
async function passwordVerifier(pw,salt){
  const key=await crypto.subtle.importKey('raw',encoder.encode(pw||' '),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:100000,hash:'SHA-256'},key,256));
}
async function issueSession(env,id,config,path){
  const token=hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.BUCKET.put('sessions/'+await hash(token),JSON.stringify({id,version:config.verifier,expires:Date.now()+lifetime*1000}));
  return redirect(path,cookie(token,lifetime));
}
export function scopedBucket(bucket,id){
  const prefix='libraries/'+id+'/';
  return {get:k=>bucket.get(prefix+k),put:(k,v,options)=>bucket.put(prefix+k,v,options)};
}
