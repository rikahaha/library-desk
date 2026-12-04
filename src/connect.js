import {accountPage} from './auth.js';

const scope='https://www.googleapis.com/auth/spreadsheets';
const enc=new TextEncoder();
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unpack=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const url64=bytes=>b64(bytes).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const tabs={
  Catalog:['Copy ID','ISBN','Title','Author','Shelf location','Ownership','Date added','Cover'],
  Loans:['Loan ID','Copy ID','Loan type','Borrower or lender','Loan date','Due date','Returned at']
};
export function sheetIdFromUrl(raw){
  if(!raw.trim())return '';
  try{
    const u=new URL(raw.trim());
    const match=u.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,180})(?:\/|$)/);
    if(u.origin==='https://docs.google.com'&&!u.username&&!u.password&&match)return match[1];
  }catch{}
  throw Error('Paste a Google Sheets spreadsheet URL.');
}
const linkPage=(message,status=400)=>accountPage('Connect Google Sheets','<p><a href="/settings/sheets">Back to connection settings</a></p><p><a href="/">Open shelf</a></p>',message,status);
const redirect=path=>new Response(null,{status:303,headers:{Location:path,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
export async function readLink(env,id){
  return (await env.BUCKET.get('connections/grants/'+id))?.json()??null;
}
async function cryptoKey(env){
  const material=await crypto.subtle.digest('SHA-256',enc.encode('Library Desk Google grants v1:'+env.GOOGLE_CLIENT_SECRET));
  return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt']);
}
async function seal(env,context,value){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const blob=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(context)},await cryptoKey(env),enc.encode(value));
  return {iv:b64(iv),blob:b64(blob)};
}
async function tokenRequest(body){
  const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams(body)});
  if(!r.ok)throw Error('Google authorization expired or was declined. Reconnect from Google Sheets settings.');
  return r.json();
}
export async function refreshGoogle(env,link,id){
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(link.iv),additionalData:enc.encode(id+'/'+link.sheetId)},await cryptoKey(env),unpack(link.blob));
  const token=await tokenRequest({grant_type:'refresh_token',refresh_token:new TextDecoder().decode(raw),client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET});
  return token.access_token;
}
async function prepareSpreadsheet(sheetId,token,id,reconnect){
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+sheetId;
  async function api(path,body){
    const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body&&{body:JSON.stringify(body)})});
    if(!r.ok)throw Error('Google could not open or edit this spreadsheet. Check the account, edit access, and Sheets API settings.');
    return r.json();
  }
  const info=await api('?fields=sheets(properties(sheetId,title)),developerMetadata(metadataId,metadataKey,metadataValue)');
  const markers=(info.developerMetadata||[]).filter(m=>m.metadataKey==='library_desk_binding_v1');
  if(markers.some(m=>m.metadataValue!==id))throw Error('This spreadsheet is already connected to another library.');
  const ids=new Set(info.sheets.map(s=>s.properties.sheetId));let nextId=1;
  const requests=[];
  for(const [title,header] of Object.entries(tabs)){
    let gid=info.sheets.find(s=>s.properties.title===title)?.properties.sheetId;
    if(gid===undefined){
      while(ids.has(nextId))nextId++;
      gid=nextId++;ids.add(gid);
      requests.push({addSheet:{properties:{sheetId:gid,title,gridProperties:{rowCount:10000,frozenRowCount:1}}}});
    }else{
      const range=title+(reconnect?'!1:1':'');
      const values=(await api('/values/'+encodeURIComponent(range)+'?valueRenderOption=FORMULA')).values||[];
      if(values.length>1||values[0]&&JSON.stringify(values[0])!==JSON.stringify(header))throw Error('Use an empty spreadsheet or tabs with the expected headers and no existing records.');
      if(values.length)continue;
    }
    requests.push({updateCells:{start:{sheetId:gid,rowIndex:0,columnIndex:0},rows:[{values:header.map(v=>({userEnteredValue:{stringValue:v}}))}],fields:'userEnteredValue'}});
  }
  // An authenticated write also distinguishes an editor from a read-only Google user.
  if(!markers.length)requests.push({createDeveloperMetadata:{developerMetadata:{metadataKey:'library_desk_binding_v1',metadataValue:id,visibility:'DOCUMENT',location:{spreadsheet:true}}}});
  else requests.push({updateDeveloperMetadata:{dataFilters:[{developerMetadataLookup:{metadataId:markers[0].metadataId}}],developerMetadata:{metadataValue:id},fields:'metadataValue'}});
  await api(':batchUpdate',{requests});
}
async function reserveDestination(env,id,sheetId){
  const key='connections/destinations';
  for(let i=0;i<6;i++){
    const object=await env.BUCKET.get(key),entries=object?await object.json():[];
    if(entries.some(e=>(e.id===id||e.sheetId===sheetId)&&!(e.id===id&&e.sheetId===sheetId)))throw Error('That library or spreadsheet is already linked elsewhere.');
    if(entries.some(e=>e.id===id))return;
    entries.push({id,sheetId});
    if(await env.BUCKET.put(key,JSON.stringify(entries),{onlyIf:object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'}}))return;
  }
  throw Error('Another connection is being saved. Please retry.');
}
export async function connectionRoute(req,env,session){
  const url=new URL(req.url),path=url.pathname;
  if(!['/settings/sheets','/settings/sheets/start','/oauth/google/callback'].includes(path))return null;
  const current=await readLink(env,session.id);
  if(session.config.sheetId)return accountPage('Google Sheets','<p><a href="/">Open shelf</a></p>','The administrator manages this library’s spreadsheet connection.');
  const ready=Boolean(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET);
  if(path==='/settings/sheets'&&req.method==='GET'){
    const id=current?.sheetId||session.config.requestedSheet||'';
    const target=id?'https://docs.google.com/spreadsheets/d/'+id+'/edit':'';
    const form='<form action="/settings/sheets/start" method="post"><label>Google Sheets URL<input type="url" name="sheet" required value="'+target+'" '+(current?'readonly':'')+'></label><button '+(ready?'':'disabled')+'>'+(current?'Reconnect with Google':'Connect with Google')+'</button></form><p><a href="/">Open shelf</a></p>';
    return accountPage('Connect Google Sheets',form,!ready?'Google sign-in has not been configured for this deployment. You can still use the shelf.':current?'This library is linked to the spreadsheet below.':'Choose a spreadsheet you can edit. Library Desk sets up Catalog and Loans and checks write access.');
  }
  if(!ready)return linkPage('Google sign-in has not been configured for this deployment.',503);
  const callback=url.origin+'/oauth/google/callback';
  if(path==='/settings/sheets/start'&&req.method==='POST'){
    if(req.headers.get('origin')!==url.origin)return linkPage('Open this page again and retry.',403);
    let id;try{id=sheetIdFromUrl(new URLSearchParams(await req.text()).get('sheet')||'')}catch{return linkPage('Paste a valid Google Sheets URL.')}
    if(!id||(current&&current.sheetId!==id))return linkPage('Check the spreadsheet URL.');
    if(Object.entries(JSON.parse(env.LIBRARIES_JSON||'{}')).some(([lib,c])=>lib!==session.id&&c.sheetId===id))return linkPage('This spreadsheet is reserved for another library.',409);
    const nonce=url64(crypto.getRandomValues(new Uint8Array(32))),verifier=url64(crypto.getRandomValues(new Uint8Array(48)));
    await env.BUCKET.put('oauth/'+nonce,JSON.stringify({id,library:session.id,sessionKey:session.sessionKey,expires:Date.now()+600000,verifier}));
    const next=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    next.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:callback,response_type:'code',scope,access_type:'offline',prompt:'consent',state:nonce,code_challenge_method:'S256',code_challenge:url64(await crypto.subtle.digest('SHA-256',enc.encode(verifier)))}).toString();
    return redirect(next.href);
  }
  if(path!=='/oauth/google/callback'||req.method!=='GET')return linkPage('Unsupported request.',405);
  const state=url.searchParams.get('state')||'';
  if(!/^[A-Za-z0-9_-]{43}$/.test(state))return linkPage('This connection request is invalid.',403);
  const key='oauth/'+state,obj=await env.BUCKET.get(key),pending=obj&&await obj.json();
  if(!pending||pending.sessionKey!==session.sessionKey||pending.library!==session.id||pending.expires<Date.now())return linkPage('This request expired. Start the connection again.',403);
  if(!await env.BUCKET.put(key,'null',{onlyIf:{etagMatches:obj.etag}}))return linkPage('This request has already been used.',409);
  if(url.searchParams.has('error')||!url.searchParams.has('code'))return linkPage('Google authorization was canceled. Your library is ready to use.');
  try{
    const grant=await tokenRequest({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,code:url.searchParams.get('code'),redirect_uri:callback,code_verifier:pending.verifier,grant_type:'authorization_code'});
    if(!grant.refresh_token||!grant.access_token)return linkPage('Google did not grant ongoing access. Try connecting again.');
    await prepareSpreadsheet(pending.id,grant.access_token,session.id,current?.sheetId===pending.id);
    await reserveDestination(env,session.id,pending.id);
    const protectedToken=await seal(env,session.id+'/'+pending.id,grant.refresh_token);
    await env.BUCKET.put('connections/grants/'+session.id,JSON.stringify({sheetId:pending.id,...protectedToken}));
    return redirect('/');
  }catch(e){
    const safeMessages=['Google authorization expired','Google could not open','This spreadsheet is already','Use an empty spreadsheet','That library or spreadsheet','Another connection is'];
    return linkPage(safeMessages.some(s=>e.message?.startsWith(s))?e.message:'Connection could not be completed. Please retry.');
  }
}
