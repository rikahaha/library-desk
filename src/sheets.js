import {snapshot, change} from './shelf.js';
export function sheetsConfigured(env){return Boolean(env.SHEET_ID&&(env.GOOGLE_USER_TOKEN||env.GOOGLE_SERVICE_ACCOUNT_JSON));}
function base64url(bytes){
  const binary=Array.from(bytes,b=>String.fromCharCode(b)).join('');
  return btoa(binary).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
async function sheetsToken(env){
  const creds=JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  if(!creds.client_email||!creds.private_key)throw Error('Check the Google service account configuration.');
  const enc=new TextEncoder();
  const jwtPart=obj=>base64url(enc.encode(JSON.stringify(obj)));
  const iat=Math.floor(Date.now()/1000), endpoint='https://oauth2.googleapis.com/token';
  const unsigned=jwtPart({alg:'RS256',typ:'JWT'})+'.'+jwtPart({iss:creds.client_email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:endpoint,iat,exp:iat+900});
  const der=Uint8Array.from(atob(creds.private_key.replace(/-----[^-]+-----|\s/g,'')),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(unsigned));
  const response=await fetch(endpoint,{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+base64url(new Uint8Array(signature))})});
  if(!response.ok)throw Error('Google authorization failed. Check the service account settings.');
  return (await response.json()).access_token;
}
export async function syncSheet(env){
  if(!sheetsConfigured(env))throw Error('Google Sheets authorization is pending.');
  const {state}=await snapshot(env.BUCKET);
  const pending=state.events.slice(state.synced,state.synced+200);
  if(!pending.length)return;
  const token=env.GOOGLE_USER_TOKEN?await env.GOOGLE_USER_TOKEN():await sheetsToken(env);
  const response=await fetch('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(env.SHEET_ID)+'/values:batchUpdate',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({valueInputOption:'RAW',data:pending.map(e=>({range:e.range,values:[e.values]}))})
  });
  if(!response.ok)throw Error('Could not sync to Google Sheets. Check spreadsheet access and tab names.');
  const end=state.synced+pending.length;
  await change(env.BUCKET,latest=>{
    if(latest.synced>=end)return {value:true};
    latest.synced=end;
    return {changed:true,value:true};
  });
}
