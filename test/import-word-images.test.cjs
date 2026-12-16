const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {parseArgs,requireVps,loadBundle,decision,preview,applyItems}=require('../scripts/import-word-images.cjs');
const source=path.resolve(__dirname,'../assets/noun-image-pilot-20261204'),approved=JSON.parse(fs.readFileSync(source+'/manifest.json','utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wk-image-pilot-'));fs.mkdirSync(dir+'/images');for(const item of approved.items)fs.copyFileSync(path.join(source,item.file),path.join(dir,item.file));let manifest=structuredClone(approved);return{dir,manifest,save(){const raw=Buffer.from(JSON.stringify(manifest));fs.writeFileSync(dir+'/manifest.json',raw);return hash(raw)},close(){assert.equal(path.dirname(fs.realpathSync(dir)),fs.realpathSync(os.tmpdir()));assert(path.basename(dir).startsWith('wk-image-pilot-'));fs.rmSync(dir,{recursive:true})}}}
test('only an explicit pinned bundle and administrator email are accepted; apply defaults off',()=>{
 assert.deepEqual(parseArgs(['--pilot','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--pilot','--apply','--admin-email','admin@example.test']).apply,true);
 for(const args of [[],['--pilot'],['--pilot','--pilot','--admin-email','a@b.c'],['--pilot','--apply','--apply','--admin-email','a@b.c'],['--pilot','--admin-email','no email'],['--file','anything']])assert.throws(()=>parseArgs(args));
});
test('apply cannot target local Windows files, root or an unrelated project while preview can',()=>{
 requireVps(false);assert.throws(()=>requireVps(true,source,'win32',1004,source),/run_apply_as_wortkarten_on_vps/);
 assert.throws(()=>requireVps(true,source,'linux',0,source));assert.throws(()=>requireVps(true,source,'linux',1004,source));
});
test('approved inventory contains exactly 20 verified files and no existing-image replacements',()=>{
 const rows=loadBundle(source);assert.equal(rows.length,20);assert.equal(new Set(rows.map(x=>x.wordId)).size,20);
 assert.equal(rows.reduce((n,x)=>n+x.buffer.length,0),558286);assert(rows.every(x=>x.replaceExisting===false&&x.expectedExistingImage===null));
});
test('tampered manifest and file bytes or missing files stop before any importer callback',()=>{
 const f=fixture();try{const expected=f.save();assert.throws(()=>loadBundle(f.dir,'0'.repeat(64)),/manifest_checksum/);
 const target=path.join(f.dir,f.manifest.items[0].file),bytes=fs.readFileSync(target);bytes[0]^=1;fs.writeFileSync(target,bytes);assert.throws(()=>loadBundle(f.dir,expected),/image_checksum/);
 fs.writeFileSync(target,bytes.subarray(1));assert.throws(()=>loadBundle(f.dir,expected),/image_size/);
 fs.unlinkSync(target);assert.throws(()=>loadBundle(f.dir,expected));
 }finally{f.close()}
});
test('unapproved, oversized, duplicate and traversal inventory entries are refused',()=>{
 for(const change of [m=>m.status='pending',m=>m.items.pop(),m=>m.items[1].wordId=m.items[0].wordId,m=>m.items[1].file=m.items[0].file,m=>m.items[0].file='../escape.webp',m=>m.items[0].file='images/../escape.webp',m=>m.items[0].replaceExisting=true,m=>m.items[0].expectedExistingImage='revision',m=>m.items[0].bytes=999999,m=>m.items[0].wordFingerprint='bad']){
  const f=fixture();try{change(f.manifest);const expected=f.save();assert.throws(()=>loadBundle(f.dir,expected));}finally{f.close()}
 }
});
function database(){const items=approved.items.slice(0,3).map(item=>({...item,buffer:Buffer.from('test')}));const words=new Map(items.map(item=>[item.wordId,{...item,id:item.wordId,publicationStatus:'PUBLISHED',grammaticalNumber:'singular',verbForms:[],image:null}]));const db={word:{findUnique:async({where})=>words.get(where.id)||null,findMany:async()=>[...words.values()]}};return{items,words,db,fingerprint:w=>w.wordFingerprint};}
test('preview distinguishes changed meanings/categories/publication and preserves any existing image',async()=>{
 const f=database();const first=f.words.get(f.items[0].wordId);first.image={sha256:'old'};
 f.words.get(f.items[1].wordId).wordFingerprint='different';
 const plan=await preview(f.db,f.items,f.fingerprint);assert.deepEqual(plan.map(x=>x.status),['existing_preserved','word_changed','ready']);
 for(const changed of [{publicationStatus:'PENDING_REVIEW'},{article:'none'},{verbForms:[{}]},{grammaticalNumber:'not_applicable'}])assert.equal(decision({...first,...changed},f.items[0],f.fingerprint),'word_changed');
 assert.equal(decision(null,f.items[0],f.fingerprint),'word_changed');
});
test('apply uses create-only revisions and fingerprint guards; repeating it does not save again',async()=>{
 const f=database(),calls=[];const service={save:async(user,id,revision,file,fingerprint)=>{calls.push({user,id,revision,fingerprint});assert.equal(revision,null);assert.equal(file.mimetype,'image/webp');f.words.get(id).image={sha256:'saved'};return {image:{revision:'saved-'+id}};}};
 const actor={id:'owner-admin',role:'ADMIN'};assert((await applyItems(f.db,service,actor,f.items,f.fingerprint)).every(x=>x.status==='added'));
 assert((await applyItems(f.db,service,actor,f.items,f.fingerprint)).every(x=>x.status==='existing_preserved'));assert.equal(calls.length,3);assert.equal(calls[0].fingerprint,f.items[0].wordFingerprint);assert.deepEqual(calls[0].user,actor);
});
test('a concurrent edit/image conflict is preserved, and other valid pilot rows can continue',async()=>{
 const f=database();let calls=0;const service={save:async()=>{if(calls++===0)throw {getStatus:()=>409};return{image:{revision:'new'}};}};
 const rows=await applyItems(f.db,service,{},f.items,f.fingerprint);assert.equal(rows[0].status,'conflict_preserved');assert.equal(rows.filter(x=>x.status==='added').length,2);
});
test('unknown save failure stops the batch, preserves completed rows and emits no raw exception',async()=>{
 const f=database();let calls=0;const service={save:async(_u,id)=>{if(calls++===1)throw Error('DATABASE_URL_PRIVATE_SENTINEL');f.words.get(id).image={};return{image:{revision:'new'}};}};
 const rows=await applyItems(f.db,service,{},f.items,f.fingerprint);assert.deepEqual(rows.map(x=>x.status),['added','failed']);assert(!JSON.stringify(rows).includes('PRIVATE_SENTINEL'));assert.equal(calls,2);assert(f.words.get(f.items[0].wordId).image);
});


