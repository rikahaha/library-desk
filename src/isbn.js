export function isbn_(value) {
  const s=String(value||'').replace(/[\s-]/g,'').toUpperCase();
  if (!s) return '';
  if (/^97[89]\d{10}$/.test(s) && [...s].reduce((a,c,i)=>a+Number(c)*(i%2?3:1),0)%10===0) return s;
  if (/^\d{9}[0-9X]$/.test(s) && [...s].reduce((a,c,i)=>a+(c==='X'?10:Number(c))*(10-i),0)%11===0) {
    const base='978'+s.slice(0,9);
    return base+((10-[...base].reduce((a,c,i)=>a+Number(c)*(i%2?3:1),0)%10)%10);
  }
  throw Error('Invalid ISBN. Check the digits on the back cover.');
}
