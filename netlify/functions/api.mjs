import {getStore} from "@netlify/blobs";
import crypto from "node:crypto";
export const config={path:"/api"};
const TYPES={gherkin:{cost:100,daily:5},cornichon:{cost:250,daily:15},spear:{cost:600,daily:42},half:{cost:1200,daily:96},barrel:{cost:3000,daily:270}};
const DAY=86400000,DAYS=30,ROLES=['player','facilitator','admin'];
const st=n=>getStore({name:n,consistency:'strong'});
const W=()=>st('pj-wd'),U=()=>st('pj-users'),C=()=>st('pj-claims'),M=()=>st('pj-meta');
const J=(o,s=200,h={})=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json','cache-control':'no-store',...h}});
const sign=p=>crypto.createHmac('sha256',process.env.SESSION_SECRET).update(p).digest('base64url');
const mk=u=>{const p=Buffer.from(JSON.stringify({u,e:Date.now()+7*864e5})).toString('base64url');return p+'.'+sign(p)};
const rd=t=>{try{const[p,s]=t.split('.');const a=Buffer.from(sign(p)),b=Buffer.from(s||'');if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return;const o=JSON.parse(Buffer.from(p,'base64url'));return o.e>Date.now()?o.u:undefined}catch{}};
const hp=(pw,salt=crypto.randomBytes(16).toString('hex'))=>({salt,hash:crypto.scryptSync(pw,salt,64).toString('hex')});
const same=(x,y)=>{const a=Buffer.from(x),b=Buffer.from(y);return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const chk=(pw,u)=>same(crypto.scryptSync(pw,u.salt,64).toString('hex'),u.hash);
const fresh=name=>({name,pickles:0,pantry:0,harvested:0,jars:[],log:[],pic:''});
const cap=j=>TYPES[j.type].daily*DAYS;
const ea=j=>j.earned??Math.max(0,Math.min(j.last,j.start+DAYS*DAY)-j.start)*TYPES[j.type].daily/DAY;
const pend=j=>Math.max(0,Math.min(Math.max(0,Math.min(Date.now(),j.start+DAYS*DAY)-j.last)*TYPES[j.type].daily/DAY,cap(j)-ea(j)));
function settle(s){
 const b=Math.floor((Date.now()+288e5)/DAY)*DAY-288e5;let tot=0;
 for(const j of s.jars){const up=Math.min(b,j.start+DAYS*DAY);if(up>j.last){const raw=(up-j.last)*TYPES[j.type].daily/DAY,q=Math.max(0,Math.min(raw,cap(j)-ea(j)));j.earned=ea(j)+q;j.last=up;tot+=q}}
 if(tot>0){s.pantry+=tot;s.harvested+=tot;note(s,'Daily earnings added: '+tot.toFixed(4))}
}
const note=(s,m)=>{s.log.unshift({m,t:Date.now()});s.log=s.log.slice(0,30)};
const cookie=t=>({'set-cookie':`pj=${t}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${t?604800:0}`});
const goodName=n=>/^[a-z0-9_]{3,20}$/.test(n);
async function allClaims(){const{blobs}=await C().list();return(await Promise.all(blobs.map(x=>C().get(x.key,{type:'json'})))).filter(Boolean).sort((a,b)=>b.id-a.id)}
export default async req=>{
 if(req.method!=='POST')return J({error:'POST only'},405);
 if(!process.env.SESSION_SECRET)return J({error:'SESSION_SECRET is not set on the server'},500);
 let b;try{b=await req.json()}catch{return J({error:'Bad request'},400)}
 const a=b.action,key=String(b.username||'').toLowerCase().trim();
 if(a==='register'){
  const set=await M().get('settings',{type:'json'});
  if(set&&set.open===false)return J({error:'Sign-ups are closed. Ask an admin.'},403);
  if(!goodName(key))return J({error:'Username: 3-20 letters, numbers or _'},400);
  if(String(b.password||'').length<8)return J({error:'Password needs 8+ characters'},400);
  if(await U().get(key))return J({error:'That username is taken'},409);
  const u={username:key,role:'player',...hp(b.password),state:fresh(String(b.name||key).slice(0,16)),fails:0};
  await U().setJSON(key,u);return J({ok:1},200,cookie(mk(key)));
 }
 if(a==='login'){
  let u=goodName(key)?await U().get(key,{type:'json'}):null;
  const AU=(process.env.ADMIN_USERNAME||'').toLowerCase(),AP=process.env.ADMIN_PASSWORD||'';
  if(!u&&AU&&key===AU&&AP.length>=8&&same(String(b.password||''),AP)){u={username:key,role:'admin',...hp(AP),state:fresh('Admin'),fails:0};await U().setJSON(key,u)}
  if(!u)return J({error:'Wrong username or password'},401);
  if(u.lock>Date.now())return J({error:'Too many tries. Wait a few minutes.'},429);
  if(!chk(String(b.password||''),u)){u.fails=(u.fails||0)+1;if(u.fails>=5){u.lock=Date.now()+3e5;u.fails=0}await U().setJSON(key,u);return J({error:'Wrong username or password'},401)}
  u.fails=0;u.lock=0;await U().setJSON(key,u);return J({ok:1},200,cookie(mk(key)));
 }
 if(a==='logout')return J({ok:1},200,cookie(''));
 const m=(req.headers.get('cookie')||'').match(/(?:^|; )pj=([^;]+)/),un=m&&rd(m[1]),me=un&&await U().get(un,{type:'json'});
 if(!me)return J({error:'Please log in'},401);
 const s=me.state,save=()=>U().setJSON(me.username,me),out=async()=>{await save();return J({user:{username:me.username,role:me.role},state:s})};
 const staff=me.role!=='player',admin=me.role==='admin';
 settle(s);
 if(a==='me')return out();
 if(a==='buy'){const t=TYPES[b.id];if(!t)return J({error:'Unknown jar'},400);if(s.pickles+s.pantry<t.cost)return J({error:'Not enough pickles'},400);const fromB=Math.min(s.pickles,t.cost);s.pickles-=fromB;s.pantry-=t.cost-fromB;s.jars.push({type:b.id,start:Date.now(),last:Date.now(),uid:Date.now()});note(s,'Started '+b.id);return out()}
 if(a==='clearjar'){s.jars=s.jars.filter(j=>j.uid!==b.uid||Date.now()<j.start+DAYS*DAY||pend(j)>=0.0001);return out()}
 if(a==='withdraw'){const n=Math.floor(Number(b.amt)*100)/100;if(!(n>=0.01)||n>s.pantry+1e-9)return J({error:'Not enough in the pantry'},400);s.pantry=Math.max(0,s.pantry-n);s.pickles+=n;note(s,'Took '+n+' pickles from the pantry');const wid=Date.now();await W().setJSON(String(wid),{id:wid,by:me.username,name:s.name,amt:n});return out()}
 if(a==='name'){s.name=String(b.name||'').slice(0,16)||'Pickler';return out()}
 if(a==='pic'){const p=String(b.pic||'');if(p&&(!p.startsWith('data:image/')||p.length>60000))return J({error:'Picture too large'},400);s.pic=p;return out()}
 if(a==='claim'){
  const amt=Math.floor(Number(b.amt)),ev=String(b.ev||'').trim().slice(0,40),proof=String(b.proof||'');
  if(!(amt>=1&&amt<=100000)||!ev)return J({error:'Enter the tokens and tournament'},400);
  if(proof&&(!proof.startsWith('data:image/')||proof.length>250000))return J({error:'Proof photo too large'},400);
  const id=Date.now();await C().setJSON(String(id),{id,by:me.username,name:s.name,amt,ev,proof,status:'pending',t:id});note(s,'Sent a claim for '+amt+' tournament tokens');return out();
 }
 if(a==='claims'){const all=await allClaims();const wds=staff?(await Promise.all((await W().list()).blobs.map(x=>W().get(x.key,{type:'json'})))).filter(Boolean).sort((x,y)=>y.id-x.id).slice(0,30):[];return J({mine:all.filter(c=>c.by===me.username).slice(0,8).map(c=>({...c,proof:''})),pending:staff?all.filter(c=>c.status==='pending'):[],done:staff?all.filter(c=>c.status!=='pending').slice(0,20).map(c=>({...c,proof:''})):[],wds})}
 if(a==='decide'){
  if(!staff)return J({error:'Facilitators only'},403);
  const c=await C().get(String(b.id),{type:'json'});if(!c||c.status!=='pending')return J({error:'Already handled'},409);
  if(c.by===me.username)return J({error:'You cannot approve your own claim'},403);
  c.status=b.ok?'approved':'rejected';c.by2=me.username;await C().setJSON(String(c.id),c);
  if(b.ok){const t=await U().get(c.by,{type:'json'});if(t){t.state.pantry+=c.amt;note(t.state,'Facilitator approved '+c.amt+' tokens from '+c.ev);await U().setJSON(c.by,t)}}
  return J({ok:1});
 }
 if(!admin)return J({error:'Admins only'},403);
 if(a==='users'){const{blobs}=await U().list();const us=(await Promise.all(blobs.map(x=>U().get(x.key,{type:'json'})))).filter(Boolean);const set=await M().get('settings',{type:'json'});return J({open:!(set&&set.open===false),users:us.map(u=>({username:u.username,role:u.role,name:u.state.name,pickles:Math.floor(u.state.pickles+u.state.pantry)}))})}
 if(a==='setreg'){await M().setJSON('settings',{open:!!b.open});return J({ok:1})}
 const t=goodName(key)?await U().get(key,{type:'json'}):null;if(!t)return J({error:'No such user'},404);
 if(t.username===me.username&&a!=='resetpw')return J({error:'Not on your own account'},400);
 if(a==='setrole'){if(!ROLES.includes(b.role))return J({error:'Bad role'},400);t.role=b.role;await U().setJSON(key,t);return J({ok:1})}
 if(a==='resetpw'){if(String(b.password||'').length<8)return J({error:'Password needs 8+ characters'},400);Object.assign(t,hp(b.password),{fails:0,lock:0});await U().setJSON(key,t);return J({ok:1})}
 if(a==='deluser'){await U().delete(key);return J({ok:1})}
 return J({error:'Unknown action'},400);
};
