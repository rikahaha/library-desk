import {connectionRoute,readLink,refreshGoogle} from './connect.js';
import PAGE from './page.html';
import {authRoute, authenticate, scopedBucket} from './auth.js';
import {isbn_} from './isbn.js';
import {snapshot, saveRecord} from './shelf.js';
import {sheetsConfigured, syncSheet} from './sheets.js';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
const json=(body,status=200)=>Response.json(body,{status,headers});
async function lookupBook(raw){
  const isbn=isbn_(raw);
  if(!isbn)throw Error('Enter the ISBN first.');
  const key='ISBN:'+isbn;
  const r=await fetch('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys='+encodeURIComponent(key),{signal:AbortSignal.timeout(9000)});
  if(!r.ok)throw Error('Book lookup is unavailable. Enter the title manually.');
  const b=(await r.json())[key];return b?{title:b.title,author:(b.authors||[]).map(a=>a.name).join(', ')}:null;
}
async function photo(bucket,id){
  const b=(await snapshot(bucket)).state.books.find(b=>b[0]===id);
  return b?.[7] ? (await (await bucket.get(b[7]))?.text())||'' : '';
}
export default {async fetch(request,env){
  const url=new URL(request.url);
  const authResponse=await authRoute(request,env);
  if(authResponse)return authResponse;
  const session=await authenticate(request,env);
  if(!session) {
    if(request.method==='GET')return new Response(null,{status:303,headers:{...headers,Location:'/login'}});
    return json({error:'Your session expired. Sign in again.'},401);
  }
  const connection=await connectionRoute(request,env,session);
  if(connection)return connection;
  const credentials=env;
  const link=session.config.sheetId?null:await readLink(env,session.id);
  env={...env,BUCKET:scopedBucket(env.BUCKET,session.id),SHEET_ID:link?.sheetId||session.config.sheetId||'',
    GOOGLE_USER_TOKEN:link?()=>refreshGoogle(credentials,link,session.id):null};
  if(request.method==='GET'&&url.pathname==='/')return new Response(PAGE,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
  if(request.method==='GET'&&url.pathname.startsWith('/cover/')){
    const data=await photo(env.BUCKET,url.pathname.slice(7));
    if(!data)return new Response('Cover not found.',{status:404,headers});
    return new Response(Uint8Array.from(atob(data.split(',')[1]),v=>v.charCodeAt(0)),{headers:{...headers,'Content-Type':'image/jpeg'}});
  }
  if(!url.pathname.startsWith('/api/'))return new Response('Not found',{status:404,headers});
  if(request.method!=='POST'||request.headers.get('origin')!==url.origin||!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Open the app and try again.'},403);
  try {
    const raw=await request.text();
    if(raw.length>54000)return json({error:'File too large.'},413);
    const args=JSON.parse(raw);if(!Array.isArray(args))throw Error('Invalid request.');
    let result;
    switch(url.pathname.slice(5)){
      case 'shelf':{
        const {state}=await snapshot(env.BUCKET);
        result={library:session.id,books:state.books.map(b=>b.slice(0,7)),loans:state.loans,sync:{configured:sheetsConfigured(env),pending:state.events.length-state.synced}};
        break;
      }
      case 'cover':result=await photo(env.BUCKET,args[0]);break;
      case 'findTitle':result=await lookupBook(args[0]);break;
      case 'save':
        result=await saveRecord(env.BUCKET,args[0],args[1],url.origin);
        if(sheetsConfigured(env)){try{await syncSheet(env);}catch{/* Saved on the shelf; pending rows stay queued for retry. */}}
        break;
      case 'sync':await syncSheet(env);result=true;break;
      default:return json({error:'Unknown action.'},404);
    }
    return json({result});
  }catch(e){return json({error:e.message||'Unable to complete the request.'},400);}
}};
