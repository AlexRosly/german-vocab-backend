#!/usr/bin/env node
// Pinned create-only image bundles. Run on the VPS where WordImageStore keeps its files.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const HOST='ep-billowing-boat-b9g661nk-pooler.c-7.eu-central-1.aws.neon.tech';
const PILOT_SHA='cd438cf971c2ba0da6fbef10bd7000b6292a7ff4525e5f41b1645b63e00dc8f4';
const PILOT={directory:'noun-image-pilot-20261204',sha:PILOT_SHA,count:20,status:'approved_by_owner_2026-12-04',prefix:'pilot-20261204'};
const BATCH_50={directory:'noun-images-batch-50-20261211',sha:'dcfc27cc324a0db5e4ba6f34d7221e24ab0a8d06366ad701f2d50318fabbd69a',count:50,status:'owner_requested_2026-12-11',prefix:'batch-50-20261211'};
const BATCH_20261212={directory:'noun-images-batch-50-20261212',sha:'a02de901716c8ebb6c4f957ea25ad6a75f074123376ad9fb94110bf78e04c876',count:50,status:'owner_requested_2026-12-12',prefix:'batch-50-20261212'};
const BATCH_20261212B={directory:'noun-images-batch-50-20261212b',sha:'a6795f893cb333c4669de507e86bb7433593920cb8e81c0b47fea682af65c0b8',count:50,status:'owner_requested_2026-12-12',prefix:'batch-50-20261212b'};
const BATCH_20261212C={directory:'noun-images-batch-50-20261212c',sha:'421a1b87e63196e214d1dc8ca6a8ab92376dfba11249460c123f3625772fc6db',count:50,status:'owner_requested_2026-12-12',prefix:'batch-50-20261212c'};
const BATCH_20261213={directory:'noun-images-batch-50-20261213',sha:'0b3a414d979e984b46ee0e03bf0284dd72272a59baaefc7627bdc7702df05016',count:50,status:'owner_requested_2026-12-13',prefix:'batch-50-20261213'};
const BATCH_20261215={directory:'noun-images-batch-50-20261215',sha:'11c07d18a631383a725370d53abe7c4c3065fe5366932ebff8d65ffffe73b813',count:50,status:'owner_requested_2026-12-15',prefix:'batch-50-20261215'};
const BATCH_20261216={directory:'noun-images-batch-50-20261216',sha:'7c92c0243668e3bf68813a73c5e1e55792f556fa5a2ff0cf11207743d10b4737',count:50,status:'owner_requested_2026-12-16',prefix:'batch-50-20261216'};
const BATCH_20261216B={directory:'noun-images-batch-50-20261216b',sha:'4ddc6b9410b19b814fe9150ece8d77435e4ebd0988344bcc9310dec14476579f',count:50,status:'owner_requested_2026-12-16',prefix:'batch-50-20261216b'};
const BUNDLES={'--pilot':PILOT,'--batch-50':BATCH_50,'--batch-20261212':BATCH_20261212,'--batch-20261212-b':BATCH_20261212B,'--batch-20261212-c':BATCH_20261212C,'--batch-20261213':BATCH_20261213,'--batch-20261215':BATCH_20261215,'--batch-20261216':BATCH_20261216,'--batch-20261216-b':BATCH_20261216B};
const SELECT={id:true,german:true,article:true,grammaticalNumber:true,publicationStatus:true,translations:{select:{language:true,text:true}},verbForms:{select:{id:true}},image:{select:{sha256:true}}};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function parseArgs(argv){
 const o={apply:false};
 for(let i=0;i<argv.length;i++){
  const flag=argv[i];if(Object.hasOwn(BUNDLES,flag)||flag==='--apply'){if(o[flag])throw Error('invalid_arguments');o[flag]=true;if(flag==='--apply')o.apply=true;}
  else if(flag==='--admin-email'&&!o.email&&argv[i+1])o.email=argv[++i];else throw Error('invalid_arguments');
 }
 if(Object.keys(BUNDLES).filter(flag=>o[flag]).length!==1||typeof o.email!=='string'||o.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email))throw Error('invalid_arguments');
 return o;
}
function requireVps(apply,root=ROOT,platform=process.platform,uid=process.getuid?.(),cwd=process.cwd()){
 if(!apply)return;
 if(platform!=='linux'||uid===undefined||uid===0||fs.realpathSync(root)!=='/home/wortkarten/apps/german-vocab-backend'||fs.realpathSync(cwd)!==fs.realpathSync(root)||fs.statSync(root).uid!==uid)throw Error('run_apply_as_wortkarten_on_vps');
}
function loadBundle(directory,expectedSha=PILOT_SHA,expectedCount=20,expectedStatus='approved_by_owner_2026-12-04'){
 const root=fs.realpathSync(directory),manifestPath=path.join(root,'manifest.json');
 if(fs.lstatSync(directory).isSymbolicLink()||fs.lstatSync(manifestPath).isSymbolicLink())throw Error('unsafe_bundle');
 const bytes=fs.readFileSync(manifestPath);if(bytes.length>200000||digest(bytes)!==expectedSha)throw Error('manifest_checksum_mismatch');
 const manifest=JSON.parse(bytes);if(manifest.version!==1||manifest.status!==expectedStatus||!Array.isArray(manifest.items)||manifest.items.length!==expectedCount)throw Error('unapproved_pilot');
 const ids=new Set(),names=new Set();
 const items=manifest.items.map(item=>{
  if(!item||typeof item.wordId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,190}$/.test(item.wordId)||ids.has(item.wordId)||typeof item.file!=='string'||!/^images\/[0-9]{2}-[a-z-]+\.webp$/.test(item.file)||names.has(item.file)||item.replaceExisting!==false||item.expectedExistingImage!==null||!Number.isInteger(item.bytes)||item.bytes<1||item.bytes>98304||!/^[a-f0-9]{64}$/.test(item.sha256)||!/^[a-f0-9]{64}$/.test(item.wordFingerprint))throw Error('invalid_pilot_item');
  ids.add(item.wordId);names.add(item.file);
  const file=path.join(root,item.file),relative=path.relative(root,fs.realpathSync(file));
  if(fs.lstatSync(path.dirname(file)).isSymbolicLink()||fs.lstatSync(file).isSymbolicLink()||relative.startsWith('..')||path.isAbsolute(relative)||!fs.lstatSync(file).isFile())throw Error('unsafe_bundle_file');
  if(fs.statSync(file).size!==item.bytes)throw Error('image_size_mismatch');
  const buffer=fs.readFileSync(file);if(digest(buffer)!==item.sha256)throw Error('image_checksum_mismatch');
  return {...item,buffer};
 });
 return items;
}
function decision(word,item,fingerprint){
 if(!word||word.publicationStatus!=='PUBLISHED'||!['der','das','die'].includes(word.article)||!['singular','plural'].includes(word.grammaticalNumber)||word.verbForms.length||fingerprint(word)!==item.wordFingerprint)return 'word_changed';
 return word.image?'existing_preserved':'ready';
}
async function preview(db,items,fingerprint){
 const words=await db.word.findMany({where:{id:{in:items.map(x=>x.wordId)}},select:SELECT});const byId=new Map(words.map(w=>[w.id,w]));
 return items.map(item=>({wordId:item.wordId,german:item.german,status:decision(byId.get(item.wordId),item,fingerprint)}));
}
async function applyItems(db,service,user,items,fingerprint,onResult=()=>{}){
 const results=[];
 for(const item of items){
  let result={wordId:item.wordId,german:item.german,status:'not_attempted'};
  try{
   const word=await db.word.findUnique({where:{id:item.wordId},select:SELECT});const status=decision(word,item,fingerprint);
   if(status!=='ready')result.status=status;
   else{
    const saved=await service.save(user,item.wordId,null,{buffer:item.buffer,size:item.buffer.length,mimetype:'image/webp'},item.wordFingerprint);
    if(!saved?.image||typeof saved.image.revision!=='string')throw Error('invalid_save_result');
    result={...result,status:'added',revision:saved.image.revision};
   }
  }catch(error){result.status=error.getStatus?.()===409?'conflict_preserved':'failed';}
  results.push(result);onResult(result);
  if(result.status==='failed')break;
 }
 return results;
}
function privateReportDirectory(){
 const home=fs.realpathSync(os.homedir()),directory=path.join(home,'.local/state/wortkarten-image-imports');
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const relative=path.relative(home,fs.realpathSync(directory)),stat=fs.lstatSync(directory);
 if(stat.isSymbolicLink()||relative.startsWith('..')||path.isAbsolute(relative)||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('unsafe_report_directory');
 return directory;
}
async function main(argv=process.argv.slice(2)){
 const options=parseArgs(argv);requireVps(options.apply);
 const bundle=BUNDLES[Object.keys(BUNDLES).find(flag=>options[flag])];
 const items=loadBundle(path.join(ROOT,'assets',bundle.directory),bundle.sha,bundle.count,bundle.status);
 const identity=options['--pilot']?{pilotSha256:bundle.sha}:{batch:bundle.prefix,batchSha256:bundle.sha};
 let url;try{url=new URL(process.env.DATABASE_URL)}catch{throw Error('database_configuration_invalid')}
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!==HOST||url.pathname!=='/neondb'||(url.searchParams.get('schema')||'public')!=='public')throw Error('unexpected_database');
 const {wordImageFingerprint}=require('../dist/words/image-import-guard');
 const {WordImagesService,WORD_IMAGE_IMPORT_GUARD_VERSION}=require('../dist/words/word-images.service');
 if(WORD_IMAGE_IMPORT_GUARD_VERSION!==1)throw Error('build_current_backend_first');
 const {PrismaClient}=require('@prisma/client'),db=new PrismaClient({log:[]});
 try{
  const inspected=await db.$transaction(async tx=>{
   await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
   const user=await tx.user.findUnique({where:{email:options.email},select:{id:true,role:true,archivedAt:true}});
   if(!user||user.role!=='ADMIN'||user.archivedAt)throw Error('active_admin_required');
   return {user,plan:await preview(tx,items,wordImageFingerprint)};
  },{isolationLevel:'RepeatableRead',timeout:30000});
  if(!options.apply){const report={applied:false,productionWritten:false,...identity,ready:inspected.plan.filter(x=>x.status==='ready').length,items:inspected.plan};console.log(JSON.stringify(report,null,2));return report;}
  if(process.env.WORD_IMAGES_ENABLED!=='true')throw Error('word_images_disabled');
  const {WordImageStore,encodeWordImage}=require('../dist/words/word-image-store');
  const {WordAccessService}=require('../dist/words/word-access.service');const {auditActor}=require('../dist/audit/audit-context');
  // Decode every input before the first DB/file write; do not partly import a corrupt bundle.
  for(const item of items)await encodeWordImage({buffer:item.buffer,size:item.buffer.length,mimetype:'image/webp'});
  const directory=privateReportDirectory(),reportPath=path.join(directory,bundle.prefix+'-'+randomUUID()+'.json');
  const report={applied:true,...identity,total:items.length,added:0,preserved:0,failed:0,notAttempted:items.length,items:[],completed:false};
  const persist=()=>fs.writeFileSync(reportPath,JSON.stringify(report,null,2),{mode:0o600});persist();
  const service=new WordImagesService(db,new WordAccessService(db),new WordImageStore());
  await auditActor.run({id:inspected.user.id,role:'ADMIN'},()=>applyItems(db,service,inspected.user,items,wordImageFingerprint,result=>{
   report.items.push(result);report.notAttempted--;
   if(result.status==='added')report.added++;else if(result.status==='failed')report.failed++;else report.preserved++;persist();
  }));
  report.completed=report.notAttempted===0&&report.failed===0;report.completedAt=new Date().toISOString();persist();
  console.log(JSON.stringify({...report,reportPath},null,2));if(!report.completed)process.exitCode=1;return report;
 }finally{await db.$disconnect()}
}
module.exports={parseArgs,requireVps,loadBundle,decision,preview,applyItems,main};
if(require.main===module)main().catch(error=>{
 const allowed=['invalid_arguments','run_apply_as_wortkarten_on_vps','unsafe_bundle','manifest_checksum_mismatch','unapproved_pilot','invalid_pilot_item','unsafe_bundle_file','image_size_mismatch','image_checksum_mismatch','database_configuration_invalid','unexpected_database','build_current_backend_first','active_admin_required','word_images_disabled','unsafe_report_directory'];
 const reason=allowed.includes(error.message)?error.message:error.code==='MODULE_NOT_FOUND'?'build_current_backend_first':'configuration_or_import_failed';
 console.error('Image import stopped: '+reason+'. No raw database errors or credentials are printed.');process.exitCode=1;
});