test('batch 50 requires its own selector and refuses mixed or arbitrary bundles',()=>{
 assert.equal(parseArgs(['--batch-50','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-50','--apply','--admin-email','admin@example.test']).apply,true);
 for(const args of [
  ['--pilot','--batch-50','--admin-email','admin@example.test'],
  ['--batch-50','--batch-50','--admin-email','admin@example.test'],
  ['--batch-50','--bundle','arbitrary','--admin-email','admin@example.test'],
 ])assert.throws(()=>parseArgs(args),/invalid_arguments/);
});

test('batch 50 validates every file, rejects pilot policy and guards all 50 create-only saves',async()=>{
 const root=path.resolve(__dirname,'../assets/noun-images-batch-50-20261211');
 const raw=fs.readFileSync(root+'/manifest.json'),sha=hash(raw);
 assert.throws(()=>loadBundle(root,sha));
 assert.throws(()=>loadBundle(root,sha,49,'owner_requested_2026-12-11'));
 const items=loadBundle(root,sha,50,'owner_requested_2026-12-11');
 assert.equal(items.length,50);assert.equal(new Set(items.map(x=>x.wordId)).size,50);
 const words=new Map(items.map(item=>[item.wordId,{...item,id:item.wordId,publicationStatus:'PUBLISHED',grammaticalNumber:'singular',verbForms:[],image:null}]));
 const db={word:{findUnique:async({where})=>words.get(where.id)||null,findMany:async()=>[...words.values()]}};
 words.get(items[1].wordId).image={sha256:'owner-image'};
 words.get(items[2].wordId).wordFingerprint='meaning-changed';
 let calls=0;
 const service={save:async(_user,id,revision,file,fingerprint)=>{
  assert.equal(revision,null);assert.equal(file.mimetype,'image/webp');
  assert.equal(fingerprint,words.get(id).wordFingerprint);
  words.get(id).image={sha256:'created'};calls++;return{image:{revision:'new'}};
 }};
 const rows=await applyItems(db,service,{role:'ADMIN'},items,w=>w.wordFingerprint);
 assert.equal(rows.filter(x=>x.status==='added').length,48);
 assert.equal(rows[1].status,'existing_preserved');assert.equal(rows[2].status,'word_changed');
 assert.equal(calls,48);
 const repeated=await applyItems(db,service,{role:'ADMIN'},items,w=>w.wordFingerprint);
 assert(!repeated.some(x=>x.status==='added'));assert.equal(calls,48);
});


