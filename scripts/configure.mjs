import {pbkdf2Sync,randomBytes} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
if(!process.stdin.isTTY)throw Error('Run npm run configure from an interactive terminal.');
const file='libraries.local.json';
let data={};try{data=JSON.parse(await readFile(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
let mute=false;
const out=new Writable({write(chunk,encoding,done){if(!mute)process.stdout.write(chunk);done()}});
const rl=createInterface({input:process.stdin,output:out,terminal:true});
try{
  const id=(await rl.question('Library ID (letters, digits and hyphens): ')).trim().toLowerCase();
  if(!/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)||['constructor','prototype','__proto__'].includes(id))throw Error('Choose another library ID.');
  if(Object.hasOwn(data,id)&&(await rl.question('Replace this library password and invalidate its sessions? [y/N] ')).toLowerCase()!=='y')process.exit(0);
  const sheetId=(await rl.question('Google spreadsheet ID (optional; Enter for website-only storage): ')).trim();
  if(sheetId&&!/^[\w-]{10,180}$/.test(sheetId))throw Error('Enter only the spreadsheet ID from the URL.');
  if(sheetId&&Object.entries(data).some(([k,v])=>k!==id&&v.sheetId===sheetId))throw Error('Use a separate spreadsheet for each library.');
  process.stdout.write('Shared password (at least 12 characters; input hidden): ');mute=true;
  const password=await rl.question('');process.stdout.write('\nConfirm password: ');
  const confirmed=await rl.question('');mute=false;process.stdout.write('\n');
  if(password.length<12||password.length>256||confirmed!==password)throw Error('Passwords must match and contain 12 to 256 characters.');
  const salt=randomBytes(16),verifier=pbkdf2Sync(password,salt,100000,32,'sha256').toString('hex');
  data[id]={salt:salt.toString('base64'),verifier,sheetId};
  await writeFile(file,JSON.stringify(data),{mode:0o600});
  console.log('Local configuration saved. Upload it only as the LIBRARIES_JSON Worker secret.');
}finally{mute=false;rl.close()}
