import {isbn_} from './isbn.js';
const stateKey='library-desk/state-v1.json';
function emptyShelf(){return {books:[],loans:[],events:[],synced:0};}
export async function snapshot(bucket){
  const obj=await bucket.get(stateKey);
  return obj?{state:await obj.json(),etag:obj.etag}:{state:emptyShelf(),etag:null};
}
export async function change(bucket,edit){
  for(let attempt=0;attempt<8;attempt++){
    const {state,etag}=await snapshot(bucket);
    const outcome=edit(state);
    if(!outcome.changed)return outcome.value;
    const onlyIf=etag?{etagMatches:etag}:{etagDoesNotMatch:'*'};
    const saved=await bucket.put(stateKey,JSON.stringify(state),{onlyIf});
    if(saved)return outcome.value;
  }
  throw Error('Another volunteer is updating the shelf. Please try again.');
}
function field(value,max,required=false){
  const s=String(value??'').trim();
  if((required&&!s)||s.length>max)throw Error('Check the required fields and text length.');
  return s;
}
export async function saveRecord(bucket,action,p,origin){
  if(!p||!/^\w[\w-]{11,79}$/.test(p.key||''))throw Error('Refresh the form and try again.');
  const now=new Date().toISOString();
  const bookId='B-'+p.key.toUpperCase();
  let coverKey='';
  if(action==='add'&&p.pic){
    if(typeof p.pic!=='string'||p.pic.length>44000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.pic))throw Error('Choose a smaller JPEG cover image.');
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(p.pic));
    coverKey='covers/'+Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
    await bucket.put(coverKey,p.pic);
  }
  return change(bucket,state=>{
    if(action==='add'){
      if(state.books.some(b=>b[0]===bookId))return {value:bookId};
      const title=field(p.title,220,true),isbn=isbn_(p.isbn);
      if(!['External lender','Team collection'].includes(p.owner))throw Error('Choose who owns the copy.');
      if(isbn&&!p.extra&&state.books.some(b=>b[1]===isbn))throw Error('This ISBN is already in the catalog. Select “Add another copy with this ISBN” to add a separate copy.');
      const book=[bookId,isbn,title,field(p.author,180),field(p.place,100),p.owner,now,coverKey];
      state.books.push(book);
      state.events.push({range:'Catalog!A'+(state.books.length+1),values:[...book.slice(0,7),coverKey?origin+'/cover/'+bookId:'']});
      return {changed:true,value:bookId};
    }
    const book=state.books.find(b=>b[0]===p.id);
    if(!book)throw Error('This copy was not found.');
    if(action==='return'){
      const index=state.loans.findIndex(l=>l[0]===p.loan&&l[1]===p.id);
      if(index<0)throw Error('This loan was not found.');
      if(state.loans[index][6])return {value:p.id};
      state.loans[index][6]=now;
      state.events.push({range:'Loans!G'+(index+2),values:[now]});
    }else if(action==='loan'){
      const existing=state.loans.find(l=>l[0]===p.key);
      if(existing&&existing[1]===p.id)return {value:p.id};
      if(existing||state.loans.some(l=>l[1]===p.id&&!l[6]))throw Error('This copy already has an open loan. Refresh the shelf.');
      const due=field(p.due,10);
      if(due&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due))throw Error('Enter a valid due date.');
      const loan=[p.key,p.id,book[5]==='Team collection'?'Lent':'Borrowed',field(p.person,100,true),now,due,''];
      state.loans.push(loan);
      state.events.push({range:'Loans!A'+(state.loans.length+1),values:loan.slice(0,6)});
    }else throw Error('Unknown action.');
    return {changed:true,value:p.id};
  });
}