test('December 12 batch is explicit, read-only by default and mutually exclusive with all older bundles',()=>{
 assert.equal(parseArgs(['--batch-20261212','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261212','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212'])
  assert.throws(()=>parseArgs(['--batch-20261212',other,'--admin-email','admin@example.test']));
 assert.throws(()=>parseArgs(['--batch-unknown','--admin-email','admin@example.test']));
});

test('next 50 files are valid and do not reuse any earlier illustrated word ID or content',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261212');
 const oldRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261211');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json'),next=JSON.parse(nextRaw);
 const old=JSON.parse(fs.readFileSync(oldRoot+'/manifest.json'));
 const previous=[...approved.items,...old.items],ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-12');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-11'));
 assert(next.items.every(x=>x.prompt&&x.originalSha256&&x.status==='generated_visually_reviewed'));
});


test('December 12 B batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261212-b','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261212-b','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b'])
  assert.throws(()=>parseArgs(['--batch-20261212-b',other,'--admin-email','admin@example.test']));
});

test('December 12 B files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261212b');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-12');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-12'));
});


test('December 12 C batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261212-c','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261212-c','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b','--batch-20261212-c'])
  assert.throws(()=>parseArgs(['--batch-20261212-c',other,'--admin-email','admin@example.test']));
});

test('December 12 C files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261212c');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212','noun-images-batch-50-20261212b'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-12');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-12'));
});


test('December 13 batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261213','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261213','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b','--batch-20261212-c','--batch-20261213'])
  assert.throws(()=>parseArgs(['--batch-20261213',other,'--admin-email','admin@example.test']));
});

test('December 13 files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261213');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212','noun-images-batch-50-20261212b','noun-images-batch-50-20261212c'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-13');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-13'));
});


test('December 15 batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261215','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261215','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b','--batch-20261212-c','--batch-20261213','--batch-20261215'])
  assert.throws(()=>parseArgs(['--batch-20261215',other,'--admin-email','admin@example.test']));
});

test('December 15 files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261215');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212','noun-images-batch-50-20261212b','noun-images-batch-50-20261212c','noun-images-batch-50-20261213'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-15');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-15'));
});


test('December 16 batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261216','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261216','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b','--batch-20261212-c','--batch-20261213','--batch-20261215','--batch-20261216'])
  assert.throws(()=>parseArgs(['--batch-20261216',other,'--admin-email','admin@example.test']));
});

test('December 16 files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261216');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212','noun-images-batch-50-20261212b','noun-images-batch-50-20261212c','noun-images-batch-50-20261213','noun-images-batch-50-20261215'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-16');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-16'));
});


test('December 16-B batch has one explicit selector, defaults read-only and refuses all mixed selections',()=>{
 assert.equal(parseArgs(['--batch-20261216-b','--admin-email','admin@example.test']).apply,false);
 assert.equal(parseArgs(['--batch-20261216-b','--apply','--admin-email','admin@example.test']).apply,true);
 for(const other of ['--pilot','--batch-50','--batch-20261212','--batch-20261212-b','--batch-20261212-c','--batch-20261213','--batch-20261215','--batch-20261216','--batch-20261216-b'])
  assert.throws(()=>parseArgs(['--batch-20261216-b',other,'--admin-email','admin@example.test']));
});

test('December 16-B files are unique and do not reuse any earlier illustrated word or file',()=>{
 const nextRoot=path.resolve(__dirname,'../assets/noun-images-batch-50-20261216b');
 const nextRaw=fs.readFileSync(nextRoot+'/manifest.json');
 const previous=[...approved.items,...['noun-images-batch-50-20261211','noun-images-batch-50-20261212','noun-images-batch-50-20261212b','noun-images-batch-50-20261212c','noun-images-batch-50-20261213','noun-images-batch-50-20261215','noun-images-batch-50-20261216'].flatMap(name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../assets',name,'manifest.json'))).items)];
 const ids=new Set(previous.map(x=>x.wordId)),hashes=new Set(previous.map(x=>x.sha256));
 const rows=loadBundle(nextRoot,hash(nextRaw),50,'owner_requested_2026-12-16');
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(x=>x.wordId)).size,50);
 assert.equal(new Set(rows.map(x=>x.sha256)).size,50);
 assert(rows.every(x=>!ids.has(x.wordId)&&!hashes.has(x.sha256)&&x.replaceExisting===false));
 assert.throws(()=>loadBundle(nextRoot,hash(nextRaw),49,'owner_requested_2026-12-16'));
});
