import test from 'node:test';
import assert from 'node:assert/strict';
import {pbkdf2Sync,randomBytes} from 'node:crypto';
import {authRoute,authenticate,scopedBucket} from '../src/auth.js';
import {saveRecord,snapshot} from '../src/shelf.js';
class Bucket{
  records=new Map();
  async put(k,v,{onlyIf}={}){const prev=this.records.get(k);if(onlyIf?.etagMatches&&onlyIf.etagMatches!==prev?.etag||onlyIf?.etagDoesNotMatch==='*'&&prev)return null;const entry={etag:crypto.randomUUID(),json:async()=>JSON.parse(v),text:async()=>v};this.records.set(k,entry);return entry}
  async get(k){return this.records.get(k)}
  async delete(k){this.records.delete(k)}
}
const origin='https://desk.example',salt=randomBytes(16),pass=randomBytes(20).toString('hex');
const config={salt:salt.toString('base64'),verifier:pbkdf2Sync(pass,salt,100000,32,'sha256').toString('hex')};
test('login, isolation, checkout, revocation and logout',async()=>{
  const env={BUCKET:new Bucket(),LOGIN_LIMIT:{limit:async()=>({success:true})},LIBRARIES_JSON:JSON.stringify({alpha:config,beta:config})};
  const sign=(pw,from=origin)=>authRoute(new Request(origin+'/login',{method:'POST',headers:{origin:from},body:new URLSearchParams({library:'alpha',password:pw})}),env);
  assert.equal((await sign(pass,'https://elsewhere.example')).status,403);
  assert.equal((await sign('wrong')).status,401);
  const login=await sign(pass);assert.equal(login.status,303);
  const cookie=login.headers.get('set-cookie').split(';')[0],req=new Request(origin,{headers:{cookie}});
  assert.equal((await authenticate(req,env)).id,'alpha');
  const a=scopedBucket(env.BUCKET,'alpha'),b=scopedBucket(env.BUCKET,'beta');
  const id=await saveRecord(a,'add',{title:'Sample',owner:'Team collection',key:crypto.randomUUID()},origin);
  await saveRecord(a,'loan',{id,person:'Reader',key:crypto.randomUUID()},origin);
  assert.equal((await snapshot(a)).state.loans.length,1);assert.equal((await snapshot(b)).state.books.length,0);
  await assert.rejects(saveRecord(b,'loan',{id,person:'Reader',key:crypto.randomUUID()},origin));
  env.LIBRARIES_JSON=JSON.stringify({alpha:{...config,verifier:'x'}});assert.equal(await authenticate(req,env),null);
  env.LIBRARIES_JSON=JSON.stringify({alpha:config});await authRoute(new Request(origin+'/logout',{method:'POST',headers:{cookie,origin}}),env);
  assert.equal(await authenticate(req,env),null);
});

test('register with a Sheets URL, authorize, create tabs, sync, and reject callback replay',async(t)=>{
  const {connectionRoute,readLink,refreshGoogle,sheetIdFromUrl}=await import('../src/connect.js');
  const {syncSheet}=await import('../src/sheets.js');
  const sheetId='exampleSheetId12345',sheet='https://docs.google.com/spreadsheets/d/'+sheetId+'/edit';
  const env={BUCKET:new Bucket(),LOGIN_LIMIT:{limit:async()=>({success:true})},GOOGLE_CLIENT_ID:'mock',GOOGLE_CLIENT_SECRET:'mocksecret'};
  const post=(path,fields,cookie='')=>new Request(origin+path,{method:'POST',headers:{origin,cookie},body:new URLSearchParams(fields)});
  const fields={library:'demo',password:pass,confirm:pass,sheet};
  assert.throws(()=>sheetIdFromUrl('https://elsewhere.invalid/spreadsheets/d/'+sheetId));
  assert.equal((await authRoute(post('/register',{...fields,sheet:'invalid'}),env)).status,400);
  const made=await authRoute(post('/register',fields),env);assert.equal(made.headers.get('location'),'/settings/sheets');
  assert.equal((await authRoute(post('/register',fields),env)).status,409);
  const cookie=made.headers.get('set-cookie').split(';')[0];
  const session=await authenticate(new Request(origin,{headers:{cookie}}),env);
  assert.equal(session.config.requestedSheet,sheetId);
  const start=await connectionRoute(post('/settings/sheets/start',{sheet},cookie),env,session);
  const next=new URL(start.headers.get('location'));assert.equal(next.hostname,'accounts.google.com');assert.equal(next.searchParams.get('code_challenge_method'),'S256');
  const callback=new Request(origin+'/oauth/google/callback?code=test&state='+next.searchParams.get('state'),{headers:{cookie}});
  assert.equal((await connectionRoute(callback,env,{...session,sessionKey:'other-session'})).status,403);
  let batch,metadata,refreshed=false;
  t.mock.method(globalThis,'fetch',async(url,opts={})=>{
    if(url==='https://oauth2.googleapis.com/token'){
      if(opts.body.get('grant_type')==='refresh_token'){
        assert.equal(opts.body.get('refresh_token'),'mock-refresh');refreshed=true;
      }
      return Response.json({access_token:'mock-access',refresh_token:'mock-refresh'});
    }
    if(url.includes('/values:batchUpdate')){batch=JSON.parse(opts.body);return Response.json({});}
    if(url.endsWith(':batchUpdate')){metadata=JSON.parse(opts.body);return Response.json({});}
    assert.ok(url.includes(sheetId));return Response.json({sheets:[{properties:{title:'Existing notes',sheetId:0}}]});
  });
  assert.equal((await connectionRoute(callback,env,session)).status,303);
  assert.equal((await connectionRoute(callback,env,session)).status,403);
  assert.deepEqual(metadata.requests.filter(x=>x.addSheet).map(x=>x.addSheet.properties.title),['Catalog','Loans']);
  const link=await readLink(env,'demo');assert.equal(link.sheetId,sheetId);assert.ok(!JSON.stringify(link).includes('mock-refresh'));
  const bucket=scopedBucket(env.BUCKET,'demo');
  await saveRecord(bucket,'add',{key:crypto.randomUUID(),title:'Sample',owner:'Team collection'},origin);
  await syncSheet({BUCKET:bucket,SHEET_ID:link.sheetId,GOOGLE_USER_TOKEN:()=>refreshGoogle(env,link,'demo')});
  assert.ok(refreshed);assert.equal(batch.data[0].range,'Catalog!A2');
  const noSheet=await authRoute(post('/register',{...fields,library:'new-library',sheet:''}),env);
  assert.equal(noSheet.headers.get('location'),'/');
});
